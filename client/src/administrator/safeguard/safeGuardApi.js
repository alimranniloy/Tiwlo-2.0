import { applicationFetch } from '../../api/graphqlTransport.js';
import { requestSensitiveActionGrant } from '../../security/reauth.js';
import {
  PLATFORM_DOMAIN,
  SAFE_HOSTNAME,
  SERVER_IPV4,
  SERVER_IPV6
} from '../../config/platformConfig.js';

export const API_BASE =
  typeof window !== 'undefined' &&
  (window.location.origin.includes('localhost') || window.location.origin.includes('127.0.0.1'))
    ? 'http://localhost:5000/api'
    : '/api';

export const API_ORIGIN =
  API_BASE.replace(/\/api\/?$/, '') ||
  (typeof window !== 'undefined' ? window.location.origin : '');

export const DEFAULT_SAFE_HOST = SAFE_HOSTNAME || `safe.${PLATFORM_DOMAIN || 'tiwlo.com'}`;
export const DEFAULT_SAFE_IPV4 = SERVER_IPV4 || '45.127.246.130';
export const DEFAULT_SAFE_IPV6 = SERVER_IPV6 || '';

export const SAFEGUARD_SUBVIEWS = [
  { id: 'safeguard', key: 'overview', label: 'Overview', path: '/administrator/safeguard' },
  { id: 'safeguard/packages', key: 'packages', label: 'Packages & Feeds', path: '/administrator/safeguard/packages' },
  { id: 'safeguard/websites', key: 'websites', label: 'Website Rules', path: '/administrator/safeguard/websites' },
  { id: 'safeguard/schedules', key: 'schedules', label: 'Schedules', path: '/administrator/safeguard/schedules' },
  { id: 'safeguard/firewall', key: 'firewall', label: 'Firewall & Agents', path: '/administrator/safeguard/firewall' },
  { id: 'safeguard/clients', key: 'clients', label: 'Clients & Setup', path: '/administrator/safeguard/clients' },
  { id: 'safeguard/logs', key: 'logs', label: 'Query Logs', path: '/administrator/safeguard/logs' },
  { id: 'safeguard/advanced', key: 'advanced', label: 'Advanced', path: '/administrator/safeguard/advanced' }
];

export const DEFENSE_AGENTS_META = [
  {
    id: 'SentinelThreatAgent',
    aliases: ['sentinel', 'SentinelThreatAgent'],
    name: 'Sentinel Threat & DGA Firewall Agent',
    shortName: 'Sentinel',
    description: 'Detects DGA domain entropy, blocks DNS tunneling and ANY amplification probes, enforces Threat Intel feeds, and auto-quarantines abusive client IPs.',
    accent: 'rose',
    settingKeys: ['blockMalwarePhishing', 'firewallDgaDetection', 'firewallTunnelDetection', 'firewallAmplificationGuard', 'firewallAutoQuarantine']
  },
  {
    id: 'AdShieldAgent',
    aliases: ['adshield', 'AdShieldAgent'],
    name: 'AdShield & App Ad-SDK Blocker Agent',
    shortName: 'AdShield',
    description: 'Runs @ghostery/adblocker plus HaGeZi PRO++, AdGuard DNS, OISD, StevenBlack, mobile App Ad SDKs, and Meta/Social ad trackers.',
    accent: 'emerald',
    settingKeys: ['blockAdsTrackers', 'blockAppAdSdks', 'blockSocialMetaAds']
  },
  {
    id: 'ZeroBypassVpnAgent',
    aliases: ['zerobypass', 'ZeroBypassVpnAgent'],
    name: 'Zero-Bypass VPN, DoH & SafeSearch Agent',
    shortName: 'ZeroBypass',
    description: 'Blocks DoH/DoT bypass endpoints, browser/OS DNS canaries, commercial VPN/Tor APIs, NSFW/gambling domains, and enforces SafeSearch/YouTube Restricted Mode.',
    accent: 'amber',
    settingKeys: ['antiVpnEnabled', 'antiDohBypassEnabled', 'blockCanaryDomains', 'blockAdultNsfw', 'blockGambling', 'safeSearchEnabled', 'youtubeRestrictedMode']
  },
  {
    id: 'GuardianScheduleAgent',
    aliases: ['guardian', 'GuardianScheduleAgent'],
    name: 'Guardian Rules, Schedules & Kill-Switch Agent',
    shortName: 'Guardian',
    description: 'Enforces per-client or global Allow/Block/Rewrite overrides, timezone-aware internet schedules, client pause state, and emergency kill-switch protection.',
    accent: 'sky',
    settingKeys: ['safeSearchEnabled', 'youtubeRestrictedMode', 'emergencyKillSwitch']
  }
];

