import { createClient } from '@supabase/supabase-js';
import { GoogleGenAI } from "@google/genai";

// Vercel Hobby plan: max 60 seconds for cron jobs
export const config = {
    maxDuration: 60
};

const SUPABASE_URL = 'https://ztpedgagubjoiluagqzd.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inp0cGVkZ2FndWJqb2lsdWFncXpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjUwODgxNDgsImV4cCI6MjA4MDY2NDE0OH0.02A3J4zzTetBmLFUtEXngdkTV1NARHFczvHAg6IVFjQ';

if (!SUPABASE_ANON_KEY) {
    console.error('SUPABASE_ANON_KEY not configured');
}

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const supabaseWrite = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY || SUPABASE_ANON_KEY);

function getAdMediaType(ad: any) {
    if (ad.creative?.video_id || ad.creative?.effective_instagram_media_id) return 'video';
    if (ad.creative?.image_url || ad.creative?.thumbnail_url) return 'image';
    return null;
}

function getWinReason(ad: any) {
    const reasons = [];
    if (ad.purchases > 0) reasons.push(`${ad.purchases} purchases`);
    if (ad.roas > 0) reasons.push(`${ad.roas.toFixed(2)}x ROAS`);
    if (ad.cpa > 0) reasons.push(`RM${ad.cpa.toFixed(2)} CPA`);
    return reasons.join(' | ') || 'Top ad by spend/performance ranking';
}

async function saveWinningAdsAnalysis(input: {
    fbId?: string;
    chatId: string;
    telegramMessageId?: string;
    adAccountId: string;
    adAccountName: string;
    reportWindow: string;
    reportStartDate: string;
    reportEndDate: string;
    summaryText: string;
    topAds: any[];
    rawPayload?: any;
}) {
    try {
        const { data: report, error: reportError } = await supabaseWrite
            .from('winning_ads_analysis_reports')
            .insert({
                fb_id: input.fbId || null,
                chat_id: String(input.chatId),
                telegram_message_id: input.telegramMessageId || null,
                ad_account_id: input.adAccountId,
                ad_account_name: input.adAccountName,
                source: 'telegram',
                report_window: input.reportWindow,
                report_start_date: input.reportStartDate,
                report_end_date: input.reportEndDate,
                analysis_date: input.reportEndDate,
                summary_text: input.summaryText,
                raw_payload: input.rawPayload || {}
            })
            .select('id')
            .single();

        if (reportError) throw reportError;

        const rows = input.topAds.map((ad: any, index: number) => ({
            report_id: report.id,
            fb_id: input.fbId || null,
            chat_id: String(input.chatId),
            ad_account_id: input.adAccountId,
            ad_account_name: input.adAccountName,
            analysis_date: input.reportEndDate,
            rank: index + 1,
            ad_id: ad.id,
            ad_name: ad.name,
            spend: ad.spend || 0,
            roas: ad.roas || 0,
            purchases: ad.purchases || 0,
            cpa: ad.cpa || 0,
            ctr: ad.ctr || null,
            media_type: getAdMediaType(ad),
            video_id: ad.creative?.video_id || ad.creative?.effective_instagram_media_id || null,
            image_url: ad.creative?.image_url || null,
            thumbnail_url: ad.creative?.thumbnail_url || null,
            creative_payload: ad.creative || {},
            metrics_payload: ad,
            win_reason: getWinReason(ad)
        }));

        const { error: itemError } = await supabaseWrite
            .from('winning_ads_analysis_items')
            .insert(rows);

        if (itemError) throw itemError;
        console.log(`[WinningAds] Saved report ${report.id} with ${rows.length} ads`);
        return { success: true, reportId: report.id };
    } catch (err) {
        console.error('[WinningAds] Failed to save history:', err);
        return {
            success: false,
            error: err instanceof Error ? err.message : JSON.stringify(err)
        };
    }
}

/**
 * Cron job endpoint - runs every hour, checks analysis_schedules for matching times
 * Only processes users who have enabled schedules matching current hour
 */
