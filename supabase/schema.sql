-- =====================================================================
-- KrishiBondhu: run this whole file once in Supabase -> SQL Editor
-- =====================================================================

-- ---------- 1. PROFILES ----------
create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  username    text not null,
  full_name   text not null,
  district    text,
  email       text,                 -- real email, only if the user signed up with an email
  phone       text,                 -- normalized BD mobile (01XXXXXXXXX), only if signed up with a phone
  auth_email  text not null,        -- the email Supabase Auth uses to sign this user in
  role        text not null default 'user' check (role in ('user', 'admin')),
  created_at  timestamptz not null default now(),
  constraint username_format check (username ~ '^[a-z][a-z0-9_]{2,19}$'),
  constraint phone_format    check (phone is null or phone ~ '^01[3-9][0-9]{8}$'),
  constraint contact_present check (email is not null or phone is not null)
);

create unique index if not exists profiles_username_key        on public.profiles (lower(username));
create unique index if not exists profiles_phone_key           on public.profiles (phone) where phone is not null;
create unique index if not exists profiles_email_key           on public.profiles (lower(email)) where email is not null;
create index        if not exists profiles_created_at_desc_idx on public.profiles (created_at desc);
create index        if not exists profiles_role_admin_idx      on public.profiles (id) where role = 'admin';

-- Create the profile automatically when a user signs up.
-- NOTE: role is hardcoded to 'user' and never read from user input.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.profiles (id, username, full_name, district, email, phone, auth_email, role)
  values (
    new.id,
    lower(new.raw_user_meta_data->>'username'),
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'Farmer'),
    nullif(trim(new.raw_user_meta_data->>'district'), ''),
    nullif(lower(new.raw_user_meta_data->>'contact_email'), ''),
    nullif(new.raw_user_meta_data->>'phone', ''),
    new.email,
    'user'
  );
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

revoke all on function public.handle_new_user() from public, anon, authenticated;

-- ---------- 2. ADMIN CHECK (runs on the server) ----------
create or replace function public.is_admin()
returns boolean language sql security definer stable set search_path = public, pg_temp as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

revoke all on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated, service_role;

-- Defense-in-depth: block client-side changes to role and immutable identity columns
-- even if column grants are ever reset.
create or replace function public.protect_profile_immutable_columns()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and coalesce(auth.role(), '') <> 'service_role' then
    if new.role is distinct from old.role then
      raise exception 'permission denied: cannot modify role' using errcode = '42501';
    end if;
    if new.id is distinct from old.id
       or new.username is distinct from old.username
       or new.email is distinct from old.email
       or new.phone is distinct from old.phone
       or new.auth_email is distinct from old.auth_email
       or new.created_at is distinct from old.created_at then
      raise exception 'permission denied: cannot modify immutable profile columns' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_protect_profile_immutable_columns on public.profiles;
create trigger trg_protect_profile_immutable_columns
  before update on public.profiles
  for each row execute function public.protect_profile_immutable_columns();

revoke all on function public.protect_profile_immutable_columns() from public, anon, authenticated;

-- ---------- 3. ROW LEVEL SECURITY: profiles ----------
alter table public.profiles enable row level security;

drop policy if exists "read own profile"   on public.profiles;
drop policy if exists "admin reads all"    on public.profiles;
drop policy if exists "update own profile" on public.profiles;

create policy "read own profile"   on public.profiles for select to authenticated using (auth.uid() = id);
create policy "admin reads all"    on public.profiles for select to authenticated using (public.is_admin());
create policy "update own profile" on public.profiles for update to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id and (role = 'user' or public.is_admin()));

-- Users may only change these two columns. role/username/email/phone can NOT be changed from the app.
revoke all on public.profiles from anon;
revoke insert, update, delete on public.profiles from authenticated;
grant  select on public.profiles to authenticated;
grant  update (full_name, district) on public.profiles to authenticated;

-- ---------- 4. NEWS ----------
create table if not exists public.news (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 3 and 150),
  body        text not null check (char_length(body)  between 3 and 5000),
  image_urls  text[] not null default '{}' check (cardinality(image_urls) <= 4),
  author_id   uuid references auth.users(id) default auth.uid(),
  created_at  timestamptz not null default now()
);

create index if not exists news_created_at_desc_idx on public.news (created_at desc);
create index if not exists news_author_id_idx       on public.news (author_id);

alter table public.news enable row level security;

drop policy if exists "signed-in users read news" on public.news;
drop policy if exists "admin inserts news"        on public.news;
drop policy if exists "admin updates news"        on public.news;
drop policy if exists "admin deletes news"        on public.news;

create policy "signed-in users read news" on public.news for select to authenticated using (true);
create policy "admin inserts news" on public.news for insert to authenticated with check (public.is_admin());
create policy "admin updates news" on public.news for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy "admin deletes news" on public.news for delete to authenticated using (public.is_admin());

revoke all on public.news from anon;
grant  select, insert, update, delete on public.news to authenticated;

-- ---------- 5. STORAGE for news photos (public read, admin-only write) ----------
insert into storage.buckets (id, name, public)
values ('news-images', 'news-images', true)
on conflict (id) do nothing;

drop policy if exists "public reads news images"  on storage.objects;
drop policy if exists "admin uploads news images" on storage.objects;
drop policy if exists "admin updates news images" on storage.objects;
drop policy if exists "admin deletes news images" on storage.objects;

create policy "public reads news images" on storage.objects for select
  using (bucket_id = 'news-images');
create policy "admin uploads news images" on storage.objects for insert to authenticated
  with check (bucket_id = 'news-images' and public.is_admin());
create policy "admin updates news images" on storage.objects for update to authenticated
  using (bucket_id = 'news-images' and public.is_admin())
  with check (bucket_id = 'news-images' and public.is_admin());
create policy "admin deletes news images" on storage.objects for delete to authenticated
  using (bucket_id = 'news-images' and public.is_admin());

-- ---------- 6. HELPER FUNCTIONS used by the sign-up / login screens ----------
-- Is the username / email / phone already used?
create or replace function public.check_signup(p_username text, p_email text, p_phone text)
returns jsonb language sql security definer stable set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'username_taken', (
      nullif(trim(p_username), '') is not null
      and exists (select 1 from public.profiles where lower(username) = lower(trim(p_username)))
    ),
    'contact_taken', (
      (nullif(trim(p_phone), '') is not null and exists (select 1 from public.profiles where phone = trim(p_phone)))
      or (nullif(trim(p_email), '') is not null and exists (select 1 from public.profiles where lower(email) = lower(trim(p_email))))
    )
  );
$$;

-- Login by username, email or phone: find the email Supabase Auth needs.
create or replace function public.get_login_email(p_identifier text)
returns text language sql security definer stable set search_path = public, pg_temp as $$
  select auth_email from public.profiles
  where nullif(trim(p_identifier), '') is not null
    and (
      lower(username) = lower(trim(p_identifier))
      or lower(email) = lower(trim(p_identifier))
      or phone        = trim(p_identifier)
    )
  limit 1;
$$;

revoke all on function public.check_signup(text, text, text) from public;
revoke all on function public.get_login_email(text)          from public;
grant execute on function public.check_signup(text, text, text) to anon, authenticated, service_role;
grant execute on function public.get_login_email(text)          to anon, authenticated, service_role;

-- ---------- 7. MAKE YOURSELF ADMIN (run AFTER you have signed up in the app) ----------
-- Replace 'your_username' and run this single line:
--   update public.profiles set role = 'admin' where username = 'your_username';
