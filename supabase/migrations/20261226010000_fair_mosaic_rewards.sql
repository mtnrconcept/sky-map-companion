begin;

-- Cells are rewarded at the level of detail an image genuinely reaches, and a
-- photographer takes precedence over the automatic archive import.
--
-- 1. A frame classified "discovery" could claim order 9 cells, because every
--    order was accepted regardless of the measured resolution class.
-- 2. Archive cutouts imported on a schedule occupied cells first, which made
--    them impossible to earn. Nobody else loses a cell: a cell already held by
--    a contributor never changes hands.
create or replace function private.claim_approved_upload(p_upload_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  owner_id uuid;
  item_id uuid;
  upload_source text;
  source_attribution text;
  is_anonymous boolean;
  finest_order smallint;
  claimed_count integer;
  awarded integer;
begin
  select u.user_id, u.archive_item_id, u.source_kind, u.attribution_text,
         coalesce(p.mosaic_anonymous, false)
  into owner_id, item_id, upload_source, source_attribution, is_anonymous
  from public.astro_uploads u
  left join public.profiles p on p.id = u.user_id
  where u.id = p_upload_id and u.status in ('approved','tiling','published','stacked')
  for update of u;
  if upload_source is null then raise exception 'upload is not approved'; end if;

  select case q.resolution_class
           when 'discovery' then 6 when 'wide-field' then 7
           when 'detailed' then 8 when 'high-definition' then 9
         end
  into finest_order
  from public.astro_quality_metrics q
  where q.upload_id = p_upload_id
  order by q.measured_at desc
  limit 1;

  with candidates as (
    select c.healpix_order, c.healpix_index, c.coverage_fraction,
      case c.healpix_order when 6 then 2 when 7 then 5 when 8 then 10 when 9 then 20 end as points,
      case c.healpix_order when 6 then 'discovery' when 7 then 'wide-field'
           when 8 then 'detailed' else 'high-definition' end as resolution_class
    from public.astro_upload_cells c
    where c.upload_id = p_upload_id and c.eligible and c.coverage_fraction >= 0.7
      and c.healpix_order <= finest_order
  ), claimed as (
    insert into public.sky_coverage_cells as held(
      healpix_order, healpix_index, first_upload_id, first_user_id,
      first_archive_item_id, source_kind, attribution_text,
      resolution_class, coverage_fraction, anonymous_attribution
    )
    select healpix_order, healpix_index, p_upload_id, owner_id,
           item_id, upload_source, source_attribution,
           resolution_class, coverage_fraction,
           case when upload_source = 'public_archive' then false else is_anonymous end
    from candidates
    on conflict (healpix_order, healpix_index) do update
      set first_upload_id = excluded.first_upload_id,
          first_user_id = excluded.first_user_id,
          first_archive_item_id = excluded.first_archive_item_id,
          source_kind = excluded.source_kind,
          attribution_text = excluded.attribution_text,
          resolution_class = excluded.resolution_class,
          coverage_fraction = excluded.coverage_fraction,
          anonymous_attribution = excluded.anonymous_attribution,
          moderation_status = 'approved',
          claimed_at = now()
      where held.source_kind = 'public_archive' and excluded.source_kind = 'community'
    returning healpix_order, healpix_index
  ), ranked as (
    select i.healpix_order, i.healpix_index, c.points,
      sum(c.points) over (order by i.healpix_order desc, i.healpix_index) as running_points
    from claimed i
    join candidates c using (healpix_order, healpix_index)
  ), ledger as (
    insert into public.xp_ledger(
      user_id, event_type, upload_id, healpix_order, healpix_index, points, idempotency_key
    )
    select owner_id, 'first_coverage', p_upload_id, healpix_order, healpix_index, points,
           'coverage:' || p_upload_id::text || ':' || healpix_order::text || ':' || healpix_index::text
    from ranked
    where owner_id is not null and upload_source = 'community' and running_points <= 500
    on conflict (idempotency_key) do nothing
    returning points
  )
  select (select count(*) from claimed), coalesce((select sum(points) from ledger), 0)
  into claimed_count, awarded;

  update public.astro_uploads
  set claimed_cells_count = claimed_cells_count + claimed_count,
      xp_awarded = xp_awarded + awarded,
      updated_at = now()
  where id = p_upload_id;

  return jsonb_build_object('claimed_cells', claimed_count, 'xp_awarded', awarded);
end;
$$;

-- Re-examine contributions refused by the former rules: sharp images from long
-- focal lengths ("poor-fwhm") and every DARK, FLAT or BIAS. Resending the file
-- would be refused as a duplicate, so the original has to be judged again.
-- Nothing changes unless p_apply is true; run it only once the updated worker
-- is deployed, otherwise the same refusals come back.
create or replace function private.requeue_formerly_refused_uploads(p_apply boolean default false)
returns table (upload_id uuid, frame_type text, former_reason text)
language plpgsql security definer
set search_path = ''
as $$
declare
  selected uuid[];
begin
  select coalesce(array_agg(u.id), '{}') into selected
  from public.astro_uploads u
  join public.processing_jobs j on j.upload_id = u.id and j.job_type = 'qualify_upload'
  where u.source_kind = 'community'
    and u.deleted_at is null
    and (j.lease_expires_at is null or j.lease_expires_at < now())
    and (
      (u.frame_type = 'light' and u.status = 'rejected'
        and 'poor-fwhm' = any(string_to_array(u.rejection_reason, ',')))
      or
      (u.frame_type in ('dark','flat','bias')
        and u.status not in ('approved','published','stacked','duplicate','cancelled')
        and u.ai_analysis is null
        and (j.completed_at is not null or j.attempts >= j.max_attempts))
    );

  return query
  select u.id, u.frame_type, u.rejection_reason
  from public.astro_uploads u where u.id = any(selected)
  order by u.uploaded_at;

  if p_apply then
    update public.processing_jobs j
    set status = 'uploaded', progress = 0, result = null, error_code = null, error_detail = null,
        attempts = 0, available_at = now(), leased_by = null, lease_expires_at = null,
        heartbeat_at = null, completed_at = null, payload = j.payload - 'retry_state',
        version = j.version + 1, updated_at = now()
    where j.job_type = 'qualify_upload' and j.upload_id = any(selected);

    update public.astro_uploads u
    set status = 'uploaded', rejected = false, rejection_reason = null, updated_at = now()
    where u.id = any(selected);
  end if;
end;
$$;

revoke all on function private.requeue_formerly_refused_uploads(boolean)
  from public, anon, authenticated;
grant execute on function private.requeue_formerly_refused_uploads(boolean) to service_role;

commit;
