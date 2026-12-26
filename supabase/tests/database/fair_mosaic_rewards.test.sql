begin;
select plan(17);

insert into auth.users(id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'wide@example.org'),
  ('00000000-0000-0000-0000-00000000000b', 'telescope@example.org');
insert into public.astro_objects(id, type, ra_deg, dec_deg)
  values ('TEST-REWARD', 'galaxy', 10, 41) on conflict (id) do nothing;

create function pg_temp.add_upload(p_id uuid, p_user uuid, p_class text, p_orders int[], p_index bigint)
returns void language plpgsql as $$
begin
  insert into public.astro_uploads(
    id, user_id, object_id, frame_type, storage_path, file_url, file_size_bytes,
    original_filename, status, licence_code
  ) values (p_id, p_user, 'TEST-REWARD', 'light', 'test/' || p_id, 'private://test', 1, 'a.fits',
            'approved', 'CC-BY-4.0');
  insert into public.astro_quality_metrics(
    upload_id, pipeline_version, fwhm_arcsec, eccentricity, signal_to_noise, saturated_fraction,
    clipped_black_fraction, usable_coverage, score, breakdown, eligible, resolution_class
  ) values (p_id, 'science-v1', 3, 0.2, 20, 0, 0, 1, 90, '{}', true, p_class);
  insert into public.astro_upload_cells(
    upload_id, healpix_order, healpix_index, coverage_fraction, usable_fraction, eligible
  ) select p_id, value, p_index, 1, 1, true from unnest(p_orders) as value;
end;
$$;

-- A 75 mm lens covers the area of finer cells without resolving them.
select pg_temp.add_upload('10000000-0000-0000-0000-000000000001',
  '00000000-0000-0000-0000-00000000000a', 'discovery', array[6,7,8,9], 4242);
select is(
  private.claim_approved_upload('10000000-0000-0000-0000-000000000001'),
  '{"claimed_cells": 1, "xp_awarded": 2}'::jsonb,
  'a discovery image earns only its order 6 cell'
);
select is(
  (select count(*)::int from public.sky_coverage_cells where healpix_index = 4242 and healpix_order > 6),
  0, 'finer cells stay free'
);

select pg_temp.add_upload('10000000-0000-0000-0000-000000000002',
  '00000000-0000-0000-0000-00000000000b', 'high-definition', array[6,7,8,9], 4242);
select is(
  private.claim_approved_upload('10000000-0000-0000-0000-000000000002'),
  '{"claimed_cells": 3, "xp_awarded": 35}'::jsonb,
  'a telescope earns the three finer levels'
);
select is(
  (select first_user_id from public.sky_coverage_cells where healpix_order = 6 and healpix_index = 4242),
  '00000000-0000-0000-0000-00000000000a'::uuid,
  'a contributor never loses a cell to another contributor'
);
select is(
  private.claim_approved_upload('10000000-0000-0000-0000-000000000002')->>'xp_awarded', '0',
  'claiming twice awards nothing more'
);

-- Archive coverage gives way to the first photographer, never the reverse.
insert into public.archive_ingest_runs(id, source_id, object_id, spectral_band, max_files, max_bytes, query)
  values ('20000000-0000-0000-0000-000000000001', 'mast-ps1', 'TEST-REWARD', 'r', 1, 1, '{}');
insert into public.archive_items(
  id, ingest_run_id, source_id, object_id, archive_record_id, remote_url, remote_filename,
  data_rights, calibration_level, spectral_band
) values ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'mast-ps1',
          'TEST-REWARD', 'record-1', 'https://ps1images.stsci.edu/x', 'x.fits', 'public', 3, 'r');
insert into public.astro_uploads(
  id, user_id, object_id, frame_type, storage_path, file_url, file_size_bytes, original_filename,
  status, licence_code, source_kind, archive_item_id, provenance, rights_uri, attribution_text
) values ('10000000-0000-0000-0000-000000000003', null, 'TEST-REWARD', 'light', 'test/archive',
          'https://ps1images.stsci.edu/x', 1, 'x.fits', 'approved', 'PUBLIC-ARCHIVE', 'public_archive',
          '30000000-0000-0000-0000-000000000001', '{"source_id":"mast-ps1"}', 'https://example.org', 'PS1');