export default async function handler(req: any, res: any) {
    // Cron jobs send GET request
    if (req.method !== 'GET') {
        return res.status(405).json({ error: 'Method not allowed' });
    }

    // Verify cron secret (optional security)
    const cronSecret = req.headers['x-cron-secret'] || req.query.secret;
    if (process.env.CRON_SECRET && cronSecret !== process.env.CRON_SECRET) {
        return res.status(401).json({ error: 'Unauthorized' });
    }

    // 8AM Telegram report feature is disabled by default.
    // Set ENABLE_TELEGRAM_DAILY_REPORTS=true to re-enable this endpoint intentionally.
    if (process.env.ENABLE_TELEGRAM_DAILY_REPORTS !== 'true') {
        console.log('[Cron] Telegram daily reports disabled');
        return res.status(200).json({ success: true, disabled: true, message: 'Telegram daily reports disabled' });
    }

    try {
        console.log(`[Cron] Daily scheduled run at ${new Date().toISOString()}`);

        const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD

        // Fetch ONLY enabled schedules from analysis_schedules
        const { data: schedules, error } = await supabase
            .from('analysis_schedules')
            .select('*')
            .eq('is_enabled', true);

        if (error) {
            console.error('Supabase error:', error);
            return res.status(500).json({
                error: 'Failed to fetch schedules',
                details: error.message
            });
        }

        if (!schedules || schedules.length === 0) {
            return res.status(200).json({ message: 'No enabled schedules found' });
        }

        // Vercel Hobby plan = 1 cron/day, so process ALL enabled schedules
        // (time matching removed since we can only run once daily at 8AM)
        console.log(`[Cron] Processing ${schedules.length} enabled schedules`);

        const geminiApiKey = process.env.VITE_GEMINI_3_API;
        if (!geminiApiKey) {
            return res.status(500).json({ error: 'VITE_GEMINI_3_API not configured' });
        }

        let successCount = 0;
        let failCount = 0;
        let skipCount = 0;

        for (const schedule of schedules) {
            try {
                // PRE-CHECK: Use data already fetched from DB to skip if run today
                if (schedule.last_run_at && schedule.last_run_at.startsWith(today)) {
                    console.log(`[Cron] Skipping schedule ${schedule.fb_id} - Already run today (${schedule.last_run_at})`);
                    skipCount++;
                    continue;
                }

                // ATOMIC LOCK: Update last_run_at only if it still hasn't been set for today.
                // Uses proper Supabase filter syntax to prevent race conditions.
                const { data: updateData, error: updateError } = await supabase
                    .from('analysis_schedules')
                    .update({ last_run_at: new Date().toISOString() })
                    .eq('fb_id', schedule.fb_id)
                    .or(`last_run_at.is.null,last_run_at.lt.${today}T00:00:00.000Z`)
                    .select();

                if (updateError) {
                    console.error(`[Cron] Lock update error for ${schedule.fb_id}:`, updateError);
                    // Fall through and still attempt - don't let DB error block the report
                }

                // If no rows were updated, another concurrent process already locked this schedule
                if (!updateError && (!updateData || updateData.length === 0)) {
                    console.log(`[Cron] Skipping schedule ${schedule.fb_id} - Locked by concurrent execution`);
                    skipCount++;
                    continue;
                }

                console.log(`[Cron] Processing schedule ${schedule.fb_id} at ${new Date().toISOString()}`);

                // Pass schedule data instead of telegram_users data
                await processScheduledAnalysis(schedule, geminiApiKey);
                successCount++;

            } catch (err: any) {
                console.error(`Failed for schedule ${schedule.fb_id}:`, err);
                failCount++;
            }
        }

        return res.status(200).json({
            success: true,
            totalSchedules: schedules.length,
            processed: successCount + failCount,
            skipped: skipCount,
            successful: successCount,
            failed: failCount
        });

    } catch (error: any) {
        console.error('Cron error:', error);
        return res.status(500).json({ error: error.message });
    }
}

/**
 * Analyze ad creative (video or image) using Gemini 3 Pro multimodal
 */
