import pg from 'pg';
import { randomUUID } from 'node:crypto';
import { getPgConnectionString, isPgActive } from '../db/postgres.js';

const { Pool, Client } = pg;

export const DEFAULT_NEWS_DOMAIN = 'dailybulletin.site';
export const DEFAULT_NEWS_SITE_NAME = 'Daily Bulletin';
export const DEFAULT_NEWS_THEME = 'daily-bulletin';
export const DEFAULT_FB_CAPTION_TEMPLATE = '📰 【 {headline} 】\n\nMore info: {url}';

const DOMAIN_HOSTNAME_REGEX =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

let newsPool = null;
let testQueryExecutor = null;
let initialized = false;
let initPromise = null;
let lastDomainRefreshAt = 0;

let cachedSiteSettings = {
  id: 'default',
  siteDomain: DEFAULT_NEWS_DOMAIN,
  siteName: DEFAULT_NEWS_SITE_NAME,
  activeTheme: DEFAULT_NEWS_THEME,
  tagline: 'Independent English reporting on world affairs, politics, markets, technology, and culture.',
  editionLabel: 'International Print & Digital Edition',
  contactEmail: `desk@${DEFAULT_NEWS_DOMAIN}`,
  copyrightText: '© Daily Bulletin Media Group. All rights reserved.',
  facebookPageUrl: '',
  twitterHandle: '',
  breakingTickerEnabled: false,
  breakingBannerText: '',
  defaultCardTemplate: 'gradient-mint',
  updatedAt: null
};

export function normalizeNewsDomainInput(value) {
  const cleaned = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0]
    .replace(/\.$/, '')
    .replace(/^www\./, '');
  return cleaned;
}

export function isValidNewsDomain(value) {
  const normalized = normalizeNewsDomainInput(value);
  return DOMAIN_HOSTNAME_REGEX.test(normalized);
}

export function getNewsDatabaseUrl(baseUrlOverride = '') {
  const explicit = String(process.env.NEWS_DATABASE_URL || '').trim();
  if (explicit) return explicit;
  const baseUrl =
    String(baseUrlOverride || '').trim() ||
    String(process.env.DATABASE_URL || '').trim() ||
    getPgConnectionString() ||
    'postgres://postgres:postgres@localhost:5432/tiwlo_master';
  try {
    const parsed = new URL(baseUrl);
    parsed.pathname = '/news';
    return parsed.toString();
  } catch {
    return 'postgres://postgres:postgres@localhost:5432/news';
  }
}

export function setNewsDbTestExecutor(executor) {
  testQueryExecutor = typeof executor === 'function' ? executor : null;
}

export function getNewsPool() {
  if (!newsPool) {
    newsPool = new Pool({
      connectionString: getNewsDatabaseUrl(),
      max: 15,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
      statement_timeout: 15_000,
      query_timeout: 15_000
    });
    newsPool.on('error', (err) => {
      console.warn('⚠️ News PostgreSQL Pool Error:', err?.message || err);
    });
  }
  return newsPool;
}

export async function queryNews(sql, params = []) {
  if (testQueryExecutor) {
    return testQueryExecutor(sql, params);
  }
  const activePool = getNewsPool();
  return activePool.query(sql, params);
}

