-- Cronometrías de renovación anuales para la cuenta Wialon "Jcermeno"
-- Origen: captura de unidades en Wialon (4 equipos Suntech ST4315):
--   • Saveiro _2026  | IMEI 0950195103 | SIM +525561408319 | Creada 2026-09-22 → Renovación anual 2027-09-01
--   • Saveiro_2026   | IMEI 0950195047 | SIM +525666735270 | Creada 2026-09-22 → Renovación anual 2027-09-01
--   • Hilux 2021     | IMEI 0950195050 | SIM +5573304224   | Creada 2026-11-24 → Renovación anual 2027-11-01
--   • Hiundai i10    | IMEI 0950195075 | SIM +525511998602 | Creada 2026-12-21 → Renovación anual 2027-12-01
--
-- Regla de fechas (src/lib/billing-period.ts, siempre día 1 en hora CDMX):
--   • Anual (12 meses): mes de creación + 12 meses, día 1.
--   • Si alguna unidad fuera mensual, recuerda la regla del día 15:
--       Saveiro _2026 / Saveiro_2026 (22 sep) → 2026-11-01
--       Hilux 2021 (24 nov)                  → 2027-01-01
--       Hiundai i10 (21 dic)                 → 2027-02-01
--
-- Nota de importe: usa $250.00 sin IVA (igual que IZCA en 20261223020000_seed_izca_first_cron.sql).
-- Ajusta variant_id / renewal_kind / amount si alguna unidad incluye SIM ($590 o $750 completa)
-- o si tu tarifa de plataforma es distinta (ej. $160).
-- Idempotente: puede ejecutarse varias veces sin duplicar unidades ni reglas.

-- 1) Insertar las 4 unidades en public.renovaciones vinculando automáticamente al cliente Cermeño en public.customers
WITH matched_customer AS (
  SELECT
    c.customer_number,
    COALESCE(NULLIF(BTRIM(c.billing->>'legalName'), ''), NULLIF(BTRIM(c.full_name), ''), 'JCERMENO') AS customer_name,
    COALESCE(NULLIF(BTRIM(c.billing->>'email'), ''), NULLIF(BTRIM(c.email), '')) AS customer_email,
    COALESCE(NULLIF(BTRIM(c.billing->>'phone'), ''), NULLIF(BTRIM(c.phone), '')) AS customer_phone,
    NULLIF(UPPER(BTRIM(c.billing->>'rfc')), '') AS billing_rfc
  FROM public.customers c
  WHERE LOWER(COALESCE(c.full_name, '')) LIKE '%cermeno%'
     OR LOWER(COALESCE(c.full_name, '')) LIKE '%cermeño%'
     OR LOWER(COALESCE(c.billing->>'legalName', '')) LIKE '%cermeno%'
     OR LOWER(COALESCE(c.billing->>'legalName', '')) LIKE '%cermeño%'
     OR LOWER(COALESCE(c.email, '')) LIKE '%cermeno%'
  ORDER BY c.updated_at DESC NULLS LAST
  LIMIT 1
),
units(unit_name, imei, sim_phone, created_at_iso, renewal_date) AS (
  VALUES
    ('Saveiro _2026', '0950195103', '+525561408319', TIMESTAMPTZ '2026-09-22 01:23:34-06', DATE '2027-09-01'),
    ('Saveiro_2026',  '0950195047', '+525666735270', TIMESTAMPTZ '2026-09-22 01:42:26-06', DATE '2027-09-01'),
    ('Hilux 2021',    '0950195050', '+5573304224',   TIMESTAMPTZ '2026-11-24 13:12:38-06', DATE '2027-11-01'),
    ('Hiundai i10',   '0950195075', '+525511998602', TIMESTAMPTZ '2026-12-21 13:45:58-06', DATE '2027-12-01')
)
INSERT INTO public.renovaciones (
  customer_number,
  customer_name,
  customer_email,
  customer_phone,
  variant_id,
  variant_name,
  platform,
  renewal_kind,
  renewal_period,
  unit_name,
  imei,
  sim_phone,
  amount,
  renewal_date,
  last_paid_at,
  status,
  last_order_id,
  notices,
  updated_at
)
SELECT
  mc.customer_number,
  COALESCE(mc.customer_name, 'JCERMENO'),
  mc.customer_email,
  mc.customer_phone,
  'renov-plataforma',
  'Renovación de Plataforma ORB-LITE (anual)',
  'ORB-LITE',
  'platform',
  'annual',
  u.unit_name,
  u.imei,
  u.sim_phone,
  250.00,
  u.renewal_date,
  u.created_at_iso,
  'activa',
  'WIALON-JCERMENO',
  '[]'::jsonb,
  now()
