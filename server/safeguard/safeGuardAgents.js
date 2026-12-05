/**
 * Tiwlo SafeGuard — 4 Autonomous DNS Defense Agents
 *
 * 1. SentinelThreatAgent  — DGA/Entropy, DNS Tunneling, Anti-Amplification, Threat Intel & Auto-Quarantine
 * 2. AdShieldAgent        — @ghostery/adblocker, HaGeZi PRO++, AdGuard DNS, OISD, App Ad SDK & Meta/Google Ads
 * 3. ZeroBypassVpnAgent   — Anti-VPN/Proxy/Tor/DoH/DoT, Canary Killer, Adult/NSFW/Gambling, SafeSearch Rewrites
 * 4. GuardianScheduleAgent — Custom Allow/Block/Rewrite Rules, Timezone Schedules, Kill-Switch & Client Policies
 */

import { PLATFORM_CONFIG } from '../config/platformConfig.js';
import {
  getSafeSearchRewriteTarget,
  normalizeHostname,
  safeGuardBlocklists
} from './safeGuardBlocklists.js';
import { normalizeSafeGuardSettings } from './safeGuardSchema.js';

export const AGENT_CATALOG = Object.freeze([
  Object.freeze({
    id: 'SentinelThreatAgent',
    name: 'SentinelThreatAgent',
    title: 'Sentinel Threat & DGA Firewall Agent',
    role: 'Detects DGA domains via Shannon entropy, blocks DNS tunneling and ANY amplification probes, enforces Threat Intel feeds, and auto-quarantines abusive client IPs.',
    capabilities: Object.freeze([
      'dga_entropy_analysis',
      'dns_tunnel_detection',
      'amplification_any_guard',
      'threat_intel_feeds',
      'auto_ip_quarantine'
    ]),
    settingKeys: Object.freeze([
      'firewallDgaDetection',
      'firewallTunnelDetection',
      'firewallAmplificationGuard',
      'firewallAutoQuarantine',
      'blockMalwarePhishing'
    ])
  }),
  Object.freeze({
    id: 'AdShieldAgent',
    name: 'AdShieldAgent',
    title: 'AdShield & App Ad-SDK Blocker Agent',
    role: 'Runs @ghostery/adblocker plus HaGeZi PRO++, AdGuard DNS, OISD, StevenBlack, mobile App Ad SDKs, and Meta/Social ad trackers.',
    capabilities: Object.freeze([
      'ghostery_adblocker_engine',
      'app_ad_sdk_blocking',
      'social_meta_ad_blocking',
      'community_dns_blocklists'
    ]),
    settingKeys: Object.freeze([
      'blockAdsTrackers',
      'blockAppAdSdks',
      'blockSocialMetaAds'
    ])
  }),
  Object.freeze({
    id: 'ZeroBypassVpnAgent',
    name: 'ZeroBypassVpnAgent',
    title: 'Zero-Bypass VPN, DoH & SafeSearch Agent',
    role: 'Blocks DoH/DoT bypass endpoints, browser/OS DNS canaries, commercial VPN/Tor APIs, NSFW/gambling domains, and enforces SafeSearch/YouTube Restricted Mode.',
    capabilities: Object.freeze([
      'anti_vpn_proxy_tor',
      'anti_doh_bypass',
      'canary_domain_kill',
      'adult_nsfw_blocking',
      'gambling_blocking',
      'safesearch_cname_rewrites'
    ]),
    settingKeys: Object.freeze([
      'antiVpnEnabled',
      'antiDohBypassEnabled',
      'blockCanaryDomains',
      'blockAdultNsfw',
      'blockGambling',
      'safeSearchEnabled',
      'youtubeRestrictedMode'
    ])
  }),
  Object.freeze({
    id: 'GuardianScheduleAgent',
    name: 'GuardianScheduleAgent',
    title: 'Guardian Rules, Schedules & Kill-Switch Agent',
    role: 'Enforces per-client or global Allow/Block/Rewrite overrides, timezone-aware internet schedules, client pause state, and emergency kill-switch protection.',
    capabilities: Object.freeze([
      'custom_allow_block_rewrite_rules',
      'timezone_internet_schedules',
      'client_policy_overrides',
      'emergency_kill_switch'
    ]),
    settingKeys: Object.freeze([
      'emergencyKillSwitch',
      'timezone'
    ])
  })
]);