export const WEBSITE_CATEGORY_DEFINITIONS = [
  {
    key: 'blockAdsTrackers',
    aliases: ['ads', 'ads_trackers'],
    label: 'Web Ads & Trackers',
    description: 'Block banner ad networks, analytics beacons, and CNAME-cloaked trackers.'
  },
  {
    key: 'blockAppAdSdks',
    aliases: ['app_ad_sdks', 'appSdks'],
    label: 'Mobile App Ad SDKs',
    description: 'Block Unity Ads, AppLovin, AdMob, ironSource, and in-app telemetry SDKs.'
  },
  {
    key: 'blockSocialMetaAds',
    aliases: ['social_meta_ads', 'metaGoogleTrackers'],
    label: 'Meta & Google Ad Trackers',
    description: 'Block Facebook Pixel, Meta Graph ad telemetry, DoubleClick, and Google AdServices.'
  },
  {
    key: 'blockMalwarePhishing',
    aliases: ['malware', 'malware_phishing', 'malware_threats'],
    label: 'Malware & Phishing',
    description: 'Block credential harvesters, ransomware dropzones, and known threat-intel IOCs.'
  },
  {
    key: 'antiVpnEnabled',
    aliases: ['anti_vpn', 'vpn_bypass', 'antiDohBypassEnabled'],
    label: 'Anti-VPN & DoH Bypass',
    description: 'Block VPN portals, proxy anonymizers, and rival DNS-over-HTTPS bypass endpoints.'
  },
  {
    key: 'blockAdultNsfw',
    aliases: ['adult', 'adult_nsfw', 'nsfw'],
    label: 'Adult & Pornography',
    description: 'Block explicit adult domains, .xxx/.porn TLDs, and NSFW media networks.'
  },
  {
    key: 'blockGambling',
    aliases: ['gambling'],
    label: 'Gambling & Betting',
    description: 'Block online casinos, sportsbooks, and wagering platforms.'
  },
  {
    key: 'safeSearchEnabled',
    aliases: ['safesearch', 'safe_search'],
    label: 'Enforce SafeSearch',
    description: 'Rewrite Google, Bing, and DuckDuckGo DNS responses to strict SafeSearch VIPs.'
  },
  {
    key: 'youtubeRestrictedMode',
    aliases: ['youtube_restricted', 'youtubeRestricted'],
    label: 'YouTube Restricted Mode',
    description: 'Enforce strict YouTube Restricted Mode via DNS CNAME rewrite.'
  },
  {
    key: 'blockSocialApps',
    aliases: ['social', 'social_media_apps'],
    label: 'Social & Short-Video Apps Shield',
    description: 'Block Facebook, Instagram, TikTok, Snapchat, and Kwai domains globally.'
  }
];

export function readSessionToken() {
  if (typeof window === 'undefined') return '';
  try {
    const raw = window.localStorage?.getItem('stockpro_session');
    if (!raw) return '';
    if (raw.trim().startsWith('{')) {
      const parsed = JSON.parse(raw);
      return String(parsed?.token || parsed?.accessToken || '').trim();
    }
    return raw.trim();
  } catch {
    return '';
  }
}

export function buildAuthHeaders(extra = {}) {
  const token = readSessionToken();
  return {
    ...extra,
    ...(token ? { Authorization: `Bearer ${token}` } : {})
  };
}

