-- À lancer uniquement sur une base locale où toutes les migrations sont appliquées :
-- psql "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/database/social_security.test.sql
-- Tout est annulé à la fin.
begin;

create temporary table social_assertions (message text not null);
grant all on social_assertions to anon, authenticated;

create function pg_temp.check_that(condition boolean, message text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'Régression sociale : %', message; end if;
  insert into social_assertions values (message);
end;
$$;

create function pg_temp.become(user_id uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(user_id::text, ''), true);
  perform set_config('role', case when user_id is null then 'anon' else 'authenticated' end, true);
end;
$$;

create function pg_temp.denied(statement text)
returns boolean language plpgsql as $$
begin
  begin
    execute statement;
  exception when insufficient_privilege or check_violation or unique_violation then
    return true;
  end;
  return false;
end;
$$;

do $$
declare
  alice uuid := gen_random_uuid();
  bob uuid := gen_random_uuid();
  carol uuid := gen_random_uuid();
  public_post uuid;
  followers_post uuid;
  private_post uuid;
begin
  insert into auth.users(id, email, raw_user_meta_data) values
    (alice, 'alice.secret@example.test', '{}'),
    (bob, 'bob@example.test', '{"display_name":"Bob"}'),
    (carol, 'carol@example.test', '{}');

  perform pg_temp.become(alice);
  insert into public.posts(user_id, content, visibility) values (alice, 'publique', 'public') returning id into public_post;
  insert into public.posts(user_id, content, visibility) values (alice, 'abonnés', 'followers') returning id into followers_post;
  insert into public.posts(user_id, content, visibility) values (alice, 'privée', 'private') returning id into private_post;
  insert into public.comments(user_id, post_id, content) values (alice, private_post, 'note privée');
  perform pg_temp.check_that((select count(*) = 3 from public.get_user_feed(alice, 50, 0) f where f.user_id = alice), 'l''auteur voit ses trois publications');
  perform pg_temp.check_that(pg_temp.denied('update public.posts set likes_count = 9999'), 'compteur de publication non falsifiable');
  perform pg_temp.check_that(pg_temp.denied('update public.profiles set followers_count = 9999'), 'compteur de profil non falsifiable');
  perform pg_temp.check_that(pg_temp.denied(format('insert into public.posts(user_id, content) values (%L, %L)', bob, 'usurpée')), 'publier au nom d''un autre est refusé');
  perform pg_temp.check_that(pg_temp.denied(format('insert into public.posts(user_id, content) values (%L, %L)', alice, repeat('a', 2001))), 'publication trop longue refusée');
  perform pg_temp.check_that(pg_temp.denied(format('insert into public.user_images(user_id, object_id, object_name, image_url, storage_path, file_size, mime_type) values (%L, %L, %L, %L, %L, 1, %L)', alice, 'M31', 'M31', 'https://example.test/x', 'x', 'image/jpeg')), 'image non analysée refusée');
  update public.profiles set display_name = 'Alice', bio = 'Jumelles 10x50' where id = alice;
  update public.profiles set display_name = 'Piratée' where id = bob;

  perform pg_temp.become(null);
  perform pg_temp.check_that((select count(*) = 1 from public.get_user_feed(alice, 50, 0) f where f.user_id = alice), 'un anonyme ne lit que la publication publique, même en se disant Alice');
  perform pg_temp.check_that((select count(*) = 0 from public.comments), 'commentaire d''une publication privée invisible');
  perform pg_temp.check_that((select display_name = 'Alice' from public.profiles where id = alice), 'profil public lisible');
  perform pg_temp.check_that((select display_name = 'Bob' from public.profiles where id = bob), 'profil d''autrui non modifiable');
  perform pg_temp.check_that((select display_name is null from public.profiles where id = carol), 'l''adresse e-mail ne sert plus de nom affiché');
  perform pg_temp.check_that(pg_temp.denied('select mosaic_anonymous from public.profiles'), 'préférences privées');
  perform pg_temp.check_that(pg_temp.denied(format('insert into public.likes(user_id, post_id) values (%L, %L)', alice, public_post)), 'un anonyme ne peut pas aimer');

  perform pg_temp.become(bob);
  perform pg_temp.check_that((select count(*) = 1 from public.get_user_feed(bob, 50, 0) f where f.user_id = alice), 'publication réservée invisible sans abonnement');
  insert into public.follows(follower_id, following_id) values (bob, alice);
  perform pg_temp.check_that((select count(*) = 2 from public.get_user_feed(bob, 50, 0) f where f.user_id = alice), 'publication réservée visible après abonnement');
  perform pg_temp.check_that((select followers_count = 1 from public.profiles where id = alice), 'abonné compté');
  perform pg_temp.check_that((select following_count = 1 from public.profiles where id = bob), 'abonnement compté');
  insert into public.likes(user_id, post_id) values (bob, public_post);
  insert into public.comments(user_id, post_id, content) values (bob, public_post, 'Bravo');
  insert into public.shares(user_id, post_id) values (bob, public_post);
  perform pg_temp.check_that((select (likes_count, comments_count, shares_count) = (1, 1, 1) from public.posts where id = public_post), 'réactions d''autrui comptées');
  perform pg_temp.check_that((select user_liked from public.get_user_feed(bob, 50, 0) f where f.post_id = public_post), 'le fil indique mon « j''aime »');
  perform pg_temp.check_that(pg_temp.denied(format('insert into public.shares(user_id, post_id) values (%L, %L)', bob, public_post)), 'second partage refusé');
  perform pg_temp.check_that(pg_temp.denied(format('insert into public.comments(user_id, post_id, content) values (%L, %L, %L)', bob, private_post, 'intrus')), 'commenter une publication privée est refusé');
  perform pg_temp.check_that(pg_temp.denied(format('insert into public.likes(user_id, post_id) values (%L, %L)', alice, public_post)), 'aimer au nom d''un autre est refusé');
  delete from public.posts where id = public_post;
  perform pg_temp.check_that((select count(*) = 1 from public.posts where id = public_post), 'supprimer la publication d''un autre est sans effet');
  delete from public.likes where post_id = public_post;
  perform pg_temp.check_that((select likes_count = 0 from public.posts where id = public_post), 'retrait du « j''aime » décompté');

  perform pg_temp.become(carol);
  perform pg_temp.check_that((select count(*) = 0 from public.follows), 'abonnements des autres invisibles');
  perform pg_temp.check_that((select count(*) = 0 from public.astro_contributions where user_id <> carol), 'contributions des autres invisibles');
  perform pg_temp.check_that(pg_temp.denied('select * from public.get_top_contributors(''M31'', 10)'), 'classement nominatif réservé au serveur');

  -- Fichiers photo : chacun ne retire que les siens, l'envoi direct reste fermé.
  perform set_config('role', 'postgres', true);
  -- Supabase interdit sinon toute suppression en SQL ; seule la policy est testée ici.
  perform set_config('storage.allow_delete_query', 'true', true);
  insert into storage.objects(bucket_id, name) values ('user-images', alice || '/m31.webp'), ('user-images', bob || '/m42.webp');
  perform pg_temp.become(bob);
  delete from storage.objects where bucket_id = 'user-images' and name = alice || '/m31.webp';
  perform pg_temp.check_that(pg_temp.denied(format('insert into storage.objects(bucket_id, name) values (''user-images'', %L)', bob || '/directe.webp')), 'envoi direct dans le stockage refusé');
  delete from storage.objects where bucket_id = 'user-images' and name = bob || '/m42.webp';
  perform pg_temp.become(null);
  perform pg_temp.check_that(pg_temp.denied(format('insert into storage.objects(bucket_id, name) values (''user-images'', %L)', alice || '/anonyme.webp')), 'envoi anonyme dans le stockage refusé');
  perform set_config('role', 'postgres', true);
  perform pg_temp.check_that((select array_agg(name) = array[alice || '/m31.webp'] from storage.objects where bucket_id = 'user-images'), 'photo d''autrui conservée, la sienne supprimée');

  perform pg_temp.become(alice);
  delete from public.posts where id = public_post;
  perform pg_temp.check_that((select posts_count = 2 from public.profiles where id = alice), 'publication supprimée décomptée');
  perform set_config('role', 'postgres', true);
end;
$$;

select count(*) as passed_assertions from social_assertions;
rollback;
