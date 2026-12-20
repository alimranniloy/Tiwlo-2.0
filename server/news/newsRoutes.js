import crypto from 'node:crypto';
import fs from 'node:fs';
import express from 'express';
import {
  createNewsId,
  DEFAULT_FB_CAPTION_TEMPLATE,
  getCachedNewsSiteSettings,
  getNewsSiteSettings,
  initNewsSchema,
  isValidNewsDomain,
  normalizeNewsDomainInput,
  queryNews,
  resolveNewsHostAsync,
  updateNewsSiteSettings,
  withNewsTransaction
} from './newsDb.js';
import {
  ensureNewsUploadFolders,
  getNewsUploadFolderSummary,
  resolveNewsUploadDiskPath,
  storeNewsUpload
} from './newsMediaStorage.js';
import { requireAdmin } from '../administrator/adminRoutes.js';
import { isSuperAdminAccount } from '../administrator/identityRiskGraph.js';
import { sendNewsBrandedEmail } from '../db/emailService.js';

const router = express.Router();

let marketsCache = {
  items: [],
  fetchedAt: 0,
  source: ''
};

let authOverrideForTest = null;

export function setNewsRouteAuthForTest(fn) {
  authOverrideForTest = typeof fn === 'function' ? fn : null;
}

export function isNewsAdminUser(user) {
  if (!user || user.isBanned) return false;
  return (
    user.role === 'admin' ||
    user.role === 'super_admin' ||
    isSuperAdminAccount(user)
  );
}

function getRequestHost(req) {
  const forwarded = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  return (forwarded || String(req.headers.host || ''))
    .toLowerCase()
    .split(':')[0]
    .replace(/\.$/, '');
}

function getVoterFingerprint(req) {
  if (req.activeUser?.id) return `u:${req.activeUser.id}`;
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  const ip = fwd || req.ip || req.socket?.remoteAddress || 'anon';
  const ua = String(req.headers['user-agent'] || '').slice(0, 80);
  return `ip:${ip}|${ua}`;
}

function slugifyText(text, fallback = 'story') {
  const clean = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);
  return clean || `${fallback}-${Date.now().toString(36)}`;
}

function normalizePressId(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, '');
}

function ensureAdminMiddleware(req, res, next) {
  if (authOverrideForTest) {
    const actor = authOverrideForTest(req);
    if (!actor) return res.status(401).json({ error: 'Authentication required.' });
    if (!isNewsAdminUser(actor)) return res.status(403).json({ error: 'Admin privileges required.' });
    req.adminUser = actor;
    return next();
  }
  return requireAdmin(req, res, next);
}

function mapCategoryRow(row) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description || '',
    showInNav: Boolean(row.show_in_nav),
    sortOrder: Number(row.sort_order || 0)
  };
}

function formatRelativeTime(ts) {
  if (!ts) return 'Just now';
  const diffMs = Math.max(0, Date.now() - new Date(ts).getTime());
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 2) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function mapArticleRow(row) {
  const views = Number(row.views || 0);
  return {
    id: row.id,
    slug: row.slug,
    section: row.section,
    kicker: row.kicker || undefined,
    headline: row.headline,
    deck: row.deck,
    author: row.author,
    authorRole: row.author_role || '',
    authorUserId: row.author_user_id || undefined,
    reporterId: row.reporter_id || undefined,
    location: row.location || '',
    publishedAt: row.published_at || '',
    publishedAtIso: row.published_at_ts ? new Date(row.published_at_ts).toISOString() : undefined,
    relativeTime: formatRelativeTime(row.published_at_ts || row.created_at),
    readTimeMinutes: Number(row.read_time_minutes || 3),
    views,
    readCount: views,
    imageUrl: row.image_url || undefined,
    imageCaption: row.image_caption || undefined,
    imageCredit: row.image_credit || undefined,
    body: Array.isArray(row.body) ? row.body : [],
    pullQuote: row.pull_quote || undefined,
    keyTakeaways: Array.isArray(row.key_takeaways) ? row.key_takeaways : [],
    marginNotes: Array.isArray(row.margin_notes) ? row.margin_notes : [],
    tags: Array.isArray(row.tags) ? row.tags : [],
    featured: Boolean(row.featured),
    isLead: Boolean(row.featured),
    isBreaking: Boolean(row.is_breaking),
    status: row.status || 'draft',
    cardTemplate: row.card_template || 'gradient-mint',
    cardHighlightText: row.card_highlight_text || undefined,
    cardHighlight: row.card_highlight_text || undefined,
    cardQuoteText: row.card_quote_text || undefined,
    cardQuote: row.card_quote_text || undefined,
    cardSpeakerName: row.card_speaker_name || undefined,
    cardSpeaker: row.card_speaker_name || undefined,
    folderBucket: row.folder_bucket || undefined,
    fbPostId: row.fb_post_id || undefined,
    fbPostedAt: row.fb_posted_at ? new Date(row.fb_posted_at).toISOString() : undefined,
    fbError: row.fb_error || undefined
  };
}

function mapReporterRow(row, { includePii = false } = {}) {
  const base = {
    id: row.id,
    userId: row.user_id || undefined,
    pressId: row.press_id,
    name: row.name,
    handle: slugifyText(row.name, 'reporter').replace(/-/g, ''),
    role: row.role || 'Staff Reporter',
    beat: row.beat || 'World',
    location: row.location || '',
    avatarUrl: row.avatar_url || '',
    bio: row.bio || '',
    verified: Boolean(row.verified),
    status: row.status || 'pending',
    joinedAt: row.joined_at || '',
    followers: Number(row.followers || 0),
    articlesCount: Number(row.articles_count || 0),
    highestDegree: row.highest_degree || undefined,
    university: row.university || undefined,
    passingYear: row.passing_year || undefined,
    majorSubject: row.major_subject || undefined,
    englishProficiency: row.english_proficiency || undefined,
    experience: row.experience || undefined
  };
  if (includePii) {
    return {
      ...base,
      email: row.email,
      phone: row.phone || '',
      dateOfBirth: row.date_of_birth || undefined,
      fatherName: row.father_name || undefined,
      motherName: row.mother_name || undefined,
      presentAddress: row.present_address || undefined,
      permanentAddress: row.permanent_address || undefined,
      identityDocType: row.identity_doc_type || undefined,
      identityDocNumber: row.identity_doc_number || undefined,
      identityExpiry: row.identity_expiry || undefined,
      documents: row.documents && typeof row.documents === 'object' ? row.documents : {},
      termsAccepted: Boolean(row.terms_accepted),
      reviewNote: row.review_note || ''
    };
  }
  return base;
}

function mapCommentRow(row) {
  return {
    id: row.id,
    articleId: row.article_id,
    articleHeadline: row.article_headline || '',
    userId: row.user_id || undefined,
    author: row.author,
    authorName: row.author,
    text: row.text,
    createdAt: row.created_at || '',
    status: row.status || 'approved'
  };
}

function mapMediaRow(row) {
  return {
    id: row.id,
    name: row.name,
    folder: row.folder,
    section: row.section || '',
    articleId: row.article_id || undefined,
    url: row.url,
    storageRelPath: row.storage_rel_path,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes || 0),
    source: row.source || 'uploaded',
    addedAt: row.added_at || '',
    uploadedAt: row.added_at || ''
  };
}

function buildFbAppSecretProof(accessToken, appSecret) {
  const token = String(accessToken || '').trim();
  const secret = String(appSecret || '').trim();
  if (!token || !secret) return '';
  return crypto.createHmac('sha256', secret).update(token).digest('hex');
}

function formatFbGraphError(data, fallback = 'Facebook Graph API request failed.') {
  const err = data?.error;
  if (!err || typeof err !== 'object') return fallback;
  const codePart = err.code !== undefined ? `(#${err.code}) ` : '';
  const msg = String(err.error_user_msg || err.message || fallback).trim();
  return msg.startsWith('(') ? msg : `${codePart}${msg}`;
}

function buildFacebookPostMessage({ templateStr, headline, deck, section, formattedDate, targetUrl, customCaption }) {
  const rawCustom = String(customCaption || '').trim();
  if (rawCustom) return rawCustom;
  const effectiveTemplate = String(templateStr || '').trim() || DEFAULT_FB_CAPTION_TEMPLATE;
  let rendered = effectiveTemplate
    .replaceAll('{headline}', String(headline || '').trim())
    .replaceAll('{deck}', String(deck || '').trim())
    .replaceAll('{summary}', String(deck || '').trim())
    .replaceAll('{date}', formattedDate)
    .replaceAll('{url}', targetUrl)
    .replaceAll('{category}', String(section || 'News').replace(/\s+/g, ''));
  if (targetUrl && !rendered.includes(targetUrl)) {
    rendered = `${rendered.trim()}\n\nMore info: ${targetUrl}`;
  }
  return rendered.trim();
}