export async function withNewsTransaction(callback) {
  if (testQueryExecutor) {
    return callback({ query: testQueryExecutor });
  }
  const client = await getNewsPool().connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

async function ensureNewsDatabaseExists() {
  if (testQueryExecutor) return;
  const adminClient = new Client({
    connectionString: getPgConnectionString(),
    connectionTimeoutMillis: 5_000
  });
  try {
    await adminClient.connect();
    const { rows } = await adminClient.query(
      `SELECT 1 FROM pg_database WHERE datname = 'news' LIMIT 1`
    );
    if (!rows.length) {
      await adminClient.query('CREATE DATABASE news');
      console.log('📰 Created isolated PostgreSQL database: news');
    }
  } finally {
    await adminClient.end().catch(() => {});
  }
}

const DEFAULT_STRUCTURAL_CATEGORIES = [
  { id: 'cat-world', name: 'World', slug: 'world', description: 'Global diplomacy, conflicts, and international affairs.', showInNav: true, sortOrder: 1 },
  { id: 'cat-politics', name: 'Politics', slug: 'politics', description: 'Government policy, elections, and parliamentary reporting.', showInNav: true, sortOrder: 2 },
  { id: 'cat-markets', name: 'Markets', slug: 'markets', description: 'Finance, central banking, commodities, and global trade.', showInNav: true, sortOrder: 3 },
  { id: 'cat-tech', name: 'Tech', slug: 'tech', description: 'Semiconductors, AI infrastructure, and digital policy.', showInNav: true, sortOrder: 4 },
  { id: 'cat-opinion', name: 'Opinion', slug: 'opinion', description: 'Signed editorials, columns, and reader debate.', showInNav: true, sortOrder: 5 },
  { id: 'cat-culture', name: 'Culture', slug: 'culture', description: 'Arts, literature, architecture, and civic history.', showInNav: true, sortOrder: 6 }
];

function mapSiteSettingsRow(row) {
  if (!row) return { ...cachedSiteSettings };
  return {
    id: row.id || 'default',
    siteDomain: normalizeNewsDomainInput(row.site_domain || DEFAULT_NEWS_DOMAIN) || DEFAULT_NEWS_DOMAIN,
    siteName: String(row.site_name || DEFAULT_NEWS_SITE_NAME),
    activeTheme: String(row.active_theme || DEFAULT_NEWS_THEME),
    tagline: String(row.tagline || ''),
    editionLabel: String(row.edition_label || ''),
    contactEmail: String(row.contact_email || ''),
    copyrightText: String(row.copyright_text || ''),
    facebookPageUrl: String(row.facebook_page_url || ''),
    twitterHandle: String(row.twitter_handle || ''),
    breakingTickerEnabled: Boolean(row.breaking_ticker_enabled),
    breakingBannerText: String(row.breaking_banner_text || ''),
    defaultCardTemplate: String(row.default_card_template || 'gradient-mint'),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null
  };
}

export async function refreshNewsHostCache(force = false) {
  if (testQueryExecutor) return cachedSiteSettings;
  if (!force && Date.now() - lastDomainRefreshAt < 2_000) {
    return cachedSiteSettings;
  }
  try {
    const { rows } = await queryNews(
      `SELECT * FROM news_site_settings WHERE id = 'default' LIMIT 1`
    );
    if (rows[0]) {
      cachedSiteSettings = mapSiteSettingsRow(rows[0]);
      lastDomainRefreshAt = Date.now();
    }
  } catch (err) {
    console.warn('⚠️ Could not refresh news domain config cache:', err?.message || err);
  }
  return cachedSiteSettings;
}

export async function initNewsSchema() {
  if (initialized) return cachedSiteSettings;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    if (!testQueryExecutor && !isPgActive()) {
      console.warn('⚠️ Skipping news DB init: PostgreSQL unavailable.');
      return cachedSiteSettings;
    }

    await ensureNewsDatabaseExists();

    await queryNews(`
      CREATE TABLE IF NOT EXISTS news_site_settings (
        id VARCHAR(32) PRIMARY KEY DEFAULT 'default',
        site_domain VARCHAR(255) NOT NULL DEFAULT '${DEFAULT_NEWS_DOMAIN}',
        site_name VARCHAR(255) NOT NULL DEFAULT '${DEFAULT_NEWS_SITE_NAME}',
        active_theme VARCHAR(64) NOT NULL DEFAULT '${DEFAULT_NEWS_THEME}',
        tagline TEXT NOT NULL DEFAULT '',
        edition_label VARCHAR(128) NOT NULL DEFAULT '',
        contact_email VARCHAR(255) NOT NULL DEFAULT '',
        copyright_text VARCHAR(255) NOT NULL DEFAULT '',
        facebook_page_url TEXT NOT NULL DEFAULT '',
        twitter_handle VARCHAR(128) NOT NULL DEFAULT '',
        breaking_ticker_enabled BOOLEAN NOT NULL DEFAULT FALSE,
        breaking_banner_text TEXT NOT NULL DEFAULT '',
        default_card_template VARCHAR(64) NOT NULL DEFAULT 'gradient-mint',
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS news_categories (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(128) UNIQUE NOT NULL,
        slug VARCHAR(128) UNIQUE NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        show_in_nav BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS news_reporters (
        id VARCHAR(64) PRIMARY KEY,
        user_id VARCHAR(64),
        press_id VARCHAR(64) UNIQUE NOT NULL,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        phone VARCHAR(64) NOT NULL DEFAULT '',
        date_of_birth VARCHAR(32) NOT NULL DEFAULT '',
        father_name VARCHAR(255) NOT NULL DEFAULT '',
        mother_name VARCHAR(255) NOT NULL DEFAULT '',
        present_address TEXT NOT NULL DEFAULT '',
        permanent_address TEXT NOT NULL DEFAULT '',
        role VARCHAR(128) NOT NULL DEFAULT 'Staff Reporter',
        beat VARCHAR(128) NOT NULL DEFAULT 'World',
        location VARCHAR(255) NOT NULL DEFAULT '',
        avatar_url TEXT NOT NULL DEFAULT '',
        bio TEXT NOT NULL DEFAULT '',
        identity_doc_type VARCHAR(64) NOT NULL DEFAULT 'NID Card',
        identity_doc_number VARCHAR(128) NOT NULL DEFAULT '',
        identity_expiry VARCHAR(64) NOT NULL DEFAULT '',
        highest_degree VARCHAR(255) NOT NULL DEFAULT '',
        university VARCHAR(255) NOT NULL DEFAULT '',
        passing_year VARCHAR(32) NOT NULL DEFAULT '',
        major_subject VARCHAR(255) NOT NULL DEFAULT '',
        english_proficiency VARCHAR(128) NOT NULL DEFAULT '',
        experience TEXT NOT NULL DEFAULT '',
        documents JSONB NOT NULL DEFAULT '{}'::jsonb,
        terms_accepted BOOLEAN NOT NULL DEFAULT FALSE,
        terms_accepted_at TIMESTAMP WITH TIME ZONE,
        verified BOOLEAN NOT NULL DEFAULT FALSE,
        status VARCHAR(32) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'suspended')),
        joined_at VARCHAR(64) NOT NULL DEFAULT '',
        followers INTEGER NOT NULL DEFAULT 0,
        articles_count INTEGER NOT NULL DEFAULT 0,
        review_note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_news_reporters_user_id ON news_reporters(user_id);
      CREATE INDEX IF NOT EXISTS idx_news_reporters_status ON news_reporters(status);

      CREATE TABLE IF NOT EXISTS news_articles (
        id VARCHAR(64) PRIMARY KEY,
        slug VARCHAR(160) UNIQUE NOT NULL,
        section VARCHAR(128) NOT NULL,
        kicker VARCHAR(128) NOT NULL DEFAULT '',
        headline TEXT NOT NULL,
        deck TEXT NOT NULL,
        author VARCHAR(255) NOT NULL,
        author_role VARCHAR(128) NOT NULL DEFAULT '',
        author_user_id VARCHAR(64),
        reporter_id VARCHAR(64) REFERENCES news_reporters(id) ON DELETE SET NULL,
        location VARCHAR(255) NOT NULL DEFAULT '',
        published_at VARCHAR(64) NOT NULL DEFAULT '',
        published_at_ts TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        read_time_minutes INTEGER NOT NULL DEFAULT 3,
        image_url TEXT NOT NULL DEFAULT '',
        image_caption TEXT NOT NULL DEFAULT '',
        image_credit VARCHAR(255) NOT NULL DEFAULT '',
        body JSONB NOT NULL DEFAULT '[]'::jsonb,
        pull_quote TEXT NOT NULL DEFAULT '',
        key_takeaways JSONB NOT NULL DEFAULT '[]'::jsonb,
        margin_notes JSONB NOT NULL DEFAULT '[]'::jsonb,
        tags JSONB NOT NULL DEFAULT '[]'::jsonb,
        featured BOOLEAN NOT NULL DEFAULT FALSE,
        is_breaking BOOLEAN NOT NULL DEFAULT FALSE,
        status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN ('published', 'draft', 'archived')),
        views INTEGER NOT NULL DEFAULT 0,
        card_template VARCHAR(64) NOT NULL DEFAULT 'gradient-mint',
        card_highlight_text TEXT NOT NULL DEFAULT '',
        card_quote_text TEXT NOT NULL DEFAULT '',
        card_speaker_name VARCHAR(255) NOT NULL DEFAULT '',
        folder_bucket VARCHAR(160) NOT NULL DEFAULT '',
        fb_post_id VARCHAR(128) NOT NULL DEFAULT '',
        fb_posted_at TIMESTAMP WITH TIME ZONE,
        fb_error TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_news_articles_section_status ON news_articles(section, status);
      CREATE INDEX IF NOT EXISTS idx_news_articles_published_ts ON news_articles(published_at_ts DESC);

      CREATE TABLE IF NOT EXISTS news_comments (
        id VARCHAR(64) PRIMARY KEY,
        article_id VARCHAR(64) NOT NULL REFERENCES news_articles(id) ON DELETE CASCADE,
        article_headline TEXT NOT NULL DEFAULT '',
        user_id VARCHAR(64),
        author VARCHAR(255) NOT NULL,
        text TEXT NOT NULL,
        created_at VARCHAR(64) NOT NULL DEFAULT '',
        created_ts TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        status VARCHAR(32) NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'pending', 'hidden'))
      );
      CREATE INDEX IF NOT EXISTS idx_news_comments_article ON news_comments(article_id, status);

      CREATE TABLE IF NOT EXISTS news_subscribers (
        id VARCHAR(64) PRIMARY KEY,
        email VARCHAR(255) UNIQUE NOT NULL,
        editions JSONB NOT NULL DEFAULT '["morning"]'::jsonb,
        subscribed_at VARCHAR(64) NOT NULL DEFAULT '',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS news_polls (
        id VARCHAR(64) PRIMARY KEY,
        question TEXT NOT NULL,
        total_votes INTEGER NOT NULL DEFAULT 0,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS news_poll_options (
        id VARCHAR(64) PRIMARY KEY,
        poll_id VARCHAR(64) NOT NULL REFERENCES news_polls(id) ON DELETE CASCADE,
        label VARCHAR(255) NOT NULL,
        votes INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS news_poll_votes (
        id SERIAL PRIMARY KEY,
        poll_id VARCHAR(64) NOT NULL REFERENCES news_polls(id) ON DELETE CASCADE,
        option_id VARCHAR(64) NOT NULL,
        voter_fingerprint VARCHAR(128) NOT NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (poll_id, voter_fingerprint)
      );

      CREATE TABLE IF NOT EXISTS news_media (
        id VARCHAR(64) PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        folder VARCHAR(32) NOT NULL CHECK (folder IN ('avatars', 'photos', 'files', 'media', 'posts')),
        category VARCHAR(128) NOT NULL DEFAULT '',
        section VARCHAR(128) NOT NULL DEFAULT '',
        article_id VARCHAR(64),
        user_id VARCHAR(64),
        reporter_id VARCHAR(64),
        storage_rel_path TEXT NOT NULL,
        url TEXT NOT NULL,
        mime_type VARCHAR(128) NOT NULL DEFAULT 'image/jpeg',
        size_bytes BIGINT NOT NULL DEFAULT 0,
        sha256 VARCHAR(128) NOT NULL DEFAULT '',
        source VARCHAR(32) NOT NULL DEFAULT 'uploaded',
        added_at VARCHAR(64) NOT NULL DEFAULT '',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS idx_news_media_folder ON news_media(folder, created_at DESC);

      CREATE TABLE IF NOT EXISTS news_saved_articles (
        user_id VARCHAR(64) NOT NULL,
        article_id VARCHAR(64) NOT NULL REFERENCES news_articles(id) ON DELETE CASCADE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, article_id)
      );

      CREATE TABLE IF NOT EXISTS news_reporter_follows (
        follower_key VARCHAR(128) NOT NULL,
        reporter_id VARCHAR(64) NOT NULL REFERENCES news_reporters(id) ON DELETE CASCADE,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (follower_key, reporter_id)
      );

      CREATE TABLE IF NOT EXISTS news_autopost_config (
        id VARCHAR(32) PRIMARY KEY DEFAULT 'default',
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        app_id TEXT NOT NULL DEFAULT '',
        app_secret TEXT NOT NULL DEFAULT '',
        page_id TEXT NOT NULL DEFAULT '',
        page_link TEXT NOT NULL DEFAULT '',
        page_access_token TEXT NOT NULL DEFAULT '',
        caption_template TEXT NOT NULL DEFAULT '📰 【 {headline} 】

More info: {url}',
        default_card_template VARCHAR(64) NOT NULL DEFAULT 'gradient-mint',
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS news_autopost_logs (
        id VARCHAR(64) PRIMARY KEY,
        article_id VARCHAR(64) NOT NULL DEFAULT '',
        headline TEXT NOT NULL DEFAULT '',
        template VARCHAR(64) NOT NULL DEFAULT '',
        ok BOOLEAN NOT NULL DEFAULT FALSE,
        message TEXT NOT NULL DEFAULT '',
        fb_post_id VARCHAR(128) NOT NULL DEFAULT '',
        created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
      );
    `);

    await queryNews(
      `INSERT INTO news_site_settings (
         id, site_domain, site_name, active_theme, tagline, edition_label,
         contact_email, copyright_text, breaking_ticker_enabled, breaking_banner_text,
         default_card_template
       ) VALUES ('default', $1, $2, $3, $4, $5, $6, $7, FALSE, '', 'gradient-mint')
       ON CONFLICT (id) DO NOTHING`,
      [
        DEFAULT_NEWS_DOMAIN,
        DEFAULT_NEWS_SITE_NAME,
        DEFAULT_NEWS_THEME,
        cachedSiteSettings.tagline,
        cachedSiteSettings.editionLabel,
        cachedSiteSettings.contactEmail,
        cachedSiteSettings.copyrightText
      ]
    );

    await queryNews(
      `INSERT INTO news_autopost_config (id, enabled) VALUES ('default', FALSE) ON CONFLICT (id) DO NOTHING`
    );
    await queryNews(
      `UPDATE news_autopost_config
       SET caption_template = $1,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = 'default'
         AND (caption_template LIKE '%{summary}%#{category}%' OR TRIM(caption_template) = '')`,
      [DEFAULT_FB_CAPTION_TEMPLATE]
    );

    const { rows: existingCats } = await queryNews(`SELECT COUNT(*)::int AS cnt FROM news_categories`);
    if (Number(existingCats[0]?.cnt || 0) === 0) {
      for (const cat of DEFAULT_STRUCTURAL_CATEGORIES) {
        await queryNews(
          `INSERT INTO news_categories (id, name, slug, description, show_in_nav, sort_order)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (slug) DO NOTHING`,
          [cat.id, cat.name, cat.slug, cat.description, cat.showInNav, cat.sortOrder]
        );
      }
    }

    await refreshNewsHostCache(true);
    initialized = true;
    return cachedSiteSettings;
  })();

  try {
    return await initPromise;
  } catch (err) {
    initPromise = null;
    throw err;
  }
}

