/**
 * Tiwlo SafeGuard — PostgreSQL Schema & Production Defaults
 *
 * Defines idempotent PostgreSQL tables, indexes, strict production defaults,
 * and built-in/community filter package definitions for SafeGuard DNS Defense.
 */

export const DEFAULT_SAFEGUARD_SETTINGS = Object.freeze({
  enabled: true,
  protectionMode: 'strict',
  resolverPort53Mode: 'open_shielded',
  blockResponseMode: 'zero_ip',
  safeSearchEnabled: false,
  youtubeRestrictedMode: false,
  antiVpnEnabled: true,
  antiDohBypassEnabled: true,
  blockCanaryDomains: true,
  blockAdultNsfw: true,
  blockMalwarePhishing: true,
  blockAdsTrackers: true,
  blockAppAdSdks: true,
  blockSocialMetaAds: true,
  blockGambling: false,
  firewallDgaDetection: true,
  firewallTunnelDetection: true,
  firewallAmplificationGuard: true,
  firewallAutoQuarantine: true,
  emergencyKillSwitch: false,
  upstreamResolvers: Object.freeze(['8.8.8.8', 'https://dns.google/dns-query', '1.1.1.1', 'https://cloudflare-dns.com/dns-query']),
  cacheTtlSeconds: 300,
  autoSyncHours: 12,
  timezone: 'Asia/Dhaka'
});

export const DEFAULT_SAFEGUARD_PACKAGES = Object.freeze([
  Object.freeze({
    id: 'adshield_core',
    name: 'AdShield Core (@ghostery/adblocker + App Ad SDKs)',
    description: 'Built-in @ghostery/adblocker network engine plus curated mobile App Ad SDK, telemetry, and social/Meta ad-tracker domains.',
    category: 'ads_trackers',
    sourceUrl: '',
    sourceFormat: 'builtin',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'hagezi_pro_plus',
    name: 'HaGeZi Multi PRO++',
    description: 'Comprehensive HaGeZi Multi PRO++ blocklist covering ads, tracking, telemetry, affiliate links, and nuisance domains.',
    category: 'ads_trackers',
    sourceUrl: 'https://gitlab.com/hagezi/mirror/-/raw/main/dns-blocklists/domains/pro.plus.txt',
    sourceFormat: 'domains',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'adguard_dns',
    name: 'AdGuard DNS Filter',
    description: 'Official AdGuard DNS adblock-syntax filter list for cross-platform ad, tracker, and banner blocking.',
    category: 'ads_trackers',
    sourceUrl: 'https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt',
    sourceFormat: 'adblock',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'oisd_small',
    name: 'OISD Small DNS Blocklist',
    description: 'Low false-positive OISD Small wildcard blocklist optimized for routers and high-speed DNS filtering.',
    category: 'ads_trackers',
    sourceUrl: 'https://small.oisd.nl/domainswild',
    sourceFormat: 'domains',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'stevenblack_hosts',
    name: 'StevenBlack Unified Hosts',
    description: 'Unified StevenBlack hosts file combining adware and malware hosts sources.',
    category: 'ads_trackers',
    sourceUrl: 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts',
    sourceFormat: 'hosts',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'hagezi_threat_intel',
    name: 'HaGeZi Threat Intelligence Feeds',
    description: 'Malware, phishing, C2 infrastructure, cryptojacking, and malicious hostnames feed.',
    category: 'malware_threats',
    sourceUrl: 'https://gitlab.com/hagezi/mirror/-/raw/main/dns-blocklists/domains/tif.txt',
    sourceFormat: 'domains',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'hagezi_anti_bypass',
    name: 'HaGeZi DoH, VPN, Proxy & Tor Bypass',
    description: 'Blocks encrypted DNS bypass endpoints (DoH/DoT), commercial VPN APIs, anonymizing proxies, and Tor nodes.',
    category: 'vpn_bypass',
    sourceUrl: 'https://gitlab.com/hagezi/mirror/-/raw/main/dns-blocklists/wildcard/doh-vpn-proxy-bypass-onlydomains.txt',
    sourceFormat: 'domains',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'hagezi_nsfw',
    name: 'HaGeZi Adult & Porn Protection',
    description: 'Blocks adult, pornography, and explicit NSFW domains at the DNS resolver layer.',
    category: 'adult_nsfw',
    sourceUrl: 'https://gitlab.com/hagezi/mirror/-/raw/main/dns-blocklists/wildcard/nsfw-onlydomains.txt',
    sourceFormat: 'domains',
    enabled: true,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'hagezi_gambling',
    name: 'HaGeZi Gambling Blocklist',
    description: 'Blocks online betting, casino, sportsbook, and gambling platforms.',
    category: 'gambling',
    sourceUrl: 'https://gitlab.com/hagezi/mirror/-/raw/main/dns-blocklists/wildcard/gambling-onlydomains.txt',
    sourceFormat: 'domains',
    enabled: false,
    autoUpdate: true
  }),
  Object.freeze({
    id: 'social_media_apps',
    name: 'Social & Short-Video Apps Shield',
    description: 'Built-in shield blocking Facebook, Instagram, TikTok, Snapchat, and Kwai app domains during focus or parental schedules.',
    category: 'social',
    sourceUrl: '',
    sourceFormat: 'builtin',
    enabled: false,
    autoUpdate: true
  })
]);

