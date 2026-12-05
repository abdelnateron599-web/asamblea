-- Staged security migration for the existing AsambleaApp schema.
-- It is intentionally NOT applied by the app or build. Review and test in an isolated project first.
-- This migration replaces public access policies on the listed relations and disables legacy vote RPCs.
BEGIN;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE SCHEMA asamblea_private;
REVOKE ALL ON SCHEMA asamblea_private FROM PUBLIC, anon, authenticated;

DO $preflight$
DECLARE
  v_extension_schema text;
BEGIN
  SELECT n.nspname INTO v_extension_schema
  FROM pg_extension e
  JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pgcrypto';
  IF v_extension_schema IS DISTINCT FROM 'extensions' THEN
    RAISE EXCEPTION 'pgcrypto must be installed in schema extensions; inspect and move it manually before retrying';
  END IF;

  IF to_regclass('public.assemblies') IS NULL
     OR to_regclass('public.tokens') IS NULL
     OR to_regclass('public.survey_questions') IS NULL
     OR to_regclass('public.survey_options') IS NULL
     OR to_regclass('public.votes') IS NULL
     OR to_regclass('public.responses') IS NULL THEN
    RAISE EXCEPTION 'Expected existing AsambleaApp tables were not found; no migration changes were applied';
  END IF;

  IF to_regprocedure('public.app_is_admin()') IS NOT NULL
     OR to_regprocedure('public.get_voter_context(text)') IS NOT NULL
     OR to_regprocedure('public.verify_secret_ballot(text,uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.submit_secret_ballot(text,uuid,uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.issue_voting_codes(uuid,integer)') IS NOT NULL
     OR to_regprocedure('public.import_voting_codes(uuid,text[])') IS NOT NULL
     OR to_regprocedure('public.count_voting_credentials(uuid)') IS NOT NULL
     OR to_regprocedure('public.revoke_unused_voting_codes(uuid)') IS NOT NULL
     OR to_regprocedure('public.admin_save_question(uuid,uuid,text,text[])') IS NOT NULL
     OR to_regprocedure('public.admin_activate_question(uuid,uuid)') IS NOT NULL
     OR to_regprocedure('public.admin_close_question(uuid)') IS NOT NULL
     OR to_regprocedure('public.admin_close_assembly(uuid)') IS NOT NULL
     OR to_regprocedure('public.admin_delete_question_if_unused(uuid)') IS NOT NULL
     OR to_regprocedure('public.admin_delete_assembly_if_unused(uuid)') IS NOT NULL
     OR to_regprocedure('public.get_assembly_snapshot(uuid)') IS NOT NULL
     OR to_regprocedure('public.admin_set_live_results(uuid,boolean)') IS NOT NULL
     OR to_regprocedure('public.admin_get_assembly_results(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'A new RPC name already exists; inspect it before applying this migration';
  END IF;

  IF to_regclass('public.survey_options_question_option_uidx') IS NOT NULL
     OR to_regclass('public.survey_questions_assembly_state_created_idx') IS NOT NULL
     OR to_regclass('public.votes_question_option_idx') IS NOT NULL
     OR to_regclass('public.tokens_assembly_id_idx') IS NOT NULL
     OR to_regclass('public.responses_question_id_idx') IS NOT NULL THEN
    RAISE EXCEPTION 'An index name reserved by this migration already exists; inspect it before applying';
  END IF;

  IF EXISTS (
    SELECT q.assembly_id FROM public.survey_questions q
    WHERE q.estado = 'activa' GROUP BY q.assembly_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'More than one active question exists in an assembly; reconcile its state before migrating';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assemblies' AND column_name='id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assemblies' AND column_name='name' AND udt_name='text')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assemblies' AND column_name='date' AND udt_name='date')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assemblies' AND column_name='created_by' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='assemblies' AND column_name='estado')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tokens' AND column_name='id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tokens' AND column_name='assembly_id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='tokens' AND column_name='access_code')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_questions' AND column_name='id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_questions' AND column_name='assembly_id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_questions' AND column_name='estado')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_questions' AND column_name='created_at')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_questions' AND column_name='orden')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_questions' AND column_name='enunciado')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_options' AND column_name='id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_options' AND column_name='question_id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='survey_options' AND column_name='texto_opcion')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='votes' AND column_name='question_id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='votes' AND column_name='option_id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='responses' AND column_name='question_id' AND udt_name='uuid')
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='responses' AND column_name='token_id' AND udt_name='uuid') THEN
    RAISE EXCEPTION 'Existing column names or types differ from the frontend contract; inspect the schema and adapt this migration before use';
  END IF;
END
$preflight$;

-- The composite unique index must exist before secret_ballots declares its composite FK.
CREATE UNIQUE INDEX survey_options_question_option_uidx
  ON public.survey_options(question_id, id);

