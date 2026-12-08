-- =====================================================================
-- KrishiBondhu: Idempotent, non-destructive RLS & security hardening
-- Target: PostgreSQL 15+ (Supabase SQL Editor / CLI)
-- Preserves all existing tables, columns, rows, admin accounts, and RPCs.
-- =====================================================================

BEGIN;

-- ---------- 1. HARDEN SECURITY DEFINER FUNCTIONS (pin search_path = public, pg_temp) ----------

-- Signup trigger function: hardcode role = 'user' so any client-supplied
-- raw_user_meta_data->>'role' is always ignored.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO public.profiles (id, username, full_name, district, email, phone, auth_email, role)
  VALUES (
    NEW.id,
    lower(NEW.raw_user_meta_data->>'username'),
    coalesce(nullif(trim(NEW.raw_user_meta_data->>'full_name'), ''), 'Farmer'),
    nullif(trim(NEW.raw_user_meta_data->>'district'), ''),
    nullif(lower(NEW.raw_user_meta_data->>'contact_email'), ''),
    nullif(NEW.raw_user_meta_data->>'phone', ''),
    NEW.email,
    'user'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- Admin check helper (SECURITY DEFINER avoids infinite RLS recursion on public.profiles).
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

-- ---------- 2. DEFENSE-IN-DEPTH TRIGGER ON public.profiles ----------
-- Blocks changes to role, username, email, phone, auth_email, id, and created_at
-- by non-privileged roles (e.g. authenticated/anon), even if column grants are reset.
-- Only postgres / supabase_admin / service_role may alter these columns.
CREATE OR REPLACE FUNCTION public.protect_profile_immutable_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'supabase_admin', 'service_role')
     AND coalesce(auth.role(), '') <> 'service_role' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'permission denied: cannot modify role' USING ERRCODE = '42501';
    END IF;
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.username IS DISTINCT FROM OLD.username
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.phone IS DISTINCT FROM OLD.phone
       OR NEW.auth_email IS DISTINCT FROM OLD.auth_email
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'permission denied: cannot modify immutable profile columns' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_immutable_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_immutable_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_immutable_columns();

REVOKE ALL ON FUNCTION public.protect_profile_immutable_columns() FROM PUBLIC, anon, authenticated;

-- ---------- 3. HARDEN RLS & COLUMN GRANTS: public.profiles ----------
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "read own profile"   ON public.profiles;
DROP POLICY IF EXISTS "admin reads all"    ON public.profiles;
DROP POLICY IF EXISTS "update own profile" ON public.profiles;

CREATE POLICY "read own profile" ON public.profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

CREATE POLICY "admin reads all" ON public.profiles
  FOR SELECT TO authenticated
  USING (public.is_admin());

-- WITH CHECK prevents role escalation at the RLS layer in addition to the trigger and column grants.
CREATE POLICY "update own profile" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id AND (role = 'user' OR public.is_admin()));

REVOKE ALL ON public.profiles FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM authenticated;
GRANT SELECT ON public.profiles TO authenticated;
GRANT UPDATE (full_name, district) ON public.profiles TO authenticated;

-- ---------- 4. HARDEN RLS: public.news ----------
ALTER TABLE public.news ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "signed-in users read news" ON public.news;
DROP POLICY IF EXISTS "admin inserts news"        ON public.news;
DROP POLICY IF EXISTS "admin updates news"        ON public.news;
DROP POLICY IF EXISTS "admin deletes news"        ON public.news;

CREATE POLICY "signed-in users read news" ON public.news
  FOR SELECT TO authenticated
  USING (true);

CREATE POLICY "admin inserts news" ON public.news
  FOR INSERT TO authenticated
  WITH CHECK (public.is_admin());

CREATE POLICY "admin updates news" ON public.news
  FOR UPDATE TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "admin deletes news" ON public.news
  FOR DELETE TO authenticated
  USING (public.is_admin());

REVOKE ALL ON public.news FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.news TO authenticated;

-- ---------- 5. HARDEN STORAGE POLICIES: news-images ----------
INSERT INTO storage.buckets (id, name, public)
VALUES ('news-images', 'news-images', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "public reads news images"  ON storage.objects;
DROP POLICY IF EXISTS "admin uploads news images" ON storage.objects;
DROP POLICY IF EXISTS "admin updates news images" ON storage.objects;
DROP POLICY IF EXISTS "admin deletes news images" ON storage.objects;

CREATE POLICY "public reads news images" ON storage.objects
  FOR SELECT
  USING (bucket_id = 'news-images');

CREATE POLICY "admin uploads news images" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'news-images' AND public.is_admin());

CREATE POLICY "admin updates news images" ON storage.objects
  FOR UPDATE TO authenticated
  USING (bucket_id = 'news-images' AND public.is_admin())
  WITH CHECK (bucket_id = 'news-images' AND public.is_admin());

CREATE POLICY "admin deletes news images" ON storage.objects
  FOR DELETE TO authenticated
  USING (bucket_id = 'news-images' AND public.is_admin());

-- ---------- 6. HARDEN AUTH RPCs (minimal exposure + explicit EXECUTE grants) ----------
CREATE OR REPLACE FUNCTION public.check_signup(p_username text, p_email text, p_phone text)
RETURNS jsonb
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'username_taken', (
      nullif(trim(p_username), '') IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(trim(p_username)))
    ),
    'contact_taken', (
      (nullif(trim(p_phone), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE phone = trim(p_phone)))
      OR (nullif(trim(p_email), '') IS NOT NULL AND EXISTS (SELECT 1 FROM public.profiles WHERE lower(email) = lower(trim(p_email))))
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.get_login_email(p_identifier text)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT auth_email
  FROM public.profiles
  WHERE nullif(trim(p_identifier), '') IS NOT NULL
    AND (
      lower(username) = lower(trim(p_identifier))
      OR lower(email) = lower(trim(p_identifier))
      OR phone        = trim(p_identifier)
    )
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.check_signup(text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_login_email(text)          FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_signup(text, text, text) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_login_email(text)          TO anon, authenticated, service_role;

-- ---------- 7. MISSING INDEXES FOR QUERY PATHS ----------
CREATE INDEX IF NOT EXISTS profiles_created_at_desc_idx ON public.profiles (created_at DESC);
CREATE INDEX IF NOT EXISTS profiles_role_admin_idx      ON public.profiles (id) WHERE role = 'admin';
CREATE INDEX IF NOT EXISTS news_created_at_desc_idx     ON public.news (created_at DESC);
CREATE INDEX IF NOT EXISTS news_author_id_idx           ON public.news (author_id);

COMMIT;
