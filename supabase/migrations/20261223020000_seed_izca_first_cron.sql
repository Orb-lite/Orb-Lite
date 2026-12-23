-- Primer cron anual real desde el pedido #MAN-MXZE6ES3 (IZCA · Cliente #27611)
-- Total del pedido: $1,160.00 ($250.00 c/u sin IVA × 4 unidades = $1,000.00 + $160.00 IVA = $1,160.00)
-- Próximo cobro anual (hora CDMX): 2027-12-01 (día 1 de diciembre de 2027)
-- Idempotente: puede ejecutarse varias veces sin duplicar unidades ni reglas.

-- 1) Asegurar perfil fiscal completo en public.customers (#27611)
INSERT INTO public.customers (
  customer_number,
  full_name,
  phone,
  email,
  billing,
  last_order_id,
  orders_count,
  total_spent,
  updated_at
)
VALUES (
  27611,
  'IVAN MAYA',
  '55 6818 8040',
  'ivan.alvarez@izca.com.mx',
  jsonb_build_object(
    'legalName', 'DISTRIBUCION Y LOGISTICA GIR IZCA',
    'rfc', 'DLG2107158F2',
    'taxRegime', '601 - General de Ley Personas Morales',
    'cfdiUse', 'G03 - Gastos en general',
    'fiscalZip', '54730',
    'fiscalAddress', 'CALLE GUILLERMO GONZALEZ CAMARENA #55 CP 54730, PARQUE INDUSTRIAL CUAMATLA',
    'email', 'ivan.alvarez@izca.com.mx',
    'phone', '55 6818 8040'
  ),
  'MAN-MXZE6ES3',
  1,
  1160.00,
  now()
)
ON CONFLICT (customer_number) DO UPDATE SET
  billing = COALESCE(public.customers.billing, '{}'::jsonb) || EXCLUDED.billing,
  email = COALESCE(NULLIF(public.customers.email, ''), EXCLUDED.email),
  phone = COALESCE(NULLIF(public.customers.phone, ''), EXCLUDED.phone),
  last_order_id = COALESCE(NULLIF(public.customers.last_order_id, ''), EXCLUDED.last_order_id),
  updated_at = now();

-- 2) Insertar los 4 cron orders anuales en public.renovaciones para el 2027-12-01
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
  amount,
  renewal_date,
  status,
  last_order_id,
  notices,
  updated_at
)
SELECT
  27611,
  'DISTRIBUCION Y LOGISTICA GIR IZCA',
  'ivan.alvarez@izca.com.mx',
  '55 6818 8040',
  'renov-plataforma',
  'Renovación de Plataforma ORB-LITE (anual)',
  'ORB-LITE',
  'platform',
  'annual',
  u.unit_name,
  u.imei,
  250.00,
  DATE '2027-12-01',
  'activa',
  'MAN-MXZE6ES3',
  '[]'::jsonb,
  now()
FROM (
  VALUES
    ('7574M5-M', '868018072328993'),
    ('7640M5-M', '868018072329900'),
    ('7645M5-P', '868018072329819'),
    ('3513N2-T', '868018072329645')
) AS u(unit_name, imei)
WHERE NOT EXISTS (
  SELECT 1
  FROM public.renovaciones r
  WHERE r.last_order_id = 'MAN-MXZE6ES3'
    AND r.imei = u.imei
);

-- 3) Asegurar fila default de renewal_billing_config con ciclo anual y regla de alcance IZCA
INSERT INTO public.renewal_billing_config (
  id,
  enabled,
  auto_stamp_enabled,
  send_email_enabled,
  copy_internal_email,
  billing_cycle,
  days_before_renewal,
  send_hour,
  timezone,
  prices_include_iva,
  default_forma_pago,
  default_metodo_pago,
  default_uso_cfdi,
  default_clave_prod_serv,
  default_clave_unidad,
  scope_rules,
  updated_at
)
VALUES (
  'default',
  true,
  false,
  true,
  true,
  'annual',
  5,
  9,
  'America/Mexico_City',
  false,
  '03',
  'PUE',
  'G03',
  '83111603',
  'E48',
  jsonb_build_array(
    jsonb_build_object(
      'id', 'izca-man-mxze6es3',
      'customer_number', 27611,
      'customer_name', 'DISTRIBUCION Y LOGISTICA GIR IZCA',
      'billing_rfc', 'DLG2107158F2',
      'platform', 'ORB-LITE',
      'platform_account_id', '',
      'platform_account_name', 'IZCA',
      'service_type', 'platform',
      'units_count', 4,
      'selected_units', jsonb_build_array(
        jsonb_build_object('id', null, 'name', '7574M5-M', 'imei', '868018072328993'),
        jsonb_build_object('id', null, 'name', '7640M5-M', 'imei', '868018072329900'),
        jsonb_build_object('id', null, 'name', '7645M5-P', 'imei', '868018072329819'),
        jsonb_build_object('id', null, 'name', '3513N2-T', 'imei', '868018072329645')
      ),
      'notes', 'Primer cron anual desde pedido #MAN-MXZE6ES3 (2027-12-01)'
    )
  ),
  now()
)
ON CONFLICT (id) DO UPDATE SET
  enabled = true,
  billing_cycle = 'annual',
  days_before_renewal = 5,
  send_hour = 9,
  prices_include_iva = false,
  default_forma_pago = '03',
  default_metodo_pago = 'PUE',
  default_uso_cfdi = 'G03',
  default_clave_prod_serv = '83111603',
  default_clave_unidad = 'E48',
  scope_rules = CASE
    WHEN EXISTS (
      SELECT 1
      FROM jsonb_array_elements(COALESCE(public.renewal_billing_config.scope_rules, '[]'::jsonb)) elem
      WHERE elem->>'id' = 'izca-man-mxze6es3'
         OR elem->>'customer_number' = '27611'
    )
    THEN public.renewal_billing_config.scope_rules
    ELSE COALESCE(public.renewal_billing_config.scope_rules, '[]'::jsonb) || EXCLUDED.scope_rules
  END,
  updated_at = now();