function buildUrl(path, query) {
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  const url = new URL(`${API_BASE}${cleanPath}`, typeof window !== 'undefined' ? window.location.origin : 'http://localhost');
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '' && v !== 'all') {
        url.searchParams.set(k, String(v));
      }
    }
  }
  return url.toString();
}

async function safeGuardRequest(path, { method = 'GET', query, body, requireReauth } = {}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  const isMutation = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(upperMethod);
  const needsReauth = typeof requireReauth === 'boolean' ? requireReauth : isMutation;

  const headers = buildAuthHeaders({
    Accept: 'application/json',
    ...(isMutation || body !== undefined ? { 'Content-Type': 'application/json' } : {})
  });

  if (needsReauth) {
    headers['x-tiwlo-reauth-grant'] = await requestSensitiveActionGrant(headers, API_ORIGIN);
  }

  const targetUrl = buildUrl(path, query);
  const options = {
    method: upperMethod,
    credentials: 'include',
    headers,
    ...(isMutation ? { body: JSON.stringify(body ?? {}) } : {})
  };

  let response;
  try {
    response = await applicationFetch(targetUrl, options);
  } catch (err) {
    const message = String(err?.message || '');
    if (
      message.includes('No GraphQL operation is registered') ||
      message.includes('GraphQL API is unavailable')
    ) {
      response = await globalThis.fetch(targetUrl, options);
    } else {
      throw err;
    }
  }

  const json = await response.json().catch(() => ({}));
  if (!response.ok || json?.success === false) {
    const errMsg = json?.error || json?.message || `SafeGuard request failed (HTTP ${response.status}).`;
    const err = new Error(errMsg);
    err.status = response.status;
    err.code = json?.code;
    err.payload = json;
    throw err;
  }

  return json?.data !== undefined && typeof json.data === 'object' && !Array.isArray(json.data)
    ? { ...json, ...json.data }
    : json;
}

export async function executeSafeGuardGraphql(query, variables = {}) {
  const headers = buildAuthHeaders({
    'Content-Type': 'application/json',
    Accept: 'application/json'
  });

  const response = await globalThis.fetch(`${API_ORIGIN}/graphql`, {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({ query, variables })
  });

  const result = await response.json().catch(() => ({}));
  if (!response.ok || (Array.isArray(result.errors) && result.errors.length > 0)) {
    const msg = result.errors?.[0]?.message || result.error || `GraphQL query failed (HTTP ${response.status}).`;
    throw new Error(msg);
  }
  return result.data || {};
}

export async function downloadSafeGuardMobileConfig({ clientKey = null, clientName = '', protocol = 'doh' } = {}) {
  const headers = buildAuthHeaders({
    Accept: 'application/x-apple-aspen-config, application/xml, text/xml, */*'
  });
  const query = {
    ...(clientKey ? { clientKey } : {}),
    ...(protocol ? { protocol } : {})
  };
  const primaryUrl = buildUrl('/safeguard/profile.mobileconfig', query);

  let response = await globalThis.fetch(primaryUrl, {
    method: 'GET',
    credentials: 'include',
    headers
  });

  if (response.status === 404) {
    const fallbackUrl = buildUrl('/admin/safeguard/clients/mobileconfig', query);
    response = await globalThis.fetch(fallbackUrl, {
      method: 'GET',
      credentials: 'include',
      headers
    });
  }

  if (!response.ok) {
    const maybeJson = await response.json().catch(() => ({}));
    throw new Error(maybeJson?.error || maybeJson?.message || `Failed to download .mobileconfig profile (HTTP ${response.status}).`);
  }

  const blob = await response.blob();
  const safeSlug = String(clientName || clientKey || 'default')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'default';
  const filename = `tiwlo-safeguard-${safeSlug}.mobileconfig`;

  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const objectUrl = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => window.URL.revokeObjectURL(objectUrl), 1500);
  }

  return { ok: true, filename };
}

/* ==========================================================================
   SafeGuard Endpoint Functions
   ========================================================================== */

export function fetchSafeGuardOverview(range = '24h') {
  return safeGuardRequest('/admin/safeguard/overview', {
    method: 'GET',
    query: { range }
  });
}

