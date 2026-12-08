-- =====================================================================
-- KrishiBondhu: Rollback-safe RLS, trigger, and RPC verification script
-- Run in Supabase -> SQL Editor or psql.
-- Wrapped in BEGIN; ... ROLLBACK; so ZERO live rows are modified.
-- =====================================================================

BEGIN;

-- Store ephemeral test user IDs in transaction-local GUCs so separate DO blocks can reference them.
DO $$
DECLARE
  v_user_id  uuid := gen_random_uuid();
  v_admin_id uuid := gen_random_uuid();
  v_news_id  uuid;
  v_cnt      int;
  v_role     text;
  v_chk      jsonb;
  v_email    text;
  v_blocked  boolean;
BEGIN
  -- -------------------------------------------------------------------
  -- 1. Metadata & hardening assertions (RLS, triggers, search_path, indexes)
  -- -------------------------------------------------------------------
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'profiles' AND c.relrowsecurity = true
  ) THEN
    RAISE EXCEPTION 'FAIL: RLS is not enabled on public.profiles';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'news' AND c.relrowsecurity = true
  ) THEN
    RAISE EXCEPTION 'FAIL: RLS is not enabled on public.news';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'profiles'
      AND t.tgname = 'trg_protect_profile_immutable_columns'
      AND NOT t.tgisinternal
  ) THEN
    RAISE EXCEPTION 'FAIL: trg_protect_profile_immutable_columns missing on public.profiles';
  END IF;

  -- Verify all SECURITY DEFINER functions pin search_path = public, pg_temp
  FOR v_email IN
    SELECT p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN ('handle_new_user', 'is_admin', 'protect_profile_immutable_columns', 'check_signup', 'get_login_email')
      AND (
        NOT p.prosecdef
        OR p.proconfig IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM unnest(p.proconfig) cfg
          WHERE cfg LIKE 'search_path=%pg_temp%'
        )
      )
  LOOP
    RAISE EXCEPTION 'FAIL: function public.%() missing SECURITY DEFINER or pg_temp in search_path', v_email;
  END LOOP;

  -- Verify required indexes exist
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'news_created_at_desc_idx') THEN
    RAISE EXCEPTION 'FAIL: missing index news_created_at_desc_idx';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'news_author_id_idx') THEN
    RAISE EXCEPTION 'FAIL: missing index news_author_id_idx';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'profiles_created_at_desc_idx') THEN
    RAISE EXCEPTION 'FAIL: missing index profiles_created_at_desc_idx';
  END IF;

  -- -------------------------------------------------------------------
  -- 2. Signup trigger test: client-supplied role='admin' MUST be ignored
  -- -------------------------------------------------------------------
  INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role, created_at, updated_at)
  VALUES (
    v_user_id,
    'rls_test_user_' || replace(v_user_id::text, '-', '') || '@example.test',
    jsonb_build_object(
      'username', 'rls_user_' || substr(replace(v_user_id::text, '-', ''), 1, 8),
      'full_name', 'Test Farmer',
      'district', 'Dhaka',
      'contact_email', 'rls_user_' || substr(replace(v_user_id::text, '-', ''), 1, 8) || '@example.test',
      'role', 'admin'
    ),
    'authenticated',
    'authenticated',
    now(),
    now()
  );

  SELECT role INTO v_role FROM public.profiles WHERE id = v_user_id;
  IF v_role IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'FAIL: handle_new_user allowed client metadata role=%, expected user', v_role;
  END IF;

  -- Create ephemeral admin user and promote as postgres
  INSERT INTO auth.users (id, email, raw_user_meta_data, aud, role, created_at, updated_at)
  VALUES (
    v_admin_id,
    'rls_test_admin_' || replace(v_admin_id::text, '-', '') || '@example.test',
    jsonb_build_object(
      'username', 'rls_adm_' || substr(replace(v_admin_id::text, '-', ''), 1, 8),
      'full_name', 'Test Admin',
      'district', 'Rajshahi',
      'contact_email', 'rls_adm_' || substr(replace(v_admin_id::text, '-', ''), 1, 8) || '@example.test'
    ),
    'authenticated',
    'authenticated',
    now(),
    now()
  );

  UPDATE public.profiles SET role = 'admin' WHERE id = v_admin_id;
  SELECT role INTO v_role FROM public.profiles WHERE id = v_admin_id;
  IF v_role IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'FAIL: postgres could not promote admin test user';
  END IF;

  -- -------------------------------------------------------------------
  -- 3. ANON role tests
  -- -------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  EXECUTE 'SET LOCAL ROLE anon';

  v_blocked := false;
  BEGIN
    PERFORM 1 FROM public.profiles LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: anon was able to SELECT from public.profiles';
  END IF;

  v_blocked := false;
  BEGIN
    PERFORM 1 FROM public.news LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: anon was able to SELECT from public.news';
  END IF;

  -- Public RPCs must still work for AuthScreen.js
  v_chk := public.check_signup('rls_user_' || substr(replace(v_user_id::text, '-', ''), 1, 8), null, null);
  IF coalesce((v_chk->>'username_taken')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL: anon check_signup did not detect taken username';
  END IF;

  v_email := public.get_login_email('rls_user_' || substr(replace(v_user_id::text, '-', ''), 1, 8));
  IF v_email IS NULL THEN
    RAISE EXCEPTION 'FAIL: anon get_login_email returned NULL for valid username';
  END IF;

  -- Public read on storage.objects for news-images must succeed
  PERFORM count(*) FROM storage.objects WHERE bucket_id = 'news-images';

  EXECUTE 'RESET ROLE';

  -- -------------------------------------------------------------------
  -- 4. AUTHENTICATED normal user tests
  -- -------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_user_id::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_user_id::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Can read own profile, cannot read other user's profile
  SELECT count(*) INTO v_cnt FROM public.profiles WHERE id = v_user_id;
  IF v_cnt <> 1 THEN
    RAISE EXCEPTION 'FAIL: authenticated user could not read own profile';
  END IF;

  SELECT count(*) INTO v_cnt FROM public.profiles WHERE id = v_admin_id;
  IF v_cnt <> 0 THEN
    RAISE EXCEPTION 'FAIL: authenticated user was able to read another profile';
  END IF;

  -- Can update full_name and district (ProfileScreen.js)
  UPDATE public.profiles
  SET full_name = 'Updated Test Farmer', district = 'Bogura'
  WHERE id = v_user_id;

  -- Cannot escalate role to admin
  v_blocked := false;
  BEGIN
    UPDATE public.profiles SET role = 'admin' WHERE id = v_user_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated user was able to escalate role to admin';
  END IF;

  -- Cannot alter immutable username
  v_blocked := false;
  BEGIN
    UPDATE public.profiles SET username = 'hacked_user' WHERE id = v_user_id;
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: authenticated user was able to modify username';
  END IF;

  -- Can read news (NewsScreen.js), cannot insert news
  PERFORM count(*) FROM public.news;

  v_blocked := false;
  BEGIN
    INSERT INTO public.news (title, body) VALUES ('Unauthorized News', 'Should fail RLS');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: normal authenticated user was able to insert into public.news';
  END IF;

  -- Cannot upload to news-images storage bucket
  v_blocked := false;
  BEGIN
    INSERT INTO storage.objects (bucket_id, name) VALUES ('news-images', 'rls_test_forbidden.jpg');
  EXCEPTION WHEN insufficient_privilege THEN
    v_blocked := true;
  END;
  IF NOT v_blocked THEN
    RAISE EXCEPTION 'FAIL: normal authenticated user was able to insert into storage.objects (news-images)';
  END IF;

  EXECUTE 'RESET ROLE';

  -- -------------------------------------------------------------------
  -- 5. ADMIN authenticated user tests (AdminScreen.js)
  -- -------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  PERFORM set_config('request.jwt.claims', jsonb_build_object('sub', v_admin_id::text, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT count(*) INTO v_cnt FROM public.profiles;
  IF v_cnt < 2 THEN
    RAISE EXCEPTION 'FAIL: admin could not read all profiles (saw %)', v_cnt;
  END IF;

  INSERT INTO public.news (title, body, image_urls)
  VALUES ('Admin Test News', 'Admin insert verification body', ARRAY['https://example.test/a.jpg'])
  RETURNING id INTO v_news_id;

  UPDATE public.news SET title = 'Admin Test News Updated' WHERE id = v_news_id;
  DELETE FROM public.news WHERE id = v_news_id;

  EXECUTE 'RESET ROLE';

  RAISE NOTICE 'ALL RLS, TRIGGER, STORAGE, AND RPC ASSERTIONS PASSED';
END;
$$;

ROLLBACK;
