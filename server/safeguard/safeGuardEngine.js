/**
 * Tiwlo SafeGuard — High-Speed DNS Resolver, Cache & Telemetry Engine
 *
 * Uses dns-packet for wire-format DNS encode/decode, LRUCache for TTL-aware
 * caching, node:dgram / node:https for upstream resolution, and batches live
 * query metrics, hourly stats, rule hits, and IP quarantines into PostgreSQL.
 */

import { createHash, randomInt } from 'node:crypto';
import dgram from 'node:dgram';
import https from 'node:https';
import { isIPv4, isIPv6 } from 'node:net';
import dnsPacket from 'dns-packet';
import { LRUCache } from 'lru-cache';
import { evaluateQueryWithAgents, isPlatformControlHost } from './safeGuardAgents.js';
import {
  EMBEDDED_LISTS,
  normalizeHostname,
  safeGuardBlocklists
} from './safeGuardBlocklists.js';
import {
  DEFAULT_SAFEGUARD_SETTINGS,
  ensureSafeGuardSchema,
  normalizeSafeGuardSettings
} from './safeGuardSchema.js';

const RCODE_NUMBERS = Object.freeze({
  NOERROR: 0,
  FORMERR: 1,
  SERVFAIL: 2,
  NXDOMAIN: 3,
  NOTIMP: 4,
  REFUSED: 5
});

const DEFAULT_FLOOD_MAX_QPS = 120;
const DEFAULT_QUARANTINE_TTL_MS = 15 * 60 * 1000;
const TELEMETRY_FLUSH_INTERVAL_MS = 2000;
const CONFIG_POLL_INTERVAL_MS = 10000;
const MAX_PENDING_LOG_QUEUE = 5000;

function normalizeIp(ip) {
  const raw = String(ip || '').trim();
  if (!raw) return '127.0.0.1';
  if (raw.startsWith('::ffff:')) {
    const v4 = raw.slice(7);
    if (isIPv4(v4)) return v4;
  }
  return raw;
}

function ipv4ToBigInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let val = 0n;
  for (const part of parts) {
    const num = Number.parseInt(part, 10);
    if (!Number.isFinite(num) || num < 0 || num > 255) return null;
    val = (val << 8n) + BigInt(num);
  }
  return val;
}

function ipv6ToBigInt(ip) {
  let addr = ip;
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  const halves = addr.split('::');
  if (halves.length > 2) return null;

  const parseSide = (side) => {
    if (!side) return [];
    const tokens = side.split(':');
    const out = [];
    for (const token of tokens) {
      if (token.includes('.')) {
        const v4 = ipv4ToBigInt(token);
        if (v4 === null) return null;
        out.push(Number((v4 >> 16n) & 0xffffn));
        out.push(Number(v4 & 0xffffn));
      } else {
        const val = Number.parseInt(token, 16);
        if (!Number.isFinite(val) || val < 0 || val > 0xffff) return null;
        out.push(val);
      }
    }
    return out;
  };

  const left = parseSide(halves[0]);
  if (left === null) return null;

  let groups;
  if (halves.length === 2) {
    const right = parseSide(halves[1]);
    if (right === null) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 0) return null;
    groups = [...left, ...Array.from({ length: missing }, () => 0), ...right];
  } else {
    if (left.length !== 8) return null;
    groups = left;
  }

  let result = 0n;
  for (const g of groups) {
    result = (result << 16n) + BigInt(g);
  }
  return result;
}

function isIpInCidr(ip, cidr) {
  const normIp = normalizeIp(ip);
  const [netRaw, prefixRaw] = String(cidr || '').trim().split('/');
  const net = normalizeIp(netRaw);
  if (!net || prefixRaw === undefined) return false;
  const prefix = Number.parseInt(prefixRaw, 10);
  if (!Number.isFinite(prefix) || prefix < 0) return false;

  if (isIPv4(normIp) && isIPv4(net)) {
    if (prefix > 32) return false;
    const ipVal = ipv4ToBigInt(normIp);
    const netVal = ipv4ToBigInt(net);
    if (ipVal === null || netVal === null) return false;
    const shift = BigInt(32 - prefix);
    return (ipVal >> shift) === (netVal >> shift);
  }

  if (isIPv6(normIp) && isIPv6(net)) {
    if (prefix > 128) return false;
    const ipVal = ipv6ToBigInt(normIp);
    const netVal = ipv6ToBigInt(net);
    if (ipVal === null || netVal === null) return false;
    const shift = BigInt(128 - prefix);
    return (ipVal >> shift) === (netVal >> shift);
  }

  return false;
}

function buildResponseFlags({ rd = true, ra = true, aa = false, rcode = 0 } = {}) {
  let flags = rcode & 0x0f;
  if (rd) flags |= dnsPacket.RECURSION_DESIRED;
  if (ra) flags |= dnsPacket.RECURSION_AVAILABLE;
  if (aa) flags |= dnsPacket.AUTHORITATIVE_ANSWER;
  return flags;
}

function encodeDnsResponse({
  id = 0,
  questions = [],
  answers = [],
  authorities = [],
  rcode = 0,
  rd = true,
  ra = true
}) {
  return dnsPacket.encode({
    type: 'response',
    id,
    flags: buildResponseFlags({ rd, ra, rcode }),
    questions,
    answers,
    authorities,
    additionals: []
  });
}

const dohUpstreamAgent = new https.Agent({ keepAlive: true, maxSockets: 64, timeout: 1500 });

function isPrivateOrNonRoutableIpv4(a, b) {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a >= 224;
}

function extractEcsSubnet(rawIp) {
  const ip = normalizeIp(rawIp);
  if (!ip) return null;
  if (isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null;
    if (isPrivateOrNonRoutableIpv4(parts[0], parts[1])) return null;
    const masked = `${parts[0]}.${parts[1]}.${parts[2]}.0`;
    return { family: 1, ip: masked, prefix: 24, bucket: `${masked}/24` };
  }
  if (isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) {
      return null;
    }
    const big = ipv6ToBigInt(lower);
    if (big === null) return null;
    const maskedBig = (big >> 72n) << 72n;
    const hex = [];
    for (let i = 7; i >= 0; i -= 1) {
      hex.push(Number((maskedBig >> BigInt(i * 16)) & 0xffffn).toString(16));
    }
    const bucket = `${hex.slice(0, 4).join(':')}::/56`;
    return { family: 2, ip: `${hex.slice(0, 4).join(':')}::`, prefix: 56, bucket };
  }
  return null;
}

