-- Formules d'abonnement, crédits d'IA, communauté réparée, signalements et
-- suppression de compte. Migration additive : aucune table n'est supprimée.
-- Voir docs/runbooks/abonnements.md.
begin;

-- ---------------------------------------------------------------------------
-- 1. Abonnements et crédits d'IA
-- ---------------------------------------------------------------------------

create table public.billing_customers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  stripe_customer_id text not null unique,
  created_at timestamptz not null default now()
);

create table public.subscriptions (
  user_id uuid primary key references auth.users (id) on delete cascade,
  plan text not null check (plan in ('observateur', 'passionne', 'expert')),
  billing_interval text not null check (billing_interval in ('month', 'year')),
  -- Copié depuis la formule au moment de l'achat : changer une formule plus
  -- tard ne retire rien aux personnes déjà abonnées.
  monthly_credits integer not null check (monthly_credits between 1 and 100000),
  status text not null check (status in ('active', 'past_due', 'ended')),
  source text not null check (source in ('stripe', 'manual')),
  stripe_subscription_id text unique,
  -- Les crédits se renouvellent chaque mois à partir de cette date, y compris
  -- pour un abonnement payé à l'année.
  started_at timestamptz not null default now(),
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint subscriptions_stripe_id_check check (
    (source = 'stripe') = (stripe_subscription_id is not null)
  )
);

create table public.ai_credit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null check (action in ('question', 'analysis', 'comparison')),
  credits integer not null check (credits between 1 and 100),
  state text not null default 'spent' check (state in ('spent', 'refunded')),
  -- Consommation réelle, pour vérifier que les prix restent justes.
  input_tokens integer check (input_tokens >= 0),
  output_tokens integer check (output_tokens >= 0),
  created_at timestamptz not null default now()
);
create index ai_credit_events_user_idx on public.ai_credit_events (user_id, created_at desc);

create table public.withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  stripe_subscription_id text not null unique,
  plan text not null,
  paid_cents integer not null check (paid_cents >= 0),
  refund_cents integer not null check (refund_cents between 0 and paid_cents),
  status text not null default 'requested' check (status in ('requested', 'refunded')),
  requested_at timestamptz not null default now(),
  completed_at timestamptz
);

alter table public.billing_customers enable row level security;
alter table public.subscriptions enable row level security;
alter table public.ai_credit_events enable row level security;
alter table public.withdrawal_requests enable row level security;

revoke all on public.billing_customers, public.subscriptions, public.ai_credit_events,
  public.withdrawal_requests from public, anon, authenticated;
grant all on public.billing_customers, public.subscriptions, public.ai_credit_events,
  public.withdrawal_requests to service_role;
grant select on public.subscriptions, public.ai_credit_events, public.withdrawal_requests
  to authenticated;

create policy "own_subscription" on public.subscriptions for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "own_ai_credit_events" on public.ai_credit_events for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "own_withdrawals" on public.withdrawal_requests for select to authenticated
  using ((select auth.uid()) = user_id);

-- Début du mois de crédits en cours : date de départ + un nombre entier de mois.
create or replace function private.credit_period_start(p_anchor timestamptz, p_at timestamptz)
returns timestamptz
language plpgsql stable
set search_path = ''
set timezone = 'UTC'
as $$
declare
  months integer;
begin
  if p_at <= p_anchor then return p_anchor; end if;
  months := (extract(year from p_at)::integer - extract(year from p_anchor)::integer) * 12
    + extract(month from p_at)::integer - extract(month from p_anchor)::integer;
  -- Le 31 janvier + 1 mois donne le 28 février : on compare la date obtenue.
  if p_anchor + make_interval(months => months) > p_at then months := months - 1; end if;
  return p_anchor + make_interval(months => greatest(months, 0));
end;
$$;

-- Trois jours de marge : le message de renouvellement peut arriver en retard.
create or replace function private.subscription_is_open(p_subscription public.subscriptions)
returns boolean
language sql stable
set search_path = ''
as $$
  select p_subscription.status = 'active'
    and (p_subscription.current_period_end is null
      or p_subscription.current_period_end + interval '3 days' > now());
$$;

create or replace function public.get_ai_credit_balance(p_user_id uuid)
returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  subscription public.subscriptions;
  period_start timestamptz;
  used integer;