insert into public.astro_quality_metrics(
  upload_id, pipeline_version, fwhm_arcsec, eccentricity, signal_to_noise, saturated_fraction,
  clipped_black_fraction, usable_coverage, score, breakdown, eligible, resolution_class
) values ('10000000-0000-0000-0000-000000000003', 'science-v1', 1, 0.1, 20, 0, 0, 1, 90, '{}', true, 'high-definition');
insert into public.astro_upload_cells(
  upload_id, healpix_order, healpix_index, coverage_fraction, usable_fraction, eligible
) values ('10000000-0000-0000-0000-000000000003', 9, 7777, 1, 1, true),
         ('10000000-0000-0000-0000-000000000003', 9, 4242, 1, 1, true);
select is(
  private.claim_approved_upload('10000000-0000-0000-0000-000000000003'),
  '{"claimed_cells": 1, "xp_awarded": 0}'::jsonb,
  'an archive fills a free cell, earns no XP and leaves the held one alone'
);
select is(
  (select first_user_id from public.sky_coverage_cells where healpix_order = 9 and healpix_index = 4242),
  '00000000-0000-0000-0000-00000000000b'::uuid, 'an archive never replaces a photographer'
);

select pg_temp.add_upload('10000000-0000-0000-0000-000000000004',
  '00000000-0000-0000-0000-00000000000b', 'high-definition', array[9], 7777);
select is(
  private.claim_approved_upload('10000000-0000-0000-0000-000000000004'),
  '{"claimed_cells": 1, "xp_awarded": 20}'::jsonb,
  'the first photographer takes over an archive cell and earns its XP'
);
select results_eq(
  $$ select source_kind, first_user_id, first_archive_item_id from public.sky_coverage_cells
     where healpix_order = 9 and healpix_index = 7777 $$,
  $$ values ('community', '00000000-0000-0000-0000-00000000000b'::uuid, null::uuid) $$,
  'the attribution now names the photographer'
);

-- Former refusals: preview by default, explicit action to judge them again.
select pg_temp.add_upload('10000000-0000-0000-0000-000000000005',
  '00000000-0000-0000-0000-00000000000b', 'high-definition', '{}', 1);
select pg_temp.add_upload('10000000-0000-0000-0000-000000000006',
  '00000000-0000-0000-0000-00000000000b', 'high-definition', '{}', 1);
select pg_temp.add_upload('10000000-0000-0000-0000-000000000007',
  '00000000-0000-0000-0000-00000000000b', 'high-definition', '{}', 1);
update public.astro_uploads set status = 'rejected', rejected = true, rejection_reason = 'poor-fwhm'
  where id = '10000000-0000-0000-0000-000000000005';
update public.astro_uploads set status = 'rejected', rejected = true, rejection_reason = 'dense-clouds'
  where id = '10000000-0000-0000-0000-000000000006';
update public.astro_uploads set frame_type = 'dark', status = 'rejected', rejected = true,
  rejection_reason = 'runtimeerror:astrometry solver exited 1'
  where id = '10000000-0000-0000-0000-000000000007';
update public.processing_jobs set status = 'failed', attempts = 5, completed_at = now()
  where upload_id in ('10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000007');

select set_eq(
  $$ select upload_id from private.requeue_formerly_refused_uploads() $$,
  array['10000000-0000-0000-0000-000000000005','10000000-0000-0000-0000-000000000007']::uuid[],
  'only refusals caused by the former rules are listed'
);
select is(
  (select status from public.astro_uploads where id = '10000000-0000-0000-0000-000000000005'),
  'rejected', 'a preview changes nothing'
);
select is(
  (select count(*)::int from private.requeue_formerly_refused_uploads(true)), 2, 'both are requeued on request'
);
select results_eq(
  $$ select u.status, u.rejected, j.status, j.attempts, j.completed_at is null
     from public.astro_uploads u join public.processing_jobs j on j.upload_id = u.id
     where u.id = '10000000-0000-0000-0000-000000000007' $$,
  $$ values ('uploaded', false, 'uploaded', 0, true) $$,
  'a requeued frame starts again from its original'
);
select is(
  (select status from public.astro_uploads where id = '10000000-0000-0000-0000-000000000006'),
  'rejected', 'a legitimate refusal is left untouched'
);
select is(
  (select count(*)::int from private.requeue_formerly_refused_uploads()), 0, 'nothing is left to requeue'
);

select function_privs_are(
  'private', 'claim_approved_upload', array['uuid'], 'service_role', array['EXECUTE'],
  'the service role still claims cells'
);
select is(
  has_function_privilege('authenticated', 'private.requeue_formerly_refused_uploads(boolean)', 'EXECUTE'),
  false, 'contributors cannot requeue uploads'
);

select * from finish();
rollback;