function queryUdpUpstream(serverIp, rawQueryBuf, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const family = isIPv6(serverIp) ? 'udp6' : 'udp4';
    const socket = dgram.createSocket(family);
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.close();
      reject(new Error(`UDP upstream timeout (${serverIp})`));
    }, timeoutMs);
    timer.unref?.();

    socket.once('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      reject(err);
    });

    socket.once('message', (msg) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      resolve(msg);
    });

    socket.send(rawQueryBuf, 53, serverIp, (err) => {
      if (err && !settled) {
        settled = true;
        clearTimeout(timer);
        socket.close();
        reject(err);
      }
    });
  });
}

function queryDohUpstream(dohUrl, rawQueryBuf, timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = https.request(
      dohUrl,
      {
        method: 'POST',
        agent: dohUpstreamAgent,
        headers: {
          'Content-Type': 'application/dns-message',
          Accept: 'application/dns-message',
          'Content-Length': rawQueryBuf.length
        },
        timeout: timeoutMs
      },
      (res) => {
        if (res.statusCode && (res.statusCode < 200 || res.statusCode >= 300)) {
          res.resume();
          if (!settled) {
            settled = true;
            reject(new Error(`DoH upstream HTTP ${res.statusCode}`));
          }
          return;
        }
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          if (!settled) {
            settled = true;
            resolve(Buffer.concat(chunks));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`DoH upstream timeout (${dohUrl})`));
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    req.write(rawQueryBuf);
    req.end();
  });
}

function extractEffectiveTtl(decoded, maxCacheSeconds) {
  const maxTtl = Math.max(0, Number(maxCacheSeconds) || 0);
  if (maxTtl <= 0) return 0;

  let minTtl = maxTtl;
  const records = [...(decoded.answers || []), ...(decoded.authorities || [])];
  for (const rr of records) {
    if (typeof rr.ttl === 'number' && Number.isFinite(rr.ttl) && rr.ttl >= 0) {
      if (rr.ttl < minTtl) minTtl = rr.ttl;
    }
  }
  return Math.max(30, Math.min(maxTtl, minTtl));
}

function getHourBucketIso(date = new Date()) {
  const d = new Date(date.getTime());
  d.setUTCMinutes(0, 0, 0);
  return d.toISOString();
}

async function resolveDefaultPgQueryFn() {
  try {
    const mod = await import('../db/postgres.js');
    if (typeof mod.isPgActive === 'function' && typeof mod.queryPg === 'function') {
      return (sql, params = []) => (mod.isPgActive() ? mod.queryPg(sql, params) : Promise.resolve({ rows: [] }));
    }
  } catch {
    // PostgreSQL module unavailable
  }
  return null;
}

/**
 * Core SafeGuard DNS Resolution, Caching, Threat Auto-Quarantine, and PostgreSQL Telemetry Engine.
 */
export class SafeGuardEngine {
  constructor(options = {}) {
    this.queryFn = options.queryFn || null;
    this.blocklists = options.blocklists || safeGuardBlocklists;
    this.upstreamResolveFn = options.upstreamResolveFn || null;

    this.settings = { ...DEFAULT_SAFEGUARD_SETTINGS, upstreamResolvers: [...DEFAULT_SAFEGUARD_SETTINGS.upstreamResolvers] };
    this.packages = [];
    this.rules = [];
    this.schedules = [];
    this.clients = [];
    this.quarantinedIps = new Map();
    this.policyVersionHash = 'init';

    this.cache = new LRUCache({
      max: options.maxCacheEntries || 10000,
      ttl: (this.settings.cacheTtlSeconds || 300) * 1000
    });

    this.floodTrackers = new Map();
    this.pendingLogs = [];
    this.pendingHourlyStats = new Map();
    this.pendingRuleHits = new Map();
    this.pendingClientHits = new Map();
    this.pendingQuarantines = new Map();

    this.started = false;
    this.autoSync = false;
    this.flushTimer = null;
    this.reloadTimer = null;
    this.lastAutoSyncCheckAt = 0;

    this.metrics = {
      totalQueries: 0,
      blockedQueries: 0,
      cachedHits: 0,
      rewrittenQueries: 0,
      upstreamFailures: 0,
      quarantinedDrops: 0
    };
  }

  /**
   * Initialize database schema, blocklists, initial policy snapshot, telemetry flusher, and 10s poller.
   */
  async start({
    queryFn = null,
    autoSync = false,
    enableReloadPoller = true,
    listDir = null,
    fetchFn = null
  } = {}) {
    if (queryFn) {
      this.queryFn = queryFn;
    } else if (!this.queryFn) {
      this.queryFn = await resolveDefaultPgQueryFn();
    }

    this.autoSync = Boolean(autoSync);

    if (typeof this.queryFn === 'function') {
      await ensureSafeGuardSchema(this.queryFn).catch(() => {});
    }

    await this.blocklists.initialize({
      queryFn: this.queryFn,
      listDir,
      autoSync: this.autoSync,
      fetchFn,
      autoSyncHours: this.settings.autoSyncHours
    });

    await this.reloadConfig();

    if (this.flushTimer) clearInterval(this.flushTimer);
    this.flushTimer = setInterval(() => {
      this.flushTelemetry().catch(() => {});
    }, TELEMETRY_FLUSH_INTERVAL_MS);
    this.flushTimer.unref?.();

    if (this.reloadTimer) clearInterval(this.reloadTimer);
    if (enableReloadPoller !== false) {
      this.reloadTimer = setInterval(() => {
        this.reloadConfig().catch(() => {});
        if (this.autoSync) {
          this.#maybeBackgroundSync(fetchFn);
        }
      }, CONFIG_POLL_INTERVAL_MS);
      this.reloadTimer.unref?.();
    }

    this.started = true;
    return this.getStats();
  }