CREATE TABLE asamblea_private.app_admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE asamblea_private.voting_credentials (
  credential_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembly_id uuid NOT NULL REFERENCES public.assemblies(id) ON DELETE RESTRICT,
  code_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CONSTRAINT voting_credentials_hash_size CHECK (octet_length(code_hash) = 32)
);

CREATE TABLE asamblea_private.voting_rights (
  question_id uuid NOT NULL REFERENCES public.survey_questions(id) ON DELETE RESTRICT,
  credential_id uuid NOT NULL REFERENCES asamblea_private.voting_credentials(credential_id) ON DELETE RESTRICT,
  request_hash bytea NOT NULL UNIQUE,
  CONSTRAINT voting_rights_once_per_question UNIQUE (question_id, credential_id),
  CONSTRAINT voting_rights_request_hash_size CHECK (octet_length(request_hash) = 32)
);

CREATE TABLE asamblea_private.secret_ballots (
  ballot_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL,
  option_id uuid NOT NULL,
  CONSTRAINT secret_ballots_question_option_fk
    FOREIGN KEY (question_id, option_id)
    REFERENCES public.survey_options(question_id, id)
    ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE asamblea_private.assembly_voting_settings (
  assembly_id uuid PRIMARY KEY REFERENCES public.assemblies(id) ON DELETE RESTRICT,
  show_results_while_open boolean NOT NULL DEFAULT false
);

REVOKE ALL ON ALL TABLES IN SCHEMA asamblea_private FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA asamblea_private FROM PUBLIC, anon, authenticated;

CREATE TABLE asamblea_private.voting_policy_backup (
  migration_name text NOT NULL,
  restore_sql text NOT NULL,
  PRIMARY KEY (migration_name, restore_sql)
);

CREATE TABLE asamblea_private.voting_privilege_backup (
  migration_name text NOT NULL,
  relation_name text NOT NULL,
  grantee_name text NOT NULL,
  privilege_type text NOT NULL,
  is_grantable boolean NOT NULL,
  PRIMARY KEY (migration_name, relation_name, grantee_name, privilege_type)
);

INSERT INTO asamblea_private.voting_privilege_backup (migration_name, relation_name, grantee_name, privilege_type, is_grantable)
  SELECT '202612050001_voting_security', format('%I.%I', n.nspname, c.relname),
       CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END,
       acl.privilege_type, acl.is_grantable
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(c.relacl, pg_catalog.acldefault('r', c.relowner))) acl
WHERE n.nspname = 'public' AND c.relname IN ('assemblies', 'tokens', 'survey_questions', 'survey_options', 'votes', 'responses')
  AND acl.grantee <> c.relowner
ON CONFLICT DO NOTHING;

CREATE TABLE asamblea_private.voting_rls_backup (
  migration_name text NOT NULL,
  relation_name text NOT NULL,
  was_enabled boolean NOT NULL,
  was_forced boolean NOT NULL,
  PRIMARY KEY (migration_name, relation_name)
);

INSERT INTO asamblea_private.voting_rls_backup (migration_name, relation_name, was_enabled, was_forced)
SELECT '202612050001_voting_security', format('%I.%I', n.nspname, c.relname), c.relrowsecurity, c.relforcerowsecurity
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN ('assemblies', 'tokens', 'survey_questions', 'survey_options', 'votes', 'responses');

CREATE TABLE asamblea_private.voting_function_privilege_backup (
  migration_name text NOT NULL,
  function_name text NOT NULL,
  grantee_name text NOT NULL,
  is_grantable boolean NOT NULL,
  PRIMARY KEY (migration_name, function_name, grantee_name)
);

INSERT INTO asamblea_private.voting_function_privilege_backup (migration_name, function_name, grantee_name, is_grantable)
SELECT '202612050001_voting_security', format('%I.%I(%s)', n.nspname, p.proname, pg_catalog.pg_get_function_identity_arguments(p.oid)),
       CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE pg_catalog.pg_get_userbyid(acl.grantee) END,
       acl.is_grantable
FROM pg_catalog.pg_proc p
CROSS JOIN LATERAL pg_catalog.aclexplode(COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
WHERE p.oid IN (
  to_regprocedure('public.cast_anonymous_vote(uuid,uuid,uuid)'),
  to_regprocedure('public.check_if_voted(uuid,uuid)')
)
  AND acl.grantee <> p.proowner
ON CONFLICT DO NOTHING;

INSERT INTO asamblea_private.voting_policy_backup (migration_name, restore_sql)
SELECT '202612050001_voting_security',
       format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;',
         p.policyname, p.schemaname, p.tablename,
         CASE WHEN p.permissive = 'PERMISSIVE' THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END,
         p.cmd,
         role_list.roles,
         CASE WHEN p.qual IS NULL THEN '' ELSE ' USING (' || p.qual || ')' END,
         CASE WHEN p.with_check IS NULL THEN '' ELSE ' WITH CHECK (' || p.with_check || ')' END)
