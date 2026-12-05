-- Rollback for 202612050001_voting_security.sql.
-- Run only in a reviewed maintenance window. This deliberately refuses rollback after
-- any replacement credentials or ballots exist; preserving them takes priority.
BEGIN;

DO $preflight$
BEGIN
  IF to_regclass('asamblea_private.voting_credentials') IS NULL
     OR to_regclass('asamblea_private.voting_rights') IS NULL
     OR to_regclass('asamblea_private.secret_ballots') IS NULL THEN
    RAISE EXCEPTION 'Replacement voting schema is missing; inspect manually';
  END IF;
  IF EXISTS (SELECT 1 FROM asamblea_private.voting_credentials)
     OR EXISTS (SELECT 1 FROM asamblea_private.voting_rights)
     OR EXISTS (SELECT 1 FROM asamblea_private.secret_ballots) THEN
    RAISE EXCEPTION 'Rollback stopped: replacement codes or ballots exist. Export and reconcile before deciding next steps.';
  END IF;
  IF to_regclass('asamblea_private.voting_policy_backup') IS NULL
     OR to_regclass('asamblea_private.voting_privilege_backup') IS NULL
     OR to_regclass('asamblea_private.voting_rls_backup') IS NULL
     OR to_regclass('asamblea_private.voting_function_privilege_backup') IS NULL THEN
    RAISE EXCEPTION 'Rollback snapshots are incomplete; inspect manually';
  END IF;
END
$preflight$;

DROP POLICY IF EXISTS assemblies_admin_only ON public.assemblies;
DROP POLICY IF EXISTS questions_admin_only ON public.survey_questions;
DROP POLICY IF EXISTS options_admin_only ON public.survey_options;

DO $restore_policies$
DECLARE r record;
BEGIN
  FOR r IN SELECT restore_sql FROM asamblea_private.voting_policy_backup
    WHERE migration_name = '202612050001_voting_security'
  LOOP
    EXECUTE r.restore_sql;
  END LOOP;
END
$restore_policies$;

DO $restore_privileges$
DECLARE r record; v_grantee text; v_option text;
BEGIN
  REVOKE ALL ON TABLE public.assemblies, public.tokens, public.survey_questions,
    public.survey_options, public.votes, public.responses FROM PUBLIC, anon, authenticated;
  FOR r IN SELECT * FROM asamblea_private.voting_privilege_backup
    WHERE migration_name = '202612050001_voting_security'
  LOOP
    v_grantee := CASE WHEN r.grantee_name = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(r.grantee_name) END;
    v_option := CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END;
    EXECUTE format('GRANT %s ON TABLE %s TO %s%s', r.privilege_type, r.relation_name, v_grantee, v_option);
  END LOOP;

  FOR r IN SELECT * FROM asamblea_private.voting_function_privilege_backup
    WHERE migration_name = '202612050001_voting_security'
  LOOP
    v_grantee := CASE WHEN r.grantee_name = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(r.grantee_name) END;
    v_option := CASE WHEN r.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END;
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %s%s', r.function_name, v_grantee, v_option);
  END LOOP;
END
$restore_privileges$;

DO $restore_rls$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM asamblea_private.voting_rls_backup
    WHERE migration_name = '202612050001_voting_security'
  LOOP
    IF r.was_enabled THEN
      EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', r.relation_name);
    ELSE
      EXECUTE format('ALTER TABLE %s DISABLE ROW LEVEL SECURITY', r.relation_name);
    END IF;
    IF r.was_forced THEN
      EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', r.relation_name);
    ELSE
      EXECUTE format('ALTER TABLE %s NO FORCE ROW LEVEL SECURITY', r.relation_name);
    END IF;
  END LOOP;
END
$restore_rls$;

REVOKE ALL ON FUNCTION public.app_is_admin() FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.app_is_admin();
DROP FUNCTION public.get_voter_context(text);
DROP FUNCTION public.verify_secret_ballot(text, uuid, uuid);
DROP FUNCTION public.submit_secret_ballot(text, uuid, uuid, uuid);
DROP FUNCTION public.issue_voting_codes(uuid, integer);
DROP FUNCTION public.import_voting_codes(uuid, text[]);
DROP FUNCTION public.count_voting_credentials(uuid);
DROP FUNCTION public.revoke_unused_voting_codes(uuid);
DROP FUNCTION public.admin_save_question(uuid, uuid, text, text[]);
DROP FUNCTION public.admin_activate_question(uuid, uuid);
DROP FUNCTION public.admin_close_question(uuid);
DROP FUNCTION public.admin_close_assembly(uuid);
DROP FUNCTION public.admin_delete_question_if_unused(uuid);
DROP FUNCTION public.admin_delete_assembly_if_unused(uuid);
DROP FUNCTION public.get_assembly_snapshot(uuid);
DROP FUNCTION public.admin_set_live_results(uuid, boolean);
DROP FUNCTION public.admin_get_assembly_results(uuid);
DROP FUNCTION asamblea_private.require_admin();

DROP INDEX IF EXISTS public.survey_options_question_option_uidx;
DROP INDEX IF EXISTS public.survey_questions_assembly_state_created_idx;
DROP INDEX IF EXISTS public.votes_question_option_idx;
DROP INDEX IF EXISTS public.tokens_assembly_id_idx;
DROP INDEX IF EXISTS public.responses_question_id_idx;

DROP TABLE asamblea_private.secret_ballots;
DROP TABLE asamblea_private.voting_rights;
DROP TABLE asamblea_private.voting_credentials;
DROP TABLE asamblea_private.assembly_voting_settings;
DROP TABLE asamblea_private.app_admins;
DROP TABLE asamblea_private.voting_policy_backup;
DROP TABLE asamblea_private.voting_privilege_backup;
DROP TABLE asamblea_private.voting_rls_backup;
DROP TABLE asamblea_private.voting_function_privilege_backup;
DROP SCHEMA asamblea_private;

COMMIT;
