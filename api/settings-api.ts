import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://ztpedgagubjoiluagqzd.supabase.co';
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp0cGVkZ2FndWJqb2lsdWFncXpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjUwODgxNDgsImV4cCI6MjA4MDY2NDE0OH0.02A3J4zzTetBmLFUtEXngdkTV1NARHFczvHAg6IVFjQ';

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export default async function handler(req: any, res: any) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') return res.status(200).end();

    const { action } = req.query;

    // ========== COMMENT TEMPLATES ==========
    if (action === 'comment-templates') {
        if (req.method === 'GET') {
            const { fbId } = req.query;
            if (!fbId) return res.status(400).json({ error: 'Missing fbId parameter' });
            try {
                const { data, error } = await supabase.from('comment_templates').select('*').eq('fb_id', fbId).order('created_at', { ascending: false });
                if (error) return res.status(500).json({ error: error.message });
                const templates = (data || []).map((row: any) => ({ id: row.id, name: row.name, items: row.items || [], created_at: row.created_at }));
                return res.status(200).json({ templates });
            } catch (error: any) { return res.status(500).json({ error: error.message || 'Internal server error' }); }
        }

        if (req.method === 'POST') {
            const { fbId, template } = req.body;
            if (!fbId) return res.status(400).json({ error: 'Missing fbId in request body' });
            if (!template || !template.name || !template.items) return res.status(400).json({ error: 'Invalid template data' });
            try {
                const now = new Date().toISOString();
                const { data: existing } = await supabase.from('comment_templates').select('id').eq('fb_id', fbId).eq('name', template.name).single();
                let data, error;
                if (existing) {
                    const result = await supabase.from('comment_templates').update({ items: template.items, created_at: now }).eq('id', existing.id).select().single();
                    data = result.data; error = result.error;
                } else {
                    const result = await supabase.from('comment_templates').insert({ fb_id: fbId, name: template.name, items: template.items, created_at: now }).select().single();
                    data = result.data; error = result.error;
                }
                if (error) return res.status(500).json({ error: error.message });
                return res.status(200).json({ success: true, template: { id: data.id, name: data.name, items: data.items, created_at: data.created_at } });
            } catch (error: any) { return res.status(500).json({ error: error.message || 'Unknown error' }); }
        }

        if (req.method === 'DELETE') {
            const { fbId, templateId } = req.query;
            if (!fbId || !templateId) return res.status(400).json({ error: 'Missing fbId or templateId parameter' });
            try {
                const { error } = await supabase.from('comment_templates').delete().eq('id', templateId).eq('fb_id', fbId);
                if (error) return res.status(500).json({ error: error.message });
                return res.status(200).json({ success: true });
            } catch (error: any) { return res.status(500).json({ error: error.message || 'Unknown error' }); }
        }
    }

    // ========== PRESETS ==========
    if (action === 'presets') {
        if (req.method === 'GET') {
            const { fbId } = req.query;
            if (!fbId) return res.status(400).json({ error: 'Missing fbId parameter' });
            try {
                const { data, error } = await supabase.from('text_presets').select('*').eq('fb_id', fbId).order('updated_at', { ascending: false }).limit(1).maybeSingle();
                if (error) return res.status(500).json({ error: error.message });
                if (!data) return res.status(200).json({ primaryTexts: [], primaryTextNames: [], headlines: [], headlineNames: [], adTemplates: [] });
                return res.status(200).json({ primaryTexts: data.primary_texts || [], primaryTextNames: data.primary_text_names || [], headlines: data.headlines || [], headlineNames: data.headline_names || [], adTemplates: data.ad_templates || [] });
            } catch (error: any) { return res.status(500).json({ error: error.message || 'Internal server error' }); }
        }

        if (req.method === 'POST') {
            const { fbId, primaryTexts, primaryTextNames, headlines, headlineNames, adTemplates } = req.body;
            if (!fbId) return res.status(400).json({ error: 'Missing fbId in request body' });
            try {
                const now = new Date().toISOString();
                const rowData = { fb_id: fbId, primary_texts: primaryTexts || [], primary_text_names: primaryTextNames || [], headlines: headlines || [], headline_names: headlineNames || [], ad_templates: adTemplates || [], updated_at: now };
                const { data: existing, error: selectError } = await supabase.from('text_presets').select('fb_id').eq('fb_id', fbId).maybeSingle();
                if (selectError) return res.status(500).json({ error: 'Database read error', details: selectError.message });
                let saveError: any = null;
                if (existing) {
                    const { error: updateError } = await supabase.from('text_presets').update(rowData).eq('fb_id', fbId);
                    saveError = updateError;
                } else {
                    const { error: insertError } = await supabase.from('text_presets').insert(rowData);
                    saveError = insertError;
                }
                if (saveError) {
                    const isMissingColumn = saveError.code === '42703' || saveError.code === 'PGRST204' || saveError.message?.includes('column "ad_templates" does not exist');
                    if (isMissingColumn) return res.status(500).json({ error: 'Database schema outdated', details: 'Run ALTER TABLE text_presets ADD COLUMN IF NOT EXISTS ad_templates JSONB DEFAULT \'[]\'::jsonb;' });
                    return res.status(500).json({ error: 'Supabase Save Error', details: saveError.message, code: saveError.code });
                }
                return res.status(200).json({ success: true, message: 'Presets saved successfully' });
            } catch (error: any) { return res.status(500).json({ error: 'Internal Handler Error', details: error.message || 'Unknown error' }); }
        }
    }

    // ========== SUBSCRIPTION (DUMMY PAYMENT) ==========
    // GET  ?action=subscription&fbId=xxx
    // POST ?action=subscription-topup   body: { fbId, months }
    // POST ?action=subscription-cancel  body: { fbId }
    if (action === 'subscription' || action === 'subscription-topup' || action === 'subscription-cancel') {
        try {
            if (action === 'subscription' && req.method === 'GET') {
                const { fbId } = req.query;
                if (!fbId) return res.status(400).json({ error: 'Missing fbId parameter' });
                const { data, error } = await supabase.from('tracked_users')
                    .select('subscription_expires_at, subscription_status').eq('fb_id', fbId).maybeSingle();
                if (error) return res.status(500).json({ error: error.message });
                if (!data) return res.status(404).json({ error: 'User not registered' });
                return res.status(200).json(formatSubscription(data));
            }

            if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
            const { fbId } = req.body || {};
            if (!fbId) return res.status(400).json({ error: 'Missing fbId in request body' });

            const { data: user, error: readErr } = await supabase.from('tracked_users')
                .select('subscription_expires_at, subscription_status').eq('fb_id', fbId).maybeSingle();
            if (readErr) return res.status(500).json({ error: readErr.message });
            if (!user) return res.status(404).json({ error: 'User not registered' });

            if (action === 'subscription-cancel') {
                const { error } = await supabase.from('tracked_users')
                    .update({ subscription_status: 'cancelled' }).eq('fb_id', fbId);
                if (error) return res.status(500).json({ error: error.message });
                return res.status(200).json({ success: true, ...formatSubscription({ ...user, subscription_status: 'cancelled' }) });
            }

            // subscription-topup — DUMMY: no real charge until a payment gateway is wired in
            if (PAYMENT_MODE !== 'dummy') {
                return res.status(501).json({ error: 'Online top-up is not available yet. Contact admin to renew your subscription.' });
            }
            const months = Math.min(Math.max(parseInt(req.body.months, 10) || 1, 1), 12);
            const now = Date.now();
            const current = user.subscription_expires_at ? new Date(user.subscription_expires_at).getTime() : 0;
            const base = Math.max(now, current);
            const newExpiry = new Date(base + months * 30 * 24 * 60 * 60 * 1000).toISOString();
            const amount = months * SUBSCRIPTION_PRICE_MYR;

            const { error: updErr } = await supabase.from('tracked_users')
                .update({ subscription_expires_at: newExpiry, subscription_status: 'active' }).eq('fb_id', fbId);
            if (updErr) return res.status(500).json({ error: updErr.message });

            await supabase.from('subscription_payments').insert({
                fb_id: fbId, months, amount_myr: amount, provider: 'dummy', status: 'paid', new_expires_at: newExpiry
            });

            return res.status(200).json({
                success: true, dummy: true, charged_myr: amount,
                ...formatSubscription({ subscription_expires_at: newExpiry, subscription_status: 'active' })
            });
        } catch (error: any) {
            return res.status(500).json({ error: error.message || 'Internal server error' });
        }
    }

    return res.status(404).json({ error: 'Not found or invalid action' });
}

const SUBSCRIPTION_PRICE_MYR = 50;
// 'billplz' when Billplz keys are set; dummy only if explicitly enabled outside production.
const BILLPLZ_READY = Boolean(process.env.BILLPLZ_SECRET_KEY && process.env.BILLPLZ_COLLECTION_ID && process.env.BILLPLZ_X_SIGNATURE_KEY);
const PAYMENT_MODE = BILLPLZ_READY
    ? 'billplz'
    : process.env.VERCEL_ENV === 'production'
        ? 'disabled'
        : (process.env.PAYMENT_MODE || 'disabled');

function formatSubscription(row: any) {
    const expiresAt: string | null = row.subscription_expires_at || null;
    const status: string = row.subscription_status || 'active';
    const msLeft = expiresAt ? new Date(expiresAt).getTime() - Date.now() : null;
    return {
        expiresAt,
        status, // active | cancelled
        active: expiresAt === null ? true : (msLeft as number) > 0, // null = legacy user, not enforced
        daysLeft: msLeft === null ? null : Math.max(0, Math.ceil(msLeft / 86400000)),
        priceMyr: SUBSCRIPTION_PRICE_MYR,
        paymentMode: PAYMENT_MODE
    };
}