const WEEKDAY_MAP = Object.freeze({
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
});

const AMPLIFICATION_QTYPES = new Set(['ANY', 'AXFR', 'IXFR', 'MAILB', 'MAILA']);
const SAFE_SERVICE_LABELS = new Set(['_acme-challenge', '_domainkey', '_dmarc', '_spf', '_mta-sts', '_smtp', '_imap']);

const STATIC_PLATFORM_CONTROL_HOSTS = new Set([
  'tiwlo.com',
  'safe.tiwlo.com',
  'uids.tiwlo.com',
  'auth.tiwlo.com',
  'api.tiwlo.com',
  'tpanel.tiwlo.com',
  'dns1.tiwlo.com',
  'dns2.tiwlo.com',
  'www.tiwlo.com',
  PLATFORM_CONFIG.primaryDomain,
  `safe.${PLATFORM_CONFIG.primaryDomain}`,
  PLATFORM_CONFIG.authDomain,
  PLATFORM_CONFIG.dashboardHost
].map(normalizeHostname).filter(Boolean));

/**
 * Control-plane hosts that must stay reachable during kill-switch, schedules, and quarantine.
 */
export function isPlatformControlHost(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  return STATIC_PLATFORM_CONTROL_HOSTS.has(host);
}

/**
 * Compute Shannon entropy (bits per character) for a DNS label or domain segment.
 */
export function computeDomainEntropy(input) {
  const text = String(input || '').trim().toLowerCase();
  if (!text) return 0;

  const counts = new Map();
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    counts.set(ch, (counts.get(ch) || 0) + 1);
  }

  let entropy = 0;
  const len = text.length;
  for (const count of counts.values()) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function parseMinutesFromClock(timeStr) {
  const match = String(timeStr || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return null;
  const hours = Number.parseInt(match[1], 10);
  const mins = Number.parseInt(match[2], 10);
  if (!Number.isFinite(hours) || !Number.isFinite(mins) || hours < 0 || hours > 23 || mins < 0 || mins > 59) {
    return null;
  }
  return hours * 60 + mins;
}

function getLocalDayAndMinutes(now, timezone) {
  const date = now instanceof Date ? now : new Date(now || Date.now());
  let tz = String(timezone || 'Asia/Dhaka').trim() || 'Asia/Dhaka';
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  } catch {
    tz = 'Asia/Dhaka';
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  }

  const parts = formatter.formatToParts(date);
  let weekdayStr = 'Sun';
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === 'weekday') weekdayStr = part.value;
    else if (part.type === 'hour') hour = Number.parseInt(part.value, 10) || 0;
    else if (part.type === 'minute') minute = Number.parseInt(part.value, 10) || 0;
  }

  if (hour === 24) hour = 0;
  const day = WEEKDAY_MAP[weekdayStr] ?? date.getUTCDay();
  return { day, minutes: hour * 60 + minute };
}

/**
 * Evaluate whether `now` falls inside a timezone-aware schedule (supporting overnight windows like 23:00-06:00).
 */
