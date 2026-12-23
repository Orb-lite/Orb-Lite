-- Bóveda cifrada para Certificado de Sello Digital (CSD) del SAT (.cer / .key / contraseña).
-- Los bytes y contraseña se almacenan únicamente cifrados con AES-256-GCM usando CSD_ENCRYPTION_KEY en el servidor.
CREATE TABLE IF NOT EXISTS public.sat_csd_vault (
  id text PRIMARY KEY DEFAULT 'default',
  rfc text,
  legal_name text,
  serial_number text NOT NULL,
  issuer_dn text,
  valid_from timestamp with time zone NOT NULL,
  valid_to timestamp with time zone NOT NULL,
  fingerprint_sha256 text NOT NULL,
  cer_file_name text NOT NULL,
  key_file_name text NOT NULL,
  encrypted_payload jsonb NOT NULL,
  updated_by text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT ALL ON public.sat_csd_vault TO service_role;
ALTER TABLE public.sat_csd_vault ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Solo el servidor accede a la boveda CSD" ON public.sat_csd_vault;
CREATE POLICY "Solo el servidor accede a la boveda CSD"
  ON public.sat_csd_vault FOR ALL TO anon, authenticated
  USING (false) WITH CHECK (false);