export function getCachedNewsSiteSettings() {
  return { ...cachedSiteSettings };
}

export function resolveNewsHost(hostname) {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .split(':')[0]
    .replace(/\.$/, '');
  if (!host) return null;

  const configuredDomain = normalizeNewsDomainInput(cachedSiteSettings.siteDomain || DEFAULT_NEWS_DOMAIN);
  if (
    configuredDomain &&
    (host === configuredDomain || host.endsWith(`.${configuredDomain}`))
  ) {
    return {
      domain: host,
      canonicalDomain: configuredDomain,
      siteName: cachedSiteSettings.siteName || DEFAULT_NEWS_SITE_NAME,
      activeTheme: cachedSiteSettings.activeTheme || DEFAULT_NEWS_THEME
    };
  }
  return null;
}

export async function resolveNewsHostAsync(hostname, { forceRefresh = false } = {}) {
  await refreshNewsHostCache(forceRefresh);
  return resolveNewsHost(hostname);
}

export function getNewsEmailBrandConfig(settingsOverride = null) {
  const settings = settingsOverride || cachedSiteSettings || {};
  const siteDomain = normalizeNewsDomainInput(settings.siteDomain || DEFAULT_NEWS_DOMAIN) || DEFAULT_NEWS_DOMAIN;
  const siteName = String(settings.siteName || DEFAULT_NEWS_SITE_NAME).trim() || DEFAULT_NEWS_SITE_NAME;
  const rawContact = String(settings.contactEmail || '').trim().toLowerCase();
  const contactLocal = rawContact.includes('@') ? rawContact.split('@')[0] : 'desk';
  const contactEmail = /^[^\s@]+@[^\s@]+$/.test(rawContact) && rawContact.endsWith(`@${siteDomain}`)
    ? rawContact
    : `${contactLocal || 'desk'}@${siteDomain}`;
  return {
    isNewsBrand: true,
    siteName,
    siteDomain,
    contactEmail,
    noreplyEmail: `noreply@${siteDomain}`,
    siteUrl: `https://${siteDomain}`,
    logoUrl: `https://${siteDomain}/daily-bulletin-logo.png`,
    copyrightText: String(settings.copyrightText || `© ${siteName}. All rights reserved.`).trim()
  };
}