function buildFacebookMoreInfoComment(targetUrl) {
  const cleanUrl = String(targetUrl || '').trim();
  return cleanUrl ? `More info: ${cleanUrl}` : '';
}

/**
 * Resolves a true Page Access Token for `cfg.page_id` from either an existing
 * Page token or a System User / User token with `pages_manage_posts` + `pages_show_list`.
 */
async function resolveFacebookPageAccessToken(cfg) {
  const storedToken = String(cfg?.page_access_token || '').trim();
  const appSecret = String(cfg?.app_secret || '').trim();
  const targetPageId = String(cfg?.page_id || '').trim();
  const storedProof = buildFbAppSecretProof(storedToken, appSecret);

  const pageQuery = new URLSearchParams({
    fields: 'id,name,link,access_token',
    access_token: storedToken
  });
  if (storedProof) pageQuery.set('appsecret_proof', storedProof);

  const pageRes = await fetch(
    `https://graph.facebook.com/v21.0/${encodeURIComponent(targetPageId)}?${pageQuery.toString()}`
  );
  const pageData = await pageRes.json();
  if (!pageRes.ok || pageData?.error) {
    throw new Error(formatFbGraphError(pageData, 'Facebook Graph API rejected the configured Page or token.'));
  }

  let resolvedToken = typeof pageData.access_token === 'string' && pageData.access_token.trim()
    ? pageData.access_token.trim()
    : '';

  if (!resolvedToken) {
    const accountsQuery = new URLSearchParams({
      fields: 'id,name,link,access_token',
      access_token: storedToken
    });
    if (storedProof) accountsQuery.set('appsecret_proof', storedProof);
    const accRes = await fetch(`https://graph.facebook.com/v21.0/me/accounts?${accountsQuery.toString()}`).catch(() => null);
    if (accRes?.ok) {
      const accData = await accRes.json().catch(() => null);
      const matched = Array.isArray(accData?.data)
        ? accData.data.find((item) => String(item?.id || '') === targetPageId && item?.access_token)
        : null;
      if (matched?.access_token) {
        resolvedToken = String(matched.access_token).trim();
      }
    }
  }

  if (!resolvedToken) {
    const meQuery = new URLSearchParams({ fields: 'id,name', access_token: storedToken });
    if (storedProof) meQuery.set('appsecret_proof', storedProof);
    const meRes = await fetch(`https://graph.facebook.com/v21.0/me?${meQuery.toString()}`).catch(() => null);
    const meData = meRes ? await meRes.json().catch(() => null) : null;
    if (String(meData?.id || '') === targetPageId) {
      resolvedToken = storedToken;
    } else if (meData?.id && String(meData.id) !== targetPageId) {
      throw new Error(
        `Configured token belongs to "${meData.name || meData.id}" (${meData.id}) and did not yield a Page Access Token for Page ${targetPageId}. Grant pages_manage_posts & pages_show_list or paste the Page Access Token directly.`
      );
    } else {
      resolvedToken = storedToken;
    }
  }

  return {
    pageId: pageData.id || targetPageId,
    pageName: pageData.name || '',
    pageLink: pageData.link || '',
    pageToken: resolvedToken,
    pageProof: buildFbAppSecretProof(resolvedToken, appSecret)
  };
}

function mapFbLogRow(row) {
  const ok = Boolean(row?.ok);
  const template = String(row?.template || '');
  const fbPostId = String(row?.fb_post_id || '');
  return {
    id: row.id,
    articleId: row.article_id || '',
    headline: row.headline || '',
    template,
    cardTemplate: template,
    ok,
    status: ok ? 'published' : 'error',
    message: row.message || '',
    fbPostId: fbPostId || undefined,
    fbUrl: fbPostId ? `https://www.facebook.com/${fbPostId}` : undefined,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : ''
  };
}

function maskFbConfig(row) {
  const secret = String(row?.app_secret || '');
  const token = String(row?.page_access_token || '');
  return {
    enabled: Boolean(row?.enabled),
    appId: String(row?.app_id || ''),
    pageId: String(row?.page_id || ''),
    pageLink: String(row?.page_link || ''),
    hasAppSecret: secret.length > 0,
    appSecretPreview: secret.length >= 4 ? `••••${secret.slice(-4)}` : '',
    hasPageAccessToken: token.length > 0,
    hasAccessToken: token.length > 0,
    pageAccessTokenPreview: token.length >= 6 ? `••••${token.slice(-6)}` : '',
    captionTemplate: String(row?.caption_template || ''),
    defaultCardTemplate: String(row?.default_card_template || 'gradient-mint')
  };
}

async function getActivePollWithVote(voterFingerprint) {
  const { rows: pollRows } = await queryNews(
    `SELECT * FROM news_polls WHERE is_active = TRUE ORDER BY updated_at DESC LIMIT 1`
  );
  const poll = pollRows[0];
  if (!poll) return { poll: null, votedOptionId: null };

  const { rows: optRows } = await queryNews(
    `SELECT * FROM news_poll_options WHERE poll_id = $1 ORDER BY sort_order ASC, id ASC`,
    [poll.id]
  );

  let votedOptionId = null;
  if (voterFingerprint) {
    const { rows: voteRows } = await queryNews(
      `SELECT option_id FROM news_poll_votes WHERE poll_id = $1 AND voter_fingerprint = $2 LIMIT 1`,
      [poll.id, voterFingerprint]
    );
    votedOptionId = voteRows[0]?.option_id || null;
  }

  return {
    poll: {
      id: poll.id,
      question: poll.question,
      totalVotes: Number(poll.total_votes || 0),
      options: optRows.map((o) => ({
        id: o.id,
        label: o.label,
        votes: Number(o.votes || 0)
      }))
    },
    votedOptionId
  };
}

async function recalculateReporterArticleCounts(reporterId) {
  if (!reporterId) return;
  await queryNews(
    `UPDATE news_reporters
     SET articles_count = (
       SELECT COUNT(*)::int FROM news_articles
       WHERE reporter_id = $1 AND status = 'published'
     )
     WHERE id = $1`,
    [reporterId]
  );
}

// ---------------------------------------------------------------------------
// Public Site Context & Domain Check
// ---------------------------------------------------------------------------
router.get('/host-context', async (req, res) => {
  await initNewsSchema();
  const queryHost = normalizeNewsDomainInput(req.query.host || '');
  const reqHost = queryHost || getRequestHost(req);
  const matched = await resolveNewsHostAsync(reqHost);
  const settings = getCachedNewsSiteSettings();
  res.json({
    isNewsHost: Boolean(matched),
    matchedDomain: matched?.canonicalDomain || null,
    siteDomain: settings.siteDomain,
    siteName: settings.siteName,
    activeTheme: settings.activeTheme
  });
});