export function isScheduleActiveNow(schedule, now = new Date(), fallbackTimezone = 'Asia/Dhaka') {
  if (!schedule || schedule.enabled === false) return false;
  const daysRaw = schedule.days_of_week ?? schedule.daysOfWeek;
  if (!Array.isArray(daysRaw) || daysRaw.length === 0) return false;

  const days = new Set(daysRaw.map((d) => Number.parseInt(d, 10)).filter((d) => d >= 0 && d <= 6));
  if (days.size === 0) return false;

  const startMin = parseMinutesFromClock(schedule.start_time ?? schedule.startTime);
  const endMin = parseMinutesFromClock(schedule.end_time ?? schedule.endTime);
  if (startMin === null || endMin === null) return false;

  const tz = schedule.timezone || fallbackTimezone || 'Asia/Dhaka';
  const { day, minutes } = getLocalDayAndMinutes(now, tz);

  if (startMin === endMin) {
    return days.has(day);
  }

  if (startMin < endMin) {
    return days.has(day) && minutes >= startMin && minutes < endMin;
  }

  // Overnight window (e.g. 23:00 -> 06:00): either late evening on `day` or early morning carried over from yesterday.
  const yesterday = (day + 6) % 7;
  return (days.has(day) && minutes >= startMin) || (days.has(yesterday) && minutes < endMin);
}

