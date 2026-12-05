/**
 * Tiwlo SafeGuard — Core Database & Engine Service
 *
 * Shared service layer used identically by both REST routes (safeGuardAdminRoutes.js)
 * and typed GraphQL resolvers (safeGuardGraphql.js).
 *
 * Strict Zero-Dummy-Data Policy:
 * Every KPI, time-series bucket, query log, top blocked domain, client metric,
 * and quarantined IP comes strictly from PostgreSQL and live SafeGuard runtime state.
 * When no queries have occurred yet, counts are 0 and arrays are [].
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { PLATFORM_CONFIG } from '../config/platformConfig.js';
import { generateFirewallScripts as defaultGenerateFirewallScripts } from './firewallScripts.js';
import { AGENT_CATALOG as DEFAULT_AGENT_CATALOG } from './safeGuardAgents.js';
import { safeGuardBlocklists as defaultSafeGuardBlocklists } from './safeGuardBlocklists.js';
import {
  DEFAULT_SAFEGUARD_SETTINGS,
  ensureSafeGuardSchema as defaultEnsureSafeGuardSchema,
  normalizeSafeGuardSettings
} from './safeGuardSchema.js';

const HOUR_MS = 3600 * 1000;
const DAY_MS = 24 * HOUR_MS;

const VALID_RULE_MATCH_TYPES = new Set(['exact', 'wildcard', 'regex']);
const VALID_RULE_ACTIONS = new Set(['block', 'allow', 'rewrite']);
const VALID_CLIENT_TYPES = new Set(['router', 'device', 'network', 'user', 'server', 'profile']);
const VALID_SCHEDULE_ACTIONS = new Set([
  'block_all_internet',
  'pause_internet',
  'block_social',
  'block_social_apps',
  'block_adult',
  'block_adult_nsfw',
  'block_gambling',
  'block_ads',
  'block_categories',
  'custom'
]);
const VALID_PROTECTION_MODES = new Set(['strict', 'balanced', 'audit']);
const VALID_RESOLVER_MODES = new Set(['open_shielded', 'registered_clients_only']);
const VALID_BLOCK_RESPONSE_MODES = new Set(['zero_ip', 'nxdomain']);
const ALLOWED_SETTING_KEYS = new Set(Object.keys(DEFAULT_SAFEGUARD_SETTINGS));
const BOOLEAN_SETTING_KEYS = new Set(
  Object.entries(DEFAULT_SAFEGUARD_SETTINGS)
    .filter(([, value]) => typeof value === 'boolean')
    .map(([key]) => key)
);
const CATEGORY_SETTING_KEYS = new Set([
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
  'blockGambling'
]);

const WEBSITE_CATEGORY_ALIASES = new Map([
  ['ads', 'blockAdsTrackers'],
  ['ads_trackers', 'blockAdsTrackers'],
  ['app_ad_sdks', 'blockAppAdSdks'],
  ['appsdks', 'blockAppAdSdks'],
  ['social_meta_ads', 'blockSocialMetaAds'],
  ['metagoogletrackers', 'blockSocialMetaAds'],
  ['malware', 'blockMalwarePhishing'],
  ['malware_phishing', 'blockMalwarePhishing'],
  ['malware_threats', 'blockMalwarePhishing'],
  ['anti_vpn', 'antiVpnEnabled'],
  ['vpn_bypass', 'antiVpnEnabled'],
  ['adult', 'blockAdultNsfw'],
  ['adult_nsfw', 'blockAdultNsfw'],
  ['nsfw', 'blockAdultNsfw'],
  ['gambling', 'blockGambling'],
  ['safesearch', 'safeSearchEnabled'],
  ['safe_search', 'safeSearchEnabled'],
  ['youtube_restricted', 'youtubeRestrictedMode'],
  ['youtuberestricted', 'youtubeRestrictedMode'],
  ['social', 'blockSocialApps'],
  ['social_media_apps', 'blockSocialApps']
]);

function resolveCategoryKey(rawKey) {
  const key = String(rawKey || '').trim();
  if (key === 'blockSocialApps' || CATEGORY_SETTING_KEYS.has(key)) return key;
  return WEBSITE_CATEGORY_ALIASES.get(key.toLowerCase()) || '';
}

const AGENT_ID_ALIASES = new Map([
  ['sentinel', 'SentinelThreatAgent'],
  ['sentinelthreatagent', 'SentinelThreatAgent'],
  ['adshield', 'AdShieldAgent'],
  ['adshieldagent', 'AdShieldAgent'],
  ['zerobypass', 'ZeroBypassVpnAgent'],
  ['zerobypassvpnagent', 'ZeroBypassVpnAgent'],
  ['guardian', 'GuardianScheduleAgent'],
  ['guardianscheduleagent', 'GuardianScheduleAgent']
]);

const HOSTNAME_RE = /^(?=.{1,253}\.?$)(?:[a-z0-9_*](?:[a-z0-9_*-]{0,61}[a-z0-9_*])?)(?:\.(?:[a-z0-9_*](?:[a-z0-9_*-]{0,61}[a-z0-9_*])?))*\.?$/i;
const CLOCK_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function createServiceError(message, statusCode = 400, code = 'SAFEGUARD_VALIDATION_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function toIsoOrNull(value) {
  if (!value) return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function toInt(value, fallback = 0) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.trunc(num) : fallback;
}

function cleanHost(value) {
  let raw = String(value || '').trim().toLowerCase();
  if (!raw) return '';
  raw = raw.replace(/^https?:\/\//, '').split('/')[0];
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    raw = end >= 0 ? raw.slice(1, end) : raw;
  } else if ((raw.match(/:/g) || []).length === 1) {
    raw = raw.replace(/:\d+$/, '');
  }
  return raw.replace(/\.+$/, '');
}

function normalizeRuleDomain(rawValue, matchType = 'exact') {
  const raw = String(rawValue || '').trim();
  if (!raw || raw.length > 253) {
    throw createServiceError('Domain pattern must be between 1 and 253 characters.', 400);
  }
  if (/[\r\n\0\s]/.test(raw)) {
    throw createServiceError('Domain pattern cannot contain whitespace or control characters.', 400);
  }
  if (matchType === 'regex') {
    if (raw.length > 200) {
      throw createServiceError('Regex rule cannot exceed 200 characters.', 400);
    }
    try {
      new RegExp(raw, 'i');
    } catch {
      throw createServiceError(`Invalid regex pattern: ${raw}`, 400);
    }
    return raw;
  }
  const cleaned = raw.toLowerCase().replace(/^https?:\/\//, '').split('/')[0].replace(/\.+$/, '');
  if (!cleaned || cleaned.length > 253) {
    throw createServiceError(`Invalid domain pattern: ${raw}`, 400);
  }
  if (matchType === 'wildcard') {
    const checkHost = cleaned.startsWith('*.') ? cleaned.slice(2) : cleaned.replaceAll('*', 'x');
    if (!HOSTNAME_RE.test(checkHost)) {
      throw createServiceError(`Invalid wildcard domain: ${raw}`, 400);
    }
    return cleaned;
  }
  if (!HOSTNAME_RE.test(cleaned)) {
    throw createServiceError(`Invalid domain name: ${raw}`, 400);
  }
  return cleaned;
}

function normalizeCidr(rawCidr) {
  const clean = String(rawCidr || '').trim();
  if (!clean) return null;
  const parts = clean.split('/');
  if (parts.length !== 2) {
    throw createServiceError('CIDR range must be in IP/prefix format (e.g. 192.168.1.0/24).', 400);
  }
  const ip = parts[0].trim();
  const prefix = Number.parseInt(parts[1], 10);
  const ipFamily = isIP(ip);
  if (!ipFamily) {
    throw createServiceError('CIDR range contains an invalid IP address.', 400);
  }
  const maxPrefix = ipFamily === 4 ? 32 : 128;
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix || String(prefix) !== parts[1].trim()) {
    throw createServiceError(`CIDR prefix must be an integer between 0 and ${maxPrefix}.`, 400);
  }
  return `${ip}/${prefix}`;
}

function validateTimezone(tz) {
  const clean = String(tz || '').trim();
  if (!clean || clean.length > 64) {
    throw createServiceError('Invalid timezone identifier.', 400);
  }
  try {
    Intl.DateTimeFormat('en-US', { timeZone: clean });
    return clean;
  } catch {
    throw createServiceError(`Unsupported IANA timezone: ${clean}`, 400);
  }
}

function validateSettingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw createServiceError('Settings payload must be a JSON object.', 400);
  }

  const sanitized = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!ALLOWED_SETTING_KEYS.has(key)) {
      throw createServiceError(`Unsupported SafeGuard setting: ${key}`, 400);
    }
    if (value === undefined || value === null) {
      continue;
    }

    if (BOOLEAN_SETTING_KEYS.has(key)) {
      if (typeof value !== 'boolean') {
        throw createServiceError(`Setting "${key}" must be a boolean.`, 400);
      }
      sanitized[key] = value;
      continue;
    }

    if (key === 'protectionMode') {
      if (typeof value !== 'string' || !VALID_PROTECTION_MODES.has(value)) {
        throw createServiceError('protectionMode must be strict, balanced, or audit.', 400);
      }
      sanitized.protectionMode = value;
      continue;
    }

    if (key === 'resolverPort53Mode') {
      if (typeof value !== 'string' || !VALID_RESOLVER_MODES.has(value)) {
        throw createServiceError('resolverPort53Mode must be open_shielded or registered_clients_only.', 400);
      }
      sanitized.resolverPort53Mode = value;
      continue;
    }

    if (key === 'blockResponseMode') {
      if (typeof value !== 'string' || !VALID_BLOCK_RESPONSE_MODES.has(value)) {
        throw createServiceError('blockResponseMode must be zero_ip or nxdomain.', 400);
      }
      sanitized.blockResponseMode = value;
      continue;
    }

    if (key === 'upstreamResolvers') {
      if (!Array.isArray(value) || value.length === 0 || value.length > 6) {
        throw createServiceError('upstreamResolvers must be an array of 1 to 6 resolvers.', 400);
      }
      const cleaned = [];
      for (const item of value) {
        const token = String(item || '').trim();
        if (isIP(token)) {
          cleaned.push(token);
        } else if (token.startsWith('https://')) {
          try {
            const parsed = new URL(token);
            if (parsed.protocol !== 'https:' || !parsed.hostname) {
              throw new Error('invalid');
            }
            cleaned.push(token.slice(0, 256));
          } catch {
            throw createServiceError(`Invalid upstream DoH URL: ${token}`, 400);
          }
        } else {
          throw createServiceError(`Invalid upstream DNS resolver: ${token}`, 400);
        }
      }
      sanitized.upstreamResolvers = cleaned;
      continue;
    }

    if (key === 'cacheTtlSeconds') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 0 || n > 86400) {
        throw createServiceError('cacheTtlSeconds must be an integer between 0 and 86400.', 400);
      }
      sanitized.cacheTtlSeconds = n;
      continue;
    }

    if (key === 'autoSyncHours') {
      const n = Number(value);
      if (!Number.isInteger(n) || n < 1 || n > 168) {
        throw createServiceError('autoSyncHours must be an integer between 1 and 168.', 400);
      }
      sanitized.autoSyncHours = n;
      continue;
    }

    if (key === 'timezone') {
      sanitized.timezone = validateTimezone(value);
    }
  }

  return sanitized;
}

function mapPackageRow(row = {}) {
  return {
    id: String(row.id || ''),
    name: String(row.name || row.id || ''),
    description: String(row.description || ''),
    category: String(row.category || 'custom'),
    sourceUrl: String(row.source_url ?? row.sourceUrl ?? ''),
    sourceFormat: String(row.source_format ?? row.sourceFormat ?? 'domains'),
    enabled: row.enabled !== false,
    autoUpdate: row.auto_update !== false && row.autoUpdate !== false,
    ruleCount: toInt(row.rule_count ?? row.ruleCount, 0),
    lastSyncedAt: toIsoOrNull(row.last_synced_at ?? row.lastSyncedAt),
    lastError: row.last_error ?? row.lastError ?? null,
    etag: row.etag ?? null,
    updatedAt: toIsoOrNull(row.updated_at ?? row.updatedAt)
  };
}

function mapRuleRow(row = {}) {
  return {
    id: String(row.id || ''),
    domain: String(row.domain || ''),
    matchType: String(row.match_type ?? row.matchType ?? 'exact'),
    action: String(row.action || 'block'),
    rewriteTarget: row.rewrite_target ?? row.rewriteTarget ?? null,
    category: String(row.category || 'custom'),
    clientId: row.client_id ?? row.clientId ?? null,
    note: String(row.note || ''),
    enabled: row.enabled !== false,
    hitCount: toInt(row.hit_count ?? row.hitCount, 0),
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: toIsoOrNull(row.created_at ?? row.createdAt),
    updatedAt: toIsoOrNull(row.updated_at ?? row.updatedAt)
  };
}

function mapScheduleRow(row = {}) {
  const daysRaw = row.days_of_week ?? row.daysOfWeek ?? [];
  const targetsRaw = row.target_categories ?? row.targetCategories ?? [];
  return {
    id: String(row.id || ''),
    name: String(row.name || ''),
    enabled: row.enabled !== false,
    daysOfWeek: Array.isArray(daysRaw) ? daysRaw.map((d) => toInt(d, 0)) : [],
    startTime: String(row.start_time ?? row.startTime ?? '00:00'),
    endTime: String(row.end_time ?? row.endTime ?? '23:59'),
    timezone: String(row.timezone || DEFAULT_SAFEGUARD_SETTINGS.timezone),
    action: String(row.action || 'block_all_internet'),
    targetCategories: Array.isArray(targetsRaw) ? targetsRaw.map(String) : [],
    clientId: row.client_id ?? row.clientId ?? null,
    createdBy: row.created_by ?? row.createdBy ?? null,
    createdAt: toIsoOrNull(row.created_at ?? row.createdAt),
    updatedAt: toIsoOrNull(row.updated_at ?? row.updatedAt)
  };
}

function mapClientRow(row = {}) {
  const rawOverride = row.policy_override ?? row.policyOverride;
  let policyOverride = {};
  if (rawOverride && typeof rawOverride === 'object' && !Array.isArray(rawOverride)) {
    policyOverride = rawOverride;
  } else if (typeof rawOverride === 'string' && rawOverride.trim()) {
    try {
      const parsed = JSON.parse(rawOverride);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        policyOverride = parsed;
      }
    } catch {
      policyOverride = {};
    }
  }

  return {
    id: String(row.id || ''),
    name: String(row.name || ''),
    clientKey: String(row.client_key ?? row.clientKey ?? ''),
    clientType: String(row.client_type ?? row.clientType ?? 'router'),
    ipAddress: row.ip_address ?? row.ipAddress ?? null,
    cidrRange: row.cidr_range ?? row.cidrRange ?? null,
    policyOverride,
    pausedUntil: toIsoOrNull(row.paused_until ?? row.pausedUntil),
    queryCount: toInt(row.query_count ?? row.queryCount, 0),
    blockedCount: toInt(row.blocked_count ?? row.blockedCount, 0),
    lastSeenAt: toIsoOrNull(row.last_seen_at ?? row.lastSeenAt),
    enabled: row.enabled !== false,
    createdAt: toIsoOrNull(row.created_at ?? row.createdAt)
  };
}

function mapLogRow(row = {}) {
  return {
    id: String(row.id ?? ''),
    clientIp: row.client_ip ?? row.clientIp ?? null,
    clientId: row.client_id ?? row.clientId ?? null,
    clientName: row.client_name ?? row.clientName ?? null,
    protocol: String(row.protocol || 'DoH'),
    qname: String(row.qname || ''),
    qtype: String(row.qtype || 'A'),
    decision: String(row.decision || 'allowed'),
    reason: row.reason ?? null,
    agentName: row.agent_name ?? row.agentName ?? null,
    packageId: row.package_id ?? row.packageId ?? null,
    latencyMs: Number.isFinite(Number(row.latency_ms ?? row.latencyMs))
      ? Math.round(Number(row.latency_ms ?? row.latencyMs) * 100) / 100
      : 0,
    upstreamUsed: row.upstream_used ?? row.upstreamUsed ?? null,
    createdAt: toIsoOrNull(row.created_at ?? row.createdAt)
  };
}

function mapQuarantinedIpRow(row = {}) {
  return {
    ipAddress: String(row.ip_address ?? row.ipAddress ?? ''),
    reason: row.reason ?? null,
    agentName: row.agent_name ?? row.agentName ?? 'SentinelThreatAgent',
    threatScore: toInt(row.threat_score ?? row.threatScore, 0),
    blockedHits: toInt(row.blocked_hits ?? row.blockedHits, 0),
    expiresAt: toIsoOrNull(row.expires_at ?? row.expiresAt),
    createdAt: toIsoOrNull(row.created_at ?? row.createdAt)
  };
}

function resolveRangeSpec(range) {
  const key = String(range || '24h').trim().toLowerCase();
  switch (key) {
    case '1h':
      return { key: '1h', hours: 2, windowMs: HOUR_MS };
    case '7d':
      return { key: '7d', hours: 7 * 24, windowMs: 7 * DAY_MS };
    case '30d':
      return { key: '30d', hours: 30 * 24, windowMs: 30 * DAY_MS };
    case '24h':
    default:
      return { key: '24h', hours: 24, windowMs: DAY_MS };
  }
}

function floorUtcHour(date) {
  const d = new Date(date.getTime());
  d.setUTCMinutes(0, 0, 0);
  return d;
}

function formatHourLabel(iso, rangeKey) {
  if (rangeKey === '7d' || rangeKey === '30d') {
    return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`;
  }
  return iso.slice(11, 16);
}

function addPercentages(rows = []) {
  const total = rows.reduce((sum, item) => sum + (Number(item.count) || 0), 0);
  return rows.map((item) => {
    const count = toInt(item.count, 0);
    return {
      key: String(item.key || 'unknown'),
      label: String(item.label || item.key || 'unknown'),
      count,
      percentage: total > 0 ? Math.round((count / total) * 10000) / 100 : 0
    };
  });
}

function resolveAgentEnabledState(agent, settings) {
  if (!settings.enabled) return false;
  if (agent.id === 'GuardianScheduleAgent') {
    return settings.enabled !== false;
  }
  const keys = Array.isArray(agent.settingKeys) ? agent.settingKeys : [];
  if (keys.length === 0) return true;
  return keys.some((k) => settings[k] === true);
}

function enrichAgentsWithSettings(catalog, settings) {
  return (Array.isArray(catalog) ? catalog : []).map((agent) => ({
    id: agent.id,
    name: agent.name,
    title: agent.title,
    role: agent.role,
    capabilities: [...(agent.capabilities || [])],
    settingKeys: [...(agent.settingKeys || [])],
    enabled: resolveAgentEnabledState(agent, settings)
  }));
}

function buildCategoryToggleSummary(settings, packages = []) {
  const socialPkg = packages.find((p) => p.id === 'social_media_apps');
  return {
    safeSearchEnabled: settings.safeSearchEnabled === true,
    youtubeRestrictedMode: settings.youtubeRestrictedMode === true,
    antiVpnEnabled: settings.antiVpnEnabled === true,
    antiDohBypassEnabled: settings.antiDohBypassEnabled === true,
    blockCanaryDomains: settings.blockCanaryDomains === true,
    blockAdultNsfw: settings.blockAdultNsfw === true,
    blockMalwarePhishing: settings.blockMalwarePhishing === true,
    blockAdsTrackers: settings.blockAdsTrackers === true,
    blockAppAdSdks: settings.blockAppAdSdks === true,
    blockSocialMetaAds: settings.blockSocialMetaAds === true,
    blockGambling: settings.blockGambling === true,
    blockSocialApps: Boolean(socialPkg?.enabled)
  };
}

let defaultEngineCache = null;
let defaultEnginePromise = null;

async function loadDefaultEngine() {
  if (defaultEngineCache) return defaultEngineCache;
  if (!defaultEnginePromise) {
    defaultEnginePromise = import('./safeGuardEngine.js')
      .then((mod) => {
        defaultEngineCache = mod.safeGuardEngine || mod.default || null;
        return defaultEngineCache;
      })
      .catch(() => null)
      .finally(() => {
        defaultEnginePromise = null;
      });
  }
  return defaultEnginePromise;
}

let defaultPgModuleCache = null;
let defaultPgModulePromise = null;

async function loadDefaultPgModule() {
  if (defaultPgModuleCache) return defaultPgModuleCache;
  if (!defaultPgModulePromise) {
    defaultPgModulePromise = import('../db/postgres.js')
      .then((mod) => {
        defaultPgModuleCache = mod;
        return defaultPgModuleCache;
      })
      .finally(() => {
        defaultPgModulePromise = null;
      });
  }
  return defaultPgModulePromise;
}

async function defaultQueryPg(sql, params = []) {
  const pgMod = await loadDefaultPgModule();
  return pgMod.queryPg(sql, params);
}

async function defaultIsPgActive() {
  const pgMod = await loadDefaultPgModule();
  return pgMod.isPgActive();
}

export function createSafeGuardService(deps = {}) {
  const usesCustomQuery = typeof deps.queryPg === 'function';
  const queryPg = deps.queryPg || defaultQueryPg;
  const isPgActive = typeof deps.isPgActive === 'function' ? deps.isPgActive : defaultIsPgActive;
  const ensureSafeGuardSchema = deps.ensureSafeGuardSchema || defaultEnsureSafeGuardSchema;
  const blocklists = deps.blocklists || defaultSafeGuardBlocklists;
  const agentCatalog = deps.agents || DEFAULT_AGENT_CATALOG;
  const generateFirewallScripts = deps.generateFirewallScripts || defaultGenerateFirewallScripts;
  const nowFn = typeof deps.now === 'function' ? deps.now : () => new Date();

  let schemaReady = false;
  let schemaInFlight = null;

  async function resolveEngine() {
    if (deps.engine !== undefined) return deps.engine;
    return loadDefaultEngine();
  }

  async function ensureReady() {
    if (usesCustomQuery && !deps.ensureSafeGuardSchema) return;
    if (schemaReady) return;
    if (!usesCustomQuery && !(await isPgActive())) return;
    if (!schemaInFlight) {
      schemaInFlight = Promise.resolve(ensureSafeGuardSchema(queryPg))
        .then(() => {
          schemaReady = true;
        })
        .catch(() => {})
        .finally(() => {
          schemaInFlight = null;
        });
    }
    await schemaInFlight;
  }

  async function reloadEngineConfig() {
    const engine = await resolveEngine();
    if (engine && typeof engine.reloadConfig === 'function') {
      await engine.reloadConfig().catch(() => {});
    }
  }

  async function safeEngineStats() {
    const engine = await resolveEngine();
    const rawEngine = engine && typeof engine.getStats === 'function' ? engine.getStats() : null;
    const rawBlocklists = typeof blocklists?.getEngineStats === 'function' ? blocklists.getEngineStats() : null;

    return {
      started: Boolean(rawEngine?.started),
      enabled: rawEngine?.enabled ?? true,
      protectionMode: rawEngine?.protectionMode || DEFAULT_SAFEGUARD_SETTINGS.protectionMode,
      blockResponseMode: rawEngine?.blockResponseMode || DEFAULT_SAFEGUARD_SETTINGS.blockResponseMode,
      cacheSize: toInt(rawEngine?.cacheSize, 0),
      activeRulesCount: toInt(rawEngine?.activeRulesCount, 0),
      activeSchedulesCount: toInt(rawEngine?.activeSchedulesCount, 0),
      activeClientsCount: toInt(rawEngine?.activeClientsCount, 0),
      quarantinedIpCount: toInt(rawEngine?.quarantinedIpCount, 0),
      totalQueriesRuntime: toInt(rawEngine?.metrics?.totalQueries, 0),
      blockedQueriesRuntime: toInt(rawEngine?.metrics?.blockedQueries, 0),
      cachedHitsRuntime: toInt(rawEngine?.metrics?.cachedHits, 0),
      rewrittenQueriesRuntime: toInt(rawEngine?.metrics?.rewrittenQueries, 0),
      upstreamFailuresRuntime: toInt(rawEngine?.metrics?.upstreamFailures, 0),
      quarantinedDropsRuntime: toInt(rawEngine?.metrics?.quarantinedDrops, 0),
      loadedPackages: toInt(rawBlocklists?.loadedPackages, 0),
      totalPackages: toInt(rawBlocklists?.totalPackages, 0),
      activeBlocklistRuleCount: toInt(rawBlocklists?.activeRuleCount, 0),
      ghosteryReady: Boolean(rawBlocklists?.ghosteryReady),
      memoryMb: Number.isFinite(Number(rawBlocklists?.memoryMb)) ? Number(rawBlocklists.memoryMb) : 0,
      lastLoadedAt: rawBlocklists?.lastLoadedAt || null
    };
  }

  async function getSafeGuardSettings() {
    await ensureReady();
    const res = await queryPg("SELECT settings FROM safeguard_settings WHERE key = 'default' LIMIT 1");
    return normalizeSafeGuardSettings(res?.rows?.[0]?.settings || {});
  }

  async function updateSafeGuardSettings(patch) {
    await ensureReady();
    const validatedPatch = validateSettingsPatch(patch);
    const current = await getSafeGuardSettings();
    const merged = normalizeSafeGuardSettings({ ...current, ...validatedPatch });

    await queryPg(
      `INSERT INTO safeguard_settings (key, settings, updated_at)
       VALUES ($1, $2::jsonb, CURRENT_TIMESTAMP)
       ON CONFLICT (key) DO UPDATE SET
         settings = EXCLUDED.settings,
         updated_at = CURRENT_TIMESTAMP`,
      ['default', JSON.stringify(merged)]
    );

    await reloadEngineConfig();
    return merged;
  }

  function buildSetupInfoFromSettings(settings = DEFAULT_SAFEGUARD_SETTINGS) {
    const safeHost = cleanHost(process.env.SAFEGUARD_HOST) || `safe.${PLATFORM_CONFIG.primaryDomain}`;
    const dotPort = Number.parseInt(process.env.SAFEGUARD_DOT_PORT || '853', 10) || 853;
    return {
      safeHost,
      dohUrl: `https://${safeHost}/dns-query`,
      dotHost: safeHost,
      dotPort,
      ipv4: PLATFORM_CONFIG.serverIpv4 || null,
      ipv6: PLATFORM_CONFIG.serverIpv6 || null,
      mobileconfigUrl: `https://${safeHost}/profile.mobileconfig`,
      port53Mode: settings.resolverPort53Mode || DEFAULT_SAFEGUARD_SETTINGS.resolverPort53Mode
    };
  }

  async function getSafeGuardSetupInfo() {
    let settings = DEFAULT_SAFEGUARD_SETTINGS;
    try {
      settings = await getSafeGuardSettings();
    } catch {
      settings = DEFAULT_SAFEGUARD_SETTINGS;
    }
    return buildSetupInfoFromSettings(settings);
  }

  async function listSafeGuardPackages() {
    await ensureReady();
    const res = await queryPg(
      'SELECT * FROM safeguard_packages ORDER BY enabled DESC, category ASC, name ASC'
    );
    return Array.isArray(res?.rows) ? res.rows.map(mapPackageRow) : [];
  }

  async function toggleSafeGuardPackage(id, { enabled, autoUpdate } = {}) {
    await ensureReady();
    const pkgId = String(id || '').trim();
    if (!pkgId || pkgId.length > 64) {
      throw createServiceError('A valid package ID is required.', 400);
    }
    if (enabled !== undefined && typeof enabled !== 'boolean') {
      throw createServiceError('enabled must be a boolean.', 400);
    }
    if (autoUpdate !== undefined && typeof autoUpdate !== 'boolean') {
      throw createServiceError('autoUpdate must be a boolean.', 400);
    }
    if (enabled === undefined && autoUpdate === undefined) {
      throw createServiceError('Provide enabled or autoUpdate to update package.', 400);
    }

    const res = await queryPg(
      `UPDATE safeguard_packages
       SET enabled = COALESCE($2::boolean, enabled),
           auto_update = COALESCE($3::boolean, auto_update),
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [pkgId, enabled === undefined ? null : enabled, autoUpdate === undefined ? null : autoUpdate]
    );
    if (!res?.rows?.[0]) {
      throw createServiceError('SafeGuard filter package not found.', 404, 'SAFEGUARD_NOT_FOUND');
    }

    await reloadEngineConfig();
    return mapPackageRow(res.rows[0]);
  }

  async function syncSafeGuardPackage(id) {
    await ensureReady();
    const pkgId = String(id || '').trim();
    if (!pkgId || pkgId.length > 64) {
      throw createServiceError('A valid package ID is required.', 400);
    }
    const existingRes = await queryPg('SELECT * FROM safeguard_packages WHERE id = $1 LIMIT 1', [pkgId]);
    const pkgRow = existingRes?.rows?.[0];
    if (!pkgRow) {
      throw createServiceError('SafeGuard filter package not found.', 404, 'SAFEGUARD_NOT_FOUND');
    }

    const syncResult = typeof blocklists?.syncPackage === 'function'
      ? await blocklists.syncPackage(pkgRow, { queryFn: queryPg })
      : { ok: false, packageId: pkgId, error: 'Blocklist manager unavailable' };

    const refreshedRes = await queryPg('SELECT * FROM safeguard_packages WHERE id = $1 LIMIT 1', [pkgId]);
    const updatedPkg = mapPackageRow(refreshedRes?.rows?.[0] || pkgRow);

    await reloadEngineConfig();
    return {
      ok: Boolean(syncResult?.ok),
      package: updatedPkg,
      syncResult
    };
  }

  async function syncAllSafeGuardPackages() {
    await ensureReady();
    const summary = typeof blocklists?.syncAllEnabled === 'function'
      ? await blocklists.syncAllEnabled({ queryFn: queryPg })
      : { ok: false, synced: 0, failed: 0, totalRules: 0, results: [] };

    await reloadEngineConfig();
    const packages = await listSafeGuardPackages();
    return {
      ok: Boolean(summary?.ok),
      synced: toInt(summary?.synced, 0),
      failed: toInt(summary?.failed, 0),
      totalRules: toInt(summary?.totalRules, 0),
      results: Array.isArray(summary?.results) ? summary.results : [],
      packages
    };
  }

  async function listSafeGuardRules({ action, search, category, page = 1, limit = 50 } = {}) {
    await ensureReady();
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
    const offset = (safePage - 1) * safeLimit;

    const where = [];
    const params = [];

    const cleanAction = String(action || '').trim().toLowerCase();
    if (cleanAction && cleanAction !== 'all') {
      if (!VALID_RULE_ACTIONS.has(cleanAction)) {
        throw createServiceError('action filter must be block, allow, or rewrite.', 400);
      }
      params.push(cleanAction);
      where.push(`action = $${params.length}`);
    }

    const cleanCategory = String(category || '').trim();
    if (cleanCategory && cleanCategory !== 'all') {
      params.push(cleanCategory);
      where.push(`category = $${params.length}`);
    }

    const cleanSearch = String(search || '').trim();
    if (cleanSearch) {
      params.push(`%${cleanSearch}%`);
      const p = `$${params.length}`;
      where.push(`(domain ILIKE ${p} OR category ILIKE ${p} OR note ILIKE ${p} OR COALESCE(rewrite_target, '') ILIKE ${p})`);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

    const countRes = await queryPg(`SELECT COUNT(*)::int AS total FROM safeguard_rules ${whereClause}`, params);
    const total = toInt(countRes?.rows?.[0]?.total, 0);

    const listParams = [...params, safeLimit, offset];
    const itemsRes = await queryPg(
      `SELECT * FROM safeguard_rules ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const items = Array.isArray(itemsRes?.rows) ? itemsRes.rows.map(mapRuleRow) : [];
    const totalPages = total === 0 ? 0 : Math.ceil(total / safeLimit);
    return {
      items,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages
    };
  }

  async function saveSafeGuardRule({
    id = null,
    domain,
    domains,
    matchType = 'exact',
    action = 'block',
    rewriteTarget = null,
    category = 'custom',
    clientId = null,
    note = '',
    enabled = true,
    actorId = null
  } = {}) {
    await ensureReady();

    const cleanMatchType = String(matchType || 'exact').trim().toLowerCase();
    if (!VALID_RULE_MATCH_TYPES.has(cleanMatchType)) {
      throw createServiceError('matchType must be exact, wildcard, or regex.', 400);
    }

    const cleanAction = String(action || 'block').trim().toLowerCase();
    if (!VALID_RULE_ACTIONS.has(cleanAction)) {
      throw createServiceError('action must be block, allow, or rewrite.', 400);
    }

    let cleanRewrite = null;
    if (cleanAction === 'rewrite') {
      const targetStr = String(rewriteTarget || '').trim();
      if (!targetStr || targetStr.length > 253 || /[\r\n\0\s]/.test(targetStr)) {
        throw createServiceError('rewriteTarget is required for rewrite rules.', 400);
      }
      if (!isIP(targetStr) && !HOSTNAME_RE.test(targetStr.toLowerCase().replace(/\.+$/, ''))) {
        throw createServiceError('rewriteTarget must be a valid IP address or hostname.', 400);
      }
      cleanRewrite = isIP(targetStr) ? targetStr : targetStr.toLowerCase().replace(/\.+$/, '');
    }

    const cleanCategory = String(category || 'custom').trim().slice(0, 48) || 'custom';
    const cleanClientId = clientId ? String(clientId).trim().slice(0, 64) : null;
    const cleanNote = String(note || '').trim().slice(0, 500);
    const isEnabled = enabled !== false;
    const cleanActorId = actorId ? String(actorId).trim().slice(0, 64) : null;

    let rawEntries = [];
    if (Array.isArray(domains)) {
      rawEntries = domains;
    } else if (typeof domains === 'string' && domains.trim()) {
      rawEntries = domains.split(/[\r\n,;]+/);
    } else if (domain !== undefined && domain !== null) {
      rawEntries = [domain];
    }

    const normalizedDomains = [];
    const seen = new Set();
    for (const entry of rawEntries) {
      const trimmed = String(entry || '').trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const norm = normalizeRuleDomain(trimmed, cleanMatchType);
      if (!seen.has(norm)) {
        seen.add(norm);
        normalizedDomains.push(norm);
      }
      if (normalizedDomains.length > 2000) {
        throw createServiceError('Bulk rule import cannot exceed 2000 domains per request.', 400);
      }
    }

    if (normalizedDomains.length === 0) {
      throw createServiceError('At least one valid domain or pattern is required.', 400);
    }

    const saved = [];
    if (id && normalizedDomains.length === 1) {
      const ruleId = String(id).trim().slice(0, 64);
      const res = await queryPg(
        `INSERT INTO safeguard_rules (
           id, domain, match_type, action, rewrite_target, category, client_id, note, enabled, created_by, updated_at
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CURRENT_TIMESTAMP)
         ON CONFLICT (id) DO UPDATE SET
           domain = EXCLUDED.domain,
           match_type = EXCLUDED.match_type,
           action = EXCLUDED.action,
           rewrite_target = EXCLUDED.rewrite_target,
           category = EXCLUDED.category,
           client_id = EXCLUDED.client_id,
           note = EXCLUDED.note,
           enabled = EXCLUDED.enabled,
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [
          ruleId,
          normalizedDomains[0],
          cleanMatchType,
          cleanAction,
          cleanRewrite,
          cleanCategory,
          cleanClientId,
          cleanNote,
          isEnabled,
          cleanActorId
        ]
      );
      if (res?.rows?.[0]) saved.push(mapRuleRow(res.rows[0]));
    } else {
      for (const dom of normalizedDomains) {
        const ruleId = `sgr_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
        const res = await queryPg(
          `INSERT INTO safeguard_rules (
             id, domain, match_type, action, rewrite_target, category, client_id, note, enabled, created_by, updated_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, CURRENT_TIMESTAMP)
           RETURNING *`,
          [
            ruleId,
            dom,
            cleanMatchType,
            cleanAction,
            cleanRewrite,
            cleanCategory,
            cleanClientId,
            cleanNote,
            isEnabled,
            cleanActorId
          ]
        );
        if (res?.rows?.[0]) {
          saved.push(mapRuleRow(res.rows[0]));
        } else {
          saved.push(
            mapRuleRow({
              id: ruleId,
              domain: dom,
              match_type: cleanMatchType,
              action: cleanAction,
              rewrite_target: cleanRewrite,
              category: cleanCategory,
              client_id: cleanClientId,
              note: cleanNote,
              enabled: isEnabled,
              created_by: cleanActorId
            })
          );
        }
      }
    }

    await reloadEngineConfig();
    return {
      rule: saved[0] || null,
      rules: saved,
      importedCount: saved.length
    };
  }

  async function deleteSafeGuardRule(id) {
    await ensureReady();
    const ruleId = String(id || '').trim();
    if (!ruleId || ruleId.length > 64) {
      throw createServiceError('A valid rule ID is required.', 400);
    }
    const res = await queryPg('DELETE FROM safeguard_rules WHERE id = $1 RETURNING id', [ruleId]);
    if (!res?.rows?.[0]) {
      throw createServiceError('SafeGuard rule not found.', 404, 'SAFEGUARD_NOT_FOUND');
    }
    await reloadEngineConfig();
    return { deleted: true, id: ruleId };
  }

  async function listSafeGuardSchedules() {
    await ensureReady();
    const res = await queryPg('SELECT * FROM safeguard_schedules ORDER BY created_at DESC, id ASC');
    return Array.isArray(res?.rows) ? res.rows.map(mapScheduleRow) : [];
  }

  async function saveSafeGuardSchedule({
    id = null,
    name,
    enabled = true,
    daysOfWeek = [0, 1, 2, 3, 4, 5, 6],
    startTime = '23:00',
    endTime = '06:00',
    timezone = DEFAULT_SAFEGUARD_SETTINGS.timezone,
    action = 'block_all_internet',
    targetCategories = [],
    clientId = null,
    actorId = null
  } = {}) {
    await ensureReady();

    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length > 160) {
      throw createServiceError('Schedule name must be between 1 and 160 characters.', 400);
    }

    const effectiveDays = daysOfWeek === undefined || daysOfWeek === null
      ? [0, 1, 2, 3, 4, 5, 6]
      : daysOfWeek;
    if (!Array.isArray(effectiveDays) || effectiveDays.length === 0) {
      throw createServiceError('Select at least one day of the week.', 400);
    }
    const cleanDays = [];
    const seenDays = new Set();
    for (const day of effectiveDays) {
      const num = Number.parseInt(day, 10);
      if (!Number.isInteger(num) || num < 0 || num > 6) {
        throw createServiceError('daysOfWeek values must be integers from 0 (Sun) to 6 (Sat).', 400);
      }
      if (!seenDays.has(num)) {
        seenDays.add(num);
        cleanDays.push(num);
      }
    }

    const cleanStart = String(startTime || '').trim();
    const cleanEnd = String(endTime || '').trim();
    if (!CLOCK_HHMM_RE.test(cleanStart) || !CLOCK_HHMM_RE.test(cleanEnd)) {
      throw createServiceError('startTime and endTime must be in 24-hour HH:MM format.', 400);
    }

    const cleanTz = validateTimezone(timezone || DEFAULT_SAFEGUARD_SETTINGS.timezone);
    const cleanAction = String(action || '').trim().toLowerCase();
    if (!VALID_SCHEDULE_ACTIONS.has(cleanAction)) {
      throw createServiceError(`Unsupported schedule action: ${action}`, 400);
    }

    const cleanTargets = Array.isArray(targetCategories)
      ? [...new Set(targetCategories.map((c) => String(c || '').trim().toLowerCase()).filter(Boolean))].slice(0, 30)
      : [];

    const schedId = id ? String(id).trim().slice(0, 64) : `sgs_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
    const cleanClientId = clientId ? String(clientId).trim().slice(0, 64) : null;
    const cleanActorId = actorId ? String(actorId).trim().slice(0, 64) : null;
    const isEnabled = enabled !== false;

    const res = await queryPg(
      `INSERT INTO safeguard_schedules (
         id, name, enabled, days_of_week, start_time, end_time, timezone,
         action, target_categories, client_id, created_by, updated_at
       ) VALUES ($1, $2, $3, $4::integer[], $5, $6, $7, $8, $9::text[], $10, $11, CURRENT_TIMESTAMP)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         enabled = EXCLUDED.enabled,
         days_of_week = EXCLUDED.days_of_week,
         start_time = EXCLUDED.start_time,
         end_time = EXCLUDED.end_time,
         timezone = EXCLUDED.timezone,
         action = EXCLUDED.action,
         target_categories = EXCLUDED.target_categories,
         client_id = EXCLUDED.client_id,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [
        schedId,
        cleanName,
        isEnabled,
        cleanDays,
        cleanStart,
        cleanEnd,
        cleanTz,
        cleanAction,
        cleanTargets,
        cleanClientId,
        cleanActorId
      ]
    );

    await reloadEngineConfig();
    return mapScheduleRow(
      res?.rows?.[0] || {
        id: schedId,
        name: cleanName,
        enabled: isEnabled,
        days_of_week: cleanDays,
        start_time: cleanStart,
        end_time: cleanEnd,
        timezone: cleanTz,
        action: cleanAction,
        target_categories: cleanTargets,
        client_id: cleanClientId,
        created_by: cleanActorId
      }
    );
  }

  async function deleteSafeGuardSchedule(id) {
    await ensureReady();
    const schedId = String(id || '').trim();
    if (!schedId || schedId.length > 64) {
      throw createServiceError('A valid schedule ID is required.', 400);
    }
    const res = await queryPg('DELETE FROM safeguard_schedules WHERE id = $1 RETURNING id', [schedId]);
    if (!res?.rows?.[0]) {
      throw createServiceError('SafeGuard schedule not found.', 404, 'SAFEGUARD_NOT_FOUND');
    }
    await reloadEngineConfig();
    return { deleted: true, id: schedId };
  }

  async function listSafeGuardClients() {
    await ensureReady();
    const res = await queryPg('SELECT * FROM safeguard_clients ORDER BY created_at DESC, name ASC');
    return Array.isArray(res?.rows) ? res.rows.map(mapClientRow) : [];
  }

  async function saveSafeGuardClient({
    id = null,
    name,
    clientType = 'router',
    ipAddress = null,
    cidrRange = null,
    policyOverride = {},
    pausedUntil = null,
    enabled = true
  } = {}) {
    await ensureReady();

    const cleanName = String(name || '').trim();
    if (!cleanName || cleanName.length > 120) {
      throw createServiceError('Client name must be between 1 and 120 characters.', 400);
    }

    const cleanType = String(clientType || 'router').trim().toLowerCase();
    if (!VALID_CLIENT_TYPES.has(cleanType)) {
      throw createServiceError('Invalid clientType.', 400);
    }

    const cleanIp = ipAddress ? String(ipAddress).trim() : null;
    if (cleanIp && !isIP(cleanIp)) {
      throw createServiceError('Invalid client IP address.', 400);
    }

    const cleanCidr = cidrRange ? normalizeCidr(cidrRange) : null;

    let cleanOverride = {};
    if (policyOverride !== undefined && policyOverride !== null) {
      let parsed = policyOverride;
      if (typeof policyOverride === 'string') {
        const trimmed = policyOverride.trim();
        if (trimmed) {
          try {
            parsed = JSON.parse(trimmed);
          } catch {
            throw createServiceError('policyOverride JSON is malformed.', 400);
          }
        } else {
          parsed = {};
        }
      }
      if (typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw createServiceError('policyOverride must be an object.', 400);
      }
      cleanOverride = Object.keys(parsed).length > 0 ? validateSettingsPatch(parsed) : {};
    }

    let cleanPausedUntil = null;
    if (pausedUntil) {
      const parsedDate = new Date(pausedUntil);
      if (Number.isNaN(parsedDate.getTime())) {
        throw createServiceError('pausedUntil must be a valid ISO timestamp.', 400);
      }
      cleanPausedUntil = parsedDate.toISOString();
    }

    const clientId = id ? String(id).trim().slice(0, 64) : `sgc_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
    let existingKey = null;
    if (id) {
      const existing = await queryPg('SELECT client_key FROM safeguard_clients WHERE id = $1 LIMIT 1', [clientId]);
      existingKey = existing?.rows?.[0]?.client_key || null;
    }
    const clientKey = existingKey || `sg_${randomBytes(12).toString('hex')}`;
    const isEnabled = enabled !== false;

    const res = await queryPg(
      `INSERT INTO safeguard_clients (
         id, name, client_key, client_type, ip_address, cidr_range,
         policy_override, paused_until, enabled
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         client_type = EXCLUDED.client_type,
         ip_address = EXCLUDED.ip_address,
         cidr_range = EXCLUDED.cidr_range,
         policy_override = EXCLUDED.policy_override,
         paused_until = EXCLUDED.paused_until,
         enabled = EXCLUDED.enabled
       RETURNING *`,
      [
        clientId,
        cleanName,
        clientKey,
        cleanType,
        cleanIp,
        cleanCidr,
        JSON.stringify(cleanOverride),
        cleanPausedUntil,
        isEnabled
      ]
    );

    await reloadEngineConfig();
    return mapClientRow(
      res?.rows?.[0] || {
        id: clientId,
        name: cleanName,
        client_key: clientKey,
        client_type: cleanType,
        ip_address: cleanIp,
        cidr_range: cleanCidr,
        policy_override: cleanOverride,
        paused_until: cleanPausedUntil,
        enabled: isEnabled
      }
    );
  }

  async function deleteSafeGuardClient(id) {
    await ensureReady();
    const clientId = String(id || '').trim();
    if (!clientId || clientId.length > 64) {
      throw createServiceError('A valid client ID is required.', 400);
    }
    const res = await queryPg('DELETE FROM safeguard_clients WHERE id = $1 RETURNING id', [clientId]);
    if (!res?.rows?.[0]) {
      throw createServiceError('SafeGuard client not found.', 404, 'SAFEGUARD_NOT_FOUND');
    }
    await reloadEngineConfig();
    return { deleted: true, id: clientId };
  }

  async function listSafeGuardLogs({ search, decision, protocol, agent, page = 1, limit = 50 } = {}) {
    await ensureReady();
    const safePage = Math.max(1, Number.parseInt(page, 10) || 1);
    const safeLimit = Math.min(200, Math.max(1, Number.parseInt(limit, 10) || 50));
    const offset = (safePage - 1) * safeLimit;

    const where = [];
    const params = [];

    const cleanDecision = String(decision || '').trim().toLowerCase();
    if (cleanDecision && cleanDecision !== 'all') {
      params.push(cleanDecision);
      where.push(`LOWER(decision) = $${params.length}`);
    }

    const cleanProtocol = String(protocol || '').trim();
    if (cleanProtocol && cleanProtocol.toLowerCase() !== 'all') {
      params.push(cleanProtocol);
      where.push(`LOWER(COALESCE(protocol, '')) = LOWER($${params.length})`);
    }

    const cleanAgent = String(agent || '').trim();
    if (cleanAgent && cleanAgent.toLowerCase() !== 'all') {
      const canonicalAgent = AGENT_ID_ALIASES.get(cleanAgent.toLowerCase()) || cleanAgent;
      params.push(canonicalAgent);
      where.push(`COALESCE(agent_name, '') = $${params.length}`);
    }

    const cleanSearch = String(search || '').trim();
    if (cleanSearch) {
      params.push(`%${cleanSearch}%`);
      const p = `$${params.length}`;
      where.push(`(qname ILIKE ${p} OR COALESCE(client_ip, '') ILIKE ${p} OR COALESCE(client_name, '') ILIKE ${p} OR COALESCE(reason, '') ILIKE ${p})`);
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await queryPg(`SELECT COUNT(*)::int AS total FROM safeguard_query_logs ${whereClause}`, params);
    const total = toInt(countRes?.rows?.[0]?.total, 0);

    const listParams = [...params, safeLimit, offset];
    const itemsRes = await queryPg(
      `SELECT * FROM safeguard_query_logs ${whereClause}
       ORDER BY created_at DESC, id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const items = Array.isArray(itemsRes?.rows) ? itemsRes.rows.map(mapLogRow) : [];
    const totalPages = total === 0 ? 0 : Math.ceil(total / safeLimit);
    return {
      items,
      total,
      page: safePage,
      limit: safeLimit,
      totalPages
    };
  }

  async function clearSafeGuardLogs() {
    await ensureReady();
    const res = await queryPg('DELETE FROM safeguard_query_logs');
    return {
      cleared: true,
      deletedCount: toInt(res?.rowCount, 0)
    };
  }

  async function getSafeGuardFirewallView() {
    await ensureReady();
    const [quarantineRes, settings, setup, engineStats] = await Promise.all([
      queryPg(
        `SELECT * FROM safeguard_quarantined_ips
         WHERE expires_at > CURRENT_TIMESTAMP
         ORDER BY created_at DESC
         LIMIT 200`
      ),
      getSafeGuardSettings(),
      getSafeGuardSetupInfo(),
      safeEngineStats()
    ]);

    const quarantinedIps = Array.isArray(quarantineRes?.rows)
      ? quarantineRes.rows.map(mapQuarantinedIpRow)
      : [];

    const scripts = generateFirewallScripts({
      ipv4: setup.ipv4 || undefined,
      ipv6: setup.ipv6 || undefined,
      safeHost: setup.safeHost
    });

    return {
      quarantinedIps,
      agents: enrichAgentsWithSettings(agentCatalog, settings),
      scripts,
      settings,
      setup,
      engineStats
    };
  }

  async function unquarantineIp(ipAddress) {
    await ensureReady();
    const cleanIp = String(ipAddress || '').trim();
    if (!cleanIp || !isIP(cleanIp)) {
      throw createServiceError('A valid IPv4 or IPv6 address is required.', 400);
    }

    const res = await queryPg(
      'DELETE FROM safeguard_quarantined_ips WHERE ip_address = $1 RETURNING ip_address',
      [cleanIp]
    );

    const engine = await resolveEngine();
    if (engine) {
      if (typeof engine.unquarantineIp === 'function') {
        await engine.unquarantineIp(cleanIp);
      }
      engine.quarantinedIps?.delete?.(cleanIp);
      engine.pendingQuarantines?.delete?.(cleanIp);
      engine.floodTrackers?.delete?.(cleanIp);
    }

    await reloadEngineConfig();
    return {
      released: true,
      ipAddress: cleanIp,
      wasQuarantined: Boolean(res?.rows?.length)
    };
  }

  async function testSafeGuardDomain({ domain, qtype = 'A', clientIp = '127.0.0.1', clientKey = null } = {}) {
    await ensureReady();
    const cleanDomain = cleanHost(domain);
    if (!cleanDomain || cleanDomain.length > 253 || !HOSTNAME_RE.test(cleanDomain)) {
      throw createServiceError('Provide a valid domain name to test.', 400);
    }
    const cleanQtype = String(qtype || 'A').trim().toUpperCase();
    if (!/^[A-Z0-9]{1,16}$/.test(cleanQtype)) {
      throw createServiceError('Invalid DNS record type.', 400);
    }
    const cleanIp = clientIp ? String(clientIp).trim() : '127.0.0.1';
    if (!isIP(cleanIp)) {
      throw createServiceError('Invalid client IP address.', 400);
    }
    const cleanKey = clientKey ? String(clientKey).trim() : null;
    if (cleanKey && !/^[a-zA-Z0-9_-]{1,64}$/.test(cleanKey)) {
      throw createServiceError('Invalid clientKey format.', 400);
    }

    const engine = await resolveEngine();
    if (!engine || typeof engine.testDomainResolution !== 'function') {
      throw createServiceError('SafeGuard DNS engine is currently unavailable.', 503, 'SAFEGUARD_ENGINE_UNAVAILABLE');
    }

    const result = await engine.testDomainResolution({
      domain: cleanDomain,
      qtype: cleanQtype,
      clientIp: cleanIp,
      clientKey: cleanKey
    });

    const matchedRuleStr = result?.matchedRule && typeof result.matchedRule === 'object'
      ? JSON.stringify(result.matchedRule)
      : (result?.matchedRule ?? null);

    return {
      domain: result?.domain || cleanDomain,
      qtype: result?.qtype || cleanQtype,
      decision: result?.decision || 'allowed',
      reason: result?.reason || 'clean_pass',
      agentName: result?.agentName || null,
      packageId: result?.packageId || null,
      category: result?.category || null,
      rewriteTarget: result?.rewriteTarget || null,
      matchedRule: matchedRuleStr,
      threatScore: toInt(result?.threatScore, 0),
      latencyMs: Number.isFinite(Number(result?.latencyMs)) ? Number(result.latencyMs) : 0,
      upstreamUsed: result?.upstreamUsed || null,
      rcode: result?.rcode || 'NOERROR',
      cached: Boolean(result?.cached),
      answers: Array.isArray(result?.answers)
        ? result.answers.map((a) => ({
            name: String(a.name || cleanDomain),
            type: String(a.type || cleanQtype),
            ttl: toInt(a.ttl, 60),
            data: typeof a.data === 'string' ? a.data : JSON.stringify(a.data ?? '')
          }))
        : []
    };
  }

  async function clearSafeGuardCache() {
    const engine = await resolveEngine();
    if (engine && typeof engine.clearCache === 'function') {
      engine.clearCache();
    }
    return {
      cleared: true,
      clearedAt: new Date().toISOString()
    };
  }

  async function updateAgentSetting(agentIdOrAlias, body = {}) {
    await ensureReady();
    const rawId = String(agentIdOrAlias || '').trim().toLowerCase();
    const canonicalId = AGENT_ID_ALIASES.get(rawId);
    const agent = agentCatalog.find((a) => a.id === canonicalId);
    if (!agent) {
      throw createServiceError('Unknown SafeGuard defense agent.', 404, 'SAFEGUARD_NOT_FOUND');
    }

    const patch = {};
    for (const key of agent.settingKeys || []) {
      if (body[key] !== undefined) {
        patch[key] = body[key];
      }
    }

    if (typeof body.enabled === 'boolean' && Object.keys(patch).length === 0) {
      if (agent.id === 'SentinelThreatAgent') {
        for (const k of agent.settingKeys) patch[k] = body.enabled;
      } else if (agent.id === 'AdShieldAgent') {
        for (const k of agent.settingKeys) patch[k] = body.enabled;
      } else if (agent.id === 'ZeroBypassVpnAgent') {
        patch.antiVpnEnabled = body.enabled;
        patch.antiDohBypassEnabled = body.enabled;
        patch.blockCanaryDomains = body.enabled;
        patch.blockAdultNsfw = body.enabled;
        patch.safeSearchEnabled = body.enabled;
        patch.youtubeRestrictedMode = body.enabled;
      } else if (agent.id === 'GuardianScheduleAgent') {
        // GuardianScheduleAgent manages rules/schedules/kill-switch; toggling never enables kill-switch unintentionally.
        if (typeof body.emergencyKillSwitch === 'boolean') {
          patch.emergencyKillSwitch = body.emergencyKillSwitch;
        }
      }
    }

    const settings = Object.keys(patch).length > 0
      ? await updateSafeGuardSettings(patch)
      : await getSafeGuardSettings();

    const updatedAgents = enrichAgentsWithSettings(agentCatalog, settings);
    return {
      agent: updatedAgents.find((a) => a.id === agent.id),
      agents: updatedAgents,
      settings
    };
  }

  async function updateWebsiteCategoryToggle(body = {}) {
    await ensureReady();
    const patch = {};
    let socialToggled = null;

    if (typeof body.key === 'string' && typeof body.enabled === 'boolean') {
      const resolvedKey = resolveCategoryKey(body.key);
      if (resolvedKey === 'blockSocialApps') {
        socialToggled = body.enabled;
      } else if (resolvedKey) {
        patch[resolvedKey] = body.enabled;
      } else {
        throw createServiceError(`Unsupported website category key: ${body.key}`, 400);
      }
    } else {
      for (const [key, value] of Object.entries(body || {})) {
        const resolvedKey = resolveCategoryKey(key);
        if (resolvedKey === 'blockSocialApps') {
          if (typeof value !== 'boolean') {
            throw createServiceError(`${key} must be a boolean.`, 400);
          }
          socialToggled = value;
        } else if (resolvedKey) {
          patch[resolvedKey] = value;
        } else {
          throw createServiceError(`Unsupported website category key: ${key}`, 400);
        }
      }
    }

    if (Object.keys(patch).length === 0 && socialToggled === null) {
      throw createServiceError('Provide at least one category toggle.', 400);
    }

    if (socialToggled !== null) {
      await toggleSafeGuardPackage('social_media_apps', { enabled: socialToggled }).catch(() => null);
    }

    const settings = Object.keys(patch).length > 0
      ? await updateSafeGuardSettings(patch)
      : await getSafeGuardSettings();
    const packages = await listSafeGuardPackages();
    return {
      categories: buildCategoryToggleSummary(settings, packages),
      settings
    };
  }

  async function getSafeGuardOverview({ range = '24h' } = {}) {
    await ensureReady();
    const spec = resolveRangeSpec(range);
    const now = nowFn();
    const currentHour = floorUtcHour(now);
    const startHour = new Date(currentHour.getTime() - (spec.hours - 1) * HOUR_MS);
    const sinceDate = new Date(now.getTime() - spec.windowMs);

    const [
      hourlyRes,
      protocolStatsRes,
      ruleCountRes,
      packageCountRes,
      scheduleCountRes,
      quarantineRes,
      agentBreakdownRes,
      categoryBreakdownRes,
      topBlockedRes,
      topClientsRes,
      settings,
      engineStats
    ] = await Promise.all([
      queryPg(
        `SELECT
           hour_bucket,
           SUM(total_queries)::bigint AS total_queries,
           SUM(blocked_queries)::bigint AS blocked_queries,
           SUM(threat_blocked)::bigint AS threat_blocked,
           SUM(ad_blocked)::bigint AS ad_blocked,
           SUM(vpn_blocked)::bigint AS vpn_blocked,
           SUM(schedule_blocked)::bigint AS schedule_blocked,
           SUM(cached_hits)::bigint AS cached_hits
         FROM safeguard_hourly_stats
         WHERE hour_bucket >= $1
         GROUP BY hour_bucket
         ORDER BY hour_bucket ASC`,
        [startHour.toISOString()]
      ),
      queryPg(
        `SELECT protocol AS key, SUM(total_queries)::bigint AS count
         FROM safeguard_hourly_stats
         WHERE hour_bucket >= $1
         GROUP BY protocol
         ORDER BY count DESC, protocol ASC`,
        [startHour.toISOString()]
      ),
      queryPg('SELECT COUNT(*)::int AS count FROM safeguard_rules WHERE enabled = TRUE'),
      queryPg('SELECT COUNT(*)::int AS count FROM safeguard_packages WHERE enabled = TRUE'),
      queryPg('SELECT COUNT(*)::int AS count FROM safeguard_schedules WHERE enabled = TRUE'),
      queryPg(
        `SELECT * FROM safeguard_quarantined_ips
         WHERE expires_at > CURRENT_TIMESTAMP
         ORDER BY created_at DESC
         LIMIT 100`
      ),
      queryPg(
        `SELECT agent_name AS key, COUNT(*)::int AS count
         FROM safeguard_query_logs
         WHERE created_at >= $1 AND agent_name IS NOT NULL AND agent_name <> ''
         GROUP BY agent_name
         ORDER BY count DESC, agent_name ASC`,
        [sinceDate.toISOString()]
      ),
      queryPg(
        `SELECT
           COALESCE(NULLIF(package_id, ''), NULLIF(split_part(COALESCE(reason, ''), ':', 1), ''), decision) AS key,
           COUNT(*)::int AS count
         FROM safeguard_query_logs
         WHERE created_at >= $1 AND decision IN ('blocked', 'quarantined', 'rewritten')
         GROUP BY COALESCE(NULLIF(package_id, ''), NULLIF(split_part(COALESCE(reason, ''), ':', 1), ''), decision)
         ORDER BY count DESC`,
        [sinceDate.toISOString()]
      ),
      queryPg(
        `SELECT
           qname,
           MAX(reason) AS reason,
           MAX(agent_name) AS agent_name,
           MAX(package_id) AS package_id,
           MAX(decision) AS decision,
           COUNT(*)::int AS count,
           MAX(created_at) AS last_seen
         FROM safeguard_query_logs
         WHERE created_at >= $1 AND decision IN ('blocked', 'quarantined')
         GROUP BY qname
         ORDER BY count DESC, qname ASC
         LIMIT 20`,
        [sinceDate.toISOString()]
      ),
      queryPg(
        `SELECT
           COALESCE(client_id, client_ip, 'unknown') AS client_key,
           MAX(client_id) AS client_id,
           MAX(client_ip) AS client_ip,
           MAX(client_name) AS client_name,
           COUNT(*)::int AS total_queries,
           SUM(CASE WHEN decision IN ('blocked', 'quarantined') THEN 1 ELSE 0 END)::int AS blocked_queries,
           MAX(created_at) AS last_seen
         FROM safeguard_query_logs
         WHERE created_at >= $1
         GROUP BY COALESCE(client_id, client_ip, 'unknown')
         ORDER BY total_queries DESC
         LIMIT 20`,
        [sinceDate.toISOString()]
      ),
      getSafeGuardSettings(),
      safeEngineStats()
    ]);

    const bucketMap = new Map();
    for (const row of hourlyRes?.rows || []) {
      const iso = toIsoOrNull(row.hour_bucket);
      if (!iso) continue;
      const floored = floorUtcHour(new Date(iso)).toISOString();
      bucketMap.set(floored, {
        totalQueries: toInt(row.total_queries, 0),
        blockedQueries: toInt(row.blocked_queries, 0),
        threatBlocked: toInt(row.threat_blocked, 0),
        adBlocked: toInt(row.ad_blocked, 0),
        vpnBlocked: toInt(row.vpn_blocked, 0),
        scheduleBlocked: toInt(row.schedule_blocked, 0),
        cachedHits: toInt(row.cached_hits, 0)
      });
    }

    const hourlySeries = [];
    let totalQueries = 0;
    let blockedQueries = 0;
    let threatBlocked = 0;
    let adBlocked = 0;
    let vpnBlocked = 0;
    let scheduleBlocked = 0;
    let cachedHits = 0;

    for (let i = 0; i < spec.hours; i += 1) {
      const bucketDate = new Date(startHour.getTime() + i * HOUR_MS);
      const bucketIso = bucketDate.toISOString();
      const hit = bucketMap.get(bucketIso);
      const tq = hit?.totalQueries || 0;
      const bq = hit?.blockedQueries || 0;
      const tb = hit?.threatBlocked || 0;
      const ab = hit?.adBlocked || 0;
      const vb = hit?.vpnBlocked || 0;
      const sb = hit?.scheduleBlocked || 0;
      const ch = hit?.cachedHits || 0;

      totalQueries += tq;
      blockedQueries += bq;
      threatBlocked += tb;
      adBlocked += ab;
      vpnBlocked += vb;
      scheduleBlocked += sb;
      cachedHits += ch;

      hourlySeries.push({
        bucket: bucketIso,
        label: formatHourLabel(bucketIso, spec.key),
        totalQueries: tq,
        blockedQueries: bq,
        allowedQueries: Math.max(0, tq - bq),
        threatBlocked: tb,
        adBlocked: ab,
        vpnBlocked: vb,
        scheduleBlocked: sb,
        cachedHits: ch
      });
    }

    const quarantinedIps = Array.isArray(quarantineRes?.rows)
      ? quarantineRes.rows.map(mapQuarantinedIpRow)
      : [];

    const kpis = {
      totalQueries,
      blockedQueries,
      allowedQueries: Math.max(0, totalQueries - blockedQueries),
      threatBlocked,
      adBlocked,
      vpnBlocked,
      scheduleBlocked,
      cachedHits,
      blockRatePct: totalQueries > 0 ? Math.round((blockedQueries / totalQueries) * 10000) / 100 : 0,
      activeRuleCount: toInt(ruleCountRes?.rows?.[0]?.count, 0),
      enabledPackages: toInt(packageCountRes?.rows?.[0]?.count, 0),
      activeSchedules: toInt(scheduleCountRes?.rows?.[0]?.count, 0),
      quarantinedCount: quarantinedIps.length
    };

    const protocolRows = (protocolStatsRes?.rows || [])
      .filter((r) => toInt(r.count, 0) > 0)
      .map((r) => ({ key: String(r.key || 'unknown'), label: String(r.key || 'unknown'), count: toInt(r.count, 0) }));
    const protocolBreakdown = addPercentages(protocolRows);

    const agentRows = (agentBreakdownRes?.rows || [])
      .filter((r) => toInt(r.count, 0) > 0)
      .map((r) => ({ key: String(r.key), label: String(r.key), count: toInt(r.count, 0) }));
    const agentBreakdown = addPercentages(agentRows);

    let categoryRows = (categoryBreakdownRes?.rows || [])
      .filter((r) => toInt(r.count, 0) > 0)
      .map((r) => ({ key: String(r.key), label: String(r.key), count: toInt(r.count, 0) }));
    if (categoryRows.length === 0 && blockedQueries > 0) {
      categoryRows = [
        { key: 'threat', label: 'Threat Intel & Firewall', count: threatBlocked },
        { key: 'ads', label: 'Ads & Trackers', count: adBlocked },
        { key: 'vpn_bypass', label: 'VPN / DoH Bypass', count: vpnBlocked },
        { key: 'schedule', label: 'Schedule / Kill-Switch', count: scheduleBlocked }
      ].filter((item) => item.count > 0);
    }
    const categoryBreakdown = addPercentages(categoryRows);

    const topBlockedDomains = (topBlockedRes?.rows || []).map((r) => ({
      domain: String(r.qname || ''),
      qname: String(r.qname || ''),
      reason: r.reason ?? null,
      agentName: r.agent_name ?? null,
      packageId: r.package_id ?? null,
      decision: String(r.decision || 'blocked'),
      count: toInt(r.count, 0),
      lastSeen: toIsoOrNull(r.last_seen)
    }));

    const topClients = (topClientsRes?.rows || []).map((r) => ({
      clientKey: String(r.client_key || r.client_ip || 'unknown'),
      clientId: r.client_id ?? null,
      clientIp: r.client_ip ?? null,
      clientName: r.client_name ?? r.client_ip ?? 'Unregistered Client',
      totalQueries: toInt(r.total_queries, 0),
      blockedQueries: toInt(r.blocked_queries, 0),
      lastSeen: toIsoOrNull(r.last_seen)
    }));

    return {
      range: spec.key,
      kpis,
      hourlySeries,
      categoryBreakdown,
      protocolBreakdown,
      agentBreakdown,
      topBlockedDomains,
      topClients,
      quarantinedIps,
      agents: enrichAgentsWithSettings(agentCatalog, settings),
      settings,
      setup: buildSetupInfoFromSettings(settings),
      engineStats
    };
  }

  return {
    getSafeGuardOverview,
    listSafeGuardPackages,
    toggleSafeGuardPackage,
    syncSafeGuardPackage,
    syncAllSafeGuardPackages,
    listSafeGuardRules,
    saveSafeGuardRule,
    deleteSafeGuardRule,
    listSafeGuardSchedules,
    saveSafeGuardSchedule,
    deleteSafeGuardSchedule,
    listSafeGuardClients,
    saveSafeGuardClient,
    deleteSafeGuardClient,
    listSafeGuardLogs,
    clearSafeGuardLogs,
    getSafeGuardFirewallView,
    unquarantineIp,
    testSafeGuardDomain,
    getSafeGuardSettings,
    updateSafeGuardSettings,
    clearSafeGuardCache,
    getSafeGuardSetupInfo,
    updateAgentSetting,
    updateWebsiteCategoryToggle,
    buildCategoryToggleSummary
  };
}

export const defaultSafeGuardService = createSafeGuardService();

export const getSafeGuardOverview = (...args) => defaultSafeGuardService.getSafeGuardOverview(...args);
export const listSafeGuardPackages = (...args) => defaultSafeGuardService.listSafeGuardPackages(...args);
export const toggleSafeGuardPackage = (...args) => defaultSafeGuardService.toggleSafeGuardPackage(...args);
export const syncSafeGuardPackage = (...args) => defaultSafeGuardService.syncSafeGuardPackage(...args);
export const syncAllSafeGuardPackages = (...args) => defaultSafeGuardService.syncAllSafeGuardPackages(...args);
export const listSafeGuardRules = (...args) => defaultSafeGuardService.listSafeGuardRules(...args);
export const saveSafeGuardRule = (...args) => defaultSafeGuardService.saveSafeGuardRule(...args);
export const deleteSafeGuardRule = (...args) => defaultSafeGuardService.deleteSafeGuardRule(...args);
export const listSafeGuardSchedules = (...args) => defaultSafeGuardService.listSafeGuardSchedules(...args);
export const saveSafeGuardSchedule = (...args) => defaultSafeGuardService.saveSafeGuardSchedule(...args);
export const deleteSafeGuardSchedule = (...args) => defaultSafeGuardService.deleteSafeGuardSchedule(...args);
export const listSafeGuardClients = (...args) => defaultSafeGuardService.listSafeGuardClients(...args);
export const saveSafeGuardClient = (...args) => defaultSafeGuardService.saveSafeGuardClient(...args);
export const deleteSafeGuardClient = (...args) => defaultSafeGuardService.deleteSafeGuardClient(...args);
export const listSafeGuardLogs = (...args) => defaultSafeGuardService.listSafeGuardLogs(...args);
export const clearSafeGuardLogs = (...args) => defaultSafeGuardService.clearSafeGuardLogs(...args);
export const getSafeGuardFirewallView = (...args) => defaultSafeGuardService.getSafeGuardFirewallView(...args);
export const unquarantineIp = (...args) => defaultSafeGuardService.unquarantineIp(...args);
export const testSafeGuardDomain = (...args) => defaultSafeGuardService.testSafeGuardDomain(...args);
export const getSafeGuardSettings = (...args) => defaultSafeGuardService.getSafeGuardSettings(...args);
export const updateSafeGuardSettings = (...args) => defaultSafeGuardService.updateSafeGuardSettings(...args);
export const clearSafeGuardCache = (...args) => defaultSafeGuardService.clearSafeGuardCache(...args);
export const getSafeGuardSetupInfo = (...args) => defaultSafeGuardService.getSafeGuardSetupInfo(...args);
export const updateAgentSetting = (...args) => defaultSafeGuardService.updateAgentSetting(...args);
export const updateWebsiteCategoryToggle = (...args) => defaultSafeGuardService.updateWebsiteCategoryToggle(...args);