  #maybeBackgroundSync(fetchFn = null) {
    const syncHours = Math.max(1, Number(this.settings.autoSyncHours) || 12);
    const intervalMs = syncHours * 3600 * 1000;
    const now = Date.now();
    if (now - this.lastAutoSyncCheckAt < Math.min(intervalMs, 300000)) return;
    this.lastAutoSyncCheckAt = now;

    const hasStale = this.packages.some((pkg) => {
      if (!pkg.enabled || !pkg.auto_update || pkg.source_format === 'builtin' || !pkg.source_url) {
        return false;
      }
      if (!pkg.last_synced_at) return true;
      const t = new Date(pkg.last_synced_at).getTime();
      return !Number.isFinite(t) || now - t >= intervalMs;
    });

    if (hasStale) {
      this.blocklists.syncAllEnabled({ queryFn: this.queryFn, fetchFn }).catch(() => {});
    }
  }

  /**
   * Reload settings, packages, rules, schedules, clients, and active IP quarantines from PostgreSQL.
   */
  async reloadConfig() {
    if (typeof this.queryFn !== 'function') {
      return false;
    }

    try {
      const [settingsRes, packagesRes, rulesRes, schedulesRes, clientsRes, quarantineRes] =
        await Promise.all([
          this.queryFn("SELECT settings FROM safeguard_settings WHERE key = 'default' LIMIT 1"),
          this.queryFn('SELECT * FROM safeguard_packages ORDER BY id'),
          this.queryFn('SELECT * FROM safeguard_rules WHERE enabled = TRUE ORDER BY created_at ASC'),
          this.queryFn('SELECT * FROM safeguard_schedules WHERE enabled = TRUE ORDER BY created_at ASC'),
          this.queryFn('SELECT * FROM safeguard_clients WHERE enabled = TRUE ORDER BY created_at ASC'),
          this.queryFn('SELECT * FROM safeguard_quarantined_ips WHERE expires_at > CURRENT_TIMESTAMP')
        ]);

      if (settingsRes?.rows?.[0]?.settings) {
        this.settings = normalizeSafeGuardSettings(settingsRes.rows[0].settings);
      }

      if (Array.isArray(packagesRes?.rows)) {
        this.packages = packagesRes.rows;
      }
      if (Array.isArray(rulesRes?.rows)) {
        this.rules = rulesRes.rows;
      }
      if (Array.isArray(schedulesRes?.rows)) {
        this.schedules = schedulesRes.rows;
      }
      if (Array.isArray(clientsRes?.rows)) {
        this.clients = clientsRes.rows;
      }

      const nextQuarantined = new Map();
      if (Array.isArray(quarantineRes?.rows)) {
        for (const row of quarantineRes.rows) {
          if (row.ip_address) {
            nextQuarantined.set(normalizeIp(row.ip_address), row);
          }
        }
      }
      // Keep any in-memory pending quarantines that haven't flushed yet
      const nowMs = Date.now();
      for (const [ip, q] of this.quarantinedIps.entries()) {
        const exp = new Date(q.expires_at).getTime();
        if (!nextQuarantined.has(ip) && Number.isFinite(exp) && exp > nowMs) {
          nextQuarantined.set(ip, q);
        }
      }
      this.quarantinedIps = nextQuarantined;

      const packagesChanged = await this.blocklists.reloadPackagesFromDb(this.queryFn).catch(() => false);

      const nextHash = createHash('sha1')
        .update(
          JSON.stringify({
            settings: this.settings,
            packages: this.packages.map((p) => [p.id, p.enabled, p.last_synced_at, p.rule_count]),
            rules: this.rules.map((r) => [r.id, r.domain, r.match_type, r.action, r.rewrite_target, r.client_id]),
            schedules: this.schedules.map((s) => [s.id, s.enabled, s.days_of_week, s.start_time, s.end_time, s.action, s.target_categories, s.client_id]),
            clients: this.clients.map((c) => [c.id, c.paused_until, c.policy_override])
          })
        )
        .digest('hex')
        .slice(0, 12);

      if (this.policyVersionHash && (this.policyVersionHash !== nextHash || packagesChanged)) {
        this.clearCache();
      }
      this.policyVersionHash = nextHash;
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Identify a registered SafeGuard client by clientKey, exact IP, or CIDR range.
   */
  identifyClient({ clientIp = null, clientKey = null } = {}) {
    if (!Array.isArray(this.clients) || this.clients.length === 0) {
      return null;
    }

    if (clientKey) {
      const byKey = this.clients.find((c) => c.enabled !== false && c.client_key === clientKey);
      if (byKey) return byKey;
    }

    const normIp = normalizeIp(clientIp);
    const byIp = this.clients.find(
      (c) => c.enabled !== false && c.ip_address && normalizeIp(c.ip_address) === normIp
    );
    if (byIp) return byIp;

    for (const c of this.clients) {
      if (c.enabled !== false && c.cidr_range && isIpInCidr(normIp, c.cidr_range)) {
        return c;
      }
    }

    return null;
  }

  #quarantineClientIp(clientIp, reason, agentName, threatScore) {
    const ip = normalizeIp(clientIp);
    const expiresAt = new Date(Date.now() + DEFAULT_QUARANTINE_TTL_MS).toISOString();
    const record = {
      ip_address: ip,
      reason: String(reason || 'automated_threat_quarantine').slice(0, 240),
      agent_name: agentName || 'SentinelThreatAgent',
      threat_score: Math.min(100, Math.max(0, Number(threatScore) || 90)),
      blocked_hits: 1,
      expires_at: expiresAt
    };

    this.quarantinedIps.set(ip, record);
    this.pendingQuarantines.set(ip, record);
  }

  #trackIpBehavior(clientIp, { bypassRateLimit = false, threatDelta = 0, threatReason = null, agentName = 'SentinelThreatAgent' } = {}) {
    const ip = normalizeIp(clientIp);
    const now = Date.now();
    let tracker = this.floodTrackers.get(ip);

    if (!tracker) {
      if (this.floodTrackers.size > 10000) {
        const oldestKey = this.floodTrackers.keys().next().value;
        this.floodTrackers.delete(oldestKey);
      }
      tracker = {
        secWindowStart: now,
        secCount: 0,
        threatWindowStart: now,
        threatScore: 0
      };
      this.floodTrackers.set(ip, tracker);
    }

    if (now - tracker.secWindowStart >= 1000) {
      tracker.secWindowStart = now;
      tracker.secCount = 0;
    }
    tracker.secCount += 1;

    if (now - tracker.threatWindowStart >= 60000) {
      tracker.threatWindowStart = now;
      tracker.threatScore = 0;
    }
    if (threatDelta > 0) {
      tracker.threatScore += threatDelta;
    }

    const maxQps = Number(this.settings.firewallRateLimitPerSec) || DEFAULT_FLOOD_MAX_QPS;
    if (!bypassRateLimit && tracker.secCount > maxQps) {
      if (this.settings.firewallAutoQuarantine !== false && tracker.secCount >= maxQps * 2) {
        this.#quarantineClientIp(ip, `dns_flood_burst:${tracker.secCount}qps`, 'SentinelThreatAgent', 95);
      }
      return { rateLimited: true };
    }

    if (this.settings.firewallAutoQuarantine !== false && tracker.threatScore >= 100) {
      this.#quarantineClientIp(
        ip,
        threatReason || `cumulative_threat_score:${tracker.threatScore}`,
        agentName,
        Math.min(100, tracker.threatScore)
      );
    }

    return { rateLimited: false };
  }

  async #queryUpstreamWire(qname, qtype, resolvers, { clientIp = null } = {}) {
    const queryId = randomInt(1, 65535);
    const ecsInfo = extractEcsSubnet(clientIp);
    const queryWireNoEcs = dnsPacket.encode({
      type: 'query',
      id: queryId,
      flags: dnsPacket.RECURSION_DESIRED,
      questions: [{ type: qtype, class: 'IN', name: qname }]
    });
    const queryWire = ecsInfo
      ? dnsPacket.encode({
          type: 'query',
          id: queryId,
          flags: dnsPacket.RECURSION_DESIRED,
          questions: [{ type: qtype, class: 'IN', name: qname }],
          additionals: [{
            type: 'OPT',
            name: '.',
            udpPayloadSize: 1232,
            extendedRcode: 0,
            ednsVersion: 0,
            flags: 0,
            options: [{
              code: 8,
              ip: ecsInfo.ip,
              sourcePrefixLength: ecsInfo.prefix,
              scopePrefixLength: 0
            }]
          }]
        })
      : queryWireNoEcs;

    if (typeof this.upstreamResolveFn === 'function') {
      const customResult = await this.upstreamResolveFn({ qname, qtype, queryWire, resolvers, ecs: ecsInfo });
      if (Buffer.isBuffer(customResult)) {
        const decoded = dnsPacket.decode(customResult);
        return { raw: customResult, decoded, upstreamUsed: resolvers[0] || 'custom' };
      }
      if (customResult && typeof customResult === 'object') {
        const answers = Array.isArray(customResult.answers) ? customResult.answers : [];
        const authorities = Array.isArray(customResult.authorities) ? customResult.authorities : [];
        const rcode = typeof customResult.rcode === 'number'
          ? customResult.rcode
          : (RCODE_NUMBERS[customResult.rcode] ?? 0);
        const wire = encodeDnsResponse({
          id: queryId,
          questions: [{ type: qtype, class: 'IN', name: qname }],
          answers,
          authorities,
          rcode,
          rd: true,
          ra: true
        });
        return {
          raw: wire,
          decoded: dnsPacket.decode(wire),
          upstreamUsed: customResult.upstreamUsed || resolvers[0] || 'custom'
        };
      }
    }

    const querySingle = async (resolver) => {
      const stripEcs = resolver === '1.1.1.1' || resolver === '1.0.0.1' || resolver.includes('cloudflare-dns.com');
      const packetBuf = stripEcs ? queryWireNoEcs : queryWire;
      const raw = resolver.startsWith('https://')
        ? await queryDohUpstream(resolver, packetBuf, 1500)
        : await queryUdpUpstream(resolver, packetBuf, 1500);
      const decoded = dnsPacket.decode(raw);
      if (decoded.rcode === 'SERVFAIL') {
        throw new Error(`Upstream ${resolver} returned SERVFAIL`);
      }
      return { raw, decoded, upstreamUsed: resolver };
    };

    if (resolvers.length === 1) {
      return await querySingle(resolvers[0]);
    }

    const primaryPromise = querySingle(resolvers[0]);
    let hedgeTimer;
    try {
      const fastWinner = await Promise.race([
        primaryPromise,
        new Promise((_, reject) => {
          hedgeTimer = setTimeout(() => reject(new Error('__HEDGE__')), 150);
          hedgeTimer.unref?.();
        })
      ]);
      clearTimeout(hedgeTimer);
      return fastWinner;
    } catch {
      clearTimeout(hedgeTimer);
      const backupPromises = resolvers.slice(1).map((r) => querySingle(r));
      try {
        return await Promise.any([primaryPromise, ...backupPromises]);
      } catch (aggErr) {
        const firstErr = aggErr?.errors?.[0] || aggErr;
        throw firstErr || new Error('All upstream DNS resolvers failed');
      }
    }
  }

  async #resolveWithCache(qname, qtype, { id, questionName, rd, settings, clientIp = null }) {
    const cacheTtlMax = Number(settings.cacheTtlSeconds ?? this.settings.cacheTtlSeconds ?? 300);
    const ecsInfo = extractEcsSubnet(clientIp);
    const ecsBucket = ecsInfo?.bucket || 'global';
    const cacheKey = `${this.policyVersionHash}:${ecsBucket}:${qname}:${qtype}`;

    if (cacheTtlMax > 0) {
      const cached = this.cache.get(cacheKey);
      if (cached) {
        const elapsedSec = Math.floor((Date.now() - cached.storedAt) / 1000);
        if (elapsedSec < cached.ttlSeconds) {
          const remainingTtl = Math.max(1, cached.ttlSeconds - elapsedSec);
          const adjustedAnswers = cached.answers.map((rr, idx) => ({
            ...rr,
            name: idx === 0 && normalizeHostname(rr.name) === qname ? questionName : rr.name,
            ttl: typeof rr.ttl === 'number' ? Math.max(1, Math.min(rr.ttl, remainingTtl)) : remainingTtl
          }));
          try {
            const responseBuffer = encodeDnsResponse({
              id,
              questions: [{ type: qtype, class: 'IN', name: questionName }],
              answers: adjustedAnswers,
              authorities: cached.authorities,
              rcode: RCODE_NUMBERS[cached.rcode] ?? 0,
              rd,
              ra: true
            });
            return {
              responseBuffer,
              cached: true,
              upstreamUsed: cached.upstreamUsed,
              rcode: cached.rcode,
              answers: adjustedAnswers
            };
          } catch {
            const patched = Buffer.from(cached.rawWire);
            if (patched.length >= 2) patched.writeUInt16BE(id & 0xffff, 0);
            return {
              responseBuffer: patched,
              cached: true,
              upstreamUsed: cached.upstreamUsed,
              rcode: cached.rcode,
              answers: cached.answers
            };
          }
        }
        this.cache.delete(cacheKey);
      }
    }

    const resolvers = Array.isArray(settings.upstreamResolvers) && settings.upstreamResolvers.length > 0
      ? settings.upstreamResolvers
      : DEFAULT_SAFEGUARD_SETTINGS.upstreamResolvers;

    const { raw, decoded, upstreamUsed } = await this.#queryUpstreamWire(qname, qtype, resolvers, { clientIp });
    const ttlSeconds = extractEffectiveTtl(decoded, cacheTtlMax);

    if (cacheTtlMax > 0 && ttlSeconds > 0 && (decoded.rcode === 'NOERROR' || decoded.rcode === 'NXDOMAIN')) {
      this.cache.set(
        cacheKey,
        {
          answers: decoded.answers || [],
          authorities: decoded.authorities || [],
          rcode: decoded.rcode || 'NOERROR',
          upstreamUsed,
          ttlSeconds,
          storedAt: Date.now(),
          rawWire: raw
        },
        { ttl: ttlSeconds * 1000 }
      );
    }

    let responseBuffer;
    try {
      const adjustedAnswers = (decoded.answers || []).map((rr, idx) => ({
        ...rr,
        name: idx === 0 && normalizeHostname(rr.name) === qname ? questionName : rr.name
      }));
      responseBuffer = encodeDnsResponse({
        id,
        questions: [{ type: qtype, class: 'IN', name: questionName }],
        answers: adjustedAnswers,
        authorities: decoded.authorities || [],
        rcode: RCODE_NUMBERS[decoded.rcode] ?? 0,
        rd,
        ra: true
      });
    } catch {
      responseBuffer = Buffer.from(raw);
      if (responseBuffer.length >= 2) responseBuffer.writeUInt16BE(id & 0xffff, 0);
    }

    return {
      responseBuffer,
      cached: false,
      upstreamUsed,
      rcode: decoded.rcode || 'NOERROR',
      answers: decoded.answers || []
    };
  }

  async #buildRewriteResponse({ id, questionName, qtype, rd, rewriteTarget, settings }) {
    const target = normalizeHostname(rewriteTarget);
    const answers = [];

    if (isIPv4(target)) {
      if (qtype === 'A') {
        answers.push({ type: 'A', class: 'IN', name: questionName, ttl: 300, data: target });
      }
    } else if (isIPv6(target)) {
      if (qtype === 'AAAA') {
        answers.push({ type: 'AAAA', class: 'IN', name: questionName, ttl: 300, data: target });
      }
    } else {
      if (qtype === 'CNAME' || qtype === 'A' || qtype === 'AAAA') {
        answers.push({ type: 'CNAME', class: 'IN', name: questionName, ttl: 300, data: target });
      }
      if (qtype === 'A' || qtype === 'AAAA') {
        let resolvedTarget = false;
        try {
          const targetRes = await this.#resolveWithCache(target, qtype, {
            id,
            questionName: target,
            rd,
            settings
          });
          for (const rr of targetRes.answers || []) {
            if (rr.type === qtype && rr.data) {
              answers.push({ type: qtype, class: 'IN', name: target, ttl: rr.ttl || 300, data: rr.data });
              resolvedTarget = true;
            }
          }
        } catch {
          // Fall back to official static SafeSearch VIP when offline.
        }

        if (!resolvedTarget) {
          const staticEntry = EMBEDDED_LISTS.safesearch_rewrites.staticIps[target];
          if (staticEntry) {
            if (qtype === 'A' && staticEntry.ipv4) {
              answers.push({ type: 'A', class: 'IN', name: target, ttl: 300, data: staticEntry.ipv4 });
            } else if (qtype === 'AAAA' && staticEntry.ipv6) {
              answers.push({ type: 'AAAA', class: 'IN', name: target, ttl: 300, data: staticEntry.ipv6 });
            }
          }
        }
      }
    }

    return {
      responseBuffer: encodeDnsResponse({
        id,
        questions: [{ type: qtype, class: 'IN', name: questionName }],
        answers,
        rcode: RCODE_NUMBERS.NOERROR,
        rd,
        ra: true
      }),
      answers
    };
  }

  #recordTelemetry({
    clientIp,
    client,
    protocol,
    qname,
    qtype,
    decision,
    reason,
    agentName,
    packageId,
    category,
    latencyMs,
    upstreamUsed,
    matchedRule
  }) {
    this.metrics.totalQueries += 1;
    if (decision === 'blocked') this.metrics.blockedQueries += 1;
    else if (decision === 'cached') this.metrics.cachedHits += 1;
    else if (decision === 'rewritten') this.metrics.rewrittenQueries += 1;
    else if (decision === 'quarantined') {
      this.metrics.blockedQueries += 1;
      this.metrics.quarantinedDrops += 1;
    }

    if (this.pendingLogs.length < MAX_PENDING_LOG_QUEUE) {
      this.pendingLogs.push({
        clientIp: normalizeIp(clientIp),
        clientId: client?.id || null,
        clientName: client?.name || null,
        protocol: String(protocol || 'udp').slice(0, 16),
        qname: String(qname || '').slice(0, 255),
        qtype: String(qtype || 'A').slice(0, 16),
        decision: String(decision || 'allowed').slice(0, 24),
        reason: reason ? String(reason).slice(0, 160) : null,
        agentName: agentName ? String(agentName).slice(0, 64) : null,
        packageId: packageId ? String(packageId).slice(0, 64) : null,
        latencyMs: Number(latencyMs.toFixed(2)),
        upstreamUsed: upstreamUsed ? String(upstreamUsed).slice(0, 120) : null
      });
    }

    const hourBucket = getHourBucketIso();
    const protoKey = String(protocol || 'udp').slice(0, 16);
    const bucketKey = `${hourBucket}|${protoKey}`;
    let bucket = this.pendingHourlyStats.get(bucketKey);
    if (!bucket) {
      bucket = {
        hourBucket,
        protocol: protoKey,
        total: 0,
        blocked: 0,
        threatBlocked: 0,
        adBlocked: 0,
        vpnBlocked: 0,
        scheduleBlocked: 0,
        cachedHits: 0
      };
      this.pendingHourlyStats.set(bucketKey, bucket);
    }

    bucket.total += 1;
    if (decision === 'cached') {
      bucket.cachedHits += 1;
    } else if (decision === 'blocked' || decision === 'quarantined') {
      bucket.blocked += 1;
      if (agentName === 'SentinelThreatAgent' || category === 'malware_threats' || category === 'dga' || category === 'tunneling' || category === 'amplification' || category === 'quarantine') {
        bucket.threatBlocked += 1;
      } else if (agentName === 'AdShieldAgent') {
        bucket.adBlocked += 1;
      } else if (agentName === 'ZeroBypassVpnAgent' && (category === 'vpn_bypass' || category === 'doh_bypass' || category === 'canaries')) {
        bucket.vpnBlocked += 1;
      } else if (agentName === 'GuardianScheduleAgent' && (category === 'schedule' || category === 'kill_switch' || category === 'client_pause')) {
        bucket.scheduleBlocked += 1;
      }
    }

    if (matchedRule && typeof matchedRule === 'object' && matchedRule.id && matchedRule.action) {
      this.pendingRuleHits.set(matchedRule.id, (this.pendingRuleHits.get(matchedRule.id) || 0) + 1);
    }

    if (client?.id) {
      const curr = this.pendingClientHits.get(client.id) || { total: 0, blocked: 0 };
      curr.total += 1;
      if (decision === 'blocked' || decision === 'quarantined') {
        curr.blocked += 1;
      }
      this.pendingClientHits.set(client.id, curr);
    }
  }

  /**
   * Resolve a wire-format DNS packet and return both the response Buffer and decision metadata.
   */
  async resolveDnsQuery(rawBuffer, {
    clientIp = '127.0.0.1',
    protocol = 'udp',
    clientKey = null,
    bypassRateLimit = false,
    skipLogging = false
  } = {}) {
    const startNs = process.hrtime.bigint();
    const normIp = normalizeIp(clientIp);

    let packet;
    try {
      packet = dnsPacket.decode(Buffer.isBuffer(rawBuffer) ? rawBuffer : Buffer.from(rawBuffer));
    } catch {
      const formErr = encodeDnsResponse({ id: 0, questions: [], rcode: RCODE_NUMBERS.FORMERR, rd: false, ra: true });
      return {
        responseBuffer: formErr,
        decision: 'blocked',
        reason: 'malformed_dns_packet',
        agentName: 'SentinelThreatAgent',
        packageId: null,
        category: 'malformed',
        rewriteTarget: null,
        matchedRule: null,
        threatScore: 50,
        latencyMs: 0,
        upstreamUsed: null,
        clientId: null,
        clientName: null,
        qname: '',
        qtype: 'UNKNOWN',
        rcode: 'FORMERR',
        answers: [],
        cached: false
      };
    }

    if (!Array.isArray(packet.questions) || packet.questions.length === 0) {
      const formErr = encodeDnsResponse({
        id: packet.id || 0,
        questions: [],
        rcode: RCODE_NUMBERS.FORMERR,
        rd: Boolean(packet.flag_rd),
        ra: true
      });
      return {
        responseBuffer: formErr,
        decision: 'blocked',
        reason: 'empty_dns_question',
        agentName: 'SentinelThreatAgent',
        packageId: null,
        category: 'malformed',
        rewriteTarget: null,
        matchedRule: null,
        threatScore: 30,
        latencyMs: 0,
        upstreamUsed: null,
        clientId: null,
        clientName: null,
        qname: '',
        qtype: 'UNKNOWN',
        rcode: 'FORMERR',
        answers: [],
        cached: false
      };
    }

    const question = packet.questions[0];
    const questionName = question.name || '';
    const qname = normalizeHostname(questionName);
    const qtype = String(question.type || 'A').toUpperCase();
    const rd = packet.flag_rd !== false;
    const client = this.identifyClient({ clientIp: normIp, clientKey });

    const rawClientOverrides =
      client && client.enabled !== false
        ? (client.policy_override ?? client.policyOverride)
        : null;
    const effectiveSettings = normalizeSafeGuardSettings({
      ...this.settings,
      ...(rawClientOverrides && typeof rawClientOverrides === 'object' ? rawClientOverrides : undefined)
    });

    const finalize = (payload) => {
      const latencyMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      if (!skipLogging) {
        this.#recordTelemetry({
          clientIp: normIp,
          client,
          protocol,
          qname,
          qtype,
          decision: payload.decision,
          reason: payload.reason,
          agentName: payload.agentName,
          packageId: payload.packageId,
          category: payload.category,
          latencyMs,
          upstreamUsed: payload.upstreamUsed,
          matchedRule: payload.matchedRule
        });
      }
      return {
        ...payload,
        latencyMs: Number(latencyMs.toFixed(2)),
        clientId: client?.id || null,
        clientName: client?.name || null,
        qname,
        qtype
      };
    };

    // Enforce registered_clients_only mode when configured (always exempting control hosts)
    if (effectiveSettings.resolverPort53Mode === 'registered_clients_only' && !client && !isPlatformControlHost(qname)) {
      const refused = encodeDnsResponse({
        id: packet.id,
        questions: [{ type: qtype, class: 'IN', name: questionName }],
        rcode: RCODE_NUMBERS.REFUSED,
        rd,
        ra: true
      });
      return finalize({
        responseBuffer: refused,
        decision: 'blocked',
        reason: 'unregistered_client_refused',
        agentName: 'GuardianScheduleAgent',
        packageId: null,
        category: 'client_policy',
        rewriteTarget: null,
        matchedRule: null,
        threatScore: 0,
        upstreamUsed: null,
        rcode: 'REFUSED',
        answers: [],
        cached: false
      });
    }

    // Per-IP flood / RRL check
    const rateState = this.#trackIpBehavior(normIp, { bypassRateLimit });
    if (rateState.rateLimited) {
      const refused = encodeDnsResponse({
        id: packet.id,
        questions: [{ type: qtype, class: 'IN', name: questionName }],
        rcode: RCODE_NUMBERS.REFUSED,
        rd,
        ra: true
      });
      return finalize({
        responseBuffer: refused,
        decision: 'blocked',
        reason: 'rate_limit_exceeded',
        agentName: 'SentinelThreatAgent',
        packageId: null,
        category: 'flood',
        rewriteTarget: null,
        matchedRule: null,
        threatScore: 80,
        upstreamUsed: null,
        rcode: 'REFUSED',
        answers: [],
        cached: false
      });
    }

    const evaluation = evaluateQueryWithAgents({
      qname,
      qtype,
      clientIp: normIp,
      client,
      settings: effectiveSettings,
      rules: this.rules,
      schedules: this.schedules,
      quarantinedIps: this.quarantinedIps,
      blocklists: this.blocklists
    });

    if (evaluation.decision === 'quarantined') {
      const qEntry = this.quarantinedIps.get(normIp);
      if (qEntry) {
        qEntry.blocked_hits = (Number(qEntry.blocked_hits) || 0) + 1;
        this.pendingQuarantines.set(normIp, qEntry);
      }
      const refused = encodeDnsResponse({
        id: packet.id,
        questions: [{ type: qtype, class: 'IN', name: questionName }],
        rcode: RCODE_NUMBERS.REFUSED,
        rd,
        ra: true
      });
      return finalize({
        ...evaluation,
        responseBuffer: refused,
        upstreamUsed: null,
        rcode: 'REFUSED',
        answers: [],
        cached: false
      });
    }

    if (evaluation.decision === 'blocked') {
      if (evaluation.agentName === 'SentinelThreatAgent' && evaluation.threatScore >= 70) {
        this.#trackIpBehavior(normIp, {
          bypassRateLimit: true,
          threatDelta: evaluation.threatScore >= 85 ? 50 : 35,
          threatReason: evaluation.reason,
          agentName: evaluation.agentName
        });
      }

      if (
        effectiveSettings.blockResponseMode === 'nxdomain' ||
        qtype === 'HTTPS' ||
        qtype === 'SVCB' ||
        qtype === 'UNKNOWN_65' ||
        qtype === 'UNKNOWN_64'
      ) {
        const nxBuf = encodeDnsResponse({
          id: packet.id,
          questions: [{ type: qtype, class: 'IN', name: questionName }],
          rcode: RCODE_NUMBERS.NXDOMAIN,
          rd,
          ra: true
        });
        return finalize({
          ...evaluation,
          responseBuffer: nxBuf,
          upstreamUsed: null,
          rcode: 'NXDOMAIN',
          answers: [],
          cached: false
        });
      }

      const sinkholeAnswers = [];
      if (qtype === 'A') {
        sinkholeAnswers.push({ type: 'A', class: 'IN', name: questionName, ttl: 60, data: '0.0.0.0' });
      } else if (qtype === 'AAAA') {
        sinkholeAnswers.push({ type: 'AAAA', class: 'IN', name: questionName, ttl: 60, data: '::' });
      }

      const zeroBuf = encodeDnsResponse({
        id: packet.id,
        questions: [{ type: qtype, class: 'IN', name: questionName }],
        answers: sinkholeAnswers,
        rcode: RCODE_NUMBERS.NOERROR,
        rd,
        ra: true
      });
      return finalize({
        ...evaluation,
        responseBuffer: zeroBuf,
        upstreamUsed: null,
        rcode: 'NOERROR',
        answers: sinkholeAnswers,
        cached: false
      });
    }

    if (evaluation.decision === 'rewritten' && evaluation.rewriteTarget) {
      const rewriteRes = await this.#buildRewriteResponse({
        id: packet.id,
        questionName,
        qtype,
        rd,
        rewriteTarget: evaluation.rewriteTarget,
        settings: effectiveSettings
      });
      return finalize({
        ...evaluation,
        responseBuffer: rewriteRes.responseBuffer,
        upstreamUsed: null,
        rcode: 'NOERROR',
        answers: rewriteRes.answers,
        cached: false
      });
    }

    // Allowed: resolve via LRUCache or upstream resolvers
    try {
      const upstreamRes = await this.#resolveWithCache(qname, qtype, {
        id: packet.id,
        questionName,
        rd,
        settings: effectiveSettings,
        clientIp: normIp
      });
      return finalize({
        ...evaluation,
        decision: upstreamRes.cached ? 'cached' : 'allowed',
        responseBuffer: upstreamRes.responseBuffer,
        upstreamUsed: upstreamRes.upstreamUsed,
        rcode: upstreamRes.rcode,
        answers: upstreamRes.answers,
        cached: upstreamRes.cached
      });
    } catch (err) {
      this.metrics.upstreamFailures += 1;
      const servFail = encodeDnsResponse({
        id: packet.id,
        questions: [{ type: qtype, class: 'IN', name: questionName }],
        rcode: RCODE_NUMBERS.SERVFAIL,
        rd,
        ra: true
      });
      return finalize({
        ...evaluation,
        decision: 'allowed',
        reason: `upstream_error:${err?.message || 'failed'}`,
        responseBuffer: servFail,
        upstreamUsed: null,
        rcode: 'SERVFAIL',
        answers: [],
        cached: false
      });
    }
  }

  /**
   * Resolve a wire-format DNS packet and return a valid wire-format DNS response Buffer.
   */
  async resolveDnsPacket(rawBuffer, options = {}) {
    const result = await this.resolveDnsQuery(rawBuffer, options);
    return result.responseBuffer;
  }

  /**
   * Execute a live diagnostic domain resolution without writing synthetic traffic logs.
   */
  async testDomainResolution({ domain, qtype = 'A', clientIp = '127.0.0.1', clientKey = null } = {}) {
    const cleanDomain = normalizeHostname(domain);
    const type = String(qtype || 'A').toUpperCase();
    const queryBuffer = dnsPacket.encode({
      type: 'query',
      id: randomInt(1, 65535),
      flags: dnsPacket.RECURSION_DESIRED,
      questions: [{ type, class: 'IN', name: cleanDomain }]
    });

    const result = await this.resolveDnsQuery(queryBuffer, {
      clientIp,
      protocol: 'test',
      clientKey,
      bypassRateLimit: true,
      skipLogging: true
    });

    return {
      domain: cleanDomain,
      qtype: type,
      decision: result.decision,
      reason: result.reason,
      agentName: result.agentName,
      packageId: result.packageId,
      category: result.category,
      rewriteTarget: result.rewriteTarget,
      matchedRule: result.matchedRule,
      threatScore: result.threatScore,
      latencyMs: result.latencyMs,
      upstreamUsed: result.upstreamUsed,
      rcode: result.rcode,
      answers: result.answers,
      cached: result.cached
    };
  }

  /**
   * Flush queued query logs, hourly stats, rule hits, client counters, and quarantined IPs to PostgreSQL.
   */
  async flushTelemetry() {
    const logs = this.pendingLogs.splice(0, 250);
    const stats = [...this.pendingHourlyStats.values()];
    this.pendingHourlyStats.clear();
    const ruleHits = [...this.pendingRuleHits.entries()];
    this.pendingRuleHits.clear();
    const clientHits = [...this.pendingClientHits.entries()];
    this.pendingClientHits.clear();
    const quarantines = [...this.pendingQuarantines.values()];
    this.pendingQuarantines.clear();

    if (typeof this.queryFn !== 'function') {
      return { flushedLogs: 0, flushedStats: 0 };
    }

    if (logs.length > 0) {
      const values = [];
      const placeholders = logs.map((item, idx) => {
        const base = idx * 12;
        values.push(
          item.clientIp,
          item.clientId,
          item.clientName,
          item.protocol,
          item.qname,
          item.qtype,
          item.decision,
          item.reason,
          item.agentName,
          item.packageId,
          item.latencyMs,
          item.upstreamUsed
        );
        return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9}, $${base + 10}, $${base + 11}, $${base + 12})`;
      });

      await this.queryFn(
        `INSERT INTO safeguard_query_logs (
           client_ip, client_id, client_name, protocol, qname, qtype,
           decision, reason, agent_name, package_id, latency_ms, upstream_used
         ) VALUES ${placeholders.join(', ')}`,
        values
      );
    }

    for (const s of stats) {
      await this.queryFn(
        `INSERT INTO safeguard_hourly_stats (
           hour_bucket, protocol, total_queries, blocked_queries,
           threat_blocked, ad_blocked, vpn_blocked, schedule_blocked, cached_hits
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (hour_bucket, protocol) DO UPDATE SET
           total_queries = safeguard_hourly_stats.total_queries + EXCLUDED.total_queries,
           blocked_queries = safeguard_hourly_stats.blocked_queries + EXCLUDED.blocked_queries,
           threat_blocked = safeguard_hourly_stats.threat_blocked + EXCLUDED.threat_blocked,
           ad_blocked = safeguard_hourly_stats.ad_blocked + EXCLUDED.ad_blocked,
           vpn_blocked = safeguard_hourly_stats.vpn_blocked + EXCLUDED.vpn_blocked,
           schedule_blocked = safeguard_hourly_stats.schedule_blocked + EXCLUDED.schedule_blocked,
           cached_hits = safeguard_hourly_stats.cached_hits + EXCLUDED.cached_hits`,
        [
          s.hourBucket,
          s.protocol,
          s.total,
          s.blocked,
          s.threatBlocked,
          s.adBlocked,
          s.vpnBlocked,
          s.scheduleBlocked,
          s.cachedHits
        ]
      );
    }

    for (const [ruleId, count] of ruleHits) {
      await this.queryFn(
        'UPDATE safeguard_rules SET hit_count = hit_count + $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
        [ruleId, count]
      );
    }

    for (const [clientId, counts] of clientHits) {
      await this.queryFn(
        `UPDATE safeguard_clients
         SET query_count = query_count + $2,
             blocked_count = blocked_count + $3,
             last_seen_at = CURRENT_TIMESTAMP
         WHERE id = $1`,
        [clientId, counts.total, counts.blocked]
      );
    }

    for (const q of quarantines) {
      await this.queryFn(
        `INSERT INTO safeguard_quarantined_ips (
           ip_address, reason, agent_name, threat_score, blocked_hits, expires_at
         ) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (ip_address) DO UPDATE SET
           reason = EXCLUDED.reason,
           agent_name = EXCLUDED.agent_name,
           threat_score = GREATEST(safeguard_quarantined_ips.threat_score, EXCLUDED.threat_score),
           blocked_hits = safeguard_quarantined_ips.blocked_hits + EXCLUDED.blocked_hits,
           expires_at = GREATEST(safeguard_quarantined_ips.expires_at, EXCLUDED.expires_at)`,
        [q.ip_address, q.reason, q.agent_name, q.threat_score, q.blocked_hits || 1, q.expires_at]
      );
    }

    return {
      flushedLogs: logs.length,
      flushedStats: stats.length
    };
  }

  /**
   * Clear DNS answer LRU cache immediately.
   */
  clearCache() {
    this.cache.clear();
    return true;
  }

  /**
   * Return current engine runtime stats, cache occupancy, and active rules/blocklist counts.
   */
  getStats() {
    return {
      started: this.started,
      enabled: this.settings.enabled,
      protectionMode: this.settings.protectionMode,
      blockResponseMode: this.settings.blockResponseMode,
      cacheSize: this.cache.size,
      activeRulesCount: this.rules.length,
      activeSchedulesCount: this.schedules.length,
      activeClientsCount: this.clients.length,
      quarantinedIpCount: this.quarantinedIps.size,
      metrics: { ...this.metrics },
      blocklists: this.blocklists.getEngineStats()
    };
  }

  /**
   * Stop background timers and flush pending telemetry cleanly.
   */
  async stop() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.reloadTimer) {
      clearInterval(this.reloadTimer);
      this.reloadTimer = null;
    }
    await this.flushTelemetry().catch(() => {});
    this.started = false;
  }
}

export const safeGuardEngine = new SafeGuardEngine();