async function analyzeAdCreative(ad: any, geminiApiKey: string, fbAccessToken: string): Promise<string | null> {
    try {
        const creative = ad.creative;
        if (!creative) {
            console.log(`[Creative Analysis] No creative data for ad: ${ad.name}`);
            return null;
        }

        console.log(`[Creative Analysis] Starting analysis for ad: ${ad.name}`);
        const genAI = new GoogleGenAI({ apiKey: geminiApiKey });

        // Check if video or image
        if (creative.video_id) {
            console.log(`[Creative Analysis] Video detected for ${ad.name}, video_id: ${creative.video_id}`);
            // Fetch video URL from Meta - try multiple fields
            const videoUrl = `https://graph.facebook.com/v19.0/${creative.video_id}?fields=source,permalink_url,embed_html,picture&access_token=${fbAccessToken}`;
            const videoResponse = await fetch(videoUrl);
            const videoData = await videoResponse.json();

            console.log(`[Creative Analysis] Video API response for ${ad.name}:`, JSON.stringify(videoData));

            // Try to get video source URL through multiple methods
            let videoSourceUrl = videoData.source;

            // Method 1: Check if source is directly available
            if (!videoSourceUrl && creative.effective_instagram_media_id) {
                console.log(`[Creative Analysis] Trying Instagram media ID for ${ad.name}...`);
                try {
                    const igMediaUrl = `https://graph.facebook.com/v19.0/${creative.effective_instagram_media_id}?fields=media_url&access_token=${fbAccessToken}`;
                    const igResponse = await fetch(igMediaUrl);
                    const igData = await igResponse.json();
                    if (igData.media_url) {
                        videoSourceUrl = igData.media_url;
                        console.log(`[Creative Analysis] Got video from Instagram media ID for ${ad.name}`);
                    }
                } catch (err) {
                    console.log(`[Creative Analysis] Instagram media ID failed for ${ad.name}`);
                }
            }

            // If we have video source URL, download and analyze it
            if (videoSourceUrl) {
                console.log(`[Creative Analysis] Downloading video for ${ad.name}...`);
                const videoFileResponse = await fetch(videoSourceUrl);
                const videoArrayBuffer = await videoFileResponse.arrayBuffer();

                // Create Blob for upload
                const videoBlob = new Blob([videoArrayBuffer], { type: 'video/mp4' });

                console.log(`[Creative Analysis] Uploading video to Gemini for ${ad.name}...`);
                // Upload to Gemini Files API
                const uploadResult = await genAI.files.upload({
                    file: videoBlob
                });

                console.log(`[Creative Analysis] Waiting for file to be processed for ${ad.name}...`);
                // Wait for file to be ACTIVE (poll status)
                let fileReady = false;
                let attempts = 0;
                const maxAttempts = 10; // Max 10 seconds

                while (!fileReady && attempts < maxAttempts) {
                    await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second

                    try {
                        const fileStatus = await genAI.files.get({ name: uploadResult.name });
                        if (fileStatus.state === 'ACTIVE') {
                            fileReady = true;
                            console.log(`[Creative Analysis] File ready for ${ad.name} after ${attempts + 1}s`);
                        }
                    } catch (err) {
                        console.log(`[Creative Analysis] File status check failed, attempt ${attempts + 1}`);
                    }

                    attempts++;
                }

                if (!fileReady) {
                    console.log(`[Creative Analysis] File not ready after ${maxAttempts}s for ${ad.name}, skipping...`);
                    await genAI.files.delete({ name: uploadResult.name });
                    return null;
                }

                console.log(`[Creative Analysis] Analyzing video with Gemini 3 Pro for ${ad.name}...`);
                // Initial analysis - ULTRA SHORT (target: 70 words per ad, 210 total for 3 ads)
                const prompt = `Analisa video iklan ini (${ad.purchases} purchases, ROAS ${ad.roas.toFixed(2)}x).

MESTI 70 patah perkataan SAHAJA. Format:

*Hook:* (30 words - apa yang stop scroll)
*Emosi:* (30 words - emosi yang drive action)

PERATURAN: Terus jawab, JANGAN intro. BM ringkas.`;

                const result = await genAI.models.generateContent({
                    model: 'gemini-3-flash-preview',
                    contents: [
                        { text: prompt },
                        { fileData: { fileUri: uploadResult.uri, mimeType: 'video/mp4' } }
                    ]
                });

                // Delete uploaded file
                await genAI.files.delete({ name: uploadResult.name });

                console.log(`[Creative Analysis] ✅ Video analysis complete for ${ad.name}`);
                return result.text || null;
            }

            // Fallback to thumbnail if no video source available
            if (!videoSourceUrl) {
                console.log(`[Creative Analysis] No video source URL for ${ad.name}. Using thumbnail image instead...`);

                // Use video thumbnail from Meta API response
                const thumbnailUrl = videoData.picture || creative.image_url;

                if (thumbnailUrl) {
                    console.log(`[Creative Analysis] Analyzing thumbnail image for ${ad.name}`);
                    const imageResponse = await fetch(thumbnailUrl);
                    const imageBuffer = await imageResponse.arrayBuffer();
                    const base64Image = Buffer.from(imageBuffer).toString('base64');

                    const prompt = `Analisa image iklan ini (${ad.purchases} purchases, ROAS ${ad.roas.toFixed(2)}x).

MESTI 70 patah perkataan SAHAJA. Format:

*Hook:* (30 words - visual yang grab attention)
*Emosi:* (30 words - emosi yang drive action)

PERATURAN: Terus jawab, JANGAN intro. BM ringkas.`;

                    const result = await genAI.models.generateContent({
                        model: 'gemini-3-flash-preview',
                        contents: [
                            { text: prompt },
                            { inlineData: { mimeType: 'image/jpeg', data: base64Image } }
                        ]
                    });

                    console.log(`[Creative Analysis] ✅ Thumbnail analysis complete for ${ad.name}`);
                    return result.text || null;
                }

                return null;
            }

        } else if (creative.image_url) {
            console.log(`[Creative Analysis] Image detected for ${ad.name}`);
            // Download image
            const imageResponse = await fetch(creative.image_url);
            const imageBuffer = await imageResponse.arrayBuffer();
            const base64Image = Buffer.from(imageBuffer).toString('base64');

            console.log(`[Creative Analysis] Analyzing image with Gemini 3 Flash for ${ad.name}...`);
            // Analyze image - ULTRA SHORT (70 words)
            const prompt = `Analisa poster iklan ini (${ad.purchases} purchases, ROAS ${ad.roas.toFixed(2)}x).

MESTI 70 patah perkataan SAHAJA. Format:

*Hook:* (30 words - visual yang grab attention)
*Emosi:* (30 words - emosi yang drive action)

PERATURAN: Terus jawab, JANGAN intro. BM ringkas.`;

            const result = await genAI.models.generateContent({
                model: 'gemini-3-flash-preview',  // Gemini 3 Pro - Latest Pro model (Jan 2026)
                contents: [
                    { text: prompt },
                    { inlineData: { mimeType: 'image/jpeg', data: base64Image } }
                ]
            });

            console.log(`[Creative Analysis] ✅ Image analysis complete for ${ad.name}`);
            return result.text || null;
        }

        console.log(`[Creative Analysis] No video or image found for ${ad.name}`);
        return null;
    } catch (error) {
        console.error(`[Creative Analysis] ❌ Failed to analyze creative for ad "${ad.name}": `, error);
        return null; // Graceful fallback
    }
}

