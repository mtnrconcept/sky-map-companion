-- Couche sociale : confidentialité du fil, profils publics, compteurs justes et
-- non falsifiables, galerie alimentée uniquement par le serveur.
begin;

-- ---------------------------------------------------------------------------
-- Profils : lisibles par tous, sauf les préférences ; seuls le nom, la
-- présentation et le lieu sont modifiables, et par leur propriétaire.
-- ---------------------------------------------------------------------------
drop policy if exists "own profile" on public.profiles;
create policy "profiles_public_read" on public.profiles
  for select to anon, authenticated using (true);
create policy "profiles_update_own" on public.profiles
  for update to authenticated
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

revoke all on public.profiles from anon, authenticated;
grant select (
  id, display_name, bio, avatar_url, website, location,
  followers_count, following_count, posts_count, created_at
) on public.profiles to anon, authenticated;
grant update (display_name, bio, location) on public.profiles to authenticated;

alter table public.profiles
  add constraint profiles_text_lengths check (
    char_length(display_name) between 1 and 60
    and char_length(bio) <= 500
    and char_length(location) <= 80
  ) not valid;

-- Le nom affiché ne reprend plus le début de l'adresse e-mail.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    nullif(left(trim(coalesce(
      new.raw_user_meta_data ->> 'display_name',
      new.raw_user_meta_data ->> 'full_name'
    )), 60), '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;

update public.profiles p set display_name = null
from auth.users u
where u.id = p.id
  and p.display_name = split_part(u.email, '@', 1)
  and coalesce(u.raw_user_meta_data ->> 'display_name', u.raw_user_meta_data ->> 'full_name') is null;

-- ---------------------------------------------------------------------------
-- Publications : les compteurs ne sont plus modifiables par leur auteur.
-- ---------------------------------------------------------------------------
revoke all on public.posts from anon, authenticated;
grant select on public.posts to anon, authenticated;
grant insert (user_id, content, object_id, object_name, image_ids, visibility)
  on public.posts to authenticated;
grant update (content, object_id, object_name, image_ids, visibility)
  on public.posts to authenticated;
grant delete on public.posts to authenticated;
alter table public.posts
  add constraint posts_content_length check (char_length(trim(content)) between 1 and 2000) not valid;

-- Une règle par rôle : un visiteur n'a aucun accès à la table des abonnements.
drop policy if exists "anyone_view_public_posts" on public.posts;
create policy "visitors_view_public_posts" on public.posts
  for select to anon using (visibility = 'public');
create policy "members_view_allowed_posts" on public.posts
  for select to authenticated
  using (
    visibility = 'public'
    or (select auth.uid()) = user_id
    or (visibility = 'followers' and exists (
      select 1 from public.follows f
      where f.follower_id = (select auth.uid()) and f.following_id = posts.user_id
    ))
  );

-- Commentaires, « j'aime » et partages suivent la visibilité de la publication :
-- la sous-requête est elle-même soumise aux règles de public.posts.
revoke all on public.comments, public.likes, public.shares, public.follows from anon, authenticated;
grant select on public.comments to anon, authenticated;
grant insert (user_id, post_id, content, parent_comment_id) on public.comments to authenticated;
grant update (content) on public.comments to authenticated;
grant delete on public.comments to authenticated;
grant select, delete on public.likes, public.follows to authenticated;
grant insert (user_id, post_id) on public.likes to authenticated;
grant select on public.shares to authenticated;
grant insert (user_id, post_id) on public.shares to authenticated;
grant insert (follower_id, following_id) on public.follows to authenticated;

alter table public.comments
  add constraint comments_content_length check (char_length(trim(content)) between 1 and 1000) not valid;

drop policy if exists "anyone_view_comments" on public.comments;
create policy "comments_follow_post_visibility" on public.comments
  for select to anon, authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "users_insert_comments" on public.comments;
create policy "users_insert_comments" on public.comments
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.posts p where p.id = post_id)
  );

drop policy if exists "anyone_view_likes" on public.likes;
create policy "users_view_own_likes" on public.likes
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "users_insert_likes" on public.likes;
create policy "users_insert_likes" on public.likes
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.posts p where p.id = post_id)
  );

drop policy if exists "anyone_view_shares" on public.shares;
create policy "users_view_own_shares" on public.shares
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "users_insert_shares" on public.shares;
create policy "users_insert_shares" on public.shares
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.posts p where p.id = post_id)
  );

-- Un partage par personne et par publication.
delete from public.shares s using public.shares earlier
where earlier.post_id = s.post_id and earlier.user_id = s.user_id
  and (earlier.created_at, earlier.id) < (s.created_at, s.id);
create unique index if not exists shares_user_post_unique on public.shares (user_id, post_id);

drop policy if exists "anyone_view_follows" on public.follows;
create policy "users_view_own_follows" on public.follows
  for select to authenticated
  using ((select auth.uid()) in (follower_id, following_id));

