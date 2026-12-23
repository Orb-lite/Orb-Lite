-- Alcance configurable para el cron de facturación de renovaciones:
-- cuenta de plataforma (ORB-LITE / ORB-FULL + ID), equipos seleccionados,
-- cantidad de equipos y tipo de servicio (platform, sim, both, all).

ALTER TABLE public.renewal_billing_config
  ADD COLUMN IF NOT EXISTS scope_rules jsonb NOT NULL DEFAULT '[]'::jsonb;