function escapeRegexChar(str) {
  return str.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function doesCustomRuleMatch(host, rule) {
  if (!rule || rule.enabled === false) return false;
  const rawPattern = String(rule.domain || '').trim();
  if (!rawPattern) return false;

  const matchType = String(rule.match_type ?? rule.matchType ?? 'exact').toLowerCase();
  const pattern = rawPattern.toLowerCase().replace(/\.+$/, '');

  if (matchType === 'exact') {
    return host === pattern;
  }

  if (matchType === 'wildcard') {
    if (pattern.startsWith('*.')) {
      const base = pattern.slice(2);
      return host === base || host.endsWith(`.${base}`);
    }
    if (!pattern.includes('*')) {
      return host === pattern || host.endsWith(`.${pattern}`);
    }
    if (pattern.length > 200) return false;
    const regexStr = `^${pattern.split('*').map(escapeRegexChar).join('.*')}$`;
    try {
      return new RegExp(regexStr, 'i').test(host);
    } catch {
      return false;
    }
  }

  if (matchType === 'regex') {
    if (rawPattern.length > 200) return false;
    try {
      return new RegExp(rawPattern, 'i').test(host);
    } catch {
      return false;
    }
  }

  return false;
}

function resolveQuarantineEntry(quarantinedIps, clientIp, nowMs) {
  if (!quarantinedIps || !clientIp) return null;
  let entry = null;
  if (quarantinedIps instanceof Map) {
    entry = quarantinedIps.get(clientIp) || null;
  } else if (quarantinedIps instanceof Set) {
    entry = quarantinedIps.has(clientIp) ? { ip_address: clientIp, reason: 'client_ip_quarantined' } : null;
  } else if (Array.isArray(quarantinedIps)) {
    entry = quarantinedIps.find((item) => (item?.ip_address || item?.ipAddress || item) === clientIp) || null;
  } else if (typeof quarantinedIps === 'object') {
    entry = quarantinedIps[clientIp] || null;
  }

  if (!entry) return null;
  if (entry === true) {
    return { reason: 'client_ip_quarantined', threat_score: 95 };
  }
  const expiresAt = entry.expires_at ?? entry.expiresAt;
  if (expiresAt) {
    const expMs = new Date(expiresAt).getTime();
    if (Number.isFinite(expMs) && expMs <= nowMs) {
      return null;
    }
  }
  return entry;
}

function analyzeDomainAnomaly(host, settings) {
  if (!host || isPlatformControlHost(host)) return null;
  if (host.endsWith('.in-addr.arpa') || host.endsWith('.ip6.arpa') || host.endsWith('.arpa')) {
    return null;
  }

  const labels = host.split('.');
  if (labels.some((lbl) => SAFE_SERVICE_LABELS.has(lbl))) {
    return null;
  }

  if (settings.firewallTunnelDetection !== false) {
    if (host.length > 140) {
      return {
        reason: 'dns_tunneling_length_exceeded',
        category: 'tunneling',
        matchedRule: `qname_len:${host.length}`,
        threatScore: 92
      };
    }

    const longLabel = labels.find((lbl) => lbl.length >= 52);
    if (longLabel) {
      return {
        reason: 'dns_tunneling_label_exceeded',
        category: 'tunneling',
        matchedRule: `label_len:${longLabel.length}`,
        threatScore: 90
      };
    }

    if (labels.length >= 8 && host.length >= 90) {
      const subLabels = labels.slice(0, -2).join('');
      const ent = computeDomainEntropy(subLabels);
      if (ent >= 3.85) {
        return {
          reason: 'dns_tunneling_deep_subdomain_entropy',
          category: 'tunneling',
          matchedRule: `depth:${labels.length},entropy:${ent.toFixed(2)}`,
          threatScore: 88
        };
      }
    }
  }

  if (settings.firewallDgaDetection !== false) {
    // Analyze non-TLD labels that are >= 18 chars, lack hyphens, and show genuine random entropy >= 4.15.
    const candidateLabels = labels.length > 1 ? labels.slice(0, -1) : labels;
    for (const label of candidateLabels) {
      if (label.length < 18) continue;
      if (label.includes('-') || label.includes('_')) continue;
      const entropy = computeDomainEntropy(label);
      if (entropy >= 4.15) {
        return {
          reason: 'dga_high_entropy_detected',
          category: 'dga',
          matchedRule: `entropy:${entropy.toFixed(2)},len:${label.length}`,
          threatScore: 85
        };
      }
    }
  }

  return null;
}

function normalizeCustomRuleHit(rule) {
  return {
    id: rule.id || null,
    domain: rule.domain,
    matchType: rule.match_type ?? rule.matchType ?? 'exact',
    action: rule.action,
    category: rule.category || 'custom',
    clientId: rule.client_id ?? rule.clientId ?? null
  };
}

function evaluateCustomRules(host, clientId, rules) {
  if (!Array.isArray(rules) || rules.length === 0) return null;

  const clientMatches = [];
  const globalMatches = [];

  for (const rule of rules) {
    if (!rule || rule.enabled === false) continue;
    const ruleClientId = rule.client_id ?? rule.clientId ?? null;
    if (ruleClientId && ruleClientId !== clientId) continue;
    if (!doesCustomRuleMatch(host, rule)) continue;

    if (ruleClientId && ruleClientId === clientId) {
      clientMatches.push(rule);
    } else {
      globalMatches.push(rule);
    }
  }

  const pickBest = (list) => {
    if (list.length === 0) return null;
    return (
      list.find((r) => r.action === 'allow') ||
      list.find((r) => r.action === 'rewrite') ||
      list.find((r) => r.action === 'block') ||
      null
    );
  };

  const chosen = pickBest(clientMatches) || pickBest(globalMatches);
  if (!chosen) return null;

  if (chosen.action === 'allow') {
    return {
      decision: 'allowed',
      reason: 'custom_allow_rule',
      agentName: 'GuardianScheduleAgent',
      packageId: null,
      category: chosen.category || 'custom',
      rewriteTarget: null,
      matchedRule: normalizeCustomRuleHit(chosen),
      threatScore: 0
    };
  }

  if (chosen.action === 'rewrite') {
    const target = normalizeHostname(chosen.rewrite_target ?? chosen.rewriteTarget);
    if (target) {
      return {
        decision: 'rewritten',
        reason: 'custom_rewrite_rule',
        agentName: 'GuardianScheduleAgent',
        packageId: null,
        category: chosen.category || 'custom',
        rewriteTarget: target,
        matchedRule: normalizeCustomRuleHit(chosen),
        threatScore: 0
      };
    }
  }

  if (chosen.action === 'block') {
    return {
      decision: 'blocked',
      reason: 'custom_block_rule',
      agentName: 'GuardianScheduleAgent',
      packageId: null,
      category: chosen.category || 'custom',
      rewriteTarget: null,
      matchedRule: normalizeCustomRuleHit(chosen),
      threatScore: 15
    };
  }

  return null;
}

function buildScheduleCategoryFlags(schedule, settings) {
  const rawTargets = schedule.target_categories ?? schedule.targetCategories ?? [];
  const targets = new Set(Array.isArray(rawTargets) ? rawTargets.map((t) => String(t).toLowerCase()) : []);
  const action = String(schedule.action || '').toLowerCase();

  if (action === 'block_social' || action === 'block_social_apps') targets.add('social');
  if (action === 'block_adult' || action === 'block_adult_nsfw') targets.add('adult_nsfw');
  if (action === 'block_gambling') targets.add('gambling');
  if (action === 'block_ads') {
    targets.add('ads_trackers');
    targets.add('app_ad_sdks');
    targets.add('social_meta_ads');
  }

  if (targets.size === 0) return null;

  return {
    ...settings,
    onlyCategories: targets,
    blockSocialApps: targets.has('social'),
    blockAdultNsfw: targets.has('adult_nsfw'),
    blockGambling: targets.has('gambling'),
    blockAdsTrackers: targets.has('ads_trackers'),
    blockAppAdSdks: targets.has('app_ad_sdks'),
    blockSocialMetaAds: targets.has('social_meta_ads'),
    antiVpnEnabled: targets.has('vpn_bypass'),
    antiDohBypassEnabled: targets.has('doh_bypass'),
    blockMalwarePhishing: targets.has('malware_threats')
  };
}

/**
 * Evaluate a DNS query through SafeGuard's 4 defense agents in strict priority order.
 */
export function evaluateQueryWithAgents({
  qname,
  qtype = 'A',
  clientIp = '127.0.0.1',
  client = null,
  settings = {},
  rules = [],
  schedules = [],
  quarantinedIps = null,
  blocklists = safeGuardBlocklists,
  now = new Date()
} = {}) {
  const host = normalizeHostname(qname);
  const type = String(qtype || 'A').trim().toUpperCase();
  const nowDate = now instanceof Date ? now : new Date(now || Date.now());
  const nowMs = nowDate.getTime();

  const clientOverrides =
    client && client.enabled !== false && client.policy_override && typeof client.policy_override === 'object'
      ? client.policy_override
      : (client && client.enabled !== false && client.policyOverride && typeof client.policyOverride === 'object'
        ? client.policyOverride
        : {});

  const effectiveSettings = normalizeSafeGuardSettings({
    ...settings,
    ...clientOverrides
  });

  if (effectiveSettings.enabled === false) {
    return {
      decision: 'allowed',
      reason: 'safeguard_disabled',
      agentName: null,
      packageId: null,
      category: null,
      rewriteTarget: null,
      matchedRule: null,
      threatScore: 0
    };
  }

  const isControlHost = isPlatformControlHost(host);
  if (isControlHost) {
    return {
      decision: 'allowed',
      reason: 'platform_control_host_exempt',
      agentName: 'GuardianScheduleAgent',
      packageId: null,
      category: 'control_host',
      rewriteTarget: null,
      matchedRule: host,
      threatScore: 0
    };
  }

  // 1. SentinelThreatAgent — Active IP Quarantine check
  const quarantineEntry = resolveQuarantineEntry(quarantinedIps, clientIp, nowMs);
  if (quarantineEntry) {
    return {
      decision: 'quarantined',
      reason: quarantineEntry.reason || 'client_ip_quarantined',
      agentName: 'SentinelThreatAgent',
      packageId: null,
      category: 'quarantine',
      rewriteTarget: null,
      matchedRule: clientIp,
      threatScore: Number(quarantineEntry.threat_score ?? quarantineEntry.threatScore ?? 95) || 95
    };
  }

  const clientId = client?.id || null;

  // 2. GuardianScheduleAgent — Per-client internet pause
  const pausedUntilRaw = client?.paused_until ?? client?.pausedUntil;
  if (pausedUntilRaw) {
    const pausedUntilMs = new Date(pausedUntilRaw).getTime();
    if (Number.isFinite(pausedUntilMs) && pausedUntilMs > nowMs) {
      return {
        decision: 'blocked',
        reason: 'client_internet_paused',
        agentName: 'GuardianScheduleAgent',
        packageId: null,
        category: 'client_pause',
        rewriteTarget: null,
        matchedRule: client?.name || clientId || clientIp,
        threatScore: 0
      };
    }
  }

  // 3. GuardianScheduleAgent — Emergency Kill-Switch
  if (effectiveSettings.emergencyKillSwitch === true) {
    return {
      decision: 'blocked',
      reason: 'emergency_kill_switch',
      agentName: 'GuardianScheduleAgent',
      packageId: null,
      category: 'kill_switch',
      rewriteTarget: null,
      matchedRule: 'emergencyKillSwitch',
      threatScore: 0
    };
  }

  // 4. GuardianScheduleAgent — Custom Allow / Rewrite / Block rules (overrides blocklists & schedules)
  const customDecision = evaluateCustomRules(host, clientId, rules);
  if (customDecision) {
    return customDecision;
  }

  // 5. GuardianScheduleAgent — Timezone-aware Internet Schedules
  if (Array.isArray(schedules) && schedules.length > 0) {
    for (const schedule of schedules) {
      if (!schedule || schedule.enabled === false) continue;
      const schedClientId = schedule.client_id ?? schedule.clientId ?? null;
      if (schedClientId && schedClientId !== clientId) continue;
      if (!isScheduleActiveNow(schedule, nowDate, effectiveSettings.timezone)) continue;

      const action = String(schedule.action || '').toLowerCase();
      if (action === 'block_all_internet' || action === 'pause_internet') {
        return {
          decision: 'blocked',
          reason: `schedule:${schedule.name || schedule.id}`,
          agentName: 'GuardianScheduleAgent',
          packageId: null,
          category: 'schedule',
          rewriteTarget: null,
          matchedRule: {
            id: schedule.id || null,
            name: schedule.name || 'Schedule',
            action
          },
          threatScore: 0
        };
      }

      const schedFlags = buildScheduleCategoryFlags(schedule, effectiveSettings);
      if (schedFlags && blocklists) {
        const schedMatch = blocklists.matchDomain(host, schedFlags);
        if (schedMatch?.matched) {
          return {
            decision: 'blocked',
            reason: `schedule:${schedule.name || schedule.id}`,
            agentName: 'GuardianScheduleAgent',
            packageId: schedMatch.packageId,
            category: schedMatch.category || 'schedule',
            rewriteTarget: null,
            matchedRule: {
              id: schedule.id || null,
              name: schedule.name || 'Schedule',
              action,
              matchedRule: schedMatch.matchedRule
            },
            threatScore: 0
          };
        }
      }
    }
  }

  // 6. SentinelThreatAgent — Anti-Amplification, Tunneling, DGA/Entropy & Threat Intel
  if (effectiveSettings.firewallAmplificationGuard !== false && AMPLIFICATION_QTYPES.has(type)) {
    return {
      decision: 'blocked',
      reason: 'amplification_any_blocked',
      agentName: 'SentinelThreatAgent',
      packageId: null,
      category: 'amplification',
      rewriteTarget: null,
      matchedRule: `qtype:${type}`,
      threatScore: 70
    };
  }

  const anomaly = analyzeDomainAnomaly(host, effectiveSettings);
  if (anomaly) {
    return {
      decision: 'blocked',
      reason: anomaly.reason,
      agentName: 'SentinelThreatAgent',
      packageId: null,
      category: anomaly.category,
      rewriteTarget: null,
      matchedRule: anomaly.matchedRule,
      threatScore: anomaly.threatScore
    };
  }

  if (blocklists && effectiveSettings.blockMalwarePhishing !== false) {
    const threatMatch = blocklists.matchDomain(host, {
      ...effectiveSettings,
      onlyCategories: ['malware_threats']
    });
    if (threatMatch?.matched) {
      return {
        decision: 'blocked',
        reason: 'threat_intel_blocked',
        agentName: 'SentinelThreatAgent',
        packageId: threatMatch.packageId,
        category: 'malware_threats',
        rewriteTarget: null,
        matchedRule: threatMatch.matchedRule,
        threatScore: 80
      };
    }
  }

  // 7. ZeroBypassVpnAgent — Canaries, DoH Bypass, VPN/Proxy/Tor, Adult/NSFW, Gambling & SafeSearch Rewrites
  if (blocklists) {
    const bypassCategories = [];
    if (effectiveSettings.blockCanaryDomains !== false) bypassCategories.push('canaries');
    if (effectiveSettings.antiDohBypassEnabled !== false) bypassCategories.push('doh_bypass');
    if (effectiveSettings.antiVpnEnabled !== false) bypassCategories.push('vpn_bypass');
    if (effectiveSettings.blockAdultNsfw !== false) bypassCategories.push('adult_nsfw');
    if (effectiveSettings.blockGambling === true) bypassCategories.push('gambling');

    if (bypassCategories.length > 0) {
      const bypassMatch = blocklists.matchDomain(host, {
        ...effectiveSettings,
        onlyCategories: bypassCategories
      });
      if (bypassMatch?.matched) {
        const reasonMap = {
          canaries: 'canary_domain_blocked',
          doh_bypass: 'doh_bypass_blocked',
          vpn_bypass: 'vpn_proxy_bypass_blocked',
          adult_nsfw: 'adult_nsfw_blocked',
          gambling: 'gambling_blocked'
        };
        const scoreMap = {
          canaries: 25,
          doh_bypass: 45,
          vpn_bypass: 50,
          adult_nsfw: 30,
          gambling: 25
        };
        return {
          decision: 'blocked',
          reason: reasonMap[bypassMatch.category] || 'zero_bypass_blocked',
          agentName: 'ZeroBypassVpnAgent',
          packageId: bypassMatch.packageId,
          category: bypassMatch.category,
          rewriteTarget: null,
          matchedRule: bypassMatch.matchedRule,
          threatScore: scoreMap[bypassMatch.category] ?? 30
        };
      }
    }
  }

  const safeSearchTarget = getSafeSearchRewriteTarget(host, {
    safeSearchEnabled: effectiveSettings.safeSearchEnabled !== false,
    youtubeRestrictedMode: effectiveSettings.youtubeRestrictedMode !== false,
    protectionMode: effectiveSettings.protectionMode
  });
  if (safeSearchTarget) {
    const isYoutube = safeSearchTarget.includes('youtube.com');
    return {
      decision: 'rewritten',
      reason: isYoutube ? 'youtube_restricted_mode' : 'safesearch_enforced',
      agentName: 'ZeroBypassVpnAgent',
      packageId: null,
      category: 'safesearch',
      rewriteTarget: safeSearchTarget,
      matchedRule: host,
      threatScore: 0
    };
  }

  // 8. AdShieldAgent — @ghostery/adblocker + HaGeZi / AdGuard / OISD / StevenBlack / App Ad SDKs / Meta Ads
  if (blocklists) {
    const adMatch = blocklists.matchDomain(host, {
      ...effectiveSettings,
      onlyCategories: ['social_meta_ads', 'app_ad_sdks', 'ads_trackers', 'social']
    });
    if (adMatch?.matched) {
      return {
        decision: 'blocked',
        reason: `adshield:${adMatch.category}`,
        agentName: 'AdShieldAgent',
        packageId: adMatch.packageId,
        category: adMatch.category,
        rewriteTarget: null,
        matchedRule: adMatch.matchedRule,
        threatScore: 10
      };
    }
  }

  return {
    decision: 'allowed',
    reason: 'clean_pass',
    agentName: null,
    packageId: null,
    category: null,
    rewriteTarget: null,
    matchedRule: null,
    threatScore: 0
  };
}