// ---------------------------------------------------------------------------
// Full Portal Bootstrap (strictly real DB records, zero mock fallbacks)
// ---------------------------------------------------------------------------
router.get('/bootstrap', async (req, res) => {
  await initNewsSchema();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  const isAdmin = isNewsAdminUser(activeUser);
  const voterFp = getVoterFingerprint(req);

  const [settings, catRes, artRes, repRes, comRes, pollState] = await Promise.all([
    getNewsSiteSettings(),
    queryNews(`SELECT * FROM news_categories ORDER BY sort_order ASC, name ASC`),
    queryNews(
      isAdmin
        ? `SELECT * FROM news_articles ORDER BY published_at_ts DESC, created_at DESC`
        : `SELECT * FROM news_articles WHERE status = 'published' ORDER BY published_at_ts DESC, created_at DESC`
    ),
    queryNews(
      isAdmin
        ? `SELECT * FROM news_reporters ORDER BY created_at DESC`
        : `SELECT * FROM news_reporters WHERE status = 'approved' OR ($1 <> '' AND user_id = $1) ORDER BY created_at DESC`,
      isAdmin ? [] : [activeUser?.id ? String(activeUser.id) : '']
    ),
    queryNews(
      isAdmin
        ? `SELECT * FROM news_comments ORDER BY created_ts DESC`
        : `SELECT * FROM news_comments WHERE status = 'approved' ORDER BY created_ts DESC`
    ),
    getActivePollWithVote(voterFp)
  ]);

  let savedIds = [];
  let followedReporterIds = [];
  if (activeUser?.id) {
    const [savedRes, followRes] = await Promise.all([
      queryNews(`SELECT article_id FROM news_saved_articles WHERE user_id = $1`, [String(activeUser.id)]),
      queryNews(`SELECT reporter_id FROM news_reporter_follows WHERE follower_key = $1`, [`u:${activeUser.id}`])
    ]);
    savedIds = savedRes.rows.map((r) => r.article_id);
    followedReporterIds = followRes.rows.map((r) => r.reporter_id);
  } else {
    const followRes = await queryNews(
      `SELECT reporter_id FROM news_reporter_follows WHERE follower_key = $1`,
      [voterFp]
    );
    followedReporterIds = followRes.rows.map((r) => r.reporter_id);
  }

  let subscribers = [];
  let media = [];
  let uploadFolders = [];
  let fbConfig = null;
  let fbLogs = [];

  if (isAdmin) {
    const [subRes, medRes, fbRes, logRes, folderSummary] = await Promise.all([
      queryNews(`SELECT * FROM news_subscribers ORDER BY created_at DESC`),
      queryNews(`SELECT * FROM news_media WHERE folder <> 'files' ORDER BY created_at DESC LIMIT 200`),
      queryNews(`SELECT * FROM news_autopost_config WHERE id = 'default' LIMIT 1`),
      queryNews(`SELECT * FROM news_autopost_logs ORDER BY created_at DESC LIMIT 50`),
      getNewsUploadFolderSummary()
    ]);
    subscribers = subRes.rows.map((r) => ({
      id: r.id,
      email: r.email,
      editions: Array.isArray(r.editions) ? r.editions : ['morning'],
      subscribedAt: r.subscribed_at || ''
    }));
    media = medRes.rows.map(mapMediaRow);
    fbConfig = maskFbConfig(fbRes.rows[0]);
    fbLogs = logRes.rows.map(mapFbLogRow);
    uploadFolders = folderSummary;
  }

  res.json({
    settings,
    categories: catRes.rows.map(mapCategoryRow),
    articles: artRes.rows.map(mapArticleRow),
    reporters: repRes.rows.map((r) =>
      mapReporterRow(r, {
        includePii: isAdmin || (Boolean(activeUser?.id) && r.user_id === activeUser.id)
      })
    ),
    comments: comRes.rows.map(mapCommentRow),
    poll: pollState.poll,
    votedOptionId: pollState.votedOptionId,
    savedIds,
    followedReporterIds,
    viewer: activeUser
      ? {
          id: activeUser.id,
          name: activeUser.name || activeUser.storeName || 'Tiwlo Reader',
          email: activeUser.email,
          avatar: activeUser.avatar || '',
          role: activeUser.role || 'owner',
          isAdmin
        }
      : null,
    ...(isAdmin ? { subscribers, media, uploadFolders, fbConfig, fbLogs } : {})
  });
});

// ---------------------------------------------------------------------------
// Live Markets Feed (Real External Market Data, Zero Sample Fallbacks)
// ---------------------------------------------------------------------------
router.get('/markets/live', async (_req, res) => {
  if (Date.now() - marketsCache.fetchedAt < 5 * 60 * 1000 && marketsCache.items.length > 0) {
    return res.json({ items: marketsCache.items, available: true, cached: true, source: marketsCache.source });
  }
  const items = [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const [fxRes, cryptoRes] = await Promise.allSettled([
      fetch('https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,BDT', { signal: controller.signal }),
      fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum&vs_currencies=usd&include_24hr_change=true', { signal: controller.signal })
    ]);
    clearTimeout(timer);

    if (fxRes.status === 'fulfilled' && fxRes.value.ok) {
      const fx = await fxRes.value.json();
      if (fx?.rates?.EUR) {
        items.push({
          symbol: 'EUR / USD',
          value: Number(1 / fx.rates.EUR).toFixed(4),
          change: 'FX Spot',
          up: true
        });
      }
      if (fx?.rates?.GBP) {
        items.push({
          symbol: 'GBP / USD',
          value: Number(1 / fx.rates.GBP).toFixed(4),
          change: 'FX Spot',
          up: true
        });
      }
      if (fx?.rates?.BDT) {
        items.push({
          symbol: 'USD / BDT',
          value: Number(fx.rates.BDT).toFixed(2),
          change: 'ECB Ref',
          up: true
        });
      }
    }

    if (cryptoRes.status === 'fulfilled' && cryptoRes.value.ok) {
      const cryptoData = await cryptoRes.value.json();
      if (cryptoData?.bitcoin?.usd) {
        const chg = Number(cryptoData.bitcoin.usd_24h_change || 0);
        items.push({
          symbol: 'BTC / USD',
          value: `$${Number(cryptoData.bitcoin.usd).toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
          change: `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`,
          up: chg >= 0
        });
      }
      if (cryptoData?.ethereum?.usd) {
        const chg = Number(cryptoData.ethereum.usd_24h_change || 0);
        items.push({
          symbol: 'ETH / USD',
          value: `$${Number(cryptoData.ethereum.usd).toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
          change: `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%`,
          up: chg >= 0
        });
      }
    }
  } catch {
    // Upstream network optional; never invent sample numbers
  }

  if (items.length > 0) {
    marketsCache = { items, fetchedAt: Date.now(), source: 'ECB/Frankfurter & CoinGecko' };
  }
  return res.json({
    items,
    available: items.length > 0,
    source: items.length > 0 ? marketsCache.source : 'unavailable'
  });
});

// ---------------------------------------------------------------------------
// Site Settings & Domain Management (shared by Newsroom Admin & Tiwlo Admin)
// ---------------------------------------------------------------------------
router.get('/site-settings', async (_req, res) => {
  await initNewsSchema();
  const settings = await getNewsSiteSettings();
  res.json({ settings });
});

router.put('/site-settings', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  try {
    const body = req.body || {};
    if (body.siteDomain !== undefined && !isValidNewsDomain(body.siteDomain)) {
      return res.status(400).json({ error: 'Enter a valid hostname such as dailybulletin.site' });
    }
    const settings = await updateNewsSiteSettings(body);
    return res.json({
      success: true,
      settings,
      message: `News domain configuration saved (${settings.siteDomain}).`
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ error: err.message || 'Could not update site settings.' });
  }
});

router.get('/admin/summary', ensureAdminMiddleware, async (_req, res) => {
  await initNewsSchema();
  const [settings, statsRes, folderSummary] = await Promise.all([
    getNewsSiteSettings(),
    queryNews(`
      SELECT
        (SELECT COUNT(*)::int FROM news_articles) AS total_articles,
        (SELECT COUNT(*)::int FROM news_articles WHERE status = 'published') AS published_articles,
        (SELECT COUNT(*)::int FROM news_articles WHERE status = 'draft') AS draft_articles,
        (SELECT COALESCE(SUM(views), 0)::bigint FROM news_articles) AS total_views,
        (SELECT COUNT(*)::int FROM news_categories) AS total_categories,
        (SELECT COUNT(*)::int FROM news_reporters WHERE status = 'approved') AS approved_reporters,
        (SELECT COUNT(*)::int FROM news_reporters WHERE status = 'pending') AS pending_reporters,
        (SELECT COUNT(*)::int FROM news_comments) AS total_comments,
        (SELECT COUNT(*)::int FROM news_subscribers) AS total_subscribers
    `),
    getNewsUploadFolderSummary()
  ]);

  const row = statsRes.rows[0] || {};
  res.json({
    settings,
    stats: {
      totalArticles: Number(row.total_articles || 0),
      publishedArticles: Number(row.published_articles || 0),
      draftArticles: Number(row.draft_articles || 0),
      totalViews: Number(row.total_views || 0),
      totalCategories: Number(row.total_categories || 0),
      approvedReporters: Number(row.approved_reporters || 0),
      pendingReporters: Number(row.pending_reporters || 0),
      totalComments: Number(row.total_comments || 0),
      totalSubscribers: Number(row.total_subscribers || 0)
    },
    uploadFolders: folderSummary
  });
});

// ---------------------------------------------------------------------------
// Articles (CRUD + Read View Counter)
// ---------------------------------------------------------------------------
router.get('/articles', async (req, res) => {
  await initNewsSchema();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  const isAdmin = isNewsAdminUser(activeUser);
  const { section, status } = req.query;

  const params = [];
  const clauses = [];
  if (!isAdmin) {
    clauses.push(`status = 'published'`);
  } else if (status && ['published', 'draft', 'archived'].includes(String(status))) {
    params.push(String(status));
    clauses.push(`status = $${params.length}`);
  }
  if (section && section !== 'All') {
    params.push(String(section));
    clauses.push(`section = $${params.length}`);
  }

  const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const { rows } = await queryNews(
    `SELECT * FROM news_articles ${whereSql} ORDER BY published_at_ts DESC, created_at DESC`,
    params
  );
  res.json({ articles: rows.map(mapArticleRow) });
});

