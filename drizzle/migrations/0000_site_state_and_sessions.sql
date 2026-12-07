CREATE TABLE public.site_state (id int PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());
GRANT ALL ON public.site_state TO service_role;
ALTER TABLE public.site_state ENABLE ROW LEVEL SECURITY;
CREATE TABLE public.site_sessions (token text PRIMARY KEY, username text NOT NULL, expires_at timestamptz NOT NULL);
GRANT ALL ON public.site_sessions TO service_role;
ALTER TABLE public.site_sessions ENABLE ROW LEVEL SECURITY;