export function listConfiguredNewsHostVariants() {
  const domain = normalizeNewsDomainInput(cachedSiteSettings.siteDomain || DEFAULT_NEWS_DOMAIN);
  return domain ? [domain, `www.${domain}`] : [];
}

export async function getNewsSiteSettings() {
  const { rows } = await queryNews(`SELECT * FROM news_site_settings WHERE id = 'default' LIMIT 1`);
  if (rows[0]) {
    cachedSiteSettings = mapSiteSettingsRow(rows[0]);
    lastDomainRefreshAt = Date.now();
  }
  return { ...cachedSiteSettings };
}

export async function updateNewsSiteSettings(patch = {}) {
  const current = await getNewsSiteSettings();
  let nextDomain = current.siteDomain;
  if (patch.siteDomain !== undefined) {
    const normalized = normalizeNewsDomainInput(patch.siteDomain);
    if (!isValidNewsDomain(normalized)) {
      const err = new Error('Please enter a valid domain name such as dailybulletin.site');
      err.statusCode = 400;
      throw err;
    }
    nextDomain = normalized;
  }

  const domainChanged = nextDomain !== current.siteDomain;
  const currentContact = String(current.contactEmail || '').trim();
  let nextContactEmail = patch.contactEmail !== undefined
    ? String(patch.contactEmail || '').trim()
    : currentContact;

  if (domainChanged) {
    const incomingSameAsOld =
      patch.contactEmail === undefined ||
      nextContactEmail.toLowerCase() === currentContact.toLowerCase();
    if (incomingSameAsOld) {
      if (!nextContactEmail || nextContactEmail.toLowerCase().endsWith(`@${current.siteDomain}`)) {
        const localPart = (nextContactEmail.split('@')[0] || 'desk').trim() || 'desk';
        nextContactEmail = `${localPart}@${nextDomain}`;
      }
    }
  } else if (!nextContactEmail) {
    nextContactEmail = `desk@${nextDomain}`;
  }

  const next = {
    siteDomain: nextDomain,
    siteName: patch.siteName !== undefined ? String(patch.siteName || '').trim() || DEFAULT_NEWS_SITE_NAME : current.siteName,
    activeTheme: patch.activeTheme !== undefined ? String(patch.activeTheme || '').trim() || DEFAULT_NEWS_THEME : current.activeTheme,
    tagline: patch.tagline !== undefined ? String(patch.tagline || '').trim() : current.tagline,
    editionLabel: patch.editionLabel !== undefined ? String(patch.editionLabel || '').trim() : current.editionLabel,
    contactEmail: nextContactEmail,
    copyrightText: patch.copyrightText !== undefined ? String(patch.copyrightText || '').trim() : current.copyrightText,
    facebookPageUrl: patch.facebookPageUrl !== undefined ? String(patch.facebookPageUrl || '').trim() : current.facebookPageUrl,
    twitterHandle: patch.twitterHandle !== undefined ? String(patch.twitterHandle || '').trim() : current.twitterHandle,
    breakingTickerEnabled: patch.breakingTickerEnabled !== undefined ? Boolean(patch.breakingTickerEnabled) : current.breakingTickerEnabled,
    breakingBannerText: patch.breakingBannerText !== undefined ? String(patch.breakingBannerText || '').trim() : current.breakingBannerText,
    defaultCardTemplate: patch.defaultCardTemplate !== undefined ? String(patch.defaultCardTemplate || '').trim() || 'gradient-mint' : current.defaultCardTemplate
  };

  const { rows } = await queryNews(
    `UPDATE news_site_settings
     SET site_domain = $1,
         site_name = $2,
         active_theme = $3,
         tagline = $4,
         edition_label = $5,
         contact_email = $6,
         copyright_text = $7,
         facebook_page_url = $8,
         twitter_handle = $9,
         breaking_ticker_enabled = $10,
         breaking_banner_text = $11,
         default_card_template = $12,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = 'default'
     RETURNING *`,
    [
      next.siteDomain,
      next.siteName,
      next.activeTheme,
      next.tagline,
      next.editionLabel,
      next.contactEmail,
      next.copyrightText,
      next.facebookPageUrl,
      next.twitterHandle,
      next.breakingTickerEnabled,
      next.breakingBannerText,
      next.defaultCardTemplate
    ]
  );

  cachedSiteSettings = mapSiteSettingsRow(rows[0]);
  lastDomainRefreshAt = Date.now();
  return { ...cachedSiteSettings };
}

export function createNewsId(prefix = 'id') {
  return `${prefix}-${randomUUID().slice(0, 12)}`;
}