router.post('/articles', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const b = req.body || {};
  const headline = String(b.headline || '').trim();
  const deck = String(b.deck || '').trim();
  const section = String(b.section || '').trim();
  const author = String(b.author || '').trim() || req.adminUser?.name || 'Editorial Desk';
  const bodyArr = Array.isArray(b.body) ? b.body.map((p) => String(p || '').trim()).filter(Boolean) : [];
  if (!headline || !deck || !section || bodyArr.length === 0) {
    return res.status(400).json({ error: 'Headline, summary, section, and article body are required.' });
  }

  const id = String(b.id || '').trim() || createNewsId('art');
  const baseSlug = slugifyText(b.slug || headline, 'story');
  const slug = `${baseSlug}-${id.slice(-4)}`;
  const folderBucket = `posts/${slugifyText(section, 'general')}/${slugifyText(id, 'post')}`;
  const status = ['published', 'draft', 'archived'].includes(b.status) ? b.status : 'published';
  const nowDisplay = b.publishedAt || new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const words = bodyArr.join(' ').split(/\s+/).length;
  const readTime = Number(b.readTimeMinutes) || Math.max(1, Math.round(words / 180));

  let reporterId = b.reporterId || null;
  if (!reporterId && b.author) {
    const { rows: repMatch } = await queryNews(
      `SELECT id FROM news_reporters WHERE LOWER(name) = LOWER($1) LIMIT 1`,
      [author]
    );
    reporterId = repMatch[0]?.id || null;
  }

  const { rows } = await queryNews(
    `INSERT INTO news_articles (
       id, slug, section, kicker, headline, deck, author, author_role, author_user_id,
       reporter_id, location, published_at, read_time_minutes, image_url, image_caption,
       image_credit, body, pull_quote, key_takeaways, margin_notes, tags, featured,
       is_breaking, status, views, card_template, card_highlight_text, card_quote_text,
       card_speaker_name, folder_bucket
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb,$18,
       $19::jsonb,$20::jsonb,$21::jsonb,$22,$23,$24,$25,$26,$27,$28,$29,$30
     ) RETURNING *`,
    [
      id,
      slug,
      section,
      String(b.kicker || '').trim(),
      headline,
      deck,
      author,
      String(b.authorRole || 'Correspondent').trim(),
      b.authorUserId || req.adminUser?.id || null,
      reporterId,
      String(b.location || 'International Desk').trim(),
      nowDisplay,
      readTime,
      String(b.imageUrl || '').trim(),
      String(b.imageCaption || '').trim(),
      String(b.imageCredit || '').trim(),
      JSON.stringify(bodyArr),
      String(b.pullQuote || '').trim(),
      JSON.stringify(Array.isArray(b.keyTakeaways) ? b.keyTakeaways : []),
      JSON.stringify(Array.isArray(b.marginNotes) ? b.marginNotes : []),
      JSON.stringify(Array.isArray(b.tags) ? b.tags : []),
      Boolean(b.featured ?? b.isLead),
      Boolean(b.isBreaking),
      status,
      Number(b.views ?? b.readCount ?? 0),
      String(b.cardTemplate || 'gradient-mint'),
      String(b.cardHighlightText ?? b.cardHighlight ?? ''),
      String(b.cardQuoteText ?? b.cardQuote ?? ''),
      String(b.cardSpeakerName ?? b.cardSpeaker ?? ''),
      folderBucket
    ]
  );

  if (reporterId) await recalculateReporterArticleCounts(reporterId);
  res.status(201).json({ article: mapArticleRow(rows[0]) });
});

router.put('/articles/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const { rows: existingRows } = await queryNews(`SELECT * FROM news_articles WHERE id = $1 LIMIT 1`, [req.params.id]);
  const existing = existingRows[0];
  if (!existing) return res.status(404).json({ error: 'Article not found.' });

  const b = req.body || {};
  const bodyArr = Array.isArray(b.body)
    ? b.body.map((p) => String(p || '').trim()).filter(Boolean)
    : existing.body;
  const words = (Array.isArray(bodyArr) ? bodyArr : []).join(' ').split(/\s+/).length;
  const readTime = b.readTimeMinutes !== undefined
    ? Number(b.readTimeMinutes) || 1
    : Math.max(1, Math.round(words / 180));

  const { rows } = await queryNews(
    `UPDATE news_articles SET
       section = $2,
       kicker = $3,
       headline = $4,
       deck = $5,
       author = $6,
       author_role = $7,
       location = $8,
       published_at = $9,
       read_time_minutes = $10,
       image_url = $11,
       image_caption = $12,
       image_credit = $13,
       body = $14::jsonb,
       pull_quote = $15,
       key_takeaways = $16::jsonb,
       margin_notes = $17::jsonb,
       tags = $18::jsonb,
       featured = $19,
       is_breaking = $20,
       status = $21,
       card_template = $22,
       card_highlight_text = $23,
       card_quote_text = $24,
       card_speaker_name = $25,
       updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [
      req.params.id,
      b.section !== undefined ? String(b.section).trim() : existing.section,
      b.kicker !== undefined ? String(b.kicker || '').trim() : existing.kicker,
      b.headline !== undefined ? String(b.headline).trim() : existing.headline,
      b.deck !== undefined ? String(b.deck).trim() : existing.deck,
      b.author !== undefined ? String(b.author).trim() : existing.author,
      b.authorRole !== undefined ? String(b.authorRole || '').trim() : existing.author_role,
      b.location !== undefined ? String(b.location || '').trim() : existing.location,
      b.publishedAt !== undefined ? String(b.publishedAt || '') : existing.published_at,
      readTime,
      b.imageUrl !== undefined ? String(b.imageUrl || '').trim() : existing.image_url,
      b.imageCaption !== undefined ? String(b.imageCaption || '').trim() : existing.image_caption,
      b.imageCredit !== undefined ? String(b.imageCredit || '').trim() : existing.image_credit,
      JSON.stringify(bodyArr),
      b.pullQuote !== undefined ? String(b.pullQuote || '').trim() : existing.pull_quote,
      JSON.stringify(b.keyTakeaways !== undefined ? b.keyTakeaways : existing.key_takeaways),
      JSON.stringify(b.marginNotes !== undefined ? b.marginNotes : existing.margin_notes),
      JSON.stringify(b.tags !== undefined ? b.tags : existing.tags),
      (b.featured !== undefined || b.isLead !== undefined) ? Boolean(b.featured ?? b.isLead) : existing.featured,
      b.isBreaking !== undefined ? Boolean(b.isBreaking) : existing.is_breaking,
      ['published', 'draft', 'archived'].includes(b.status) ? b.status : existing.status,
      b.cardTemplate !== undefined ? String(b.cardTemplate || 'gradient-mint') : existing.card_template,
      (b.cardHighlightText !== undefined || b.cardHighlight !== undefined) ? String((b.cardHighlightText ?? b.cardHighlight) || '') : existing.card_highlight_text,
      (b.cardQuoteText !== undefined || b.cardQuote !== undefined) ? String((b.cardQuoteText ?? b.cardQuote) || '') : existing.card_quote_text,
      (b.cardSpeakerName !== undefined || b.cardSpeaker !== undefined) ? String((b.cardSpeakerName ?? b.cardSpeaker) || '') : existing.card_speaker_name
    ]
  );

  if (existing.reporter_id) await recalculateReporterArticleCounts(existing.reporter_id);
  res.json({ article: mapArticleRow(rows[0]) });
});

router.delete('/articles/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const { rows } = await queryNews(
    `DELETE FROM news_articles WHERE id = $1 RETURNING reporter_id`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Article not found.' });
  if (rows[0].reporter_id) await recalculateReporterArticleCounts(rows[0].reporter_id);
  res.json({ success: true });
});

router.post('/articles/:id/read', async (req, res) => {
  await initNewsSchema();
  const { rows } = await queryNews(
    `UPDATE news_articles SET views = views + 1 WHERE id = $1 AND status = 'published' RETURNING views`,
    [req.params.id]
  );
  res.json({ views: Number(rows[0]?.views || 0) });
});

// ---------------------------------------------------------------------------
// Saved Articles (synced per Tiwlo User ID)
// ---------------------------------------------------------------------------
router.post('/saved/:articleId', async (req, res) => {
  await initNewsSchema();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  if (!activeUser?.id) return res.status(401).json({ error: 'Sign in with your Tiwlo account to save articles.' });

  await queryNews(
    `INSERT INTO news_saved_articles (user_id, article_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [String(activeUser.id), req.params.articleId]
  );
  const { rows } = await queryNews(
    `SELECT article_id FROM news_saved_articles WHERE user_id = $1`,
    [String(activeUser.id)]
  );
  res.json({ savedIds: rows.map((r) => r.article_id) });
});

