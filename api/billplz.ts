/**
 * Billplz subscription top-up for Ads Rocket (RM50 / month).
 *
 * POST /api/billplz?action=create   body: { fbId, months }  -> { billUrl, billId }
 * POST /api/billplz?action=webhook  Billplz server callback (X-Signature REQUIRED)
 * GET  /api/billplz?action=return   Billplz browser redirect -> back to Settings
 *
 * Access is only extended by a correctly signed webhook. The redirect never
 * credits anything, so a user cannot fake a payment from the browser.
 */
import { createClient } from '@supabase/supabase-js';
import * as crypto from 'crypto';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://ztpedgagubjoiluagqzd.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || process.env.SUPABASE_ANON_KEY || '';

const PRICE_PER_MONTH_SEN = 5000; // RM50
const DAYS_PER_MONTH = 30;
const MAX_MONTHS = 12;

const db = () => createClient(SUPABASE_URL, SUPABASE_KEY);

const billplzBase = () => process.env.BILLPLZ_SANDBOX === 'true'
    ? 'https://www.billplz-sandbox.com/api'
    : 'https://www.billplz.com/api';

export function billplzConfigured(): boolean {
    return Boolean(process.env.BILLPLZ_SECRET_KEY && process.env.BILLPLZ_COLLECTION_ID && process.env.BILLPLZ_X_SIGNATURE_KEY);
}

export function verifyXSignature(payload: Record<string, any>, signature: string): boolean {
    const key = process.env.BILLPLZ_X_SIGNATURE_KEY;
    if (!key || !signature) return false;
    const source = Object.keys(payload)
        .filter(k => k !== 'x_signature')
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
        .map(k => `${k}${payload[k] ?? ''}`)
        .join('|');
    const computed = Buffer.from(crypto.createHmac('sha256', key).update(source).digest('hex'));
    const given = Buffer.from(String(signature));
    return computed.length === given.length && crypto.timingSafeEqual(computed, given);
}

function siteOrigin(req: any): string {
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'ads-rocket.vercel.app';
    const proto = String(host).includes('localhost') ? 'http' : 'https';
    return `${proto}://${host}`;
}

function parseBody(req: any): Record<string, any> {
    if (!req.body) return {};
    if (typeof req.body === 'string') {
        try { return JSON.parse(req.body); } catch { /* form encoded */ }
        return Object.fromEntries(new URLSearchParams(req.body));
    }
    return req.body;
}

export default async function handler(req: any, res: any) {
    const action = req.query.action;
    try {
        if (action === 'create') return await handleCreate(req, res);
        if (action === 'webhook') return await handleWebhook(req, res);
        if (action === 'return') return handleReturn(req, res);
        return res.status(404).json({ error: 'Not found' });
    } catch (err: any) {
        console.error('[Billplz] Error:', err?.message);
        return res.status(500).json({ error: 'Payment error. Please try again or contact Ads Rocket admin.' });
    }
}

async function handleCreate(req: any, res: any) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
    if (!billplzConfigured()) return res.status(503).json({ error: 'Online payment is not configured. Please contact Ads Rocket admin.' });

    const body = parseBody(req);
    const fbId = String(body.fbId || '').trim();
    const months = Math.min(Math.max(parseInt(body.months, 10) || 1, 1), MAX_MONTHS);
    if (!fbId) return res.status(400).json({ error: 'Missing fbId' });

    const supabase = db();
    const { data: user, error: userErr } = await supabase.from('tracked_users')
        .select('fb_id, fb_name, is_allowed').eq('fb_id', fbId).maybeSingle();
    if (userErr) return res.status(500).json({ error: 'Could not read user' });
    if (!user) return res.status(404).json({ error: 'User not registered' });
    if (user.is_allowed === false) return res.status(403).json({ error: 'Account blocked. Please contact Ads Rocket admin.' });

    const amount = months * PRICE_PER_MONTH_SEN;
    const origin = siteOrigin(req);
    const auth = Buffer.from(`${process.env.BILLPLZ_SECRET_KEY}:`).toString('base64');
    const billRes = await fetch(`${billplzBase()}/v3/bills`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            collection_id: process.env.BILLPLZ_COLLECTION_ID,
            // Billplz needs an email or mobile; deliver=false so nothing is sent to it.
            email: `billing+${fbId}@ads-rocket.vercel.app`,
            name: (user.fb_name || 'Ads Rocket User').slice(0, 255),
            amount,
            description: `Ads Rocket subscription ${months} month(s) - RM${amount / 100}`,
            callback_url: `${origin}/api/billplz?action=webhook`,
            redirect_url: `${origin}/api/billplz?action=return`,
            reference_1_label: 'FB ID',
            reference_1: fbId,
            reference_2_label: 'Months',
            reference_2: String(months),
            deliver: false,
        }),
    });
    const bill = await billRes.json();
    if (!billRes.ok || !bill?.id || !bill?.url) {
        console.error('[Billplz] Create bill failed:', billRes.status, JSON.stringify(bill?.error || {}).slice(0, 200));
        return res.status(502).json({ error: 'Could not create payment. Please try again.' });
    }

    const { error: insErr } = await supabase.from('subscription_payments').insert({
        fb_id: fbId, months, amount_myr: amount / 100, provider: 'billplz', status: 'pending', billplz_bill_id: bill.id,
    });
    if (insErr) {
        console.error('[Billplz] Could not store pending payment:', insErr.code);
        return res.status(500).json({ error: 'Could not record payment. Please try again.' });
    }
    return res.status(200).json({ billUrl: bill.url, billId: bill.id, amountMyr: amount / 100, months });
}

