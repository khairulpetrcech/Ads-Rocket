-- Billplz top-up for Ads Rocket subscriptions (RM50 / month).
-- A bill is stored as 'pending' when created and becomes 'paid' only after a
-- signed Billplz callback. The unique bill id prevents double crediting.
ALTER TABLE public.subscription_payments ADD COLUMN IF NOT EXISTS billplz_bill_id TEXT;
ALTER TABLE public.subscription_payments ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_subscription_payments_billplz_bill_id
    ON public.subscription_payments(billplz_bill_id) WHERE billplz_bill_id IS NOT NULL;
