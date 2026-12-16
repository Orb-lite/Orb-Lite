-- Tablas para calendarización de reportes y bitácora de envíos por correo (Gmail API / Cron)
CREATE TABLE IF NOT EXISTS public.scheduled_reports (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  target_type text NOT NULL DEFAULT 'unit',
  wialon_user_id bigint,
  wialon_username text NOT NULL,
  host text NOT NULL DEFAULT 'lite',
  unit_id bigint NOT NULL,
  unit_name text NOT NULL,
  template_resource_id bigint,
  template_id bigint,
  template_name text,
  frequency text NOT NULL DEFAULT 'daily',
  day_of_week integer,
  day_of_month integer,
  send_hour integer NOT NULL DEFAULT 8,
  send_minute integer NOT NULL DEFAULT 0,
  timezone text NOT NULL DEFAULT 'America/Mexico_City',
  lookback_hours integer NOT NULL DEFAULT 24,
  recipients text[] NOT NULL DEFAULT '{}',
  include_sensors boolean NOT NULL DEFAULT true,
  include_csv boolean NOT NULL DEFAULT true,
  include_pdf boolean NOT NULL DEFAULT true,
  enabled boolean NOT NULL DEFAULT true,
  last_sent_at timestamp with time zone,
  next_run_at timestamp with time zone NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

ALTER TABLE public.scheduled_reports
  ADD COLUMN IF NOT EXISTS include_pdf boolean NOT NULL DEFAULT true;
ALTER TABLE public.scheduled_reports
  ADD COLUMN IF NOT EXISTS target_type text NOT NULL DEFAULT 'unit';
ALTER TABLE public.scheduled_reports
  ADD COLUMN IF NOT EXISTS wialon_user_id bigint;

CREATE INDEX IF NOT EXISTS scheduled_reports_next_run_idx
  ON public.scheduled_reports (enabled, next_run_at);
CREATE INDEX IF NOT EXISTS scheduled_reports_user_idx
  ON public.scheduled_reports (wialon_username, host);

GRANT ALL ON public.scheduled_reports TO service_role;
ALTER TABLE public.scheduled_reports ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Solo el sistema gestiona reportes programados" ON public.scheduled_reports;
CREATE POLICY "Solo el sistema gestiona reportes programados"
  ON public.scheduled_reports FOR ALL TO authenticated
  USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.email_dispatch_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  category text NOT NULL,
  reference_id text,
  provider text NOT NULL DEFAULT 'gmail',
  sender_email text,
  recipients text[] NOT NULL DEFAULT '{}',
  subject text NOT NULL,
  status text NOT NULL,
  provider_message_id text,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS email_dispatch_logs_cat_idx
  ON public.email_dispatch_logs (category, created_at DESC);

GRANT ALL ON public.email_dispatch_logs TO service_role;
ALTER TABLE public.email_dispatch_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Solo el sistema gestiona bitacora de correos" ON public.email_dispatch_logs;
CREATE POLICY "Solo el sistema gestiona bitacora de correos"
  ON public.email_dispatch_logs FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