router.delete('/saved/:articleId', async (req, res) => {
  await initNewsSchema();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  if (!activeUser?.id) return res.status(401).json({ error: 'Authentication required.' });

  await queryNews(
    `DELETE FROM news_saved_articles WHERE user_id = $1 AND article_id = $2`,
    [String(activeUser.id), req.params.articleId]
  );
  const { rows } = await queryNews(
    `SELECT article_id FROM news_saved_articles WHERE user_id = $1`,
    [String(activeUser.id)]
  );
  res.json({ savedIds: rows.map((r) => r.article_id) });
});

// ---------------------------------------------------------------------------
// Categories (DB-backed)
// ---------------------------------------------------------------------------
router.get('/categories', async (_req, res) => {
  await initNewsSchema();
  const { rows } = await queryNews(`SELECT * FROM news_categories ORDER BY sort_order ASC, name ASC`);
  res.json({ categories: rows.map(mapCategoryRow) });
});

router.post('/categories', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const name = String(req.body?.name || '').trim();
  const description = String(req.body?.description || '').trim();
  const showInNav = req.body?.showInNav !== false;
  if (!name) return res.status(400).json({ error: 'Category name is required.' });

  const slug = slugifyText(name, 'section');
  const id = createNewsId('cat');
  const { rows } = await queryNews(
    `INSERT INTO news_categories (id, name, slug, description, show_in_nav, sort_order)
     VALUES ($1, $2, $3, $4, $5, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM news_categories))
     ON CONFLICT (slug) DO UPDATE SET description = EXCLUDED.description, show_in_nav = EXCLUDED.show_in_nav
     RETURNING *`,
    [id, name, slug, description, showInNav]
  );
  res.status(201).json({ category: mapCategoryRow(rows[0]) });
});

router.patch('/categories/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const b = req.body || {};
  const { rows } = await queryNews(
    `UPDATE news_categories
     SET show_in_nav = COALESCE($2, show_in_nav),
         description = COALESCE($3, description)
     WHERE id = $1
     RETURNING *`,
    [
      req.params.id,
      b.showInNav !== undefined ? Boolean(b.showInNav) : null,
      b.description !== undefined ? String(b.description) : null
    ]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Category not found.' });
  res.json({ category: mapCategoryRow(rows[0]) });
});

router.delete('/categories/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const { rowCount } = await queryNews(`DELETE FROM news_categories WHERE id = $1`, [req.params.id]);
  if (!rowCount) return res.status(404).json({ error: 'Category not found.' });
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Reporters & Credential Verification (DB-backed)
// ---------------------------------------------------------------------------
router.get('/reporters', async (req, res) => {
  await initNewsSchema();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  const isAdmin = isNewsAdminUser(activeUser);
  const { rows } = await queryNews(
    isAdmin
      ? `SELECT * FROM news_reporters ORDER BY created_at DESC`
      : `SELECT * FROM news_reporters WHERE status = 'approved' OR ($1 <> '' AND user_id = $1) ORDER BY created_at DESC`,
    isAdmin ? [] : [activeUser?.id ? String(activeUser.id) : '']
  );
  res.json({
    reporters: rows.map((r) =>
      mapReporterRow(r, { includePii: isAdmin || (Boolean(activeUser?.id) && r.user_id === activeUser.id) })
    )
  });
});

router.get('/reporters/verify/:pressId', async (req, res) => {
  await initNewsSchema();
  const normalized = normalizePressId(req.params.pressId);
  if (!normalized) return res.status(400).json({ error: 'Press ID is required.' });
  const { rows } = await queryNews(
    `SELECT * FROM news_reporters WHERE UPPER(press_id) = $1 LIMIT 1`,
    [normalized]
  );
  const row = rows[0];
  if (!row) return res.status(404).json({ error: 'No correspondent record found for that Press ID.' });
  return res.json({ reporter: mapReporterRow(row, { includePii: false }) });
});

router.post('/reporters/apply', async (req, res) => {
  await initNewsSchema();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  const b = req.body || {};
  const name = String(b.name || activeUser?.name || '').trim();
  const email = String(b.email || activeUser?.email || '').trim().toLowerCase();
  if (!name || !email || !email.includes('@')) {
    return res.status(400).json({ error: 'Legal name and valid email address are required.' });
  }

  const { rows: existing } = await queryNews(
    `SELECT id FROM news_reporters WHERE LOWER(email) = $1 LIMIT 1`,
    [email]
  );
  if (existing.length > 0) {
    return res.status(409).json({ error: 'A reporter credential application already exists for this email.' });
  }

  const year = new Date().getFullYear();
  const randSuffix = String(Math.floor(100 + Math.random() * 900));
  const pressId = `DBP-${year}-${randSuffix}`;
  const id = createNewsId('rep');
  const joinedAt = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

  const { rows } = await queryNews(
    `INSERT INTO news_reporters (
       id, user_id, press_id, name, email, phone, date_of_birth, father_name, mother_name,
       present_address, permanent_address, role, beat, location, avatar_url, bio,
       identity_doc_type, identity_doc_number, identity_expiry, highest_degree, university,
       passing_year, major_subject, english_proficiency, experience, documents,
       terms_accepted, terms_accepted_at, verified, status, joined_at
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
       $22,$23,$24,$25,$26::jsonb,$27,CURRENT_TIMESTAMP,FALSE,'pending',$28
     ) RETURNING *`,
    [
      id,
      activeUser?.id ? String(activeUser.id) : null,
      pressId,
      name,
      email,
      String(b.phone || '').trim(),
      String(b.dateOfBirth || '').trim(),
      String(b.fatherName || '').trim(),
      String(b.motherName || '').trim(),
      String(b.presentAddress || '').trim(),
      String(b.permanentAddress || '').trim(),
      String(b.role || 'Staff Reporter').trim(),
      String(b.beat || 'World').trim(),
      String(b.location || '').trim(),
      String(b.avatarUrl || '').trim(),
      String(b.bio || '').trim(),
      String(b.identityDocType || 'NID Card').trim(),
      String(b.identityDocNumber || '').trim(),
      String(b.identityExpiry || '').trim(),
      String(b.highestDegree || '').trim(),
      String(b.university || '').trim(),
      String(b.passingYear || '').trim(),
      String(b.majorSubject || '').trim(),
      String(b.englishProficiency || '').trim(),
      String(b.experience || '').trim(),
      JSON.stringify(b.documents && typeof b.documents === 'object' ? b.documents : {}),
      Boolean(b.termsAccepted !== false),
      joinedAt
    ]
  );

  const settings = await getNewsSiteSettings();
  const createdReporter = mapReporterRow(rows[0], { includePii: true });
  sendNewsBrandedEmail({
    to: email,
    subject: `${settings.siteName}: Press Accreditation Application Received (${pressId})`,
    title: 'Correspondent Application Received',
    mainMessage: `Hello ${name}, your Press ID application has been received by the ${settings.siteName} Editorial Desk and placed in our verification queue.`,
    details: [
      { label: 'Tracking Press ID', value: pressId },
      { label: 'Applied Role', value: createdReporter.role },
      { label: 'Assigned Beat', value: createdReporter.beat },
      { label: 'Status', value: 'Pending Editorial Review' }
    ],
    securityTip: `You can verify your application reference anytime at https://${settings.siteDomain}/verify-id/${encodeURIComponent(pressId)}`,
    settings,
    type: 'news_reporter_apply',
    metadata: { pressId, reporterId: createdReporter.id }
  }).catch(() => {});

  res.status(201).json({
    reporter: createdReporter,
    message: `Press credential application ${pressId} submitted for editorial review.`
  });
});

router.patch('/reporters/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const b = req.body || {};
  const nextStatus = ['pending', 'approved', 'suspended'].includes(b.status) ? b.status : undefined;
  const { rows } = await queryNews(
    `UPDATE news_reporters
     SET status = COALESCE($2, status),
         verified = CASE WHEN $2 = 'approved' THEN TRUE WHEN $2 IN ('pending', 'suspended') THEN FALSE ELSE COALESCE($3, verified) END,
         role = COALESCE($4, role),
         beat = COALESCE($5, beat),
         location = COALESCE($6, location),
         review_note = COALESCE($7, review_note),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [
      req.params.id,
      nextStatus || null,
      b.verified !== undefined ? Boolean(b.verified) : null,
      b.role !== undefined ? String(b.role).trim() : null,
      b.beat !== undefined ? String(b.beat).trim() : null,
      b.location !== undefined ? String(b.location).trim() : null,
      b.reviewNote !== undefined ? String(b.reviewNote).trim() : null
    ]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Reporter not found.' });
  const updatedReporter = mapReporterRow(rows[0], { includePii: true });
  if (nextStatus === 'approved' || nextStatus === 'suspended') {
    const settings = await getNewsSiteSettings();
    const isApproved = nextStatus === 'approved';
    sendNewsBrandedEmail({
      to: updatedReporter.email,
      subject: isApproved
        ? `${settings.siteName}: Press ID ${updatedReporter.pressId} Approved`
        : `${settings.siteName}: Press Credential Status Update (${updatedReporter.pressId})`,
      title: isApproved ? 'Press Accreditation Approved' : 'Press Credential Suspended',
      mainMessage: isApproved
        ? `Congratulations ${updatedReporter.name}, your Press Credential on ${settings.siteName} is now verified and active.`
        : `Hello ${updatedReporter.name}, your Press Credential (${updatedReporter.pressId}) on ${settings.siteName} has been suspended by the Editorial Desk.`,
      details: [
        { label: 'Press ID', value: updatedReporter.pressId },
        { label: 'Assigned Role', value: updatedReporter.role },
        { label: 'Desk / Beat', value: updatedReporter.beat },
        { label: 'Status', value: isApproved ? 'Verified & Active' : 'Suspended' }
      ],
      securityTip: isApproved
        ? `Verify your active credential card at https://${settings.siteDomain}/verify-id/${encodeURIComponent(updatedReporter.pressId)}`
        : `For inquiries, contact ${settings.contactEmail || `desk@${settings.siteDomain}`}.`,
      settings,
      type: isApproved ? 'news_reporter_approved' : 'news_reporter_suspended',
      metadata: { pressId: updatedReporter.pressId, status: nextStatus }
    }).catch(() => {});
  }
  res.json({ reporter: updatedReporter });
});