FROM pg_policies p
CROSS JOIN LATERAL (
  SELECT string_agg(CASE WHEN r.role_name = 'public' THEN 'PUBLIC' ELSE quote_ident(r.role_name) END, ', ' ORDER BY r.role_name) AS roles
  FROM unnest(p.roles) AS r(role_name)
) role_list
WHERE p.schemaname = 'public'
  AND p.tablename IN ('assemblies', 'tokens', 'survey_questions', 'survey_options', 'votes', 'responses')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.app_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, auth
AS $$
  SELECT EXISTS (
    SELECT 1 FROM asamblea_private.app_admins a WHERE a.user_id = auth.uid()
  );
$$;
REVOKE ALL ON FUNCTION public.app_is_admin() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.app_is_admin() TO authenticated;

CREATE OR REPLACE FUNCTION asamblea_private.require_admin()
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, auth
AS $$
BEGIN
  IF NOT public.app_is_admin() THEN
    RAISE EXCEPTION 'ADMIN_REQUIRED' USING ERRCODE = '42501';
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION asamblea_private.require_admin() FROM PUBLIC, anon, authenticated;

DO $policies$
DECLARE
  p record;
BEGIN
  FOR p IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('assemblies', 'tokens', 'survey_questions', 'survey_options', 'votes', 'responses')
  LOOP
    EXECUTE format('DROP POLICY %I ON %I.%I', p.policyname, p.schemaname, p.tablename);
  END LOOP;
END
$policies$;

ALTER TABLE public.assemblies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.responses ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.voting_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.voting_rights ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.secret_ballots ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.assembly_voting_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.app_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.voting_policy_backup ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.voting_privilege_backup ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.voting_rls_backup ENABLE ROW LEVEL SECURITY;
ALTER TABLE asamblea_private.voting_function_privilege_backup ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.assemblies, public.tokens, public.survey_questions,
  public.survey_options, public.votes, public.responses FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.assemblies, public.survey_questions, public.survey_options TO authenticated;
CREATE POLICY assemblies_admin_only ON public.assemblies FOR ALL TO authenticated
  USING (public.app_is_admin()) WITH CHECK (public.app_is_admin());
CREATE POLICY questions_admin_only ON public.survey_questions FOR ALL TO authenticated
  USING (public.app_is_admin()) WITH CHECK (public.app_is_admin());
CREATE POLICY options_admin_only ON public.survey_options FOR ALL TO authenticated
  USING (public.app_is_admin()) WITH CHECK (public.app_is_admin());
-- tokens, votes and responses intentionally have no direct client policies.

CREATE INDEX survey_questions_assembly_state_created_idx
  ON public.survey_questions(assembly_id, estado, created_at DESC);
CREATE INDEX votes_question_option_idx
  ON public.votes(question_id, option_id);
CREATE INDEX tokens_assembly_id_idx
  ON public.tokens(assembly_id);
CREATE INDEX responses_question_id_idx
  ON public.responses(question_id);
CREATE INDEX IF NOT EXISTS secret_ballots_question_option_idx
  ON asamblea_private.secret_ballots(question_id, option_id);
CREATE INDEX IF NOT EXISTS voting_credentials_assembly_idx
  ON asamblea_private.voting_credentials(assembly_id);

