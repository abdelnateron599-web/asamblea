-- Switches accepted voting credentials to four digits. Existing credential rows are retained,
-- but legacy long codes are no longer accepted while this migration is active.
-- Four-digit codes are intentionally low entropy; see AUDITORIA_VOTACIONES.md.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('asamblea_private.voting_credentials') IS NULL
     OR to_regprocedure('public.get_voter_context(text)') IS NULL
     OR to_regprocedure('public.submit_secret_ballot(text,uuid,uuid,uuid)') IS NULL
     OR to_regprocedure('public.verify_secret_ballot(text,uuid,uuid)') IS NULL
     OR to_regprocedure('public.issue_voting_codes(uuid,integer)') IS NULL
     OR to_regprocedure('public.import_voting_codes(uuid,text[])') IS NULL THEN
    RAISE EXCEPTION 'FOUR_DIGIT_PREFLIGHT_FAILED: apply and verify voting migration 202612050001 first';
  END IF;
END
$preflight$;

ALTER TABLE asamblea_private.voting_credentials
  ADD COLUMN IF NOT EXISTS code_format text NOT NULL DEFAULT 'legacy';
UPDATE asamblea_private.voting_credentials SET code_format = 'legacy' WHERE code_format IS NULL;
ALTER TABLE asamblea_private.voting_credentials
  ALTER COLUMN code_format SET DEFAULT 'legacy',
  ALTER COLUMN code_format SET NOT NULL;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'asamblea_private'
      AND t.relname = 'voting_credentials'
      AND c.conname = 'voting_credentials_code_format_check'
  ) THEN
    ALTER TABLE asamblea_private.voting_credentials
      ADD CONSTRAINT voting_credentials_code_format_check
      CHECK (code_format IN ('legacy', 'numeric4'));
  END IF;
END
$constraint$;

CREATE OR REPLACE FUNCTION public.get_voter_context(p_access_code text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
DECLARE
  v_credential asamblea_private.voting_credentials%ROWTYPE;
  v_code text;
  v_code_format text;
  v_assembly_state text;
  v_question record;
  v_options jsonb;
  v_has_voted boolean := false;
BEGIN
  IF p_access_code IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;
  v_code := upper(btrim(p_access_code));
  IF v_code ~ '^[0-9]{4}$' THEN
    v_code_format := 'numeric4';
  ELSE
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  SELECT * INTO v_credential
  FROM asamblea_private.voting_credentials
  WHERE code_format = v_code_format
    AND code_hash = extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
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
  SELECT CASE
    WHEN p_access_code IS NULL THEN false
    WHEN upper(btrim(p_access_code)) ~ '^[0-9]{4}$' THEN EXISTS (
      SELECT 1
      FROM asamblea_private.voting_credentials c
      JOIN asamblea_private.voting_rights r ON r.credential_id = c.credential_id
      WHERE c.code_format = 'numeric4'
        AND c.code_hash = extensions.digest(convert_to(upper(btrim(p_access_code)), 'UTF8'), 'sha256')
        AND r.question_id = p_question_id
        AND r.request_hash = extensions.digest(pg_catalog.uuid_send(p_request_id), 'sha256')
    )
    ELSE false
  END;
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
  v_code text;
  v_code_format text;
  v_assembly_id uuid;
  v_assembly_state text;
  v_question_state text;
  v_request_hash bytea;
BEGIN
  IF p_access_code IS NULL OR p_question_id IS NULL OR p_option_id IS NULL OR p_request_id IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;
  v_code := upper(btrim(p_access_code));
  IF v_code ~ '^[0-9]{4}$' THEN
    v_code_format := 'numeric4';
  ELSE
    RETURN jsonb_build_object('status', 'invalid_code');
  END IF;

  v_request_hash := extensions.digest(pg_catalog.uuid_send(p_request_id), 'sha256');
  SELECT * INTO v_credential
  FROM asamblea_private.voting_credentials
  WHERE code_format = v_code_format
    AND code_hash = extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'invalid_code'); END IF;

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

  SELECT a.estado INTO v_assembly_state
  FROM public.assemblies a WHERE a.id = v_assembly_id FOR SHARE;
  IF NOT FOUND OR v_assembly_state = 'cerrada' THEN
    RETURN jsonb_build_object('status', 'voting_closed');
  END IF;

  PERFORM 1 FROM asamblea_private.voting_credentials c
  WHERE c.credential_id = v_credential.credential_id
    AND c.assembly_id = v_assembly_id
    AND c.code_format = v_code_format
    AND c.code_hash = extensions.digest(convert_to(v_code, 'UTF8'), 'sha256')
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
  v_bytes bytea;
  v_random bigint;
  v_used integer;