async function handleWebhook(req: any, res: any) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const payload = parseBody(req);

    // Mandatory signature: unsigned or wrongly signed callbacks never touch the database.
    if (!verifyXSignature(payload, payload.x_signature)) {
        console.error('[Billplz] Rejected callback:', payload.x_signature ? 'invalid signature' : 'missing signature');
        return res.status(401).json({ error: 'Invalid signature' });
    }

    const billId = String(payload.id || '');
    if (!billId) return res.status(400).json({ error: 'Missing bill id' });
    if (payload.paid !== 'true') return res.status(200).json({ ok: true, paid: false });

    const supabase = db();
    const { data: payment, error } = await supabase.from('subscription_payments')
        .select('id, fb_id, months, amount_myr, status').eq('billplz_bill_id', billId).maybeSingle();
    if (error) return res.status(500).json({ error: 'Database error' });
    if (!payment) return res.status(404).json({ error: 'Payment not found' });
    if (payment.status === 'paid') return res.status(200).json({ ok: true, alreadyProcessed: true });

    const paidSen = parseInt(payload.paid_amount || payload.amount, 10);
    if (Number.isFinite(paidSen) && paidSen < Math.round(Number(payment.amount_myr) * 100)) {
        console.error('[Billplz] Paid amount lower than expected for', billId);
        await supabase.from('subscription_payments').update({ status: 'amount_mismatch' }).eq('id', payment.id).eq('status', 'pending');
        return res.status(200).json({ ok: true, credited: false });
    }

    // Claim the row atomically (pending -> paid). Billplz retries callbacks, so only one may win.
    const { data: claimed, error: claimErr } = await supabase.from('subscription_payments')
        .update({ status: 'paid', paid_at: new Date().toISOString() })
        .eq('id', payment.id).eq('status', 'pending').select('id');
    if (claimErr) return res.status(500).json({ error: 'Database error' });
    if (!claimed || claimed.length === 0) return res.status(200).json({ ok: true, alreadyProcessed: true });

    const { data: user } = await supabase.from('tracked_users')
        .select('subscription_expires_at').eq('fb_id', payment.fb_id).maybeSingle();
    const current = user?.subscription_expires_at ? new Date(user.subscription_expires_at).getTime() : 0;
    // A user with no expiry has unlimited access already; keep them unlimited.
    if (user && !user.subscription_expires_at) {
        await supabase.from('subscription_payments').update({ new_expires_at: null }).eq('id', payment.id);
        return res.status(200).json({ ok: true, credited: true, unlimited: true });
    }
    const base = Math.max(Date.now(), current);
    const newExpiry = new Date(base + payment.months * DAYS_PER_MONTH * 86400000).toISOString();

    const { error: updErr } = await supabase.from('tracked_users')
        .update({ subscription_expires_at: newExpiry, subscription_status: 'active' }).eq('fb_id', payment.fb_id);
    if (updErr) {
        console.error('[Billplz] Paid but failed to extend expiry for', payment.fb_id, updErr.code);
        await supabase.from('subscription_payments').update({ status: 'paid_not_applied' }).eq('id', payment.id);
        return res.status(500).json({ error: 'Could not apply payment' });
    }
    await supabase.from('subscription_payments').update({ new_expires_at: newExpiry }).eq('id', payment.id);
    console.log('[Billplz] Subscription extended', payment.fb_id, newExpiry);
    return res.status(200).json({ ok: true, credited: true, newExpiresAt: newExpiry });
}

function handleReturn(req: any, res: any) {
    // Billplz appends billplz[paid]=true|false. Display only; crediting happens in the webhook.
    const paid = req.query['billplz[paid]'] ?? req.query?.billplz?.paid;
    const status = paid === 'true' ? 'success' : paid === 'false' ? 'failed' : 'unknown';
    res.setHeader('Location', `/#/settings?payment=${status}`);
    return res.status(302).end();
}