-- ---------------------------------------------------------------------------
-- Compteurs : les déclencheurs modifient la ligne d'une autre personne, ce que
-- la RLS bloquait en silence. Ils s'exécutent donc avec les droits du propriétaire.
-- ---------------------------------------------------------------------------
create or replace function public.update_post_likes_count()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set likes_count = likes_count + 1 where id = new.post_id;
  else
    update public.posts set likes_count = greatest(likes_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end;
$$;

create or replace function public.update_post_comments_count()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set comments_count = comments_count + 1 where id = new.post_id;
  else
    update public.posts set comments_count = greatest(comments_count - 1, 0) where id = old.post_id;
  end if;
  return null;
end;
$$;

create or replace function public.update_post_shares_count()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.posts set shares_count = shares_count + 1 where id = new.post_id;
  return null;
end;
$$;

create or replace function public.update_follow_counts()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.profiles set following_count = following_count + 1 where id = new.follower_id;
    update public.profiles set followers_count = followers_count + 1 where id = new.following_id;
  else
    update public.profiles set following_count = greatest(following_count - 1, 0) where id = old.follower_id;
    update public.profiles set followers_count = greatest(followers_count - 1, 0) where id = old.following_id;
  end if;
  return null;
end;
$$;

create or replace function public.update_posts_count()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.profiles set posts_count = posts_count + 1 where id = new.user_id;
  else
    update public.profiles set posts_count = greatest(posts_count - 1, 0) where id = old.user_id;
  end if;
  return null;
end;
$$;

revoke execute on function
  public.update_post_likes_count(), public.update_post_comments_count(),
  public.update_post_shares_count(), public.update_follow_counts(), public.update_posts_count()
from public, anon, authenticated;

update public.posts p set
  likes_count = (select count(*) from public.likes l where l.post_id = p.id),
  comments_count = (select count(*) from public.comments c where c.post_id = p.id),
  shares_count = (select count(*) from public.shares s where s.post_id = p.id);
update public.profiles p set
  posts_count = (select count(*) from public.posts x where x.user_id = p.id),
  followers_count = (select count(*) from public.follows f where f.following_id = p.id),
  following_count = (select count(*) from public.follows f where f.follower_id = p.id);

-- ---------------------------------------------------------------------------
-- Fil : il s'exécutait avec tous les droits pour l'identifiant fourni par
-- l'appelant, et livrait donc les publications privées de n'importe qui.
-- La RLS décide désormais ; user_uuid est conservé pour compatibilité, ignoré.
-- ---------------------------------------------------------------------------
create or replace function public.get_user_feed(
  user_uuid uuid, limit_count integer default 20, offset_count integer default 0
)
returns table (
  post_id uuid, user_id uuid, display_name text, avatar_url text, content text,
  object_id text, object_name text, image_ids uuid[], likes_count integer,
  comments_count integer, shares_count integer, created_at timestamptz, user_liked boolean
)
language plpgsql stable security invoker set search_path = '' as $$
declare
  viewer uuid := auth.uid();
begin
  return query
  select
    p.id, p.user_id, prof.display_name, prof.avatar_url, p.content, p.object_id, p.object_name,
    p.image_ids, p.likes_count, p.comments_count, p.shares_count, p.created_at,
    viewer is not null and exists (
      select 1 from public.likes l where l.post_id = p.id and l.user_id = viewer
    )
  from public.posts p
  join public.profiles prof on prof.id = p.user_id
  order by p.created_at desc
  limit least(greatest(limit_count, 1), 100)
  offset greatest(offset_count, 0);
end;
$$;
-- Un visiteur anonyme n'a aucun droit sur les « j'aime » ; la RLS lui renvoie zéro ligne.
grant select on public.likes to anon;

-- ---------------------------------------------------------------------------
-- Galerie : l'analyse est faite et enregistrée par le serveur, jamais par le client.
-- ---------------------------------------------------------------------------
revoke insert, update on public.user_images from anon, authenticated;
drop policy if exists "users_insert_own_images" on public.user_images;
drop policy if exists "users_update_own_images" on public.user_images;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('user-images', 'user-images', true, 5242880, array['image/jpeg', 'image/webp'])
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Chacun peut retirer ses propres photos ; l'envoi reste réservé au serveur.
create policy "users_read_own_photo_files" on storage.objects
  for select to authenticated
  using (bucket_id = 'user-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "users_delete_own_photo_files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'user-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------
-- Contributions : l'identité des contributeurs, anonymes compris, était publique.
-- ---------------------------------------------------------------------------
drop policy if exists "anyone_view_contributions" on public.astro_contributions;
create policy "users_view_own_contributions" on public.astro_contributions
  for select to authenticated using ((select auth.uid()) = user_id);
revoke select on public.astro_contributions from anon;

revoke execute on function public.get_top_contributors(text, integer) from public, anon, authenticated;
revoke execute on function public.get_contribution_recommendations(uuid, integer) from public, anon, authenticated;
alter function public.get_top_contributors(text, integer) set search_path = public, pg_temp;
alter function public.get_contribution_recommendations(uuid, integer) set search_path = public, pg_temp;
alter function public.search_astro_objects(text, text, integer, integer) security invoker;
alter function public.search_astro_objects(text, text, integer, integer) set search_path = public, pg_temp;

commit;