BEGIN
  PERFORM asamblea_private.require_admin();
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 1000 THEN RAISE EXCEPTION 'INVALID_QUANTITY'; END IF;

  -- The four-digit namespace is global because voters enter only a code, not an assembly ID.
  -- Serialize code issuance/import only; vote submissions do not take this advisory lock.
  PERFORM pg_catalog.pg_advisory_xact_lock(20261205, 4);
  PERFORM 1 FROM public.assemblies a WHERE a.id = p_assembly_id AND a.estado <> 'cerrada' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_CLOSED'; END IF;
  SELECT count(*)::integer INTO v_used
  FROM asamblea_private.voting_credentials WHERE code_format = 'numeric4';
  IF v_used + p_quantity > 10000 THEN RAISE EXCEPTION 'FOUR_DIGIT_CODE_SPACE_EXHAUSTED'; END IF;

  FOR i IN 1..p_quantity LOOP
    LOOP
      LOOP
        v_bytes := extensions.gen_random_bytes(4);
        v_random := pg_catalog.get_byte(v_bytes, 0)::bigint * 16777216
          + pg_catalog.get_byte(v_bytes, 1)::bigint * 65536
          + pg_catalog.get_byte(v_bytes, 2)::bigint * 256
          + pg_catalog.get_byte(v_bytes, 3)::bigint;
        EXIT WHEN v_random < 4294960000;
      END LOOP;
      v_code := pg_catalog.lpad((v_random % 10000)::text, 4, '0');
      v_hash := extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
      INSERT INTO asamblea_private.voting_credentials(assembly_id, code_hash, code_format)
      VALUES (p_assembly_id, v_hash, 'numeric4')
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
  v_code_format text;
  v_hash bytea;
  v_accepted text[] := ARRAY[]::text[];
  v_used integer;
BEGIN
  PERFORM asamblea_private.require_admin();
  IF p_codes IS NULL OR cardinality(p_codes) < 1 OR cardinality(p_codes) > 1000 THEN RAISE EXCEPTION 'INVALID_CODES'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(20261205, 4);
  PERFORM 1 FROM public.assemblies a WHERE a.id = p_assembly_id AND a.estado <> 'cerrada' FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_CLOSED'; END IF;
  SELECT count(*)::integer INTO v_used
  FROM asamblea_private.voting_credentials WHERE code_format = 'numeric4';

  FOREACH v_code IN ARRAY p_codes LOOP
    v_code := upper(btrim(v_code));
    IF v_code ~ '^[0-9]{4}$' THEN
      v_code_format := 'numeric4';
    ELSE
      RAISE EXCEPTION 'INVALID_CODE_FORMAT';
    END IF;
    v_hash := extensions.digest(convert_to(v_code, 'UTF8'), 'sha256');
    IF v_code_format = 'numeric4' AND v_used >= 10000
       AND NOT EXISTS (SELECT 1 FROM asamblea_private.voting_credentials c WHERE c.code_hash = v_hash) THEN
      RAISE EXCEPTION 'FOUR_DIGIT_CODE_SPACE_EXHAUSTED';
    END IF;
    INSERT INTO asamblea_private.voting_credentials(assembly_id, code_hash, code_format)
    VALUES (p_assembly_id, v_hash, v_code_format)
    ON CONFLICT (code_hash) DO NOTHING;
    IF FOUND THEN
      IF v_code_format = 'numeric4' THEN v_used := v_used + 1; END IF;
      v_accepted := array_append(v_accepted, v_code);
    END IF;
  END LOOP;
  RETURN v_accepted;
END;
$$;
REVOKE ALL ON FUNCTION public.import_voting_codes(uuid, text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.import_voting_codes(uuid, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.revoke_unused_voting_codes(p_assembly_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE v_deleted bigint;
BEGIN
  PERFORM asamblea_private.require_admin();
  PERFORM pg_catalog.pg_advisory_xact_lock(20261205, 4);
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

COMMIT;
