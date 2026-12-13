BEGIN;

-- Keep the existing RPC name for compatibility with deployed clients. Deleting
-- an assembly now intentionally removes its entire voting history as well.
CREATE OR REPLACE FUNCTION public.admin_delete_assembly_if_unused(p_assembly_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
BEGIN
  PERFORM asamblea_private.require_admin();

  -- Serialize deletion against vote submissions, which take a share lock on
  -- the same assembly row before inserting ballots.
  PERFORM 1
  FROM public.assemblies a
  WHERE a.id = p_assembly_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_NOT_FOUND'; END IF;

  -- Remove dependent records in foreign-key order. The function runs in one
  -- transaction, so a failure leaves the assembly and all its records intact.
  DELETE FROM public.votes v
  USING public.survey_questions q
  WHERE v.question_id = q.id AND q.assembly_id = p_assembly_id;

  DELETE FROM public.responses r
  USING public.survey_questions q
  WHERE r.question_id = q.id AND q.assembly_id = p_assembly_id;

  DELETE FROM asamblea_private.secret_ballots b
  USING public.survey_questions q
  WHERE b.question_id = q.id AND q.assembly_id = p_assembly_id;

  DELETE FROM asamblea_private.voting_rights r
  USING public.survey_questions q
  WHERE r.question_id = q.id AND q.assembly_id = p_assembly_id;

  DELETE FROM public.survey_options o
  USING public.survey_questions q
  WHERE o.question_id = q.id AND q.assembly_id = p_assembly_id;

  DELETE FROM public.survey_questions
  WHERE assembly_id = p_assembly_id;

  DELETE FROM public.tokens
  WHERE assembly_id = p_assembly_id;

  DELETE FROM asamblea_private.assembly_voting_settings
  WHERE assembly_id = p_assembly_id;

  -- voter_api_rate_limits references credentials with ON DELETE CASCADE.
  DELETE FROM asamblea_private.voting_credentials
  WHERE assembly_id = p_assembly_id;

  DELETE FROM public.assemblies
  WHERE id = p_assembly_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_assembly_if_unused(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_assembly_if_unused(uuid) TO authenticated;

COMMIT;
