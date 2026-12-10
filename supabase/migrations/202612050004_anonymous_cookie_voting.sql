-- Anonymous cookie identities replace voter-entered access codes.
-- Existing credentials, rights, and ballots are deliberately retained.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('asamblea_private.voting_credentials') IS NULL
     OR to_regclass('asamblea_private.voting_rights') IS NULL
     OR to_regclass('asamblea_private.secret_ballots') IS NULL
     OR to_regclass('public.assemblies') IS NULL
     OR to_regclass('public.survey_questions') IS NULL
     OR to_regclass('public.survey_options') IS NULL THEN
    RAISE EXCEPTION 'ANONYMOUS_VOTING_PREFLIGHT_FAILED: apply the existing voting security migrations first';
  END IF;
END
$preflight$;

ALTER TABLE asamblea_private.voting_credentials
  DROP CONSTRAINT IF EXISTS voting_credentials_code_format_check;
ALTER TABLE asamblea_private.voting_credentials
  ADD CONSTRAINT voting_credentials_code_format_check
  CHECK (code_format IN ('legacy', 'numeric4', 'anonymous_cookie'));

-- Idempotency is scoped to one participant and one question. A caller must not
-- be able to reserve another participant's request UUID globally.
ALTER TABLE asamblea_private.voting_rights
  DROP CONSTRAINT IF EXISTS voting_rights_request_hash_key;
ALTER TABLE asamblea_private.voting_rights
  ADD CONSTRAINT voting_rights_request_idempotency_uidx
  UNIQUE (question_id, credential_id, request_hash);

CREATE TABLE asamblea_private.voter_api_rate_limits (
  credential_id uuid NOT NULL REFERENCES asamblea_private.voting_credentials(credential_id) ON DELETE CASCADE,
  endpoint text NOT NULL CHECK (endpoint IN ('context', 'vote')),
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL CHECK (request_count > 0),
  PRIMARY KEY (credential_id, endpoint)
);

ALTER TABLE asamblea_private.voter_api_rate_limits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE asamblea_private.voter_api_rate_limits FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION asamblea_private.consume_voter_rate_limit(
  p_credential_id uuid,
  p_endpoint text,
  p_limit integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE
  v_count integer;
  v_window timestamptz := date_trunc('minute', clock_timestamp());
BEGIN
  INSERT INTO asamblea_private.voter_api_rate_limits AS current_limit(credential_id, endpoint, window_started_at, request_count)
  VALUES (p_credential_id, p_endpoint, v_window, 1)
  ON CONFLICT (credential_id, endpoint) DO UPDATE
    SET window_started_at = EXCLUDED.window_started_at,
        request_count = CASE
          WHEN current_limit.window_started_at = EXCLUDED.window_started_at
            THEN LEAST(current_limit.request_count + 1, p_limit + 1)
          ELSE 1
        END
  RETURNING request_count INTO v_count;
  RETURN v_count <= p_limit;
END;
$$;
REVOKE ALL ON FUNCTION asamblea_private.consume_voter_rate_limit(uuid, text, integer) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_anonymous_voter_context(
  p_assembly_id uuid,
  p_participant_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
DECLARE
  v_assembly_state text;
  v_identity_hash bytea;
  v_credential_id uuid;
  v_question record;
  v_options jsonb;
  v_has_voted boolean := false;
BEGIN
  IF p_assembly_id IS NULL OR p_participant_id IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_request');
  END IF;

  SELECT a.estado INTO v_assembly_state
  FROM public.assemblies a
  WHERE a.id = p_assembly_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'assembly_not_found'); END IF;
  IF v_assembly_state = 'cerrada' THEN RETURN jsonb_build_object('status', 'assembly_closed'); END IF;

  -- The raw cookie UUID is not stored. The assembly-bound digest is separate from the ballot row.
  v_identity_hash := extensions.digest(
    pg_catalog.uuid_send(p_participant_id) || pg_catalog.uuid_send(p_assembly_id),
    'sha256'
  );
  INSERT INTO asamblea_private.voting_credentials(assembly_id, code_hash, code_format)
  VALUES (p_assembly_id, v_identity_hash, 'anonymous_cookie')
  ON CONFLICT (code_hash) DO NOTHING;
  SELECT c.credential_id INTO v_credential_id
  FROM asamblea_private.voting_credentials c
  WHERE c.assembly_id = p_assembly_id
    AND c.code_hash = v_identity_hash
    AND c.code_format = 'anonymous_cookie';
  IF NOT FOUND THEN RAISE EXCEPTION 'VOTER_SESSION_CONFLICT'; END IF;

  IF NOT asamblea_private.consume_voter_rate_limit(v_credential_id, 'context', 30) THEN
    RETURN jsonb_build_object('status', 'rate_limited', 'retry_after_seconds', 60);
  END IF;

  SELECT q.id, q.enunciado, q.estado
  INTO v_question
  FROM public.survey_questions q
  WHERE q.assembly_id = p_assembly_id AND q.estado = 'activa'
  ORDER BY q.created_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    SELECT q.id, q.enunciado, q.estado
    INTO v_question
    FROM public.survey_questions q
    WHERE q.assembly_id = p_assembly_id AND q.estado = 'cerrada'
    ORDER BY q.created_at DESC
    LIMIT 1;
  END IF;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'waiting', 'assembly_id', p_assembly_id,
      'question', NULL, 'has_voted', false
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(jsonb_build_object('id', o.id, 'texto_opcion', o.texto_opcion) ORDER BY o.id),
    '[]'::jsonb
  ) INTO v_options
  FROM public.survey_options o
  WHERE o.question_id = v_question.id;

  SELECT EXISTS (
    SELECT 1 FROM asamblea_private.voting_rights r
    WHERE r.question_id = v_question.id AND r.credential_id = v_credential_id
  ) INTO v_has_voted;

  RETURN jsonb_build_object(
    'status', CASE WHEN v_question.estado = 'activa' THEN 'ready' ELSE 'waiting' END,
    'assembly_id', p_assembly_id,
    'question', jsonb_build_object(
      'id', v_question.id,
      'enunciado', v_question.enunciado,
      'estado', v_question.estado,
      'opciones', v_options
    ),
    'has_voted', v_has_voted
  );