begin
  select * into subscription from public.subscriptions where user_id = p_user_id;
  if not found then return null; end if;
  period_start := private.credit_period_start(subscription.started_at, now());
  select coalesce(sum(credits), 0)::integer into used from public.ai_credit_events
  where user_id = p_user_id and state = 'spent' and created_at >= period_start;
  return jsonb_build_object(
    'open', private.subscription_is_open(subscription),
    'plan', subscription.plan,
    'interval', subscription.billing_interval,
    'status', subscription.status,
    'source', subscription.source,
    'started_at', subscription.started_at,
    'current_period_end', subscription.current_period_end,
    'cancel_at_period_end', subscription.cancel_at_period_end,
    'credits', subscription.monthly_credits,
    'used', used,
    'remaining', greatest(subscription.monthly_credits - used, 0),
    'renews_at', private.credit_period_start(
      subscription.started_at,
      period_start + interval '1 month' + interval '4 days'
    )
  );
end;
$$;

-- Retire les crédits avant l'appel à l'IA. Le verrou sur l'abonnement empêche
-- deux demandes simultanées de dépenser le même crédit.
create or replace function public.spend_ai_credits(
  p_user_id uuid, p_action text, p_credits integer
)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  subscription public.subscriptions;
  used integer;
  event_id uuid;
begin
  select * into subscription from public.subscriptions where user_id = p_user_id for update;
  if not found or not private.subscription_is_open(subscription) then
    return jsonb_build_object('ok', false, 'reason', 'no_subscription');
  end if;
  select coalesce(sum(credits), 0)::integer into used from public.ai_credit_events
  where user_id = p_user_id and state = 'spent'
    and created_at >= private.credit_period_start(subscription.started_at, now());
  if used + p_credits > subscription.monthly_credits then
    return jsonb_build_object('ok', false, 'reason', 'no_credits');
  end if;
  insert into public.ai_credit_events (user_id, action, credits)
  values (p_user_id, p_action, p_credits) returning id into event_id;
  return jsonb_build_object(
    'ok', true,
    'event_id', event_id,
    'remaining', subscription.monthly_credits - used - p_credits
  );
end;
$$;

-- Une réponse qui n'est jamais arrivée n'est pas comptée.
create or replace function public.refund_ai_credits(p_event_id uuid)
returns boolean
language sql
set search_path = ''
as $$
  with refunded as (
    update public.ai_credit_events set state = 'refunded'
    where id = p_event_id and state = 'spent'
    returning 1
  )
  select exists (select 1 from refunded);
$$;

revoke all on function public.get_ai_credit_balance(uuid),
  public.spend_ai_credits(uuid, text, integer), public.refund_ai_credits(uuid)
  from public, anon, authenticated;
grant execute on function public.get_ai_credit_balance(uuid),
  public.spend_ai_credits(uuid, text, integer), public.refund_ai_credits(uuid)
  to service_role;
grant execute on function private.credit_period_start(timestamptz, timestamptz),
  private.subscription_is_open(public.subscriptions) to service_role;

-- ---------------------------------------------------------------------------
-- 2. Comptes : pseudonyme choisi, plus de morceau d'adresse e-mail en public
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists avatar_path text;
alter table public.profiles add column if not exists terms_version text;
alter table public.profiles add column if not exists terms_accepted_at timestamptz;