const VALID_PROTECTION_MODES = new Set(['strict', 'balanced', 'audit']);
const VALID_RESOLVER_MODES = new Set(['open_shielded', 'registered_clients_only']);
const VALID_BLOCK_RESPONSE_MODES = new Set(['zero_ip', 'nxdomain']);

const BOOLEAN_SETTING_KEYS = [
  'enabled',
  'safeSearchEnabled',
  'youtubeRestrictedMode',
  'antiVpnEnabled',
  'antiDohBypassEnabled',
  'blockCanaryDomains',
  'blockAdultNsfw',
  'blockMalwarePhishing',
  'blockAdsTrackers',
  'blockAppAdSdks',
  'blockSocialMetaAds',
  'blockGambling',
  'firewallDgaDetection',
  'firewallTunnelDetection',
  'firewallAmplificationGuard',
  'firewallAutoQuarantine',
  'emergencyKillSwitch'
];

/**
 * Normalize partial or persisted settings JSON into a validated SafeGuard settings object.
 */
export function normalizeSafeGuardSettings(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const merged = {
    ...DEFAULT_SAFEGUARD_SETTINGS,
    upstreamResolvers: [...DEFAULT_SAFEGUARD_SETTINGS.upstreamResolvers]
  };

  for (const key of BOOLEAN_SETTING_KEYS) {
    if (typeof input[key] === 'boolean') {
      merged[key] = input[key];
    }
  }

  if (typeof input.protectionMode === 'string' && VALID_PROTECTION_MODES.has(input.protectionMode)) {
    merged.protectionMode = input.protectionMode;
  }
  if (typeof input.resolverPort53Mode === 'string' && VALID_RESOLVER_MODES.has(input.resolverPort53Mode)) {
    merged.resolverPort53Mode = input.resolverPort53Mode;
  }
  if (typeof input.blockResponseMode === 'string' && VALID_BLOCK_RESPONSE_MODES.has(input.blockResponseMode)) {
    merged.blockResponseMode = input.blockResponseMode;
  }
  if (Array.isArray(input.upstreamResolvers)) {
    const cleaned = input.upstreamResolvers
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 6);
    if (cleaned.length > 0) {
      merged.upstreamResolvers = cleaned;
    }
  }

  const cacheTtl = Number.parseInt(input.cacheTtlSeconds, 10);
  if (Number.isFinite(cacheTtl) && cacheTtl >= 0 && cacheTtl <= 86400) {
    merged.cacheTtlSeconds = cacheTtl;
  }

  const autoSyncHours = Number.parseInt(input.autoSyncHours, 10);
  if (Number.isFinite(autoSyncHours) && autoSyncHours >= 1 && autoSyncHours <= 168) {
    merged.autoSyncHours = autoSyncHours;
  }

  if (typeof input.timezone === 'string' && input.timezone.trim()) {
    const tz = input.timezone.trim().slice(0, 64);
    try {
      Intl.DateTimeFormat('en-US', { timeZone: tz });
      merged.timezone = tz;
    } catch {
      merged.timezone = DEFAULT_SAFEGUARD_SETTINGS.timezone;
    }
  }

  return merged;
}

