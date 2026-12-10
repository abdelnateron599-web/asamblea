-- Run only against a disposable local Supabase project after migrations 001-004.
-- Synthetic rows are inserted in a transaction and rolled back at the end.
-- This checks RPC rules sequentially; concurrent races are exercised by k6.
BEGIN;

DO $setup$
DECLARE
  v_assembly uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_question_one uuid := '11111111-1111-4111-8111-111111111111';
  v_yes uuid := '22222222-2222-4222-8222-222222222222';
  v_no uuid := '33333333-3333-4333-8333-333333333333';
  v_participant_one uuid := '44444444-4444-4444-8444-444444444444';
  v_participant_two uuid := '55555555-5555-4555-8555-555555555555';
BEGIN
  INSERT INTO public.assemblies(id, name, date, estado)
  VALUES (v_assembly, 'Synthetic anonymous integrity test', current_date, 'abierta');
  INSERT INTO public.survey_questions(id, assembly_id, enunciado, orden, estado)
  VALUES (v_question_one, v_assembly, 'Synthetic question one', 1, 'activa');
  INSERT INTO public.survey_options(id, question_id, texto_opcion)
  VALUES (v_yes, v_question_one, 'Synthetic option A'), (v_no, v_question_one, 'Synthetic option B');
  INSERT INTO asamblea_private.voting_credentials(assembly_id, code_hash, code_format)
  VALUES
    (v_assembly, extensions.digest(pg_catalog.uuid_send(v_participant_one) || pg_catalog.uuid_send(v_assembly), 'sha256'), 'anonymous_cookie'),
    (v_assembly, extensions.digest(pg_catalog.uuid_send(v_participant_two) || pg_catalog.uuid_send(v_assembly), 'sha256'), 'anonymous_cookie');
END
$setup$;

SET LOCAL ROLE service_role;
DO $api_checks$
DECLARE
  v_assembly uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  v_question_one uuid := '11111111-1111-4111-8111-111111111111';
  v_question_two uuid := '66666666-6666-4666-8666-666666666666';
  v_yes uuid := '22222222-2222-4222-8222-222222222222';
  v_no uuid := '33333333-3333-4333-8333-333333333333';
  v_participant_one uuid := '44444444-4444-4444-8444-444444444444';
  v_participant_two uuid := '55555555-5555-4555-8555-555555555555';
  v_request uuid := '77777777-7777-4777-8777-777777777777';
  v_status text;
  v_index integer;
