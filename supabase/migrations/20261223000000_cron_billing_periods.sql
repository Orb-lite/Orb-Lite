-- Soporte para periodicidad configurable en crons de facturación de renovaciones:
-- mensual (1 mes), trimestral (3 meses), semestral (6 meses) y anual (12 meses).

ALTER TABLE public.renewal_billing_config
  ADD COLUMN IF NOT EXISTS billing_cycle text NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'quarterly', 'semiannual', 'annual'));

ALTER TABLE public.renewal_invoice_runs
  ADD COLUMN IF NOT EXISTS billing_cycle text NOT NULL DEFAULT 'monthly'
    CHECK (billing_cycle IN ('monthly', 'quarterly', 'semiannual', 'annual'));

ALTER TABLE public.renewal_invoice_runs
  ADD COLUMN IF NOT EXISTS period_months integer NOT NULL DEFAULT 1
    CHECK (period_months IN (1, 3, 6, 12));

CREATE INDEX IF NOT EXISTS renewal_invoice_runs_cycle_idx
  ON public.renewal_invoice_runs (billing_cycle, target_month, created_at DESC);