export function fetchSafeGuardPackages() {
  return safeGuardRequest('/admin/safeguard/packages', { method: 'GET' });
}

export function toggleSafeGuardPackage(packageId, enabled) {
  return safeGuardRequest(`/admin/safeguard/packages/${encodeURIComponent(packageId)}`, {
    method: 'PUT',
    body: { enabled: Boolean(enabled) }
  });
}

export function syncSafeGuardPackage(packageId) {
  return safeGuardRequest(`/admin/safeguard/packages/${encodeURIComponent(packageId)}/sync`, {
    method: 'POST',
    body: {}
  });
}

export function syncAllSafeGuardPackages() {
  return safeGuardRequest('/admin/safeguard/packages/sync-all', {
    method: 'POST',
    body: {}
  });
}

export function fetchSafeGuardWebsiteRules({
  page = 1,
  limit = 25,
  search = '',
  action = 'all',
  category = 'all'
} = {}) {
  return safeGuardRequest('/admin/safeguard/websites', {
    method: 'GET',
    query: { page, limit, search: search.trim(), action, category }
  });
}

export function toggleSafeGuardCategory(key, enabled) {
  return safeGuardRequest('/admin/safeguard/websites/categories', {
    method: 'PUT',
    body: { key, enabled: Boolean(enabled), [key]: Boolean(enabled) }
  });
}

export function createSafeGuardRule(payload) {
  return safeGuardRequest('/admin/safeguard/websites/rules', {
    method: 'POST',
    body: payload
  });
}

export function updateSafeGuardRule(ruleId, payload) {
  return safeGuardRequest(`/admin/safeguard/websites/rules/${encodeURIComponent(ruleId)}`, {
    method: 'PUT',
    body: payload
  });
}

export function deleteSafeGuardRule(ruleId) {
  return safeGuardRequest(`/admin/safeguard/websites/rules/${encodeURIComponent(ruleId)}`, {
    method: 'DELETE'
  });
}

export function fetchSafeGuardSchedules() {
  return safeGuardRequest('/admin/safeguard/schedules', { method: 'GET' });
}

export function toggleSafeGuardLockdown(active, reason = '') {
  return safeGuardRequest('/admin/safeguard/schedules/lockdown', {
    method: 'POST',
    body: {
      active: Boolean(active),
      enabled: Boolean(active),
      emergencyKillSwitch: Boolean(active),
      reason: String(reason || '').trim()
    }
  });
}

export function createSafeGuardSchedule(payload) {
  return safeGuardRequest('/admin/safeguard/schedules', {
    method: 'POST',
    body: payload
  });
}

export function updateSafeGuardSchedule(scheduleId, payload) {
  return safeGuardRequest(`/admin/safeguard/schedules/${encodeURIComponent(scheduleId)}`, {
    method: 'PUT',
    body: payload
  });
}

export function deleteSafeGuardSchedule(scheduleId) {
  return safeGuardRequest(`/admin/safeguard/schedules/${encodeURIComponent(scheduleId)}`, {
    method: 'DELETE'
  });
}

export function fetchSafeGuardFirewall() {
  return safeGuardRequest('/admin/safeguard/firewall', { method: 'GET' });
}

export function updateSafeGuardFirewallAgent(agentId, payload) {
  return safeGuardRequest(`/admin/safeguard/firewall/agents/${encodeURIComponent(agentId)}`, {
    method: 'PUT',
    body: payload
  });
}

export function testSafeGuardDomain({ domain, clientIp = '', clientKey = '' }) {
  return safeGuardRequest('/admin/safeguard/firewall/test-domain', {
    method: 'POST',
    body: {
      domain: String(domain || '').trim(),
      ...(clientIp ? { clientIp: clientIp.trim() } : {}),
      ...(clientKey ? { clientKey: clientKey.trim() } : {})
    }
  });
}

export function unquarantineSafeGuardIp(ipAddress) {
  return safeGuardRequest(`/admin/safeguard/firewall/quarantine/${encodeURIComponent(ipAddress)}`, {
    method: 'DELETE'
  });
}

