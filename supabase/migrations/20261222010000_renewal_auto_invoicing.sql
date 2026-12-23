-- Configuración y bitácora idempotente para facturación y envío automático de renovaciones mensuales
CREATE TABLE IF NOT EXISTS public.renewal_billing_config (
  id text PRIMARY KEY DEFAULT 'default',
  enabled boolean NOT NULL DEFAULT false,
  auto_stamp_enabled boolean NOT NULL DEFAULT false,
  send_email_enabled boolean NOT NULL DEFAULT true,
  copy_internal_email boolean NOT NULL DEFAULT true,
  days_before_renewal integer NOT NULL DEFAULT 5 CHECK (days_before_renewal >= 0 AND days_before_renewal <= 28),
  send_hour integer NOT NULL DEFAULT 9 CHECK (send_hour >= 0 AND send_hour <= 23),
  timezone text NOT NULL DEFAULT 'America/Mexico_City',
  prices_include_iva boolean NOT NULL DEFAULT true,
  default_forma_pago text NOT NULL DEFAULT '03',
  default_metodo_pago text NOT NULL DEFAULT 'PUE',
  default_uso_cfdi text NOT NULL DEFAULT 'G03',
  default_clave_prod_serv text NOT NULL DEFAULT '83111603',
  default_clave_unidad text NOT NULL DEFAULT 'E48',
  last_run_at timestamp with time zone,
  last_run_summary jsonb,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_by text
);

GRANT ALL ON public.renewal_billing_config TO service_role;
ALTER TABLE public.renewal_billing_config ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Solo el sistema gestiona config de facturacion renovaciones" ON public.renewal_billing_config;
CREATE POLICY "Solo el sistema gestiona config de facturacion renovaciones"
  ON public.renewal_billing_config FOR ALL TO authenticated
  USING (false) WITH CHECK (false);

CREATE TABLE IF NOT EXISTS public.renewal_invoice_runs (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  group_key text NOT NULL UNIQUE,
  target_month text NOT NULL,
  customer_number integer,
  customer_name text NOT NULL,
  customer_email text,
  rfc text,
  renewal_ids uuid[] NOT NULL DEFAULT '{}',
  units_count integer NOT NULL DEFAULT 0,
  items jsonb NOT NULL DEFAULT '[]'::jsonb,
  subtotal numeric NOT NULL DEFAULT 0,
  iva numeric NOT NULL DEFAULT 0,
  total numeric NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pendiente',
  facty_invoice_id text,
  cfdi_uuid text,
  pdf_url text,
  xml_url text,
  email_sent boolean NOT NULL DEFAULT false,
  email_provider text,
  email_message_id text,
  error_message text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS renewal_invoice_runs_month_idx
  ON public.renewal_invoice_runs (target_month, created_at DESC);

GRANT ALL ON public.renewal_invoice_runs TO service_role;
ALTER TABLE public.renewal_invoice_runs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Solo el sistema gestiona ejecuciones de facturas renovacion" ON public.renewal_invoice_runs;
CREATE POLICY "Solo el sistema gestiona ejecuciones de facturas renovacion"
  ON public.renewal_invoice_runs FOR ALL TO authenticated
  USING (false) WITH CHECK (false);
