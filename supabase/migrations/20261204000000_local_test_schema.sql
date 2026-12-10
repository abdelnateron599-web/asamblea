-- Minimal synthetic baseline for a fresh, isolated Supabase test project.
-- This is not a dump of production data or a claim about an existing database.
-- Apply only to a new local/staging database before the voting-security migrations.
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE TABLE public.assemblies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  date date NOT NULL DEFAULT current_date,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  estado text NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'cerrada')),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembly_id uuid NOT NULL REFERENCES public.assemblies(id) ON DELETE RESTRICT,
  access_code text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.survey_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assembly_id uuid NOT NULL REFERENCES public.assemblies(id) ON DELETE RESTRICT,
  enunciado text NOT NULL,
  orden integer NOT NULL,
  estado text NOT NULL DEFAULT 'creada' CHECK (estado IN ('creada', 'activa', 'cerrada')),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.survey_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES public.survey_questions(id) ON DELETE RESTRICT,
  texto_opcion text NOT NULL
);

CREATE TABLE public.votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES public.survey_questions(id) ON DELETE RESTRICT,
  option_id uuid NOT NULL REFERENCES public.survey_options(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

CREATE TABLE public.responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  question_id uuid NOT NULL REFERENCES public.survey_questions(id) ON DELETE RESTRICT,
  token_id uuid REFERENCES public.tokens(id) ON DELETE RESTRICT,
  option_id uuid REFERENCES public.survey_options(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);

ALTER TABLE public.assemblies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.survey_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.responses ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assemblies, public.survey_questions, public.survey_options TO authenticated;
CREATE POLICY local_assemblies_auth ON public.assemblies FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY local_questions_auth ON public.survey_questions FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY local_options_auth ON public.survey_options FOR ALL TO authenticated USING (true) WITH CHECK (true);
