BEGIN;

CREATE OR REPLACE FUNCTION public.admin_delete_assembly_if_unused(p_assembly_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, asamblea_private
AS $$
BEGIN
  PERFORM asamblea_private.require_admin();

  PERFORM 1
  FROM public.assemblies a
  WHERE a.id = p_assembly_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSEMBLY_NOT_FOUND'; END IF;

  IF EXISTS (
       SELECT 1 FROM public.votes v
       JOIN public.survey_questions q ON q.id = v.question_id
       WHERE q.assembly_id = p_assembly_id
     )
     OR EXISTS (
       SELECT 1 FROM public.responses r
       JOIN public.survey_questions q ON q.id = r.question_id
       WHERE q.assembly_id = p_assembly_id
     )
     OR EXISTS (
       SELECT 1 FROM asamblea_private.secret_ballots b
       JOIN public.survey_questions q ON q.id = b.question_id
       WHERE q.assembly_id = p_assembly_id
     )
     OR EXISTS (
       SELECT 1 FROM asamblea_private.voting_rights r
       JOIN public.survey_questions q ON q.id = r.question_id
       WHERE q.assembly_id = p_assembly_id
     ) THEN
    RAISE EXCEPTION 'ASSEMBLY_HAS_VOTES';
  END IF;

  DELETE FROM public.survey_options o
  USING public.survey_questions q
  WHERE o.question_id = q.id AND q.assembly_id = p_assembly_id;
  DELETE FROM public.survey_questions WHERE assembly_id = p_assembly_id;
  DELETE FROM public.tokens WHERE assembly_id = p_assembly_id;
  DELETE FROM asamblea_private.assembly_voting_settings WHERE assembly_id = p_assembly_id;
  DELETE FROM asamblea_private.voting_credentials WHERE assembly_id = p_assembly_id;
  DELETE FROM public.assemblies WHERE id = p_assembly_id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_assembly_if_unused(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_delete_assembly_if_unused(uuid) TO authenticated;

COMMIT;