router.delete('/reporters/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const { rowCount } = await queryNews(`DELETE FROM news_reporters WHERE id = $1`, [req.params.id]);
  if (!rowCount) return res.status(404).json({ error: 'Reporter not found.' });
  res.json({ success: true });
});

router.post('/reporters/:id/follow', async (req, res) => {
  await initNewsSchema();
  const voterFp = getVoterFingerprint(req);
  const reporterId = req.params.id;
  const result = await withNewsTransaction(async (tx) => {
    const { rows: existing } = await tx.query(
      `SELECT 1 FROM news_reporter_follows WHERE follower_key = $1 AND reporter_id = $2`,
      [voterFp, reporterId]
    );
    let following = false;
    if (existing.length > 0) {
      await tx.query(
        `DELETE FROM news_reporter_follows WHERE follower_key = $1 AND reporter_id = $2`,
        [voterFp, reporterId]
      );
      following = false;
    } else {
      await tx.query(
        `INSERT INTO news_reporter_follows (follower_key, reporter_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [voterFp, reporterId]
      );
      following = true;
    }
    const { rows: upd } = await tx.query(
      `UPDATE news_reporters
       SET followers = (SELECT COUNT(*)::int FROM news_reporter_follows WHERE reporter_id = $1)
       WHERE id = $1
       RETURNING followers`,
      [reporterId]
    );
    return { following, followers: Number(upd[0]?.followers || 0) };
  });
  res.json(result);
});

// ---------------------------------------------------------------------------
// Comments & Subscribers
// ---------------------------------------------------------------------------
router.post('/comments', async (req, res) => {
  await initNewsSchema();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  const articleId = String(req.body?.articleId || '').trim();
  const author = String(req.body?.author || activeUser?.name || '').trim();
  const text = String(req.body?.text || '').trim();
  if (!articleId || !author || !text) {
    return res.status(400).json({ error: 'Article ID, author name, and comment text are required.' });
  }
  const { rows: artRows } = await queryNews(
    `SELECT id, headline FROM news_articles WHERE id = $1 AND status = 'published' LIMIT 1`,
    [articleId]
  );
  if (!artRows[0]) return res.status(404).json({ error: 'Published article not found.' });

  const { rows } = await queryNews(
    `INSERT INTO news_comments (id, article_id, article_headline, user_id, author, text, created_at, status)
     VALUES ($1, $2, $3, $4, $5, $6, 'Just now', 'approved')
     RETURNING *`,
    [
      createNewsId('c'),
      articleId,
      artRows[0].headline,
      activeUser?.id ? String(activeUser.id) : null,
      author.slice(0, 120),
      text.slice(0, 2000)
    ]
  );
  res.status(201).json({ comment: mapCommentRow(rows[0]) });
});

router.patch('/comments/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const status = ['approved', 'pending', 'hidden'].includes(req.body?.status) ? req.body.status : null;
  if (!status) return res.status(400).json({ error: 'Valid comment status is required.' });
  const { rows } = await queryNews(
    `UPDATE news_comments SET status = $2 WHERE id = $1 RETURNING *`,
    [req.params.id, status]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Comment not found.' });
  res.json({ comment: mapCommentRow(rows[0]) });
});

router.delete('/comments/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  await queryNews(`DELETE FROM news_comments WHERE id = $1`, [req.params.id]);
  res.json({ success: true });
});

router.post('/subscribers', async (req, res) => {
  await initNewsSchema();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const editions = Array.isArray(req.body?.editions) && req.body.editions.length > 0
    ? req.body.editions.map((e) => String(e).slice(0, 40))
    : ['morning'];
  if (!email || !email.includes('@') || !email.includes('.')) {
    return res.status(400).json({ error: 'A valid email address is required.' });
  }
  const subscribedAt = new Date().toISOString().slice(0, 10);
  const { rows } = await queryNews(
    `INSERT INTO news_subscribers (id, email, editions, subscribed_at)
     VALUES ($1, $2, $3::jsonb, $4)
     ON CONFLICT (email) DO UPDATE SET editions = EXCLUDED.editions, subscribed_at = EXCLUDED.subscribed_at
     RETURNING *`,
    [createNewsId('sub'), email, JSON.stringify(editions), subscribedAt]
  );
  const settings = await getNewsSiteSettings();
  const editionListText = editions
    .map((ed) => (ed === 'morning' ? 'Morning Bulletin' : ed === 'markets' ? 'Markets Briefing' : ed === 'weekend' ? 'Weekend Longreads' : ed))
    .join(', ');
  sendNewsBrandedEmail({
    to: email,
    subject: `Welcome to ${settings.siteName} Briefings`,
    title: `Subscribed to ${settings.siteName}`,
    mainMessage: `Thank you for subscribing to ${settings.siteName}. Your selected editorial dispatches will arrive directly from our newsroom.`,
    details: [
      { label: 'Subscriber', value: email },
      { label: 'Selected Editions', value: editionListText },
      { label: 'Publication', value: settings.siteDomain }
    ],
    securityTip: `Visit https://${settings.siteDomain}/subscribe anytime to update your edition preferences.`,
    settings,
    type: 'news_newsletter_subscribe',
    metadata: { editions }
  }).catch(() => {});

  res.status(201).json({
    subscriber: {
      id: rows[0].id,
      email: rows[0].email,
      editions: rows[0].editions,
      subscribedAt: rows[0].subscribed_at
    }
  });
});

// ---------------------------------------------------------------------------
// Reader Polls (atomic DB vote protection)
// ---------------------------------------------------------------------------
router.put('/poll', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const question = String(req.body?.question || '').trim();
  const options = Array.isArray(req.body?.options)
    ? req.body.options.map((o) => String(o?.label ?? o ?? '').trim()).filter(Boolean)
    : [];

  if (!question || options.length < 2) {
    await queryNews(`UPDATE news_polls SET is_active = FALSE WHERE is_active = TRUE`);
    return res.json({ poll: null });
  }

  const pollId = createNewsId('poll');
  const created = await withNewsTransaction(async (tx) => {
    await tx.query(`UPDATE news_polls SET is_active = FALSE WHERE is_active = TRUE`);
    await tx.query(
      `INSERT INTO news_polls (id, question, total_votes, is_active) VALUES ($1, $2, 0, TRUE)`,
      [pollId, question]
    );
    const createdOptions = [];
    for (let i = 0; i < options.length; i += 1) {
      const optId = `${pollId}-opt-${i + 1}`;
      await tx.query(
        `INSERT INTO news_poll_options (id, poll_id, label, votes, sort_order) VALUES ($1, $2, $3, 0, $4)`,
        [optId, pollId, options[i], i + 1]
      );
      createdOptions.push({ id: optId, label: options[i], votes: 0 });
    }
    return { id: pollId, question, totalVotes: 0, options: createdOptions };
  });

  res.json({ poll: created });
});

router.post('/poll/vote', async (req, res) => {
  await initNewsSchema();
  const pollId = String(req.body?.pollId || '').trim();
  const optionId = String(req.body?.optionId || '').trim();
  const voterFp = getVoterFingerprint(req);
  if (!pollId || !optionId) {
    return res.status(400).json({ error: 'Poll ID and option ID are required.' });
  }

  const result = await withNewsTransaction(async (tx) => {
    const { rows: existing } = await tx.query(
      `SELECT option_id FROM news_poll_votes WHERE poll_id = $1 AND voter_fingerprint = $2 LIMIT 1`,
      [pollId, voterFp]
    );
    if (existing[0]) {
      return { duplicate: true, votedOptionId: existing[0].option_id };
    }
    const { rowCount } = await tx.query(
      `UPDATE news_poll_options SET votes = votes + 1 WHERE id = $1 AND poll_id = $2`,
      [optionId, pollId]
    );
    if (!rowCount) {
      const err = new Error('Poll option not found.');
      err.statusCode = 404;
      throw err;
    }
    await tx.query(
      `INSERT INTO news_poll_votes (poll_id, option_id, voter_fingerprint) VALUES ($1, $2, $3)`,
      [pollId, optionId, voterFp]
    );
    await tx.query(
      `UPDATE news_polls SET total_votes = total_votes + 1, updated_at = CURRENT_TIMESTAMP WHERE id = $1`,
      [pollId]
    );
    return { duplicate: false, votedOptionId: optionId };
  });

  const latest = await getActivePollWithVote(voterFp);
  res.json({ ...latest, duplicate: result.duplicate });
});

// ---------------------------------------------------------------------------
// Categorized Uploads Inside news/upload/{avatars,photos,files,media,posts}
// ---------------------------------------------------------------------------
router.post('/uploads/:folder', async (req, res) => {
  await initNewsSchema();
  const folder = String(req.params.folder || '').trim().toLowerCase();
  const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
  const isAdmin = isNewsAdminUser(activeUser);

  // Editorial buckets ('photos', 'media', 'posts') require Newsroom Admin
  if (['photos', 'media', 'posts'].includes(folder) && !isAdmin) {
    return res.status(403).json({ error: 'Newsroom Admin privileges required for editorial uploads.' });
  }

  try {
    const stored = await storeNewsUpload({
      folder,
      section: req.body?.section || '',
      articleId: req.body?.articleId || '',
      userId: activeUser?.id || '',
      reporterId: req.body?.reporterId || '',
      ownerScope: req.body?.ownerScope || activeUser?.id || 'applicant',
      name: req.body?.name || 'asset',
      dataUrl: req.body?.dataUrl,
      base64: req.body?.base64,
      mimeType: req.body?.mimeType,
      source: req.body?.source || 'uploaded'
    });
    res.status(201).json({ asset: stored, url: stored.url });
  } catch (err) {
    res.status(err.statusCode || 400).json({ error: err.message || 'Upload failed.' });
  }
});

router.post(
  '/uploads-raw/:folder',
  express.raw({ type: ['application/octet-stream', 'application/pdf', 'image/*'], limit: '12mb' }),
  async (req, res) => {
    await initNewsSchema();
    const folder = String(req.params.folder || '').trim().toLowerCase();
    const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
    const isAdmin = isNewsAdminUser(activeUser);

    if (['photos', 'media', 'posts'].includes(folder) && !isAdmin) {
      return res.status(403).json({ error: 'Newsroom Admin privileges required for editorial uploads.' });
    }

    try {
      const stored = await storeNewsUpload({
        folder,
        section: String(req.headers['x-upload-section'] || ''),
        articleId: String(req.headers['x-upload-article-id'] || ''),
        userId: activeUser?.id || '',
        reporterId: String(req.headers['x-upload-reporter-id'] || ''),
        ownerScope: String(req.headers['x-upload-owner-scope'] || activeUser?.id || 'applicant'),
        name: String(req.headers['x-upload-name'] || 'asset'),
        buffer: Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0),
        mimeType: String(req.headers['content-type'] || ''),
        source: String(req.headers['x-upload-source'] || 'uploaded')
      });
      res.status(201).json({ asset: stored, url: stored.url });
    } catch (err) {
      res.status(err.statusCode || 400).json({ error: err.message || 'Upload failed.' });
    }
  }
);

