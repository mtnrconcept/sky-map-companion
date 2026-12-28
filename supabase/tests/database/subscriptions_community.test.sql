-- Run only against an isolated/local database after applying project migrations:
-- psql "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/database/subscriptions_community.test.sql
-- No pgTAP dependency. Fixtures and helper functions are rolled back together.
begin;

create function pg_temp.check_that(condition boolean, message text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'Régression : %', message; end if;
end;
$$;

create function pg_temp.refused(statement text, message text)
returns void language plpgsql as $$
begin
  begin
    execute statement;
  exception when others then
    return;
  end;
  raise exception 'Régression : % aurait dû être refusé', message;
end;
$$;

create function pg_temp.act_as(p_user_id uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_user_id is null then '' else json_build_object('sub', p_user_id)::text end, true);
  perform set_config('role', case when p_user_id is null then 'anon' else 'authenticated' end, true);
end;
$$;
grant execute on all functions in schema pg_temp to public;

do $$
declare
  ana uuid := gen_random_uuid(); bob uuid := gen_random_uuid();
  cleo uuid := gen_random_uuid(); dan uuid := gen_random_uuid();
  result jsonb; first_event uuid; ana_post uuid; hidden_post uuid; bob_comment uuid; n integer;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (ana, 'ana.dupont@example.test', '{"display_name":"Ana","terms_version":"2026-12"}'),
    (bob, 'bob@example.test', '{}'), (cleo, 'cleo@example.test', '{}'),
    (dan, 'dan@example.test', '{}');

  -- Comptes
  perform pg_temp.check_that((select display_name = 'Ana' and terms_accepted_at is not null
    from public.profiles where id = ana), 'pseudonyme et conditions enregistrés');
  perform pg_temp.check_that((select display_name is null from public.profiles where id = bob),
    'aucun morceau d''adresse e-mail en public');

  -- Mois de crédits
  perform pg_temp.check_that(private.credit_period_start('2026-01-31 10:00+00', '2026-02-28 11:00+00')
    = '2026-02-28 10:00+00', 'fin de mois courte');
  perform pg_temp.check_that(private.credit_period_start('2026-01-31 10:00+00', '2026-03-30 11:00+00')
    = '2026-02-28 10:00+00', 'le 30 mars appartient au mois de février');
  perform pg_temp.check_that(private.credit_period_start('2026-05-10 10:00+00', '2027-05-10 09:59+00')
    = '2027-04-10 10:00+00', 'abonnement annuel découpé en mois');

  -- Sans abonnement : pas d'IA
  result := public.spend_ai_credits(ana, 'question', 1);
  perform pg_temp.check_that(result ->> 'reason' = 'no_subscription', 'gratuit refusé');

  insert into public.subscriptions
    (user_id, plan, billing_interval, monthly_credits, status, source, started_at)
  values (ana, 'observateur', 'month', 3, 'active', 'manual', now() - interval '40 days');
  -- Dépensé le mois d'avant : ne compte plus.
  insert into public.ai_credit_events (user_id, action, credits, created_at)
  values (ana, 'question', 3, now() - interval '35 days');
  result := public.spend_ai_credits(ana, 'comparison', 2);
  perform pg_temp.check_that((result ->> 'ok')::boolean and (result ->> 'remaining')::int = 1,
    'dépense et reste');
  first_event := (result ->> 'event_id')::uuid;
  result := public.spend_ai_credits(ana, 'comparison', 2);
  perform pg_temp.check_that(result ->> 'reason' = 'no_credits', 'jamais plus que la formule');
  perform pg_temp.check_that(public.refund_ai_credits(first_event), 'remboursement');
  perform pg_temp.check_that(not public.refund_ai_credits(first_event), 'un seul remboursement');
  perform pg_temp.check_that((public.get_ai_credit_balance(ana) ->> 'remaining')::int = 3,
    'crédits rendus');
  perform pg_temp.check_that((public.get_ai_credit_balance(ana) ->> 'renews_at')::timestamptz
    > now(), 'date de renouvellement à venir');
  update public.subscriptions set status = 'past_due' where user_id = ana;
  perform pg_temp.check_that(public.spend_ai_credits(ana, 'question', 1) ->> 'reason'
    = 'no_subscription', 'paiement en retard refusé');
  update public.subscriptions set status = 'active', current_period_end = now() - interval '4 days'
    where user_id = ana;
  perform pg_temp.check_that(public.spend_ai_credits(ana, 'question', 1) ->> 'reason'
    = 'no_subscription', 'période terminée refusée');

  -- Ce qu'un compte ordinaire ne peut pas faire
  perform pg_temp.act_as(ana);
  perform pg_temp.check_that((select count(*) = 1 from public.subscriptions), 'voit son abonnement');
  perform pg_temp.refused('update public.subscriptions set monthly_credits = 9999',
    's''offrir des crédits');
  perform pg_temp.refused(format('select public.spend_ai_credits(%L, ''question'', 1)', ana),
    'appeler la dépense depuis le navigateur');
  perform pg_temp.refused(format('select public.refund_ai_credits(%L)', first_event),
    'se rembourser');
  perform pg_temp.refused('insert into public.site_admins values (auth.uid())',
    'devenir administrateur');
  perform pg_temp.refused('update public.profiles set followers_count = 1000',
    'changer ses compteurs');
  perform pg_temp.refused(
    'insert into public.posts (user_id, content, likes_count) values (auth.uid(), ''x'', 99)',
    'publier avec de faux « j''aime »');
  update public.profiles set bio = 'Jumelles 10x50' where id = ana;

  insert into public.posts (user_id, content) values (ana, 'M42 ce soir') returning id into ana_post;
  insert into public.posts (user_id, content, visibility) values (ana, 'Brouillon', 'private')
    returning id into hidden_post;
  perform pg_temp.refused(format(
    'insert into public.user_images (user_id, object_id, object_name, image_url, storage_path, file_size, mime_type)
     values (%L, ''M42'', ''M42'', ''x'', ''%s/x.webp'', 1, ''image/webp'')', ana, bob),
    'déclarer la photo d''une autre personne');

  -- Une autre personne aime et commente : les compteurs bougent.
  perform pg_temp.act_as(bob);
  insert into public.likes (user_id, post_id) values (bob, ana_post);
  insert into public.follows (follower_id, following_id) values (bob, ana);
  insert into public.comments (user_id, post_id, content) values (bob, ana_post, 'Superbe')
    returning id into bob_comment;
  insert into public.shares (user_id, post_id) values (bob, ana_post);
  perform pg_temp.refused(format(
    'insert into public.shares (user_id, post_id) values (%L, %L)', bob, ana_post), 'partager deux fois');
  perform pg_temp.refused(format(
    'insert into public.comments (user_id, post_id, content) values (%L, %L, ''vu'')', bob, hidden_post),
    'commenter une publication privée');
  perform pg_temp.check_that((select likes_count = 1 and comments_count = 1 and shares_count = 1
      and user_liked and display_name = 'Ana'
    from public.get_community_feed(20, null, null, ana_post)), 'compteurs et nom de l''auteur');
  perform pg_temp.check_that((select count(*) = 0 from public.get_community_feed(20, null, null, hidden_post)),
    'publication privée invisible');
  perform pg_temp.check_that((select followers_count = 1 and posts_count = 1
    from public.get_public_profile(ana)), 'profil public');
  perform pg_temp.check_that((select count(*) = 0 from public.profiles where id = ana),
    'le reste du profil reste privé');

  -- Signalements : masqué au troisième.
  insert into public.content_reports (reporter_id, target_type, target_id, reason)
    values (bob, 'post', ana_post, 'spam');
  perform pg_temp.act_as(cleo);
  insert into public.content_reports (reporter_id, target_type, target_id, reason)
    values (cleo, 'post', ana_post, 'spam');
  perform pg_temp.check_that((select count(*) = 1 from public.get_community_feed(20, null, null, ana_post)),
    'deux signalements ne masquent pas');
  perform pg_temp.check_that((select count(*) = 1 from public.content_reports), 'signalements privés');
  perform pg_temp.act_as(dan);
  insert into public.content_reports (reporter_id, target_type, target_id, reason)
    values (dan, 'post', ana_post, 'spam');
  perform pg_temp.act_as(null);
  perform pg_temp.check_that((select count(*) = 0 from public.get_community_feed(20, null, null, ana_post)),
    'masqué au troisième signalement');
  perform pg_temp.check_that((select count(*) = 0 from public.get_post_comments(ana_post)),
    'ses commentaires aussi');
  perform pg_temp.act_as(ana);
  perform pg_temp.check_that((select hidden from public.get_community_feed(20, null, null, ana_post)),
    'son auteur voit qu''elle est masquée');
  perform pg_temp.refused(format('update public.posts set hidden_at = null where id = %L', ana_post),
    'se démasquer');

  -- Limite de publications
  n := 0;
  begin
    for n in 1..12 loop
      insert into public.posts (user_id, content) values (ana, 'message ' || n);
    end loop;
    raise exception 'Régression : aucune limite de publications';
  exception when others then
    perform pg_temp.check_that(sqlerrm = 'COMMUNITY_RATE_LIMIT', 'limite de publications : ' || sqlerrm);
  end;

  -- Suppression de compte, y compris avec une contribution AstroStack.
  perform set_config('role', 'service_role', true);
  perform set_config('request.jwt.claims', '', true);
  insert into public.astro_uploads
    (id, user_id, frame_type, storage_path, file_url, file_size_bytes, original_filename)
  values (first_event, ana, 'light', ana || '/a.fits', 'x', 1, 'a.fits');
  insert into public.sky_coverage_cells
    (healpix_order, healpix_index, first_upload_id, first_user_id, resolution_class, coverage_fraction)
  values (9, 1, first_event, ana, 'detailed', 1);
  insert into public.xp_ledger (user_id, event_type, upload_id, points, idempotency_key)
  values (ana, 'first_coverage', first_event, 10, 'test-suppression');
  insert into public.cosmos_observations
    (user_id, latitude, longitude, phenomenon_type, description)
  values (ana, 46.204391, 6.143158, 'meteor', 'Depuis mon balcon');
  perform public.prepare_account_deletion(ana);
  perform set_config('role', 'postgres', true);
  perform pg_temp.act_as(dan);
  perform public.accept_terms('2027-01-01');
  perform pg_temp.act_as(null);
  perform pg_temp.refused('select public.accept_terms(''2027-01-01'')', 'accord sans compte');
  reset role;
  perform pg_temp.check_that((select terms_version = '2027-01-01' and terms_accepted_at is not null
    from public.profiles where id = dan), 'accord enregistré sur le bon profil');
  perform pg_temp.check_that((select terms_version is distinct from '2027-01-01'
    from public.profiles where id = bob), 'accord des autres inchangé');

  delete from auth.users where id = ana;
  perform pg_temp.check_that(not exists (select 1 from public.astro_uploads where user_id = ana)
    and not exists (select 1 from public.ai_credit_events where user_id = ana)
    and not exists (select 1 from public.posts where user_id = ana), 'compte entièrement supprimé');
  perform pg_temp.check_that(exists (select 1 from public.cosmos_observations
    where user_id is null and latitude = 46.2 and longitude = 6.1
      and description = 'Description retirée.'), 'signalement Cosmos sans identité ni lieu exact');
end;
$$;

select 'Abonnements, crédits et communauté : tout est vérifié.' as resultat;
rollback;