END;
$$;
REVOKE ALL ON FUNCTION public.get_anonymous_voter_context(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_anonymous_voter_context(uuid, uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.submit_anonymous_ballot(
  p_participant_id uuid,
  p_question_id uuid,
  p_option_id uuid,
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private, extensions
AS $$
DECLARE
  v_assembly_id uuid;
  v_assembly_state text;
  v_question_state text;
  v_identity_hash bytea;
  v_request_hash bytea;
  v_credential_id uuid;
BEGIN
  IF p_participant_id IS NULL OR p_question_id IS NULL OR p_option_id IS NULL OR p_request_id IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid_request');
  END IF;

  SELECT q.assembly_id INTO v_assembly_id
  FROM public.survey_questions q
  WHERE q.id = p_question_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'voting_closed'); END IF;

  v_identity_hash := extensions.digest(
    pg_catalog.uuid_send(p_participant_id) || pg_catalog.uuid_send(v_assembly_id),
    'sha256'
  );
  SELECT c.credential_id INTO v_credential_id
  FROM asamblea_private.voting_credentials c
  WHERE c.assembly_id = v_assembly_id
    AND c.code_hash = v_identity_hash
    AND c.code_format = 'anonymous_cookie';
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'session_required'); END IF;

  v_request_hash := extensions.digest(pg_catalog.uuid_send(p_request_id), 'sha256');
  -- Lock order: assembly, participant credential, question. All writes below share this RPC transaction.
  SELECT a.estado INTO v_assembly_state
  FROM public.assemblies a
  WHERE a.id = v_assembly_id
  FOR SHARE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'voting_closed'); END IF;

  PERFORM 1
  FROM asamblea_private.voting_credentials c
  WHERE c.credential_id = v_credential_id
    AND c.assembly_id = v_assembly_id
    AND c.code_hash = v_identity_hash
    AND c.code_format = 'anonymous_cookie'
  FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'session_required'); END IF;

  -- Serialize retries by identity before checking durable idempotency. This also
  -- prevents duplicate taps from consuming the request rate quota.
  IF EXISTS (
    SELECT 1 FROM asamblea_private.voting_rights r
    WHERE r.question_id = p_question_id
      AND r.credential_id = v_credential_id
      AND r.request_hash = v_request_hash
  ) THEN
    RETURN jsonb_build_object('status', 'already_confirmed');
  END IF;

  -- Recover an already committed vote even if the assembly or question has
  -- since closed; no new ballot can pass the state checks below.
  IF v_assembly_state = 'cerrada' THEN
    RETURN jsonb_build_object('status', 'voting_closed');
  END IF;

  -- Count fresh attempts, even if their option is invalid or the voter already voted.
  -- Exact retries above remain idempotent and do not consume the attempt budget.
  IF NOT asamblea_private.consume_voter_rate_limit(v_credential_id, 'vote', 20) THEN
    RETURN jsonb_build_object('status', 'rate_limited', 'retry_after_seconds', 60);
  END IF;

  IF EXISTS (
    SELECT 1 FROM asamblea_private.voting_rights r
    WHERE r.question_id = p_question_id AND r.credential_id = v_credential_id
  ) THEN
    RETURN jsonb_build_object('status', 'already_voted');
  END IF;

  SELECT q.estado INTO v_question_state
  FROM public.survey_questions q
  WHERE q.id = p_question_id AND q.assembly_id = v_assembly_id
  FOR SHARE;
  IF NOT FOUND OR v_question_state <> 'activa' THEN
    RETURN jsonb_build_object('status', 'voting_closed');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.survey_options o
    WHERE o.id = p_option_id AND o.question_id = p_question_id
  ) THEN
    RETURN jsonb_build_object('status', 'invalid_option');
  END IF;

  BEGIN
    INSERT INTO asamblea_private.voting_rights(question_id, credential_id, request_hash)
    VALUES (p_question_id, v_credential_id, v_request_hash);
  EXCEPTION WHEN unique_violation THEN
    IF EXISTS (
      SELECT 1 FROM asamblea_private.voting_rights r
      WHERE r.question_id = p_question_id
        AND r.credential_id = v_credential_id
        AND r.request_hash = v_request_hash
    ) THEN RETURN jsonb_build_object('status', 'already_confirmed'); END IF;
    IF EXISTS (
      SELECT 1 FROM asamblea_private.voting_rights r
      WHERE r.question_id = p_question_id AND r.credential_id = v_credential_id
    ) THEN
      RETURN jsonb_build_object('status', 'already_voted');
    END IF;
    RETURN jsonb_build_object('status', 'request_conflict');
  END;

  -- Neither the ballot nor its option is joined to the participant ledger or request hash.
  INSERT INTO asamblea_private.secret_ballots(question_id, option_id)
  VALUES (p_question_id, p_option_id);
  RETURN jsonb_build_object('status', 'accepted');