router.get('/uploads/:folder/*', async (req, res) => {
  await initNewsSchema();
  const folder = String(req.params.folder || '').trim().toLowerCase();
  const subPath = req.params[0] || '';

  // Verification identity documents in news/upload/files/ MUST NEVER be public
  if (folder === 'files') {
    const activeUser = authOverrideForTest ? authOverrideForTest(req) : req.activeUser;
    const isAdmin = isNewsAdminUser(activeUser);
    if (!activeUser?.id) {
      return res.status(401).json({ error: 'Sign in required to view verification documents.' });
    }
    if (!isAdmin) {
      const storageRelPath = `files/${subPath}`;
      const { rows } = await queryNews(
        `SELECT user_id FROM news_media WHERE storage_rel_path = $1 LIMIT 1`,
        [storageRelPath]
      );
      if (!rows[0] || rows[0].user_id !== activeUser.id) {
        return res.status(403).json({ error: 'Forbidden.' });
      }
    }
    res.setHeader('Cache-Control', 'private, no-store');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
  }

  const resolved = resolveNewsUploadDiskPath(folder, subPath);
  if (!resolved) return res.status(404).json({ error: 'Uploaded file not found.' });

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', resolved.mimeType);
  return res.sendFile(resolved.fullPath);
});

router.delete('/media/:id', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const { rows } = await queryNews(
    `DELETE FROM news_media WHERE id = $1 RETURNING folder, storage_rel_path`,
    [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Media item not found.' });
  const relWithoutFolder = String(rows[0].storage_rel_path || '').replace(/^[^/]+\//, '');
  const disk = resolveNewsUploadDiskPath(rows[0].folder, relWithoutFolder);
  if (disk) {
    try {
      const fs = await import('node:fs');
      fs.unlinkSync(disk.fullPath);
    } catch {
      // Non-fatal file cleanup
    }
  }
  res.json({ success: true });
});

// ---------------------------------------------------------------------------
// Facebook Page Auto-Post (Real Graph API Integration)
// ---------------------------------------------------------------------------
router.get('/facebook/config', ensureAdminMiddleware, async (_req, res) => {
  await initNewsSchema();
  const [{ rows }, { rows: logRows }] = await Promise.all([
    queryNews(`SELECT * FROM news_autopost_config WHERE id = 'default' LIMIT 1`),
    queryNews(`SELECT * FROM news_autopost_logs ORDER BY created_at DESC LIMIT 50`)
  ]);
  res.json({ config: maskFbConfig(rows[0]), logs: logRows.map(mapFbLogRow) });
});

router.put('/facebook/config', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const b = req.body || {};
  const { rows: prevRows } = await queryNews(`SELECT * FROM news_autopost_config WHERE id = 'default' LIMIT 1`);
  const prev = prevRows[0] || {};
  const nextSecret = String(b.appSecret || '').trim() || prev.app_secret || '';
  const nextToken = String(b.pageAccessToken || '').trim() || prev.page_access_token || '';

  const { rows } = await queryNews(
    `UPDATE news_autopost_config
     SET enabled = $1,
         app_id = $2,
         app_secret = $3,
         page_id = $4,
         page_link = $5,
         page_access_token = $6,
         caption_template = $7,
         default_card_template = $8,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 'default'
     RETURNING *`,
    [
      Boolean(b.enabled),
      String(b.appId ?? prev.app_id ?? '').trim(),
      nextSecret,
      String(b.pageId ?? prev.page_id ?? '').trim(),
      String(b.pageLink ?? prev.page_link ?? '').trim(),
      nextToken,
      String(b.captionTemplate ?? prev.caption_template ?? '').trim(),
      String(b.defaultCardTemplate ?? prev.default_card_template ?? 'gradient-mint').trim()
    ]
  );

  res.json({
    config: maskFbConfig(rows[0]),
    message: 'Facebook Page auto-post configuration saved in PostgreSQL.'
  });
});

router.post('/facebook/test', ensureAdminMiddleware, async (_req, res) => {
  await initNewsSchema();
  const { rows } = await queryNews(`SELECT * FROM news_autopost_config WHERE id = 'default' LIMIT 1`);
  const cfg = rows[0];
  if (!cfg?.page_id || !cfg?.page_access_token) {
    return res.json({
      ok: false,
      message: 'Configure both Facebook Page ID and Page Access Token before running a connection test.'
    });
  }
  try {
    const resolved = await resolveFacebookPageAccessToken(cfg);
    return res.json({
      ok: true,
      pageId: resolved.pageId,
      pageName: resolved.pageName,
      pageLink: resolved.pageLink,
      message: `Connected to Facebook Page "${resolved.pageName}" (ID: ${resolved.pageId}) — Page posting & auto-comment ready.`
    });
  } catch (err) {
    return res.json({ ok: false, message: err?.message || 'Could not reach Facebook Graph API.' });
  }
});

router.post('/facebook/publish', ensureAdminMiddleware, async (req, res) => {
  await initNewsSchema();
  const { rows: cfgRows } = await queryNews(`SELECT * FROM news_autopost_config WHERE id = 'default' LIMIT 1`);
  const cfg = cfgRows[0];
  if (!cfg?.page_id || !cfg?.page_access_token) {
    return res.status(400).json({ error: 'Facebook Page ID and Page Access Token must be configured first.' });
  }

  const {
    articleId,
    headline,
    deck,
    section,
    cardImageDataUrl,
    cardStorageRelPath,
    articleUrl,
    cardTemplate,
    caption,
    date
  } = req.body || {};
  const settings = await getNewsSiteSettings();
  const fallbackSlug = slugifyText(headline, '');
  const targetUrl =
    String(articleUrl || '').trim() ||
    (fallbackSlug ? `https://${settings.siteDomain}/article/${fallbackSlug}` : `https://${settings.siteDomain}`);
  const formattedDate =
    String(date || '').trim() ||
    new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const message = buildFacebookPostMessage({
    templateStr: cfg.caption_template,
    headline,
    deck,
    section,
    formattedDate,
    targetUrl,
    customCaption: caption
  });

  let publishedCardUrl = '';
  let cardBuffer = null;
  let cardMime = 'image/png';
  let cardExt = 'png';
  let resultOk = false;
  let resultMsg = '';
  let fbPostId = '';
  let fbCommentId = '';

  try {
    const resolved = await resolveFacebookPageAccessToken(cfg);
    const pageToken = resolved.pageToken;
    const proof = resolved.pageProof;

    const rawRelPath = String(cardStorageRelPath || '').trim().replace(/^media\//i, '');
    const rawDataUrl = String(cardImageDataUrl || '').trim();
    if (rawRelPath) {
      const diskAsset = resolveNewsUploadDiskPath('media', rawRelPath);
      if (!diskAsset) {
        return res.status(400).json({ error: 'Uploaded Facebook card image could not be found on server.' });
      }
      cardBuffer = fs.readFileSync(diskAsset.fullPath);
      cardMime = diskAsset.mimeType;
      cardExt = cardMime.includes('jpeg') || cardMime.includes('jpg') ? 'jpg' : cardMime.includes('webp') ? 'webp' : 'png';
      publishedCardUrl = `https://${settings.siteDomain}/api/news/uploads/media/${rawRelPath}`;
    } else if (rawDataUrl.startsWith('data:')) {
      const match = /^data:([a-z0-9.+\-\/]+);base64,(.+)$/i.exec(rawDataUrl);
      if (match) {
        cardMime = match[1].toLowerCase();
        cardExt = cardMime.includes('jpeg') || cardMime.includes('jpg') ? 'jpg' : cardMime.includes('webp') ? 'webp' : 'png';
        cardBuffer = Buffer.from(match[2], 'base64');
      }
      const savedCard = await storeNewsUpload({
        folder: 'media',
        section: String(section || 'social'),
        articleId: String(articleId || ''),
        name: `social-card-${slugifyText(headline, 'card')}`,
        dataUrl: rawDataUrl,
        source: 'social_card'
      });
      publishedCardUrl = `https://${settings.siteDomain}${savedCard.url}`;
    }

    let fbRes;
    if (cardBuffer && cardBuffer.length > 0) {
      const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(resolved.pageId)}/photos`;
      const formData = new FormData();
      formData.append('access_token', pageToken);
      if (proof) formData.append('appsecret_proof', proof);
      formData.append('caption', message);
      formData.append('published', 'true');
      formData.append('source', new Blob([cardBuffer], { type: cardMime }), `daily-bulletin-card.${cardExt}`);
      fbRes = await fetch(endpoint, { method: 'POST', body: formData });
    } else if (publishedCardUrl) {
      const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(resolved.pageId)}/photos`;
      const params = new URLSearchParams({
        access_token: pageToken,
        url: publishedCardUrl,
        caption: message
      });
      if (proof) params.set('appsecret_proof', proof);
      fbRes = await fetch(endpoint, { method: 'POST', body: params });
    } else {
      const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(resolved.pageId)}/feed`;
      const params = new URLSearchParams({
        access_token: pageToken,
        message
      });
      if (/^https?:\/\//i.test(targetUrl) && !/localhost|127\.0\.0\.1/i.test(targetUrl)) {
        params.set('link', targetUrl);
      }
      if (proof) params.set('appsecret_proof', proof);
      fbRes = await fetch(endpoint, { method: 'POST', body: params });
    }

    const data = await fbRes.json();
    if (!fbRes.ok || data.error) {
      resultOk = false;
      resultMsg = formatFbGraphError(data, 'Facebook Graph API publish failed.');
    } else {
      resultOk = true;
      fbPostId = String(data.post_id || data.id || '');
      let commentNote = '';
      const commentBody = buildFacebookMoreInfoComment(targetUrl);
      if (fbPostId && commentBody) {
        try {
          const commentEndpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(fbPostId)}/comments`;
          const commentParams = new URLSearchParams({
            access_token: pageToken,
            message: commentBody
          });
          if (proof) commentParams.set('appsecret_proof', proof);
          const commentRes = await fetch(commentEndpoint, { method: 'POST', body: commentParams });
          const commentData = await commentRes.json().catch(() => ({}));
          if (commentRes.ok && !commentData?.error && commentData?.id) {
            fbCommentId = String(commentData.id);
            commentNote = ' + More info link auto-comment posted.';
          } else {
            commentNote = ` (Post live, comment notice: ${formatFbGraphError(commentData, `HTTP ${commentRes.status}`)})`;
          }
        } catch (commentErr) {
          commentNote = ` (Post live, comment notice: ${commentErr?.message || 'Comment failed'})`;
        }
      }
      resultMsg = `Published to Facebook Page (${fbPostId}).${commentNote}`;
    }
  } catch (err) {
    resultOk = false;
    resultMsg = err?.message || 'Network error while posting to Facebook.';
  }

  const logId = createNewsId('fblog');
  const { rows: insertedLogs } = await queryNews(
    `INSERT INTO news_autopost_logs (id, article_id, headline, template, ok, message, fb_post_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [logId, String(articleId || ''), String(headline || ''), String(cardTemplate || ''), resultOk, resultMsg, fbPostId]
  );

  let updatedArticle = null;
  if (articleId) {
    const { rows: artUpd } = await queryNews(
      `UPDATE news_articles
       SET fb_post_id = CASE WHEN $4 THEN $2 ELSE fb_post_id END,
           fb_posted_at = CASE WHEN $4 THEN CURRENT_TIMESTAMP ELSE fb_posted_at END,
           fb_error = $3
       WHERE id = $1
       RETURNING *`,
      [String(articleId), fbPostId, resultOk ? '' : resultMsg, resultOk]
    );
    if (artUpd[0]) updatedArticle = mapArticleRow(artUpd[0]);
  }

  const entry = insertedLogs[0]
    ? mapFbLogRow(insertedLogs[0])
    : mapFbLogRow({
        id: logId,
        article_id: String(articleId || ''),
        headline: String(headline || ''),
        template: String(cardTemplate || ''),
        ok: resultOk,
        message: resultMsg,
        fb_post_id: fbPostId,
        created_at: new Date().toISOString()
      });

  if (!resultOk) {
    return res.status(502).json({
      ok: false,
      error: resultMsg,
      message: resultMsg,
      entry,
      ...(updatedArticle ? { article: updatedArticle } : {})
    });
  }
  return res.json({
    ok: true,
    fbPostId,
    fbCommentId: fbCommentId || undefined,
    fbUrl: fbPostId ? `https://www.facebook.com/${fbPostId}` : undefined,
    message: resultMsg,
    entry,
    ...(updatedArticle ? { article: updatedArticle } : {})
  });
});

ensureNewsUploadFolders();

export default router;
