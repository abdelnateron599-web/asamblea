-- Run only against a disposable local Supabase project after applying the migration.
-- It creates synthetic rows inside a transaction and rolls them back at the end.
BEGIN;

DO $setup$
DECLARE
  v_assembly uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_question uuid := '11111111-1111-4111-8111-111111111111';
  v_yes uuid := '22222222-2222-4222-8222-222222222222';
  v_no uuid := '33333333-3333-4333-8333-333333333333';
BEGIN
  INSERT INTO public.assemblies(id, name, date, estado)
  VALUES (v_assembly, 'Synthetic integrity test', current_date, 'abierta');
  INSERT INTO public.survey_questions(id, assembly_id, enunciado, orden, estado)
  VALUES (v_question, v_assembly, 'Synthetic question', 1, 'activa');
  INSERT INTO public.survey_options(id, question_id, texto_opcion)
  VALUES (v_yes, v_question, 'Synthetic option A'), (v_no, v_question, 'Synthetic option B');
  INSERT INTO asamblea_private.voting_credentials(assembly_id, code_hash, code_format)
  VALUES
    (v_assembly, extensions.digest(convert_to('0042', 'UTF8'), 'sha256'), 'numeric4'),
    (v_assembly, extensions.digest(convert_to('0198', 'UTF8'), 'sha256'), 'numeric4');
END
$setup$;

SET LOCAL ROLE anon;
DO $api_checks$
DECLARE
  v_status text;
  v_request uuid := '44444444-4444-4444-8444-444444444444';
BEGIN
  IF public.get_voter_context('NOT-A-VALID-CODE')->>'status' <> 'invalid_code' THEN
    RAISE EXCEPTION 'Invalid credential was not rejected';
  END IF;
  IF public.get_voter_context('042')->>'status' <> 'invalid_code' THEN
    RAISE EXCEPTION 'Three-digit credential was not rejected';
  END IF;
  IF public.get_voter_context('SYNTHETICCODE12345678')->>'status' <> 'invalid_code' THEN
    RAISE EXCEPTION 'Legacy long credential was still accepted';
  END IF;
  IF public.get_voter_context('0042')->>'status' <> 'ready' THEN
    RAISE EXCEPTION 'Four-digit credential did not receive the open question';
  END IF;

  v_status := public.submit_secret_ballot(
    '0042', '11111111-1111-4111-8111-111111111111',
    '55555555-5555-4555-8555-555555555555', v_request
  )->>'status';
  IF v_status <> 'invalid_option' THEN RAISE EXCEPTION 'Invalid option was not rejected'; END IF;

  v_status := public.submit_secret_ballot(
    '0042', '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222', v_request
  )->>'status';
  IF v_status <> 'accepted' THEN RAISE EXCEPTION 'Valid vote was not accepted'; END IF;

  v_status := public.submit_secret_ballot(
    '0042', '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333', v_request
  )->>'status';
  IF v_status <> 'already_confirmed' THEN RAISE EXCEPTION 'Same request was not idempotent'; END IF;

  v_status := public.submit_secret_ballot(
    '0042', '11111111-1111-4111-8111-111111111111',
    '33333333-3333-4333-8333-333333333333',
    '66666666-6666-4666-8666-666666666666'
  )->>'status';
  IF v_status <> 'already_voted' THEN RAISE EXCEPTION 'A second request consumed the same right'; END IF;

  v_status := public.submit_secret_ballot(
    '0198', '11111111-1111-4111-8111-111111111111',
    '22222222-2222-4222-8222-222222222222',
    '77777777-7777-4777-8777-777777777777'
  )->>'status';
  IF v_status <> 'accepted' THEN RAISE EXCEPTION 'Four-digit credential was not accepted'; END IF;
  IF NOT public.verify_secret_ballot(
    '0198', '11111111-1111-4111-8111-111111111111',
    '77777777-7777-4777-8777-777777777777'
  ) THEN RAISE EXCEPTION 'Four-digit confirmation could not be verified'; END IF;

  BEGIN
    PERFORM 1 FROM public.votes LIMIT 1;
    RAISE EXCEPTION 'anon unexpectedly read public.votes';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM public.responses LIMIT 1;
    RAISE EXCEPTION 'anon unexpectedly read public.responses';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  BEGIN
    PERFORM 1 FROM asamblea_private.secret_ballots LIMIT 1;
    RAISE EXCEPTION 'anon unexpectedly read secret ballots';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$api_checks$;
RESET ROLE;

DO $reconciliation$
DECLARE v_rights bigint; v_ballots bigint;
BEGIN
  SELECT count(*) INTO v_rights FROM asamblea_private.voting_rights
  WHERE question_id = '11111111-1111-4111-8111-111111111111';
  SELECT count(*) INTO v_ballots FROM asamblea_private.secret_ballots
  WHERE question_id = '11111111-1111-4111-8111-111111111111';
  IF v_rights <> 2 OR v_ballots <> 2 OR v_rights <> v_ballots THEN
    RAISE EXCEPTION 'Reconciliation failed: rights %, ballots %', v_rights, v_ballots;
  END IF;
END
$reconciliation$;

ROLLBACK;
