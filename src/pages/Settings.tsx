import React, { useState, useEffect, useRef } from 'react';
import { useSettings } from '../App';
import { useToast } from '../contexts/ToastContext';
import { AiProvider } from '../types';
import { Save, Key, Shield, Info, RefreshCw, Server, Eye, EyeOff, Download, Upload, FileJson, Send, Copy, Check, Bot, ChevronDown, ChevronUp, CreditCard, Calendar, XCircle } from 'lucide-react';
import { getAvailableModels } from '../services/aiService';
import { getPages, getPixels } from '../services/metaService';

const Settings: React.FC = () => {
  const { settings, updateSettings } = useSettings();
  const { showToast } = useToast();
  const [localSettings, setLocalSettings] = useState(settings);
  const [loadingModels, setLoadingModels] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [showKey, setShowKey] = useState(false);
  const [showTelegramToken, setShowTelegramToken] = useState(false);
  const [testingTelegram, setTestingTelegram] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [fbPages, setFbPages] = useState<{ id: string; name: string }[]>([]);
  const [loadingPages, setLoadingPages] = useState(false);
  const [fbPixels, setFbPixels] = useState<{ id: string; name: string }[]>([]);
  const [loadingPixels, setLoadingPixels] = useState(false);
  const [copiedFbId, setCopiedFbId] = useState(false);
  const [showApiDocs, setShowApiDocs] = useState(false);

  // Subscription (dummy payment phase)
  type SubInfo = { expiresAt: string | null; status: string; active: boolean; daysLeft: number | null; priceMyr: number; paymentMode: string };
  const [sub, setSub] = useState<SubInfo | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subBusy, setSubBusy] = useState<'topup' | 'cancel' | null>(null);
  const [topupMonths, setTopupMonths] = useState(1);

  const loadSubscription = async () => {
    if (!settings.userId) return;
    setSubLoading(true);
    try {
      const res = await fetch(`/api/settings-api?action=subscription&fbId=${encodeURIComponent(settings.userId)}`);
      const data = await res.json();
      if (!data.error) setSub(data);
    } catch (e) {
      console.warn('Failed to load subscription', e);
    } finally {
      setSubLoading(false);
    }
  };

  useEffect(() => { loadSubscription(); }, [settings.userId]);

  // Returning from Billplz: Billplz confirms the payment to the server in the background,
  // so re-check a few times before showing the new expiry.
  useEffect(() => {
    const m = window.location.hash.match(/[?&]payment=(\w+)/);
    if (!m) return;
    const status = m[1];
    window.history.replaceState(null, '', window.location.pathname + '#/settings');
    if (status === 'success') {
      showToast('Payment received. Updating your subscription...', 'success');
      [2000, 6000, 12000].forEach(ms => setTimeout(loadSubscription, ms));
    } else if (status === 'failed') {
      showToast('Payment was not completed.', 'error');
    }
  }, []);

  const handleTopup = async () => {
    if (!settings.userId) return;
    const price = (sub?.priceMyr || 50) * topupMonths;
    if (sub?.paymentMode === 'billplz') {
      if (!window.confirm(`Top up ${topupMonths} month(s) for RM${price}?\n\nYou will be redirected to Billplz to pay.`)) return;
      setSubBusy('topup');
      try {
        const res = await fetch('/api/billplz?action=create', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fbId: settings.userId, months: topupMonths })
        });
        const data = await res.json();
        if (data.billUrl) { window.location.href = data.billUrl; return; }
        showToast(data.error || 'Could not start payment', 'error');
      } catch (e) { showToast('Network error starting payment', 'error'); }
      setSubBusy(null);
      return;
    }
    if (!window.confirm(`Top up ${topupMonths} month(s) for RM${price}?\n\n(DUMMY payment — no real charge yet)`)) return;
    setSubBusy('topup');
    try {
      const res = await fetch('/api/settings-api?action=subscription-topup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fbId: settings.userId, months: topupMonths })
      });
      const data = await res.json();
      if (data.success) { setSub(data); showToast(`Top-up success (dummy): +${topupMonths} month(s)`, 'success'); }
      else showToast(data.error || 'Top-up failed', 'error');
    } catch (e) { showToast('Network error during top-up', 'error'); }
    finally { setSubBusy(null); }
  };

  const handleCancelSub = async () => {
    if (!settings.userId) return;
    if (!window.confirm('Cancel subscription? You keep access until the current expiry date.')) return;
    setSubBusy('cancel');
    try {
      const res = await fetch('/api/settings-api?action=subscription-cancel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fbId: settings.userId })
      });
      const data = await res.json();
      if (data.success) { setSub(data); showToast('Subscription cancelled. Access remains until expiry.', 'success'); }
      else showToast(data.error || 'Cancel failed', 'error');
    } catch (e) { showToast('Network error during cancel', 'error'); }
    finally { setSubBusy(null); }
  };

  useEffect(() => {
    const fetchModels = async () => {
      if (localSettings.selectedAiProvider === AiProvider.FREE) {
        setAvailableModels([]);
        return;
      }
      setLoadingModels(true);
      const models = await getAvailableModels(
        localSettings.selectedAiProvider,
        localSettings.apiKey
      );
      setAvailableModels(models);
      if (models.length > 0 && !models.includes(localSettings.selectedModel)) {
        setLocalSettings(prev => ({ ...prev, selectedModel: models[0] }));
      }
      setLoadingModels(false);
    };

    const timeoutId = setTimeout(() => {
      fetchModels();
    }, 500);

    return () => clearTimeout(timeoutId);
  }, [localSettings.selectedAiProvider, localSettings.apiKey]);

  // Fetch Facebook Pages for dropdown
  useEffect(() => {
    const fetchPages = async () => {
      if (!settings.fbAccessToken || settings.fbAccessToken === 'dummy_token') return;
      setLoadingPages(true);
      try {
        const pagesData = await getPages(settings.fbAccessToken);
        setFbPages(pagesData.map((p: any) => ({ id: p.id, name: p.name })));
      } catch (err) {
        console.error('Failed to fetch pages:', err);
      }
      setLoadingPages(false);
    };
    fetchPages();
  }, [settings.fbAccessToken]);

  // Fetch Facebook Pixels for dropdown
  useEffect(() => {
    const fetchPixels = async () => {
      if (!settings.fbAccessToken || settings.fbAccessToken === 'dummy_token' || !settings.adAccountId) return;
      setLoadingPixels(true);
      try {
        const pixelsData = await getPixels(settings.adAccountId, settings.fbAccessToken);
        setFbPixels(pixelsData.map((p: any) => ({ id: p.id, name: p.name })));
      } catch (err) {
        console.error('Failed to fetch pixels:', err);
      }
      setLoadingPixels(false);
    };
    fetchPixels();
  }, [settings.fbAccessToken, settings.adAccountId]);

  // Fetch existing Telegram settings from database (source of truth)
  useEffect(() => {
    const fetchTelegramSettings = async () => {
      if (!settings.userId) return;
      try {
        const res = await fetch(`/api/analyze-telegram?action=get-schedule&fbId=${settings.userId}`);
        if (res.ok) {
          // Check if response is JSON before parsing
          const contentType = res.headers.get('content-type');
          if (contentType && contentType.includes('application/json')) {
            const data = await res.json();
            const schedule = data.schedule;
            if (schedule && schedule.telegram_bot_token && schedule.telegram_chat_id) {
              // Only update if localStorage doesn't have values OR they're different
              if (!localSettings.telegramBotToken || !localSettings.telegramChatId) {
                setLocalSettings(prev => ({
                  ...prev,
                  telegramBotToken: schedule.telegram_bot_token,
                  telegramChatId: schedule.telegram_chat_id
                }));
                console.log('📦 Loaded Telegram settings from database');
              }
              if (!settings.telegramBotToken || !settings.telegramChatId) {
                updateSettings({
                  telegramBotToken: schedule.telegram_bot_token,
                  telegramChatId: schedule.telegram_chat_id
                });
              }
            }
          } else {
            console.warn('get-schedule returned non-JSON response');
          }
        }
      } catch (err) {
        console.warn('Failed to fetch Telegram settings from DB:', err);
      }
    };
    fetchTelegramSettings();
  }, [settings.userId]);

  const handleSave = async () => {
    const cleanSettings = { ...localSettings };
    if (cleanSettings.apiKey) {
      cleanSettings.apiKey = cleanSettings.apiKey.trim();
    }
    setLocalSettings(cleanSettings);
    updateSettings(cleanSettings);

    // Save Telegram settings to Supabase for bot usage, but keep the 8AM daily report disabled.
    // IMPORTANT: Use userId (FB user ID) to match what Connect.tsx saves
    if (cleanSettings.telegramBotToken && cleanSettings.telegramChatId && settings.userId) {
      try {
        await fetch('/api/analyze-telegram?action=save-schedule', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fbId: settings.userId, // Use userId, not fbAppId!
            fbAccessToken: settings.fbAccessToken,
            adAccountId: settings.adAccountId,
            telegramBotToken: cleanSettings.telegramBotToken,
            telegramChatId: cleanSettings.telegramChatId,
            scheduleTime: '08:00',
            isEnabled: false,
            // Add default campaign settings for Telegram bot launch
            pageId: cleanSettings.defaultPageId,
            pixelId: cleanSettings.defaultPixelId,
            websiteUrl: cleanSettings.defaultWebsiteUrl
          })
        });
        console.log('Telegram settings saved with 8AM daily report disabled (userId:', settings.userId, ')');
      } catch (err) {
        console.warn('Failed to save Telegram settings for bot usage:', err);
      }
    }



    showToast('Settings Saved Successfully', 'success');
  };

  const handleTestTelegram = async () => {
    if (!localSettings.telegramBotToken || !localSettings.telegramChatId) {
      showToast('Please enter Bot Token and Chat ID', 'error');
      return;
    }

    setTestingTelegram(true);
    setTestingTelegram(true);

    try {
      const response = await fetch('/api/analyze-telegram?action=send-message', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatId: localSettings.telegramChatId,
          botToken: localSettings.telegramBotToken,
          message: '✅ *Ads Rocket Connected!*\n\nYour Telegram integration is working correctly.'
        })
      });

      const data = await response.json();

      if (data.success) {
        showToast('Test message sent! Check your Telegram.', 'success');
      } else {
        showToast(data.error || 'Failed to send message', 'error');
      }
    } catch (err: any) {
      showToast(err.message || 'Connection failed', 'error');
    } finally {
      setTestingTelegram(false);
    }
  };

  const handleExportData = () => {
    const dataToExport = {
      settings: localStorage.getItem('ar_settings'),
      auth: localStorage.getItem('ar_auth'),
      templates: localStorage.getItem('ar_templates'),
      comment_templates: localStorage.getItem('ar_comment_templates'),
      published_comments: localStorage.getItem('ar_published_comments'),
      exportDate: new Date().toISOString(),
      version: '2.0'
    };

    const blob = new Blob([JSON.stringify(dataToExport, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `AdsRocket_Backup_${new Date().toISOString().split('T')[0]}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleImportClick = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target?.result as string);
        if (!json.version) throw new Error("Invalid backup file format.");
        if (json.settings) localStorage.setItem('ar_settings', json.settings);
        if (json.auth) localStorage.setItem('ar_auth', json.auth);
        if (json.templates) localStorage.setItem('ar_templates', json.templates);
        if (json.comment_templates) localStorage.setItem('ar_comment_templates', json.comment_templates);
        if (json.published_comments) localStorage.setItem('ar_published_comments', json.published_comments);
        showToast('Data restored successfully! Reloading...', 'success');
        setTimeout(() => {
          window.location.reload();
        }, 1500);
      } catch (err) {
        showToast('Failed to restore data. Invalid file.', 'error');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="max-w-3xl mx-auto pb-20 relative">


      <h1 className="text-2xl font-bold text-slate-800 mb-8">Settings & Configuration</h1>

      <div className="space-y-6">

        {/* Account Status - Hidden for now
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
            <Shield size={20} className="text-indigo-600" /> Account Status
          </h2>
          <div className="grid gap-6 md:grid-cols-2">
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1">Business Name</label>
              <input
                type="text"
                value={localSettings.businessName}
                readOnly
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-800 focus:outline-none cursor-not-allowed font-medium"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1">Connection</label>
              <div className="w-full bg-green-50 border border-green-200 rounded-lg px-4 py-2.5 text-green-700 flex items-center gap-2 font-medium">
                <span className="w-2 h-2 rounded-full bg-green-500"></span>
                Meta Ads API Connected
              </div>
            </div>
          </div>
        </div>
        */}

        {/* Subscription */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-1 flex items-center gap-2">
            <CreditCard size={20} className="text-indigo-600" /> Subscription
          </h2>
          <p className="text-sm text-slate-500 mb-4">RM{sub?.priceMyr || 50}/month — unlocks the API (AI agent / Codex) and all features.</p>

          {sub?.paymentMode === 'disabled' && (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs px-3 py-2 rounded-lg mb-4">
              Online top-up is not available yet. Contact admin to renew your subscription.
            </div>
          )}
          {sub?.paymentMode === 'dummy' && (
            <div className="bg-amber-50 border border-amber-200 text-amber-800 text-xs px-3 py-2 rounded-lg mb-4">
              Test mode: payment is a DUMMY. No real money is charged yet.
            </div>
          )}

          {!settings.userId ? (
            <p className="text-sm text-slate-500">Connect your Meta account to manage your subscription.</p>
          ) : subLoading && !sub ? (
            <p className="text-sm text-slate-500">Loading subscription...</p>
          ) : (
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5">
                <Calendar size={16} className="text-slate-400" />
                <span className="text-sm text-slate-500">Expiry:</span>
                <span className="text-sm font-semibold text-slate-800">
                  {sub?.expiresAt
                    ? new Date(sub.expiresAt).toLocaleDateString('en-MY', { year: 'numeric', month: 'short', day: 'numeric' })
                    : 'Not set'}
                </span>
                {sub?.expiresAt && (
                  <span className={`ml-auto text-xs font-medium px-2 py-0.5 rounded-full border ${
                    !sub.active ? 'bg-red-50 text-red-600 border-red-200'
                    : sub.status === 'cancelled' ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : 'bg-green-50 text-green-600 border-green-200'}`}>
                    {!sub.active ? 'Expired' : sub.status === 'cancelled' ? `Cancelled · ${sub.daysLeft}d left` : `Active · ${sub.daysLeft}d left`}
                  </span>
                )}
              </div>
              <select
                value={topupMonths}
                onChange={(e) => setTopupMonths(parseInt(e.target.value, 10))}
                className="border border-slate-200 rounded-lg px-3 py-2.5 text-sm bg-white"
              >
                {[1, 3, 6, 12].map(m => <option key={m} value={m}>{m} month{m > 1 ? 's' : ''} · RM{m * (sub?.priceMyr || 50)}</option>)}
              </select>
              <button
                onClick={handleTopup}
                disabled={subBusy !== null || (sub?.paymentMode !== 'dummy' && sub?.paymentMode !== 'billplz')}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 disabled:opacity-50"
              >
                <CreditCard size={16} /> {subBusy === 'topup' ? 'Processing...' : 'Top Up'}
              </button>
              {sub?.expiresAt && sub.status !== 'cancelled' && sub.active && (
                <button
                  onClick={handleCancelSub}
                  disabled={subBusy !== null}
                  className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-red-200 text-red-600 bg-red-50 text-sm font-semibold hover:bg-red-100 disabled:opacity-50"
                >
                  <XCircle size={16} /> {subBusy === 'cancel' ? 'Cancelling...' : 'Cancel Subscription'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* AI Agent Configuration */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm relative overflow-hidden">
          <div className="absolute top-0 right-0 w-32 h-32 bg-indigo-50 rounded-full blur-3xl -mr-10 -mt-10 opacity-60"></div>
          
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2 relative z-10">
            <Bot size={20} className="text-indigo-600" /> API Access
          </h2>
          
          <div className="bg-indigo-50/50 border border-indigo-100 p-4 rounded-lg mb-4 flex items-start gap-3 relative z-10">
            <Info className="text-indigo-600 flex-shrink-0 mt-0.5" size={18} />
            <div className="text-sm text-indigo-900 flex items-center h-full">
              <p className="font-medium">Connect your custom AI Agent (like Hermes/ChatGPT/Openclaw)</p>
            </div>
          </div>

          <div className="relative z-10 mb-4">
            <label className="block text-sm font-medium text-slate-500 mb-1">Your Facebook ID (fbId)</label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={settings.userId || 'Not connected'}
                readOnly
                className="flex-1 bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-700 font-mono text-sm focus:outline-none"
              />
              <button
                onClick={() => {
                  if (settings.userId) {
                    navigator.clipboard.writeText(settings.userId);
                    setCopiedFbId(true);
                    showToast('Facebook ID copied to clipboard!', 'success');
                    setTimeout(() => setCopiedFbId(false), 2000);
                  }
                }}
                disabled={!settings.userId}
                className="flex items-center justify-center w-11 h-11 bg-white border border-slate-200 text-slate-600 rounded-lg hover:bg-slate-50 hover:text-indigo-600 transition-colors disabled:opacity-50 disabled:cursor-not-allowed shrink-0 shadow-sm"
                title="Copy FB ID"
              >
                {copiedFbId ? <Check size={18} className="text-green-600" /> : <Copy size={18} />}
              </button>
            </div>
          </div>

          {/* API Documentation Dropdown */}
          <div className="relative z-10 border border-slate-200 rounded-lg overflow-hidden">
            <button
              onClick={() => setShowApiDocs(!showApiDocs)}
              className="w-full flex items-center justify-between px-4 py-3 bg-slate-50 hover:bg-slate-100 transition-colors text-left"
            >
              <span className="font-medium text-slate-700">How to use</span>
              {showApiDocs ? <ChevronUp size={18} className="text-slate-500" /> : <ChevronDown size={18} className="text-slate-500" />}
            </button>
            
            {showApiDocs && (
              <div className="p-4 bg-slate-900 text-slate-300 text-xs font-mono overflow-x-auto">
                <pre className="whitespace-pre-wrap">
{`# META ADS API INTERACTION GUIDELINES

You are strictly prohibited from interacting with \`graph.facebook.com\` directly. All Meta Graph API requests (read and write) MUST be routed through the Ads Rocket Server-Side Proxy to ensure token security.

**Proxy Base URL:** \`https://ads-rocket.vercel.app/api/meta-proxy\`

You do not need an \`access_token\`. Instead, you MUST provide the user's \`fbId\` (Facebook ID) in every request. The backend will securely attach the correct token before forwarding to Meta.

### 1. READ Operations (GET)
To fetch data, make a GET request and pass \`fbId\`, \`graphPath\`, and any Meta parameters in the query string.
- Example: Fetching campaigns
  GET https://ads-rocket.vercel.app/api/meta-proxy?fbId=123456789&graphPath=act_987654321/campaigns&fields=id,name,status

### 2. WRITE Operations (POST)
To create or update data, make a POST request with a JSON body containing \`fbId\`, \`graphPath\`, and \`params\`.
- Example: Creating a Campaign
  POST https://ads-rocket.vercel.app/api/meta-proxy
  Content-Type: application/json
  Body:
  {
    "fbId": "123456789",
    "graphPath": "act_987654321/campaigns",
    "params": {
      "name": "Hermes AI Campaign",
      "objective": "OUTCOME_SALES",
      "status": "PAUSED",
      "special_ad_categories": []
    }
  }

### 3. ACTION HANDLERS
The proxy handles standard actions exactly like Meta Graph API. 
- If a task requires \`graphPath: "{ad_id}/comments"\`, you just send the message in \`params\`.
- If a task requires updating budget, send \`graphPath: "{adset_id}"\` and \`params: { daily_budget: 5000 }\`.

Always analyze the response. If \`"error"\` is present, handle it gracefully and inform the user.

### 4. SUBSCRIPTION
API access requires an active Ads Rocket subscription (RM50/month). If the proxy returns HTTP 402 with code SUBSCRIPTION_EXPIRED, stop and show the user exactly: "Subscription expired. Please contact Ads Rocket admin."`}
                </pre>
              </div>
            )}
          </div>
        </div>

        {/* Rapid Creator Configuration */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
            <Server size={20} className="text-indigo-600" /> Rapid Creator Defaults
          </h2>
          <div className="bg-blue-50 border border-blue-100 p-4 rounded-lg mb-6 flex items-start gap-3">
            <Info className="text-blue-600 flex-shrink-0 mt-0.5" size={18} />
            <p className="text-sm text-blue-900">
              Set default website URL, Facebook Page, and Pixel for Rapid Campaign. These will be pre-filled when you create new ads.
            </p>
          </div>
          <div className="grid gap-6 md:grid-cols-3">
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1">Default Website URL</label>
              <input
                type="url"
                value={localSettings.defaultWebsiteUrl || ''}
                onChange={(e) => setLocalSettings({ ...localSettings, defaultWebsiteUrl: e.target.value })}
                placeholder="https://example.com"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all placeholder-slate-400"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1 flex items-center gap-2">
                Default Facebook Page
                {loadingPages && <RefreshCw size={12} className="animate-spin text-blue-500" />}
              </label>
              <select
                value={localSettings.defaultPageId || ''}
                onChange={(e) => setLocalSettings({ ...localSettings, defaultPageId: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all appearance-none cursor-pointer"
              >
                <option value="">Select a page...</option>
                {fbPages.map(page => (
                  <option key={page.id} value={page.id}>{page.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1 flex items-center gap-2">
                Default Pixel
                {loadingPixels && <RefreshCw size={12} className="animate-spin text-blue-500" />}
              </label>
              <select
                value={localSettings.defaultPixelId || ''}
                onChange={(e) => setLocalSettings({ ...localSettings, defaultPixelId: e.target.value })}
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all appearance-none cursor-pointer"
              >
                <option value="">Select a pixel...</option>
                {fbPixels.map(pixel => (
                  <option key={pixel.id} value={pixel.id}>{pixel.name}</option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Naming Convention Templates */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
            <Key size={20} className="text-purple-600" /> Naming Convention
          </h2>
          <div className="bg-purple-50 border border-purple-100 p-4 rounded-lg mb-6 flex items-start gap-3">
            <Info className="text-purple-600 flex-shrink-0 mt-0.5" size={18} />
            <div className="text-sm text-purple-900">
              <p className="mb-2">Set naming templates for your ads. Use these parameters:</p>
              <p className="text-purple-700 font-mono text-xs">&lt;date&gt; &lt;nama_file&gt; &lt;campaign&gt; &lt;adset&gt; &lt;objective&gt;</p>
            </div>
          </div>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1">Campaign Naming Template</label>
              <input
                type="text"
                value={localSettings.namingCampaign || ''}
                onChange={(e) => setLocalSettings({ ...localSettings, namingCampaign: e.target.value })}
                placeholder="<date> | <objective> - My Campaign"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-800 focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 outline-none transition-all placeholder-slate-400 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1">Ad Set Naming Template</label>
              <input
                type="text"
                value={localSettings.namingAdSet || ''}
                onChange={(e) => setLocalSettings({ ...localSettings, namingAdSet: e.target.value })}
                placeholder="<date> | Adset - Broad MY"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-800 focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 outline-none transition-all placeholder-slate-400 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-1">Ad Naming Template</label>
              <input
                type="text"
                value={localSettings.namingAd || ''}
                onChange={(e) => setLocalSettings({ ...localSettings, namingAd: e.target.value })}
                placeholder="<date> | CR <nama_file> CW C2"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 text-slate-800 focus:ring-2 focus:ring-purple-500/20 focus:border-purple-500 outline-none transition-all placeholder-slate-400 font-mono text-sm"
              />
            </div>
          </div>
        </div>

        {/* Data Management (Backup/Restore) */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
            <FileJson size={20} className="text-indigo-600" /> Data Management
          </h2>
          <div className="bg-slate-50 p-4 rounded-lg mb-4 text-sm text-slate-600 border border-slate-100">
            <p>Save all your settings, API keys, and templates to a file on your computer. You can use this file to restore your data later.</p>
          </div>

          <div className="flex gap-4">
            <button
              onClick={handleExportData}
              className="flex-1 bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 px-4 py-3 rounded-lg flex items-center justify-center gap-2 transition-colors font-medium shadow-sm"
            >
              <Download size={18} /> Backup Data (Download)
            </button>

            <div className="flex-1">
              <input
                type="file"
                ref={fileInputRef}
                onChange={handleFileChange}
                accept=".json"
                className="hidden"
              />
              <button
                onClick={handleImportClick}
                className="w-full bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 px-4 py-3 rounded-lg flex items-center justify-center gap-2 transition-colors font-medium shadow-sm"
              >
                <Upload size={18} /> Restore Data (Import)
              </button>
            </div>
          </div>


        </div>

        {/* Telegram Integration */}
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
            <Send size={20} className="text-blue-500" /> Telegram Integration
          </h2>
          <div className="bg-blue-50 border border-blue-100 p-4 rounded-lg mb-6 flex items-start gap-3">
            <Info className="text-blue-600 flex-shrink-0 mt-0.5" size={18} />
            <div className="text-sm text-blue-900">
              <p className="mb-2">Connect Telegram to receive AI analysis alerts for your winning ads.</p>
              <p className="text-blue-700">1. Chat <strong>@BotFather</strong> → /newbot → Get <strong>Bot Token</strong></p>
              <p className="text-blue-700">2. Chat <strong>@userinfobot</strong> → Get your <strong>Chat ID</strong></p>
            </div>
          </div>

          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-slate-500 mb-2">Bot Token</label>
              <div className="relative">
                <input
                  type={showTelegramToken ? "text" : "password"}
                  value={localSettings.telegramBotToken || ''}
                  onChange={(e) => setLocalSettings({ ...localSettings, telegramBotToken: e.target.value })}
                  placeholder="123456789:ABCdefGHIjklMNOpqrSTUvwxYZ"
                  className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 pr-12 text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all placeholder-slate-400"
                />
                <button
                  type="button"
                  onClick={() => setShowTelegramToken(!showTelegramToken)}
                  className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"
                >
                  {showTelegramToken ? <EyeOff size={20} /> : <Eye size={20} />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-500 mb-2">Chat ID</label>
              <input
                type="text"
                value={localSettings.telegramChatId || ''}
                onChange={(e) => setLocalSettings({ ...localSettings, telegramChatId: e.target.value })}
                placeholder="123456789"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all placeholder-slate-400"
              />
            </div>

            <button
              onClick={handleTestTelegram}
              disabled={testingTelegram}
              className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white px-4 py-3 rounded-lg flex items-center justify-center gap-2 transition-colors font-medium"
            >
              {testingTelegram ? (
                <><RefreshCw size={18} className="animate-spin" /> Testing...</>
              ) : (
                <><Send size={18} /> Test Connection</>
              )}
            </button>


          </div>
        </div>

        {/* AI Configuration - Hidden for now
        <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm">
          <h2 className="text-lg font-bold text-slate-800 mb-4 flex items-center gap-2">
            <Key size={20} className="text-indigo-600" /> AI Intelligence
          </h2>
          ... AI section content hidden ...
        </div>
        */}

        <div className="flex justify-end pt-4">
          <button
            onClick={handleSave}
            className="flex items-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-6 py-3 rounded-lg font-bold transition-all shadow-md shadow-indigo-200 hover:shadow-lg transform hover:scale-[1.01]"
          >
            <Save size={18} />
            Save Configuration
          </button>
        </div>

      </div>
    </div>
  );
};

export default Settings;