async function processScheduledAnalysis(schedule: any, geminiApiKey: string) {
    // Schedule data from analysis_schedules table
    const {
        fb_id,
        ad_account_id,
        telegram_bot_token,
        telegram_chat_id,
        fb_access_token
    } = schedule;

    if (!fb_access_token || !ad_account_id) {
        throw new Error(`Missing credentials for schedule ${fb_id}`);
    }

    // Fetch account name and ads from Meta API
    const actId = ad_account_id.startsWith('act_') ? ad_account_id : `act_${ad_account_id}`;

    const today = new Date();
    const sevenDaysAgo = new Date(today);
    sevenDaysAgo.setDate(today.getDate() - 6);

    const formatDate = (d: Date) => d.toISOString().split('T')[0];
    const formatDateMY = (d: Date) => {
        const day = String(d.getDate()).padStart(2, '0');
        const month = String(d.getMonth() + 1).padStart(2, '0');
        const year = d.getFullYear();
        return `${day}/${month}/${year}`;
    };

    const startDateStr = formatDate(sevenDaysAgo);
    const endDateStr = formatDate(today);
    const startDateMY = formatDateMY(sevenDaysAgo);
    const endDateMY = formatDateMY(today);

    // Fetch Account Name
    let accountName = ad_account_id;
    try {
        const accountInfoUrl = `https://graph.facebook.com/v19.0/${actId}?fields=name&access_token=${fb_access_token}`;
        const accountInfoResponse = await fetch(accountInfoUrl);
        const accountInfo = await accountInfoResponse.json();
        if (accountInfo.name) accountName = accountInfo.name;
    } catch (e) {
        console.warn(`Failed to fetch account name for ${actId}`);
    }

    const timeRangeObj = JSON.stringify({
        since: startDateStr,
        until: endDateStr
    });

    const insightsQuery = `insights.time_range(${timeRangeObj}){spend,impressions,clicks,cpc,ctr,actions,action_values}`;
    const creativeFields = 'creative{video_id,image_url,thumbnail_url,effective_instagram_media_id,object_story_spec}';
    const fields = ['id', 'name', 'status', 'effective_status', creativeFields, insightsQuery].join(',');
    const filtering = encodeURIComponent(`[{"field":"effective_status","operator":"IN","value":["ACTIVE","PAUSED","CAMPAIGN_PAUSED","ADSET_PAUSED"]}]`);

    const metaUrl = `https://graph.facebook.com/v19.0/${actId}/ads?fields=${encodeURIComponent(fields)}&access_token=${fb_access_token}&limit=50&filtering=${filtering}`;

    console.log(`[Cron] Fetching ads for account: ${actId}`);

    const metaResponse = await fetch(metaUrl);
    const metaData = await metaResponse.json();

    console.log(`[Cron] Meta API: ads=${metaData.data?.length || 0}, error=${metaData.error?.message || 'none'}`);

    if (metaData.error) {
        throw new Error(metaData.error.message);
    }

    // Parse ads
    const ads = (metaData.data || []).map((ad: any) => {
        const insights = ad.insights?.data?.[0] || {};
        const spend = parseFloat(insights.spend || '0');
        const purchaseValue = insights.action_values?.find((a: any) => a.action_type === 'purchase')?.value || 0;
        const revenue = parseFloat(purchaseValue || '0');

        const purchaseActionTypes = ['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase'];
        let purchaseCount = 0;
        if (insights.actions && Array.isArray(insights.actions)) {
            for (const actionType of purchaseActionTypes) {
                const found = insights.actions.find((a: any) => a.action_type === actionType);
                if (found && found.value) {
                    purchaseCount = parseInt(found.value);
                    break;
                }
            }
        }

        return {
            id: ad.id,
            name: ad.name,
            spend,
            roas: spend > 0 ? (revenue / spend) : 0,
            ctr: parseFloat(insights.ctr || '0'),
            purchases: purchaseCount,
            creative: ad.creative || null
        };
    });

    const adsWithSpend = ads.filter((a: any) => a.spend > 0);
    console.log(`[Cron] Total ads: ${ads.length}, Ads with spend: ${adsWithSpend.length}`);

    const topAds = adsWithSpend.sort((a: any, b: any) => b.purchases - a.purchases || b.roas - a.roas).slice(0, 3);

    if (topAds.length === 0) {
        await sendTelegram(telegram_bot_token, telegram_chat_id,
            `📊 *Report : ${accountName}*\n\npast 7 Days\n(${startDateMY} - ${endDateMY})\n\nTiada iklan dengan spend dalam 7 hari lepas.`);
        return;
    }

    // Calculate CPA for each ad
    topAds.forEach((ad: any) => {
        ad.cpa = ad.purchases > 0 ? ad.spend / ad.purchases : 0;
    });

    await supabase.from('ads_cache').upsert({
        chat_id: String(telegram_chat_id),
        fb_access_token,
        telegram_bot_token,
        ads_data: JSON.stringify(topAds.slice(0, 3).map((ad: any) => ({
            id: ad.id,
            name: ad.name,
            spend: ad.spend,
            roas: ad.roas,
            purchases: ad.purchases,
            cpa: ad.cpa,
            videoId: ad.creative?.video_id || null,
            imageUrl: ad.creative?.image_url || null,
            thumbnailUrl: ad.creative?.thumbnail_url || null
        }))),
        updated_at: new Date().toISOString()
    }, { onConflict: 'chat_id' });

    const emojis = ['🥇', '🥈', '🥉'];

    // --- STEP 1: Send basic stats report FIRST (fast, always succeeds) ---
    // This ensures user always receives SOMETHING even if AI analysis times out
    // Build buttons: Bedah + Prompt
    const bedahButtons = topAds.map((ad: any, i: number) => {
        const videoId = ad.creative?.video_id || null;
        const igMediaId = ad.creative?.effective_instagram_media_id || null;
        let mediaId: string;
        if (videoId && igMediaId) {
            mediaId = `i${igMediaId}`;
        } else if (videoId) {
            mediaId = `v${videoId}`;
        } else if (ad.id) {
            mediaId = `x${ad.id}`;
        } else {
            mediaId = 'none';
        }
        return {
            text: `🔍 Bedah ${i + 1}`,
            callback_data: `bedah_${i}_${mediaId}_${(ad.name || '').substring(0, 8)}`
        };
    });

    const promptButtons = topAds.map((ad: any, i: number) => {
        const videoId = ad.creative?.video_id || null;
        const igMediaId = ad.creative?.effective_instagram_media_id || null;
        let mediaId: string;
        if (videoId && igMediaId) {
            mediaId = `i${igMediaId}`;
        } else if (videoId) {
            mediaId = `v${videoId}`;
        } else if (ad.id) {
            mediaId = `x${ad.id}`;
        } else {
            mediaId = 'none';
        }
        return {
            text: `📝 Prompt ${i + 1}`,
            callback_data: `p_${i}_${mediaId}_${(ad.name || '').substring(0, 8)}`
        };
    });

    let basicReport = `📊 *Report : ${accountName}*\npast 7 Days\n(${startDateMY} - ${endDateMY})\n\n`;
    basicReport += `*Top 3 Win Ads*\n`;
    topAds.forEach((ad: any, i: number) => {
        basicReport += `${emojis[i]} ${ad.name}\n   ${ad.purchases} purch | ${ad.roas.toFixed(2)}x ROAS | RM${ad.cpa.toFixed(2)} CPA\n`;
    });
    basicReport += `\n🧠 *Agent next move:* Klik *Prompt* untuk auto-generate creative baru daripada winning pattern, kemudian approve dan launch guna Ad Template.\n`;
    basicReport += `\n_Klik button untuk bedah creative atau generate prompt._`;

    console.log(`[Cron] Sending report with buttons...`);
    const telegramData = await sendTelegramWithButtons(telegram_bot_token, telegram_chat_id, basicReport, [bedahButtons, promptButtons]);
    const historySave = await saveWinningAdsAnalysis({
        fbId: fb_id,
        chatId: String(telegram_chat_id),
        telegramMessageId: telegramData?.result?.message_id ? String(telegramData.result.message_id) : undefined,
        adAccountId: actId,
        adAccountName: accountName,
        reportWindow: 'last_7d',
        reportStartDate: startDateStr,
        reportEndDate: endDateStr,
        summaryText: basicReport,
        topAds: topAds.slice(0, 3),
        rawPayload: {
            source: 'cron-telegram',
            accountName,
            dateRange: { since: startDateStr, until: endDateStr }
        }
    });
    if (!historySave.success) {
        await sendTelegram(
            telegram_bot_token,
            telegram_chat_id,
            `⚠️ *History save failed*\n\nReport dah dihantar, tapi data tak masuk Supabase history.\n\nError: \`${String(historySave.error || 'Unknown error').slice(0, 300)}\``
        );
    }
    console.log(`[Cron] ✅ Report sent!`);
}



async function sendTelegram(botToken: string, chatId: string, text: string) {
    console.log(`[Telegram Debug] Bot token prefix: ${botToken?.substring(0, 10)}..., Chat ID: ${chatId}`);
    const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: chatId,
            text: text,
            parse_mode: 'Markdown'
        })
    });
    const data = await response.json();
    if (!data.ok) {
        console.error(`[Telegram Debug] Error response:`, JSON.stringify(data));
        throw new Error(data.description || 'Telegram send failed');
    }
}

async function sendTelegramWithButtons(botToken: string, chatId: string, text: string, buttons: any[][]) {
    const url = `https://api.telegram.org/bot${botToken}/sendMessage`;
    const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: chatId,
            text: text,
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: buttons
            }
        })
    });
    const data = await response.json();
    if (!data.ok) {
        console.error('[Cron Telegram] Telegram send error:', data);
        throw new Error(data.description || 'Telegram send failed');
    }
    return data;
}