CREATE OR REPLACE FUNCTION public.get_voter_context(p_access_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
DECLARE
  v_credential asamblea_private.voting_credentials%ROWTYPE;
  v_assembly_state text;
  v_question record;
  v_options jsonb;
  v_has_voted boolean := false;
BEGIN
  IF p_access_code IS NULL OR length(btrim(p_access_code)) < 20 OR length(btrim(p_access_code)) > 32 THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;
  SELECT * INTO v_credential
  FROM asamblea_private.voting_credentials
  WHERE code_hash = extensions.digest(convert_to(upper(btrim(p_access_code)), 'UTF8'), 'sha256');
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid_code'); END IF;

  SELECT a.estado INTO v_assembly_state
  FROM public.assemblies a WHERE a.id = v_credential.assembly_id;
  IF NOT FOUND OR v_assembly_state = 'cerrada' THEN
    RETURN jsonb_build_object('status', 'assembly_closed');
  END IF;

  SELECT q.id, q.enunciado, q.estado, q.created_at
  INTO v_question
  FROM public.survey_questions q
  WHERE q.assembly_id = v_credential.assembly_id AND q.estado = 'activa'
  ORDER BY q.created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'waiting', 'assembly_id', v_credential.assembly_id, 'question', NULL, 'has_voted', false);
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'texto_opcion', o.texto_opcion) ORDER BY o.id), '[]'::jsonb)
  INTO v_options
  FROM public.survey_options o WHERE o.question_id = v_question.id;
  SELECT EXISTS (
    SELECT 1 FROM asamblea_private.voting_rights r
    WHERE r.question_id = v_question.id AND r.credential_id = v_credential.credential_id
  ) INTO v_has_voted;

  RETURN jsonb_build_object(
    'status', 'ready',
    'assembly_id', v_credential.assembly_id,
    'question', jsonb_build_object('id', v_question.id, 'enunciado', v_question.enunciado,
      'estado', v_question.estado, 'opciones', v_options),
    'has_voted', v_has_voted
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_voter_context(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_voter_context(text) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.verify_secret_ballot(
  p_access_code text, p_question_id uuid, p_request_id uuid
)
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM asamblea_private.voting_credentials c
    JOIN asamblea_private.voting_rights r ON r.credential_id = c.credential_id
    WHERE c.code_hash = extensions.digest(convert_to(upper(btrim(p_access_code)), 'UTF8'), 'sha256')
      AND r.question_id = p_question_id
      AND r.request_hash = extensions.digest(pg_catalog.uuid_send(p_request_id), 'sha256')
  );
$$;
REVOKE ALL ON FUNCTION public.verify_secret_ballot(text, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_secret_ballot(text, uuid, uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_secret_ballot(
  p_access_code text, p_question_id uuid, p_option_id uuid, p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
DECLARE
  v_credential asamblea_private.voting_credentials%ROWTYPE;
  v_assembly_id uuid;
  v_assembly_state text;
  v_question_state text;
  v_request_hash bytea;
BEGIN
  IF p_access_code IS NULL OR length(btrim(p_access_code)) < 20 OR length(btrim(p_access_code)) > 32
     OR p_question_id IS NULL OR p_option_id IS NULL OR p_request_id IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;
  v_request_hash := extensions.digest(pg_catalog.uuid_send(p_request_id), 'sha256');
  SELECT * INTO v_credential
  FROM asamblea_private.voting_credentials
  WHERE code_hash = extensions.digest(convert_to(upper(btrim(p_access_code)), 'UTF8'), 'sha256');
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid_code'); END IF;

  -- A replay after a lost response remains confirmed even if the administrator has since closed the round.
  IF EXISTS (SELECT 1 FROM asamblea_private.voting_rights r WHERE r.question_id = p_question_id
      AND r.credential_id = v_credential.credential_id AND r.request_hash = v_request_hash) THEN
    RETURN jsonb_build_object('status', 'already_confirmed');
  END IF;
  IF EXISTS (SELECT 1 FROM asamblea_private.voting_rights r WHERE r.question_id = p_question_id
      AND r.credential_id = v_credential.credential_id) THEN
    RETURN jsonb_build_object('status', 'already_voted');
  END IF;

  SELECT q.assembly_id INTO v_assembly_id
  FROM public.survey_questions q WHERE q.id = p_question_id;
  IF NOT FOUND OR v_assembly_id <> v_credential.assembly_id THEN
    RETURN jsonb_build_object('status', 'voting_closed');
  END IF;

  -- Shared row locks allow concurrent voters; close updates conflict with these locks and wait for in-flight votes.
  SELECT a.estado INTO v_assembly_state
  FROM public.assemblies a WHERE a.id = v_assembly_id FOR SHARE;
  IF NOT FOUND OR v_assembly_state = 'cerrada' THEN
    RETURN jsonb_build_object('status', 'voting_closed');
  END IF;
  -- Lock order is assembly, credential, question. This matches assembly deletion/closure and
  -- avoids a cycle with an administrator revoking an unused credential.
  PERFORM 1 FROM asamblea_private.voting_credentials c
  WHERE c.credential_id = v_credential.credential_id
    AND c.assembly_id = v_assembly_id
    AND c.code_hash = extensions.digest(convert_to(upper(btrim(p_access_code)), 'UTF8'), 'sha256')
  FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid_code'); END IF;
  SELECT q.estado INTO v_question_state
  FROM public.survey_questions q WHERE q.id = p_question_id AND q.assembly_id = v_assembly_id FOR SHARE;
  IF NOT FOUND OR v_question_state <> 'activa' THEN
    RETURN jsonb_build_object('status', 'voting_closed');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.survey_options o WHERE o.id = p_option_id AND o.question_id = p_question_id) THEN
    RETURN jsonb_build_object('status', 'invalid_option');
  END IF;

  BEGIN
    INSERT INTO asamblea_private.voting_rights(question_id, credential_id, request_hash)
    VALUES (p_question_id, v_credential.credential_id, v_request_hash);
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (SELECT 1 FROM asamblea_private.voting_rights r WHERE r.question_id = p_question_id
        AND r.credential_id = v_credential.credential_id AND r.request_hash = v_request_hash) THEN
      RETURN jsonb_build_object('status', 'already_confirmed');
    END IF;
    IF EXISTS (SELECT 1 FROM asamblea_private.voting_rights r WHERE r.question_id = p_question_id
        AND r.credential_id = v_credential.credential_id) THEN
      RETURN jsonb_build_object('status', 'already_voted');
    END IF;
    RETURN jsonb_build_object('status', 'request_conflict');
  END;

  -- The ballot row has no credential, request id or timestamp. This insert shares the transaction with right consumption.
  INSERT INTO asamblea_private.secret_ballots(question_id, option_id) VALUES (p_question_id, p_option_id);
  RETURN jsonb_build_object('status', 'accepted');
END;
$$;
REVOKE ALL ON FUNCTION public.submit_secret_ballot(text, uuid, uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.submit_secret_ballot(text, uuid, uuid, uuid) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.issue_voting_codes(p_assembly_id uuid, p_quantity integer)
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
DECLARE
  v_codes text[] := ARRAY[]::text[];
  v_code text;
  v_hash bytea;
BEGIN
  PERFORM asamblea_private.require_admin();
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 1000 THEN RAISE EXCEPTION 'INVALID_QUANTITY'; END IF;
  PERFORM 1 FROM public.assemblies a WHERE a.id = p_assembly_id AND a.estado <> 'cerrada' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSEMBLY_CLOSED';
  END IF;
  FOR i IN 1..p_quantity LOOP
    LOOP
      v_code := upper(encode(extensions.gen_random_bytes(10), 'hex'));
      v_hash := extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
      INSERT INTO asamblea_private.voting_credentials(assembly_id, code_hash)
      VALUES (p_assembly_id, v_hash)
      ON CONFLICT (code_hash) DO NOTHING;
      EXIT WHEN FOUND;
    END LOOP;
    v_codes := array_append(v_codes, v_code);
  END LOOP;
  RETURN v_codes;
END;
$$;
REVOKE ALL ON FUNCTION public.issue_voting_codes(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_voting_codes(uuid, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.import_voting_codes(p_assembly_id uuid, p_codes text[])
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
DECLARE
  v_code text;
  v_hash bytea;
  v_accepted text[] := ARRAY[]::text[];
BEGIN
  PERFORM asamblea_private.require_admin();
  IF p_codes IS NULL OR cardinality(p_codes) < 1 OR cardinality(p_codes) > 1000 THEN RAISE EXCEPTION 'INVALID_CODES'; END IF;
  PERFORM 1 FROM public.assemblies a WHERE a.id = p_assembly_id AND a.estado <> 'cerrada' FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ASSEMBLY_CLOSED';
  END IF;
  FOREACH v_code IN ARRAY p_codes LOOP
    v_code := upper(btrim(v_code));
    IF length(v_code) < 20 OR length(v_code) > 32 OR v_code !~ '^[A-Z0-9]+$' THEN RAISE EXCEPTION 'INVALID_CODE_FORMAT'; END IF;
    v_hash := extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
    INSERT INTO asamblea_private.voting_credentials(assembly_id, code_hash)
    VALUES (p_assembly_id, v_hash)
    ON CONFLICT (code_hash) DO NOTHING;
    IF FOUND THEN v_accepted := array_append(v_accepted, v_code); END IF;
  END LOOP;
  RETURN v_accepted;
END;
$$;
REVOKE ALL ON FUNCTION public.import_voting_codes(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.import_voting_codes(uuid, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.count_voting_credentials(p_assembly_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
  SELECT CASE WHEN public.app_is_admin() THEN count(*) ELSE NULL END
  FROM asamblea_private.voting_credentials WHERE assembly_id = p_assembly_id;
$$;
REVOKE ALL ON FUNCTION public.count_voting_credentials(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_voting_credentials(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_unused_voting_codes(p_assembly_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE v_deleted bigint;
BEGIN
  PERFORM asamblea_private.require_admin();
  -- Serialize revocation with vote submission; the second statement gets a fresh snapshot
  -- after these credential-row locks have been acquired.
  PERFORM 1 FROM asamblea_private.voting_credentials c
  WHERE c.assembly_id = p_assembly_id
  FOR UPDATE;
  DELETE FROM asamblea_private.voting_credentials c
  WHERE c.assembly_id = p_assembly_id
    AND NOT EXISTS (SELECT 1 FROM asamblea_private.voting_rights r WHERE r.credential_id = c.credential_id);
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted;
END;
$$;
REVOKE ALL ON FUNCTION public.revoke_unused_voting_codes(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.revoke_unused_voting_codes(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_save_question(
  p_assembly_id uuid, p_question_id uuid, p_enunciado text, p_options text[]
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE v_question_id uuid; v_order integer; v_option text; v_assembly_state text;
BEGIN
  PERFORM asamblea_private.require_admin();
  IF p_enunciado IS NULL OR length(btrim(p_enunciado)) = 0 OR length(p_enunciado) > 5000
     OR p_options IS NULL OR cardinality(p_options) < 2 OR cardinality(p_options) > 20 THEN
    RAISE EXCEPTION 'INVALID_QUESTION';
  END IF;
  SELECT a.estado INTO v_assembly_state FROM public.assemblies a WHERE a.id = p_assembly_id FOR UPDATE;
  IF NOT FOUND OR v_assembly_state = 'cerrada' THEN
    RAISE EXCEPTION 'ASSEMBLY_CLOSED';
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(p_options) AS option_rows(option_text)
    WHERE length(btrim(option_rows.option_text)) = 0 OR length(option_rows.option_text) > 500) THEN
    RAISE EXCEPTION 'INVALID_OPTION';
  END IF;

  IF p_question_id IS NULL THEN
    SELECT COALESCE(max(q.orden), 0) + 1 INTO v_order FROM public.survey_questions q WHERE q.assembly_id = p_assembly_id;
    INSERT INTO public.survey_questions(assembly_id, enunciado, orden, estado)
      VALUES (p_assembly_id, btrim(p_enunciado), v_order, 'creada')
      RETURNING id INTO v_question_id;
  ELSE
    SELECT q.id INTO v_question_id
    FROM public.survey_questions q
    WHERE q.id = p_question_id AND q.assembly_id = p_assembly_id AND q.estado = 'creada'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'QUESTION_NOT_EDITABLE'; END IF;
    IF EXISTS (SELECT 1 FROM public.votes v WHERE v.question_id = p_question_id)
       OR EXISTS (SELECT 1 FROM public.responses r WHERE r.question_id = p_question_id)
       OR EXISTS (SELECT 1 FROM asamblea_private.secret_ballots b WHERE b.question_id = p_question_id) THEN
      RAISE EXCEPTION 'QUESTION_HAS_VOTES';
    END IF;
    UPDATE public.survey_questions SET enunciado = btrim(p_enunciado) WHERE id = p_question_id;
    DELETE FROM public.survey_options WHERE question_id = p_question_id;
  END IF;

  FOREACH v_option IN ARRAY p_options LOOP
    INSERT INTO public.survey_options(question_id, texto_opcion) VALUES (v_question_id, btrim(v_option));
  END LOOP;
  RETURN v_question_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_save_question(uuid, uuid, text, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_save_question(uuid, uuid, text, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_activate_question(p_assembly_id uuid, p_question_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE v_assembly_state text;
BEGIN
  PERFORM asamblea_private.require_admin();
  SELECT a.estado INTO v_assembly_state FROM public.assemblies a WHERE a.id = p_assembly_id FOR UPDATE;
  IF NOT FOUND OR v_assembly_state = 'cerrada' THEN RAISE EXCEPTION 'ASSEMBLY_CLOSED'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.survey_questions q WHERE q.id = p_question_id AND q.assembly_id = p_assembly_id AND q.estado IN ('creada','activa')) THEN
    RAISE EXCEPTION 'QUESTION_NOT_ACTIVATABLE';
  END IF;
  UPDATE public.survey_questions SET estado = 'cerrada'
  WHERE assembly_id = p_assembly_id AND estado = 'activa' AND id <> p_question_id;
  UPDATE public.survey_questions SET estado = 'activa' WHERE id = p_question_id AND assembly_id = p_assembly_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_activate_question(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_activate_question(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_close_question(p_question_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
BEGIN
  PERFORM asamblea_private.require_admin();
  UPDATE public.survey_questions SET estado = 'cerrada' WHERE id = p_question_id AND estado = 'activa';
  IF NOT FOUND THEN RAISE EXCEPTION 'QUESTION_NOT_ACTIVE'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_close_question(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_close_question(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_close_assembly(p_assembly_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
BEGIN
  PERFORM asamblea_private.require_admin();
  PERFORM 1 FROM public.assemblies WHERE id = p_assembly_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_NOT_FOUND'; END IF;
  UPDATE public.survey_questions SET estado = 'cerrada'
    WHERE assembly_id = p_assembly_id AND estado = 'activa';
  UPDATE public.assemblies SET estado = 'cerrada' WHERE id = p_assembly_id AND estado <> 'cerrada';
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_NOT_OPEN'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_close_assembly(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_close_assembly(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_question_if_unused(p_question_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
BEGIN
  PERFORM asamblea_private.require_admin();
  PERFORM 1 FROM public.survey_questions q WHERE q.id = p_question_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'QUESTION_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.votes v WHERE v.question_id = p_question_id)
     OR EXISTS (SELECT 1 FROM public.responses r WHERE r.question_id = p_question_id)
     OR EXISTS (SELECT 1 FROM asamblea_private.secret_ballots b WHERE b.question_id = p_question_id)
     OR EXISTS (SELECT 1 FROM asamblea_private.voting_rights r WHERE r.question_id = p_question_id) THEN
    RAISE EXCEPTION 'QUESTION_HAS_VOTES';
  END IF;
  DELETE FROM public.survey_options WHERE question_id = p_question_id;
  DELETE FROM public.survey_questions WHERE id = p_question_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delete_question_if_unused(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_question_if_unused(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_delete_assembly_if_unused(p_assembly_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
BEGIN
  PERFORM asamblea_private.require_admin();
  PERFORM 1 FROM public.assemblies a WHERE a.id = p_assembly_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_NOT_FOUND'; END IF;
  IF EXISTS (SELECT 1 FROM public.votes v JOIN public.survey_questions q ON q.id = v.question_id WHERE q.assembly_id = p_assembly_id)
     OR EXISTS (SELECT 1 FROM public.responses r JOIN public.survey_questions q ON q.id = r.question_id WHERE q.assembly_id = p_assembly_id)
     OR EXISTS (SELECT 1 FROM asamblea_private.secret_ballots b JOIN public.survey_questions q ON q.id = b.question_id WHERE q.assembly_id = p_assembly_id)
     OR EXISTS (SELECT 1 FROM asamblea_private.voting_rights r JOIN public.survey_questions q ON q.id = r.question_id WHERE q.assembly_id = p_assembly_id) THEN
    RAISE EXCEPTION 'ASSEMBLY_HAS_VOTES';
  END IF;
  DELETE FROM public.survey_options o USING public.survey_questions q
    WHERE o.question_id = q.id AND q.assembly_id = p_assembly_id;
  DELETE FROM public.survey_questions WHERE assembly_id = p_assembly_id;
  DELETE FROM public.tokens WHERE assembly_id = p_assembly_id;
  DELETE FROM asamblea_private.voting_credentials WHERE assembly_id = p_assembly_id;
  DELETE FROM public.assemblies WHERE id = p_assembly_id;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_delete_assembly_if_unused(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_assembly_if_unused(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_assembly_snapshot(p_assembly_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE v_question record; v_total bigint; v_eligible bigint; v_options jsonb;
  v_results jsonb := '[]'::jsonb; v_show_results boolean := false;
BEGIN
  PERFORM asamblea_private.require_admin();
  SELECT COALESCE((SELECT s.show_results_while_open FROM asamblea_private.assembly_voting_settings s
    WHERE s.assembly_id = p_assembly_id), false) INTO v_show_results;
  SELECT q.id, q.enunciado, q.estado
  INTO v_question
  FROM public.survey_questions q
  WHERE q.assembly_id = p_assembly_id AND q.estado IN ('activa','cerrada')
  ORDER BY (q.estado = 'activa') DESC, q.created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN
    SELECT count(*) INTO v_eligible FROM asamblea_private.voting_credentials c WHERE c.assembly_id = p_assembly_id;
    RETURN jsonb_build_object('assembly_id', p_assembly_id, 'version', '0', 'question', NULL,
      'eligible_count', v_eligible, 'total_votes', 0, 'results', '[]'::jsonb,
      'show_results_while_open', v_show_results);
  END IF;

  SELECT (SELECT count(*) FROM asamblea_private.voting_rights r WHERE r.question_id = v_question.id)
    + (SELECT count(*) FROM public.votes v WHERE v.question_id = v_question.id)
    INTO v_total;
  SELECT count(*) INTO v_eligible FROM asamblea_private.voting_credentials c WHERE c.assembly_id = p_assembly_id;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', o.id, 'texto_opcion', o.texto_opcion) ORDER BY o.id), '[]'::jsonb)
    INTO v_options FROM public.survey_options o WHERE o.question_id = v_question.id;

  IF v_question.estado = 'cerrada' OR v_show_results THEN
    IF (SELECT count(*) FROM asamblea_private.voting_rights r WHERE r.question_id = v_question.id)
         <> (SELECT count(*) FROM asamblea_private.secret_ballots b WHERE b.question_id = v_question.id)
       OR v_total <> (
         (SELECT count(*) FROM asamblea_private.secret_ballots b
           JOIN public.survey_options o ON o.question_id = b.question_id AND o.id = b.option_id
           WHERE b.question_id = v_question.id)
         + (SELECT count(*) FROM public.votes v
           JOIN public.survey_options o ON o.question_id = v.question_id AND o.id = v.option_id
           WHERE v.question_id = v_question.id)
       ) THEN
      RAISE EXCEPTION 'RECONCILIATION_FAILED';
    END IF;
  END IF;

  IF v_question.estado = 'cerrada' OR v_show_results THEN
    WITH all_votes AS (
      SELECT b.option_id FROM asamblea_private.secret_ballots b WHERE b.question_id = v_question.id
      UNION ALL
      SELECT v.option_id FROM public.votes v WHERE v.question_id = v_question.id
    ), counts AS (
      SELECT option_id, count(*) AS vote_count FROM all_votes GROUP BY option_id
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('optionId', o.id, 'count', COALESCE(c.vote_count, 0)) ORDER BY o.id), '[]'::jsonb)
    INTO v_results
    FROM public.survey_options o
    LEFT JOIN counts c ON c.option_id = o.id
    WHERE o.question_id = v_question.id;
  END IF;

  RETURN jsonb_build_object(
    'assembly_id', p_assembly_id,
    'version', v_question.id::text || ':' || v_question.estado || ':' || v_total::text || ':' || v_show_results::text,
    'question', jsonb_build_object('id', v_question.id, 'enunciado', v_question.enunciado,
      'estado', v_question.estado, 'opciones', v_options),
    'eligible_count', v_eligible,
    'total_votes', v_total,
    'show_results_while_open', v_show_results,
    'results', v_results
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_assembly_snapshot(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_assembly_snapshot(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_set_live_results(p_assembly_id uuid, p_enabled boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE v_assembly_state text;
BEGIN
  PERFORM asamblea_private.require_admin();
  SELECT a.estado INTO v_assembly_state FROM public.assemblies a
  WHERE a.id = p_assembly_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_NOT_FOUND'; END IF;
  IF v_assembly_state = 'cerrada' AND p_enabled THEN RAISE EXCEPTION 'ASSEMBLY_CLOSED'; END IF;
  INSERT INTO asamblea_private.assembly_voting_settings(assembly_id, show_results_while_open)
  VALUES (p_assembly_id, COALESCE(p_enabled, false))
  ON CONFLICT (assembly_id) DO UPDATE
  SET show_results_while_open = EXCLUDED.show_results_while_open;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_set_live_results(uuid, boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_set_live_results(uuid, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_get_assembly_results(p_assembly_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE v_results jsonb;
BEGIN
  PERFORM asamblea_private.require_admin();
  IF EXISTS (
    SELECT 1 FROM public.survey_questions q
    WHERE q.assembly_id = p_assembly_id
      AND (
        (SELECT count(*) FROM asamblea_private.voting_rights r WHERE r.question_id = q.id)
          <> (SELECT count(*) FROM asamblea_private.secret_ballots b WHERE b.question_id = q.id)
        OR (SELECT count(*) FROM asamblea_private.voting_rights r WHERE r.question_id = q.id)
             + (SELECT count(*) FROM public.votes v WHERE v.question_id = q.id)
          <> (SELECT count(*) FROM asamblea_private.secret_ballots b
               JOIN public.survey_options o ON o.question_id = b.question_id AND o.id = b.option_id
               WHERE b.question_id = q.id)
             + (SELECT count(*) FROM public.votes v
               JOIN public.survey_options o ON o.question_id = v.question_id AND o.id = v.option_id
               WHERE v.question_id = q.id)
      )
  ) THEN
    RAISE EXCEPTION 'RECONCILIATION_FAILED';
  END IF;
  WITH question_totals AS (
    SELECT q.id AS question_id, q.orden, q.enunciado, q.estado,
      (SELECT count(*) FROM asamblea_private.secret_ballots b WHERE b.question_id = q.id)
      + (SELECT count(*) FROM public.votes v WHERE v.question_id = q.id) AS total_votes
    FROM public.survey_questions q WHERE q.assembly_id = p_assembly_id
  ), option_totals AS (
    SELECT o.question_id, o.id, o.texto_opcion,
      (SELECT count(*) FROM asamblea_private.secret_ballots b WHERE b.question_id = o.question_id AND b.option_id = o.id)
      + (SELECT count(*) FROM public.votes v WHERE v.question_id = o.question_id AND v.option_id = o.id) AS option_votes
    FROM public.survey_options o
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', q.question_id, 'orden', q.orden, 'enunciado', q.enunciado, 'estado', q.estado,
    'total_votes', q.total_votes,
    'options', CASE WHEN q.estado = 'cerrada' THEN COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', o.id, 'texto_opcion', o.texto_opcion, 'count', o.option_votes,
        'percentage', CASE WHEN q.total_votes = 0 THEN 0::numeric ELSE round((o.option_votes::numeric * 100) / q.total_votes, 1) END
      ) ORDER BY o.id)
      FROM option_totals o WHERE o.question_id = q.question_id
    ), '[]'::jsonb) ELSE '[]'::jsonb END
  ) ORDER BY q.orden), '[]'::jsonb)
  INTO v_results FROM question_totals q;
  RETURN v_results;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_get_assembly_results(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_get_assembly_results(uuid) TO authenticated;

DO $legacy_functions$
BEGIN
  IF to_regprocedure('public.cast_anonymous_vote(uuid,uuid,uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.cast_anonymous_vote(uuid,uuid,uuid) FROM PUBLIC, anon, authenticated;
  END IF;
  IF to_regprocedure('public.check_if_voted(uuid,uuid)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.check_if_voted(uuid,uuid) FROM PUBLIC, anon, authenticated;
  END IF;
END
$legacy_functions$;

COMMIT;