FROM units u
LEFT JOIN matched_customer mc ON true
WHERE NOT EXISTS (
  SELECT 1
  FROM public.renovaciones r
  WHERE r.imei = u.imei
    AND r.renewal_period = 'annual'
    AND r.renewal_kind = 'platform'
);

-- 2) Registrar regla de alcance para la cuenta Wialon "Jcermeno" en public.renewal_billing_config (idempotente)
WITH matched_customer AS (
  SELECT
    c.customer_number,
    COALESCE(NULLIF(BTRIM(c.billing->>'legalName'), ''), NULLIF(BTRIM(c.full_name), ''), 'JCERMENO') AS customer_name,
    NULLIF(UPPER(BTRIM(c.billing->>'rfc')), '') AS billing_rfc
  FROM public.customers c
  WHERE LOWER(COALESCE(c.full_name, '')) LIKE '%cermeno%'
     OR LOWER(COALESCE(c.full_name, '')) LIKE '%cermeño%'
     OR LOWER(COALESCE(c.billing->>'legalName', '')) LIKE '%cermeno%'
     OR LOWER(COALESCE(c.billing->>'legalName', '')) LIKE '%cermeño%'
     OR LOWER(COALESCE(c.email, '')) LIKE '%cermeno%'
  ORDER BY c.updated_at DESC NULLS LAST
  LIMIT 1
),
new_rule AS (
  SELECT jsonb_build_array(
    jsonb_build_object(
      'id', 'jcermeno-wialon',
      'customer_number', (SELECT customer_number FROM matched_customer),
      'customer_name', COALESCE((SELECT customer_name FROM matched_customer), 'JCERMENO'),
      'billing_rfc', (SELECT billing_rfc FROM matched_customer),
      'platform', 'ORB-LITE',
      'platform_account_id', '',
      'platform_account_name', 'Jcermeno',
      'service_type', 'platform',
      'units_count', 4,
      'selected_units', jsonb_build_array(
        jsonb_build_object('id', null, 'name', 'Saveiro _2026', 'imei', '0950195103'),
        jsonb_build_object('id', null, 'name', 'Saveiro_2026',  'imei', '0950195047'),
        jsonb_build_object('id', null, 'name', 'Hilux 2021',    'imei', '0950195050'),
        jsonb_build_object('id', null, 'name', 'Hiundai i10',   'imei', '0950195075')
      ),
      'notes', 'Unidades creadas en Wialon Jcermeno (Suntech ST4315): Sep 2027 (2), Nov 2027 (1), Dic 2027 (1)'
    )
  ) AS rule_json
)
UPDATE public.renewal_billing_config cfg
SET
  scope_rules = COALESCE(cfg.scope_rules, '[]'::jsonb) || (SELECT rule_json FROM new_rule),
  updated_at = now()
WHERE cfg.id = 'default'
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(cfg.scope_rules, '[]'::jsonb)) elem
    WHERE elem->>'id' = 'jcermeno-wialon'
       OR LOWER(COALESCE(elem->>'platform_account_name', '')) = 'jcermeno'
  );