-- « not valid » : contrôle les nouvelles écritures sans refuser les anciennes.
alter table public.profiles
  add constraint profiles_display_name_length check (char_length(display_name) <= 60) not valid,
  add constraint profiles_bio_length check (char_length(bio) <= 500) not valid,
  add constraint profiles_location_length check (char_length(location) <= 80) not valid,
  add constraint profiles_avatar_owner check (avatar_path like id::text || '/%') not valid;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, terms_version, terms_accepted_at)
  values (
    new.id,
    nullif(left(btrim(new.raw_user_meta_data ->> 'display_name'), 60), ''),
    left(new.raw_user_meta_data ->> 'terms_version', 20),
    case when new.raw_user_meta_data ->> 'terms_version' is not null then now() end
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

-- Les compteurs ne sont plus modifiables par leur propriétaire.
revoke insert, update, delete on public.profiles from anon, authenticated;
grant insert (id, display_name), update (display_name, bio, location, avatar_path, mosaic_anonymous)
  on public.profiles to authenticated;

-- Accord donné après coup : connexion par Google, ou nouvelle version des conditions.
create or replace function public.accept_terms(p_version text)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.profiles
  set terms_version = left(p_version, 20), terms_accepted_at = now()
  where id = auth.uid();
$$;
revoke all on function public.accept_terms(text) from public, anon;
grant execute on function public.accept_terms(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Communauté : compteurs, noms, masquage et limites
-- ---------------------------------------------------------------------------

alter table public.posts add column if not exists hidden_at timestamptz;
alter table public.comments add column if not exists hidden_at timestamptz;
alter table public.user_images add column if not exists hidden_at timestamptz;

alter table public.posts
  add constraint posts_content_length check (char_length(content) between 1 and 4000) not valid,
  add constraint posts_images_count check (cardinality(image_ids) <= 4) not valid;
alter table public.comments
  add constraint comments_content_length check (char_length(content) between 1 and 1000) not valid;

-- Les compteurs changent des lignes qui appartiennent à d'autres personnes :
-- sans « security definer », les règles d'accès les bloquaient sans rien dire.
alter function public.update_post_likes_count() security definer set search_path = public;
alter function public.update_post_comments_count() security definer set search_path = public;
alter function public.update_post_shares_count() security definer set search_path = public;
alter function public.update_follow_counts() security definer set search_path = public;
alter function public.update_posts_count() security definer set search_path = public;
revoke execute on function public.update_post_likes_count(), public.update_post_comments_count(),
  public.update_post_shares_count(), public.update_follow_counts(), public.update_posts_count()
  from public, anon, authenticated;

update public.posts p set
  likes_count = (select count(*) from public.likes l where l.post_id = p.id),
  comments_count = (select count(*) from public.comments c where c.post_id = p.id),
  shares_count = (select count(*) from public.shares s where s.post_id = p.id);
update public.profiles p set
  posts_count = (select count(*) from public.posts o where o.user_id = p.id),
  followers_count = (select count(*) from public.follows f where f.following_id = p.id),
  following_count = (select count(*) from public.follows f where f.follower_id = p.id);

-- Chacun n'écrit que le contenu, jamais les compteurs, le masquage ou l'avis de l'IA.
revoke insert, update, delete on public.posts, public.comments, public.user_images,
  public.likes, public.follows, public.shares from anon, authenticated;
grant delete on public.posts, public.comments, public.user_images, public.likes, public.follows
  to authenticated;
grant insert (user_id, content, object_id, object_name, image_ids, visibility),
  update (content, visibility) on public.posts to authenticated;
grant insert (user_id, post_id, content, parent_comment_id), update (content)
  on public.comments to authenticated;
grant insert (user_id, object_id, object_name, image_url, storage_path, file_size, mime_type,
  width, height) on public.user_images to authenticated;
grant insert (user_id, post_id) on public.likes, public.shares to authenticated;
grant insert (follower_id, following_id) on public.follows to authenticated;

drop policy if exists "anyone_view_public_posts" on public.posts;
create policy "anyone_view_public_posts" on public.posts for select using (
  (select auth.uid()) = user_id
  or (hidden_at is null and (
    visibility = 'public'
    or (visibility = 'followers' and exists (
      select 1 from public.follows f
      where f.follower_id = (select auth.uid()) and f.following_id = posts.user_id
    ))
  ))
);

-- Un commentaire n'est visible que si sa publication l'est.
drop policy if exists "anyone_view_comments" on public.comments;
create policy "view_comments_of_visible_posts" on public.comments for select using (
  (hidden_at is null or (select auth.uid()) = user_id)
  and exists (select 1 from public.posts p where p.id = comments.post_id)
);
drop policy if exists "users_insert_comments" on public.comments;
create policy "users_insert_comments" on public.comments for insert to authenticated with check (
  (select auth.uid()) = user_id
  and exists (select 1 from public.posts p where p.id = comments.post_id)
);

drop policy if exists "anyone_view_images" on public.user_images;
create policy "anyone_view_images" on public.user_images for select using (
  hidden_at is null or (select auth.uid()) = user_id
);
drop policy if exists "users_insert_own_images" on public.user_images;
create policy "users_insert_own_images" on public.user_images for insert to authenticated
with check (
  (select auth.uid()) = user_id
  and storage_path like (select auth.uid())::text || '/%'
);

-- Partager deux fois la même publication ne compte qu'une fois.
drop policy if exists "users_insert_shares" on public.shares;
create policy "users_insert_shares" on public.shares for insert to authenticated with check (
  (select auth.uid()) = user_id
  and not exists (
    select 1 from public.shares s
    where s.user_id = (select auth.uid()) and s.post_id = shares.post_id
  )
);

create or replace function private.limit_publications()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  recent integer;
  allowed integer := tg_argv[0]::integer;
begin
  -- Le serveur (tâches d'entretien) n'est pas limité.
  if auth.uid() is null then return new; end if;
  execute format(
    'select count(*) from public.%I where user_id = $1 and %I > now() - interval ''10 minutes''',
    tg_table_name, tg_argv[1]
  ) into recent using new.user_id;
  if recent >= allowed then raise exception 'COMMUNITY_RATE_LIMIT'; end if;
  return new;
end;
$$;
create trigger limit_posts before insert on public.posts
  for each row execute function private.limit_publications('10', 'created_at');
create trigger limit_comments before insert on public.comments
  for each row execute function private.limit_publications('30', 'created_at');
create trigger limit_user_images before insert on public.user_images
  for each row execute function private.limit_publications('20', 'uploaded_at');

-- L'ancienne version acceptait l'identifiant de n'importe qui et montrait donc
-- ses publications privées.
create or replace function public.get_user_feed(
  user_uuid uuid, limit_count integer default 20, offset_count integer default 0
)
returns table (
  post_id uuid, user_id uuid, display_name text, avatar_url text, content text,
  object_id text, object_name text, image_ids uuid[], likes_count integer,
  comments_count integer, shares_count integer, created_at timestamptz, user_liked boolean
)
language sql stable
security invoker
set search_path = ''
as $$
  select null::uuid, null::uuid, null::text, null::text, null::text, null::text, null::text,
    null::uuid[], null::integer, null::integer, null::integer, null::timestamptz, null::boolean
  where false;
$$;
comment on function public.get_user_feed(uuid, integer, integer)
  is 'Remplacée par get_community_feed ; conservée vide pour les pages déjà ouvertes.';

-- Seuls ces champs du profil sont publics.
create or replace function private.public_name(p_user_id uuid)
returns table (display_name text, avatar_path text)
language sql stable
security definer
set search_path = ''
as $$
  select p.display_name, p.avatar_path from public.profiles p where p.id = p_user_id;
$$;

create or replace function public.get_community_feed(
  p_limit integer default 20, p_before timestamptz default null,
  p_author uuid default null, p_post uuid default null
)
returns table (
  post_id uuid, author_id uuid, display_name text, avatar_path text, content text,
  object_id text, object_name text, image_ids uuid[], likes_count integer,
  comments_count integer, shares_count integer, created_at timestamptz,
  hidden boolean, user_liked boolean
)
language sql stable
security definer
set search_path = ''
as $$
  select p.id, p.user_id, n.display_name, n.avatar_path, p.content, p.object_id, p.object_name,
    coalesce(p.image_ids, '{}'), p.likes_count, p.comments_count, p.shares_count, p.created_at,
    p.hidden_at is not null,
    exists (select 1 from public.likes l where l.post_id = p.id and l.user_id = auth.uid())
  from public.posts p
  left join lateral private.public_name(p.user_id) n on true
  where (p.user_id = auth.uid() or (p.hidden_at is null and (
      p.visibility = 'public'
      or (p.visibility = 'followers' and exists (
        select 1 from public.follows f
        where f.follower_id = auth.uid() and f.following_id = p.user_id
      ))
    )))
    and (p_before is null or p.created_at < p_before)
    and (p_author is null or p.user_id = p_author)
    and (p_post is null or p.id = p_post)
  order by p.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

create or replace function public.get_post_comments(p_post_id uuid)
returns table (
  id uuid, user_id uuid, display_name text, avatar_path text, content text,
  created_at timestamptz, hidden boolean
)
language sql stable
security definer
set search_path = ''
as $$
  select c.id, c.user_id, n.display_name, n.avatar_path, c.content, c.created_at,
    c.hidden_at is not null
  from public.comments c
  left join lateral private.public_name(c.user_id) n on true
  where c.post_id = p_post_id
    and (c.hidden_at is null or c.user_id = auth.uid())
    and exists (select 1 from public.get_community_feed(1, null, null, p_post_id))
  order by c.created_at
  limit 100;
$$;

create or replace function public.get_public_profile(p_user_id uuid)
returns table (
  id uuid, display_name text, avatar_path text, bio text, location text,
  followers_count bigint, following_count bigint, posts_count bigint
)
language sql stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name, p.avatar_path, p.bio, p.location,
    (select count(*) from public.follows f where f.following_id = p.id),
    (select count(*) from public.follows f where f.follower_id = p.id),
    (select count(*) from public.posts o
      where o.user_id = p.id and o.visibility = 'public' and o.hidden_at is null)
  from public.profiles p where p.id = p_user_id;
$$;

revoke all on function public.get_community_feed(integer, timestamptz, uuid, uuid),
  public.get_post_comments(uuid), public.get_public_profile(uuid) from public;
grant execute on function public.get_community_feed(integer, timestamptz, uuid, uuid),
  public.get_post_comments(uuid), public.get_public_profile(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Photos des membres
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('user-images', 'user-images', true, 10485760,
  array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = true, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "user_images_owner_insert" on storage.objects;
create policy "user_images_owner_insert" on storage.objects for insert to authenticated
with check (bucket_id = 'user-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "user_images_owner_select" on storage.objects;
create policy "user_images_owner_select" on storage.objects for select to authenticated
using (bucket_id = 'user-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "user_images_owner_delete" on storage.objects;
create policy "user_images_owner_delete" on storage.objects for delete to authenticated
using (bucket_id = 'user-images'
  and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- 5. Signalements et administration
-- ---------------------------------------------------------------------------

create table public.site_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users (id) on delete cascade,
  target_type text not null check (target_type in ('post', 'comment', 'image', 'profile')),
  target_id uuid not null,
  reason text not null check (reason in (
    'illegal', 'copyright', 'harassment', 'privacy', 'fake_photo', 'spam', 'other'
  )),
  details text check (char_length(details) <= 1000),
  status text not null default 'open' check (status in ('open', 'kept', 'removed')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users (id) on delete set null,
  unique (reporter_id, target_type, target_id)
);
create index content_reports_open_idx on public.content_reports (created_at) where status = 'open';

alter table public.site_admins enable row level security;
alter table public.content_reports enable row level security;
revoke all on public.site_admins, public.content_reports from public, anon, authenticated;
grant all on public.site_admins, public.content_reports to service_role;
grant select on public.site_admins, public.content_reports to authenticated;
grant insert (reporter_id, target_type, target_id, reason, details)
  on public.content_reports to authenticated;
create policy "own_admin_row" on public.site_admins for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "own_reports" on public.content_reports for select to authenticated
  using ((select auth.uid()) = reporter_id);
create policy "report_content" on public.content_reports for insert to authenticated
  with check ((select auth.uid()) = reporter_id);

-- Trois personnes différentes : le contenu est masqué en attendant une décision.
create or replace function private.hide_reported_content()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from public.content_reports r
      where r.reporter_id = new.reporter_id and r.created_at > now() - interval '1 day') > 30 then
    raise exception 'COMMUNITY_RATE_LIMIT';
  end if;
  if (select count(*) from public.content_reports r
      where r.target_type = new.target_type and r.target_id = new.target_id
        and r.status = 'open') < 3 then
    return null;
  end if;
  if new.target_type = 'post' then
    update public.posts set hidden_at = now() where id = new.target_id and hidden_at is null;
  elsif new.target_type = 'comment' then
    update public.comments set hidden_at = now() where id = new.target_id and hidden_at is null;
  elsif new.target_type = 'image' then
    update public.user_images set hidden_at = now() where id = new.target_id and hidden_at is null;
  end if;
  return null;
end;
$$;
create trigger hide_reported_content after insert on public.content_reports
  for each row execute function private.hide_reported_content();

-- ---------------------------------------------------------------------------
-- 6. Suppression de compte
-- ---------------------------------------------------------------------------

-- Ce qui bloquait la suppression : cellules gagnées et points. Les signalements
-- Cosmos restent, sans auteur, sans preuve et avec une position arrondie à 11 km.
create or replace function public.prepare_account_deletion(p_user_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  delete from public.xp_ledger x where x.user_id = p_user_id
    or x.upload_id in (select u.id from public.astro_uploads u where u.user_id = p_user_id);
  delete from public.sky_coverage_cells c where c.first_user_id = p_user_id
    or c.first_upload_id in (select u.id from public.astro_uploads u where u.user_id = p_user_id);
  update public.cosmos_observations o set
    latitude = round(o.latitude::numeric, 1)::double precision,
    longitude = round(o.longitude::numeric, 1)::double precision,
    altitude_m = null,
    image_url = null,
    description = 'Description retirée.'
  where o.user_id = p_user_id;
end;
$$;
revoke all on function public.prepare_account_deletion(uuid) from public, anon, authenticated;
grant execute on function public.prepare_account_deletion(uuid) to service_role;

commit;