BEGIN
  IF public.get_anonymous_voter_context(v_assembly, NULL)->>'status' <> 'invalid_request' THEN
    RAISE EXCEPTION 'Missing session was not rejected';
  END IF;
  IF public.get_anonymous_voter_context(v_assembly, v_participant_one)->>'status' <> 'ready' THEN
    RAISE EXCEPTION 'Cookie identity did not receive the active question';
  END IF;

  v_status := public.submit_anonymous_ballot(
    v_participant_one, v_question_one, '88888888-8888-4888-8888-888888888888', v_request
  )->>'status';
  IF v_status <> 'invalid_option' THEN RAISE EXCEPTION 'Invalid option was not rejected'; END IF;

  v_status := public.submit_anonymous_ballot(v_participant_one, v_question_one, v_yes, v_request)->>'status';
  IF v_status <> 'accepted' THEN RAISE EXCEPTION 'Valid vote was not accepted'; END IF;
  v_status := public.submit_anonymous_ballot(v_participant_one, v_question_one, v_no, v_request)->>'status';
  IF v_status <> 'already_confirmed' THEN RAISE EXCEPTION 'Same request was not idempotent'; END IF;
  v_status := public.submit_anonymous_ballot(
    v_participant_one, v_question_one, v_no, '99999999-9999-4999-8999-999999999999'
  )->>'status';
  IF v_status <> 'already_voted' THEN RAISE EXCEPTION 'Second request consumed the same question right'; END IF;

  UPDATE public.survey_questions SET estado = 'cerrada' WHERE id = v_question_one;
  v_status := public.submit_anonymous_ballot(v_participant_one, v_question_one, v_no, v_request)->>'status';
  IF v_status <> 'already_confirmed' THEN RAISE EXCEPTION 'Committed vote was not recovered after question closure'; END IF;
  INSERT INTO public.survey_questions(id, assembly_id, enunciado, orden, estado)
  VALUES (v_question_two, v_assembly, 'Synthetic question two', 2, 'activa');
  INSERT INTO public.survey_options(question_id, texto_opcion)
  VALUES (v_question_two, 'Synthetic option A'), (v_question_two, 'Synthetic option B');
  IF public.get_anonymous_voter_context(v_assembly, v_participant_one)->>'has_voted' <> 'false' THEN
    RAISE EXCEPTION 'Identity could not participate in the next question';
  END IF;
  v_status := public.submit_anonymous_ballot(
    v_participant_one, v_question_two,
    (SELECT id FROM public.survey_options WHERE question_id = v_question_two ORDER BY id LIMIT 1),
    'aaaaaaaa-0000-4000-8000-000000000001'
  )->>'status';
  IF v_status <> 'accepted' THEN RAISE EXCEPTION 'Identity could not cast a vote in the next round'; END IF;

  FOR v_index IN 1..31 LOOP
    v_status := public.get_anonymous_voter_context(v_assembly, v_participant_two)->>'status';
  END LOOP;
  IF v_status <> 'rate_limited' THEN RAISE EXCEPTION 'Context request limit did not activate on request 31'; END IF;

  FOR v_index IN 1..20 LOOP
    v_status := public.submit_anonymous_ballot(
      v_participant_two, v_question_two, '88888888-8888-4888-8888-888888888888', gen_random_uuid()
    )->>'status';
    IF v_status <> 'invalid_option' THEN RAISE EXCEPTION 'Vote attempt % unexpectedly returned %', v_index, v_status; END IF;
  END LOOP;
  v_status := public.submit_anonymous_ballot(
    v_participant_two, v_question_two, '88888888-8888-4888-8888-888888888888', gen_random_uuid()
  )->>'status';
  IF v_status <> 'rate_limited' THEN RAISE EXCEPTION 'Vote attempt limit did not activate on attempt 21'; END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'asamblea_private' AND table_name = 'secret_ballots'
      AND column_name IN ('credential_id', 'participant_id', 'request_hash')
  ) THEN
    RAISE EXCEPTION 'Participant identifiers or request IDs leaked into secret ballots';
  END IF;

  UPDATE public.assemblies SET estado = 'cerrada' WHERE id = v_assembly;
  v_status := public.submit_anonymous_ballot(
    v_participant_two, v_question_two,
    (SELECT id FROM public.survey_options WHERE question_id = v_question_two ORDER BY id LIMIT 1),
    'bbbbbbbb-0000-4000-8000-000000000001'
  )->>'status';
  IF v_status <> 'voting_closed' THEN RAISE EXCEPTION 'Vote after assembly closure was not rejected'; END IF;
END
$api_checks$;
RESET ROLE;

SET LOCAL ROLE anon;
DO $permission_check$
BEGIN
  BEGIN
    PERFORM public.get_anonymous_voter_context(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '44444444-4444-4444-8444-444444444444'
    );
    RAISE EXCEPTION 'anon unexpectedly received execute permission on the private voter RPC';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END
$permission_check$;
RESET ROLE;

DO $reconciliation$
DECLARE v_rights bigint; v_ballots bigint;
BEGIN
  SELECT count(*) INTO v_rights FROM asamblea_private.voting_rights
  WHERE question_id IN ('11111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666666');
  SELECT count(*) INTO v_ballots FROM asamblea_private.secret_ballots
  WHERE question_id IN ('11111111-1111-4111-8111-111111111111', '66666666-6666-4666-8666-666666666666');
  IF v_rights <> 2 OR v_ballots <> 2 OR v_rights <> v_ballots THEN
    RAISE EXCEPTION 'Reconciliation failed: rights %, ballots %', v_rights, v_ballots;
  END IF;
END
$reconciliation$;

ROLLBACK;
