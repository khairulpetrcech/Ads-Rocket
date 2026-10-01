-- Subscription: RM50/month. Existing users receive a 30-day grace period at migration time.
-- New registrations also start with a 30-day trial. Existing non-NULL expiry is preserved.
ALTER TABLE public.tracked_users ADD COLUMN IF NOT EXISTS subscription_expires_at TIMESTAMPTZ;
ALTER TABLE public.tracked_users ADD COLUMN IF NOT EXISTS subscription_status TEXT NOT NULL DEFAULT 'active'; -- active | cancelled
ALTER TABLE public.tracked_users ALTER COLUMN subscription_expires_at SET DEFAULT (now() + interval '30 days');
UPDATE public.tracked_users
SET subscription_expires_at = now() + interval '30 days'
WHERE subscription_expires_at IS NULL;

-- Dummy payment log (no real money moves yet)
CREATE TABLE IF NOT EXISTS subscription_payments (
    id BIGSERIAL PRIMARY KEY,
    fb_id TEXT NOT NULL,
    months INTEGER NOT NULL,
    amount_myr NUMERIC(10,2) NOT NULL,
    provider TEXT NOT NULL DEFAULT 'dummy',
    status TEXT NOT NULL DEFAULT 'paid',
    new_expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_subscription_payments_fb_id ON subscription_payments(fb_id, created_at DESC);
