-- Count only credentials accepted by migration 002 in the projection and admin totals.
-- This leaves old credential rows untouched while excluding them from active eligibility.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('asamblea_private.voting_credentials') IS NULL
     OR NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'asamblea_private'
         AND table_name = 'voting_credentials'
         AND column_name = 'code_format'
     )
     OR to_regprocedure('public.get_assembly_snapshot(uuid)') IS NULL
     OR to_regprocedure('public.count_voting_credentials(uuid)') IS NULL THEN
    RAISE EXCEPTION 'ACTIVE_CODE_COUNT_PREFLIGHT_FAILED: apply migration 202612050002 first';
  END IF;
END
$preflight$;

CREATE INDEX IF NOT EXISTS voting_credentials_assembly_format_idx
  ON asamblea_private.voting_credentials(assembly_id, code_format);

CREATE OR REPLACE FUNCTION public.count_voting_credentials(p_assembly_id uuid)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
  SELECT CASE WHEN public.app_is_admin() THEN count(*) ELSE NULL END
  FROM asamblea_private.voting_credentials
  WHERE assembly_id = p_assembly_id AND code_format = 'numeric4';
$$;
REVOKE ALL ON FUNCTION public.count_voting_credentials(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_voting_credentials(uuid) TO authenticated;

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

  IF NOT FOUND THEN
    SELECT count(*) INTO v_eligible
    FROM asamblea_private.voting_credentials c
    WHERE c.assembly_id = p_assembly_id AND c.code_format = 'numeric4';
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

  SELECT count(*) INTO v_eligible
  FROM asamblea_private.voting_credentials c
  WHERE c.assembly_id = p_assembly_id AND c.code_format = 'numeric4';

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

COMMIT;