END;
$$;
REVOKE ALL ON FUNCTION public.submit_anonymous_ballot(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.submit_anonymous_ballot(uuid, uuid, uuid, uuid) TO service_role;

-- The display now reports anonymous session counts; old credential rows remain available for historical records.
CREATE OR REPLACE FUNCTION public.get_assembly_snapshot(p_assembly_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
DECLARE
  v_question record;
  v_total bigint;
  v_eligible bigint;
  v_options jsonb;
  v_results jsonb := '[]'::jsonb;
  v_show_results boolean := false;
  v_has_question boolean := false;
BEGIN
  PERFORM asamblea_private.require_admin();
  SELECT COALESCE((SELECT s.show_results_while_open
    FROM asamblea_private.assembly_voting_settings s
    WHERE s.assembly_id = p_assembly_id), false)
  INTO v_show_results;

  SELECT q.id, q.enunciado, q.estado
  INTO v_question
  FROM public.survey_questions q
  WHERE q.assembly_id = p_assembly_id AND q.estado IN ('activa', 'cerrada')
  ORDER BY (q.estado = 'activa') DESC, q.created_at DESC
  LIMIT 1;
  v_has_question := FOUND;

  SELECT count(*) INTO v_eligible
  FROM asamblea_private.voting_credentials c
  WHERE c.assembly_id = p_assembly_id
    AND c.code_format IN ('numeric4', 'anonymous_cookie');

  IF NOT v_has_question THEN
    RETURN jsonb_build_object(
      'assembly_id', p_assembly_id,
      'version', '0',
      'question', NULL,
      'eligible_count', v_eligible,
      'total_votes', 0,
      'results', '[]'::jsonb,
      'show_results_while_open', v_show_results
    );
  END IF;

  SELECT (SELECT count(*) FROM asamblea_private.voting_rights r WHERE r.question_id = v_question.id)
       + (SELECT count(*) FROM public.votes v WHERE v.question_id = v_question.id)
  INTO v_total;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', o.id, 'texto_opcion', o.texto_opcion) ORDER BY o.id
  ), '[]'::jsonb)
  INTO v_options
  FROM public.survey_options o
  WHERE o.question_id = v_question.id;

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
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object('optionId', o.id, 'count', COALESCE(c.vote_count, 0)) ORDER BY o.id
    ), '[]'::jsonb)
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

-- Keep legacy tables and functions for historical records/rollback, but stop client access and code issuance.
REVOKE ALL ON FUNCTION public.get_voter_context(text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.verify_secret_ballot(text, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.submit_secret_ballot(text, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.issue_voting_codes(uuid, integer) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.import_voting_codes(uuid, text[]) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.revoke_unused_voting_codes(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.count_voting_credentials(uuid) FROM PUBLIC, anon, authenticated, service_role;

COMMIT;