export function fetchSafeGuardClients() {
  return safeGuardRequest('/admin/safeguard/clients', { method: 'GET' });
}

export function registerSafeGuardClient(payload) {
  return safeGuardRequest('/admin/safeguard/clients', {
    method: 'POST',
    body: payload
  });
}

export function updateSafeGuardClient(clientId, payload) {
  return safeGuardRequest(`/admin/safeguard/clients/${encodeURIComponent(clientId)}`, {
    method: 'PUT',
    body: payload
  });
}

export function deleteSafeGuardClient(clientId) {
  return safeGuardRequest(`/admin/safeguard/clients/${encodeURIComponent(clientId)}`, {
    method: 'DELETE'
  });
}

export function fetchSafeGuardLogs({
  page = 1,
  limit = 25,
  search = '',
  decision = 'all',
  protocol = 'all',
  agent = 'all'
} = {}) {
  return safeGuardRequest('/admin/safeguard/logs', {
    method: 'GET',
    query: { page, limit, search: search.trim(), decision, protocol, agent }
  });
}

export function clearSafeGuardLogs() {
  return safeGuardRequest('/admin/safeguard/logs', {
    method: 'DELETE'
  });
}

export function fetchSafeGuardAdvanced() {
  return safeGuardRequest('/admin/safeguard/advanced', { method: 'GET' });
}

export function saveSafeGuardAdvanced(payload) {
  return safeGuardRequest('/admin/safeguard/advanced', {
    method: 'PUT',
    body: payload
  });
}

export function clearSafeGuardCache() {
  return safeGuardRequest('/admin/safeguard/advanced/clear-cache', {
    method: 'POST',
    body: {}
  });
}

/* ==========================================================================
   Shared Pure Formatting & Normalization Helpers
   ========================================================================== */

export function formatCount(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return '0';
  return Math.max(0, Math.round(num)).toLocaleString();
}

export function formatPercent(part, total) {
  const p = Number(part) || 0;
  const t = Number(total) || 0;
  if (t <= 0) return '0%';
  const pct = (p / t) * 100;
  return `${pct >= 10 || pct === 0 ? pct.toFixed(1) : pct.toFixed(2)}%`;
}

export function formatDateTime(value) {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export function formatRelativeTime(value) {
  if (!value) return 'Never';
  const ts = new Date(value).getTime();
  if (!Number.isFinite(ts)) return String(value);
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return diffSec < 5 ? 'Just now' : `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function resolveSafeGuardSubView(rawView) {
  const clean = String(rawView || 'safeguard').trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  if (clean === 'safeguard' || clean === 'safeguard/overview') return 'overview';
  if (clean.startsWith('safeguard/')) {
    const slug = clean.slice('safeguard/'.length).split('/')[0];
    if (['packages', 'websites', 'schedules', 'firewall', 'clients', 'logs', 'advanced'].includes(slug)) {
      return slug;
    }
  }
  return 'overview';
}

export function getFutureIsoTimestamp(hours = 24) {
  return new Date(Date.now() + Number(hours || 24) * 3600 * 1000).toISOString();
}

export function getConnectionDefaults(serverInfo = {}) {
  const host = String(serverInfo?.dotHost || serverInfo?.hostname || DEFAULT_SAFE_HOST).trim();
  const dohBase = String(serverInfo?.dohUrl || `https://${host}/dns-query`).trim().replace(/\/+$/, '');
  const ipv4 = String(serverInfo?.ipv4 || serverInfo?.primaryIpv4 || DEFAULT_SAFE_IPV4).trim();
  const ipv6 = String(serverInfo?.ipv6 || serverInfo?.primaryIpv6 || DEFAULT_SAFE_IPV6).trim();
  return {
    host,
    dotHost: host,
    dotPort: Number(serverInfo?.dotPort || 853),
    dohUrl: dohBase,
    ipv4,
    ipv6,
    dnsPort: Number(serverInfo?.dnsPort || 53)
  };
}