export const SAFEGUARD_SCHEMA_STATEMENTS = Object.freeze([
  `CREATE TABLE IF NOT EXISTS safeguard_settings (
    key VARCHAR(32) PRIMARY KEY,
    settings JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS safeguard_packages (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category VARCHAR(48) NOT NULL,
    source_url TEXT NOT NULL DEFAULT '',
    source_format VARCHAR(24) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    auto_update BOOLEAN NOT NULL DEFAULT TRUE,
    rule_count INTEGER NOT NULL DEFAULT 0,
    last_synced_at TIMESTAMPTZ,
    last_error TEXT,
    etag VARCHAR(128),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS safeguard_rules (
    id VARCHAR(64) PRIMARY KEY,
    domain VARCHAR(253) NOT NULL,
    match_type VARCHAR(16) NOT NULL CHECK (match_type IN ('exact', 'wildcard', 'regex')),
    action VARCHAR(16) NOT NULL CHECK (action IN ('block', 'allow', 'rewrite')),
    rewrite_target VARCHAR(253),
    category VARCHAR(48) NOT NULL DEFAULT 'custom',
    client_id VARCHAR(64),
    note TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    hit_count BIGINT NOT NULL DEFAULT 0,
    created_by VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_safeguard_rules_enabled_action
    ON safeguard_rules (enabled, action, client_id)`,
  `CREATE TABLE IF NOT EXISTS safeguard_schedules (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(160) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    days_of_week INTEGER[] NOT NULL,
    start_time VARCHAR(8) NOT NULL,
    end_time VARCHAR(8) NOT NULL,
    timezone VARCHAR(64) NOT NULL DEFAULT 'Asia/Dhaka',
    action VARCHAR(48) NOT NULL,
    target_categories TEXT[] NOT NULL DEFAULT '{}'::text[],
    client_id VARCHAR(64),
    created_by VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS safeguard_clients (
    id VARCHAR(64) PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    client_key VARCHAR(64) UNIQUE NOT NULL,
    client_type VARCHAR(24) NOT NULL DEFAULT 'router',
    ip_address VARCHAR(64),
    cidr_range VARCHAR(64),
    policy_override JSONB NOT NULL DEFAULT '{}'::jsonb,
    paused_until TIMESTAMPTZ,
    query_count BIGINT NOT NULL DEFAULT 0,
    blocked_count BIGINT NOT NULL DEFAULT 0,
    last_seen_at TIMESTAMPTZ,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE TABLE IF NOT EXISTS safeguard_query_logs (
    id BIGSERIAL PRIMARY KEY,
    client_ip VARCHAR(64),
    client_id VARCHAR(64),
    client_name VARCHAR(120),
    protocol VARCHAR(16),
    qname VARCHAR(255) NOT NULL,
    qtype VARCHAR(16) NOT NULL,
    decision VARCHAR(24) NOT NULL,
    reason VARCHAR(160),
    agent_name VARCHAR(64),
    package_id VARCHAR(64),
    latency_ms REAL DEFAULT 0,
    upstream_used VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`,
  `CREATE INDEX IF NOT EXISTS idx_safeguard_query_logs_created_at
    ON safeguard_query_logs (created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_safeguard_query_logs_decision_created_at
    ON safeguard_query_logs (decision, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS safeguard_hourly_stats (
    hour_bucket TIMESTAMPTZ NOT NULL,
    protocol VARCHAR(16) NOT NULL,
    total_queries BIGINT NOT NULL DEFAULT 0,
    blocked_queries BIGINT NOT NULL DEFAULT 0,
    threat_blocked BIGINT NOT NULL DEFAULT 0,
    ad_blocked BIGINT NOT NULL DEFAULT 0,
    vpn_blocked BIGINT NOT NULL DEFAULT 0,
    schedule_blocked BIGINT NOT NULL DEFAULT 0,
    cached_hits BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (hour_bucket, protocol)
  )`,
  `CREATE TABLE IF NOT EXISTS safeguard_quarantined_ips (
    ip_address VARCHAR(64) PRIMARY KEY,
    reason TEXT,
    agent_name VARCHAR(64),
    threat_score INTEGER NOT NULL DEFAULT 0,
    blocked_hits BIGINT NOT NULL DEFAULT 0,
    expires_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`
]);

function resolveQueryFn(database) {
  if (typeof database === 'function') {
    return database;
  }
  if (database && typeof database.query === 'function') {
    return database.query.bind(database);
  }
  throw new TypeError('ensureSafeGuardSchema requires a database connection or query function');
}

/**
 * Idempotently create all SafeGuard tables/indexes and seed default settings and packages.
 */
export async function ensureSafeGuardSchema(database) {
  const query = resolveQueryFn(database);

  for (const statement of SAFEGUARD_SCHEMA_STATEMENTS) {
    await query(statement);
  }

  await query(
    `INSERT INTO safeguard_settings (key, settings)
     VALUES ($1, $2::jsonb)
     ON CONFLICT (key) DO NOTHING`,
    ['default', JSON.stringify(DEFAULT_SAFEGUARD_SETTINGS)]
  );

  await query(
    `UPDATE safeguard_settings
     SET settings = settings || $2::jsonb,
         updated_at = CURRENT_TIMESTAMP
     WHERE key = $1
       AND settings->'upstreamResolvers' = '["1.1.1.1","9.9.9.9","8.8.8.8"]'::jsonb`,
    [
      'default',
      JSON.stringify({
        upstreamResolvers: DEFAULT_SAFEGUARD_SETTINGS.upstreamResolvers,
        safeSearchEnabled: DEFAULT_SAFEGUARD_SETTINGS.safeSearchEnabled,
        youtubeRestrictedMode: DEFAULT_SAFEGUARD_SETTINGS.youtubeRestrictedMode
      })
    ]
  ).catch(() => {});

  for (const pkg of DEFAULT_SAFEGUARD_PACKAGES) {
    await query(
      `INSERT INTO safeguard_packages (
         id, name, description, category, source_url, source_format, enabled, auto_update
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         source_url = CASE
           WHEN safeguard_packages.source_url LIKE 'https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists%'
             THEN EXCLUDED.source_url
           ELSE safeguard_packages.source_url
         END,
         last_error = CASE
           WHEN safeguard_packages.source_url LIKE 'https://cdn.jsdelivr.net/gh/hagezi/dns-blocklists%'
             THEN NULL
           ELSE safeguard_packages.last_error
         END`,
      [
        pkg.id,
        pkg.name,
        pkg.description,
        pkg.category,
        pkg.sourceUrl,
        pkg.sourceFormat,
        pkg.enabled,
        pkg.autoUpdate
      ]
    );
  }

  return {
    ok: true,
    tablesEnsured: 8,
    packagesSeeded: DEFAULT_SAFEGUARD_PACKAGES.length
  };
}
