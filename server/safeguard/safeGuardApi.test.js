import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import dnsPacket from 'dns-packet';
import { buildSchema, execute, parse } from 'graphql';
import { createSafeGuardDohMiddleware } from './safeGuardDohMiddleware.js';
import { createSafeGuardService } from './safeGuardService.js';
import { createSafeGuardAdminRouter } from './safeGuardAdminRoutes.js';
import {
  SAFEGUARD_ADMIN_ONLY_FIELDS,
  SAFEGUARD_GRAPHQL_SDL,
  SAFEGUARD_MUTATION_FIELDS_SDL,
  SAFEGUARD_QUERY_FIELDS_SDL,
  createSafeGuardGraphqlResolvers
} from './safeGuardGraphql.js';
import { SafeGuardEngine } from './safeGuardEngine.js';
import { DEFAULT_SAFEGUARD_PACKAGES, DEFAULT_SAFEGUARD_SETTINGS } from './safeGuardSchema.js';

async function startHttpApp(t, app) {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  return {
    port,
    baseUrl: `http://127.0.0.1:${port}`
  };
}

function buildWireDnsQuery(name, type = 'A', id = 0x1234) {
  return dnsPacket.encode({
    type: 'query',
    id,
    flags: dnsPacket.RECURSION_DESIRED,
    questions: [{ type, class: 'IN', name }]
  });
}

function buildWireDnsAnswer(queryBuf, ip = '93.184.216.34') {
  const req = dnsPacket.decode(queryBuf);
  const q = req.questions[0];
  return dnsPacket.encode({
    type: 'response',
    id: req.id,
    flags: dnsPacket.RECURSION_DESIRED | dnsPacket.RECURSION_AVAILABLE,
    questions: req.questions,
    answers: [
      {
        name: q.name,
        type: q.type,
        class: 'IN',
        ttl: 120,
        data: ip
      }
    ]
  });
}

// =====================================================================
// 1. DoH Middleware, SafeHost Portal, Apple MobileConfig & RFC 8484
// =====================================================================

test('safeGuardDohMiddleware serves portal ONLY on safeHost, calls next() on other hosts, and serves Apple .mobileconfig', async (t) => {
  const engineCalls = [];
  const mockEngine = {
    async resolveDnsPacket(buf, meta) {
      engineCalls.push({ buf, meta });
      return buildWireDnsAnswer(buf, '203.0.113.42');
    }
  };

  const app = express();
  app.use(createSafeGuardDohMiddleware({ engine: mockEngine, safeHost: 'safe.tiwlo.com' }));
  app.get('/', (_req, res) => res.status(200).send('MAIN_PLATFORM_APP'));
  app.get('/profile.mobileconfig', (_req, res) => res.status(404).send('NOT_SAFE_HOST'));

  const { port } = await startHttpApp(t, app);

  // Use raw http.request to send arbitrary Host header reliably on Node fetch/http
  const requestRaw = (path, { host = '127.0.0.1', method = 'GET', headers = {}, body = null } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path,
          method,
          headers: {
            Host: host,
            ...headers
          }
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              buffer: Buffer.concat(chunks),
              text: Buffer.concat(chunks).toString('utf8')
            });
          });
        }
      );
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });

  // 1a. Portal HTML strictly on safe.tiwlo.com without inline <script>
  const portalRes = await requestRaw('/', { host: 'safe.tiwlo.com' });
  assert.equal(portalRes.status, 200);
  assert.match(portalRes.headers['content-type'], /text\/html/);
  assert.match(portalRes.text, /Tiwlo SafeGuard Active/);
  assert.match(portalRes.text, /DoH: https:\/\/safe\.tiwlo\.com\/dns-query/);
  assert.match(portalRes.text, /DoT: safe\.tiwlo\.com/);
  assert.match(portalRes.text, /profile\.mobileconfig/);
  assert.doesNotMatch(portalRes.text, /<script\b/i);

  // 1b. Other hosts fall through via next()
  const mainRes = await requestRaw('/', { host: 'tiwlo.com' });
  assert.equal(mainRes.status, 200);
  assert.equal(mainRes.text, 'MAIN_PLATFORM_APP');

  const otherProfileRes = await requestRaw('/profile.mobileconfig', { host: 'shop.tiwlo.com' });
  assert.equal(otherProfileRes.status, 404);
  assert.equal(otherProfileRes.text, 'NOT_SAFE_HOST');

  // 1c. Apple .mobileconfig on safeHost and /api/safeguard/profile.mobileconfig
  const mobileRes = await requestRaw('/profile.mobileconfig?clientKey=office_gw', { host: 'safe.tiwlo.com' });
  assert.equal(mobileRes.status, 200);
  assert.match(mobileRes.headers['content-type'], /application\/x-apple-aspen-config/);
  assert.match(mobileRes.text, /com\.apple\.dnsSettings\.managed/);
  assert.match(mobileRes.text, /<string>HTTPS<\/string>/);
  assert.match(mobileRes.text, /https:\/\/safe\.tiwlo\.com\/dns-query\/office_gw/);

  const apiMobileDotRes = await requestRaw('/api/safeguard/profile.mobileconfig?protocol=dot', { host: 'admin.tiwlo.com' });
  assert.equal(apiMobileDotRes.status, 200);
  assert.match(apiMobileDotRes.text, /<string>TLS<\/string>/);
  assert.match(apiMobileDotRes.text, /<string>safe\.tiwlo\.com<\/string>/);

  const badKeyRes = await requestRaw('/profile.mobileconfig?clientKey=%3Cscript%3E', { host: 'safe.tiwlo.com' });
  assert.equal(badKeyRes.status, 400);

  // 1d. GET /dns-query?dns=<base64url>
  const queryBuf = buildWireDnsQuery('example.com', 'A', 4444);
  const dnsB64 = queryBuf.toString('base64url');
  const getDohRes = await requestRaw(`/dns-query/client42?dns=${dnsB64}`, {
    host: 'safe.tiwlo.com',
    headers: { 'cf-connecting-ip': '198.51.100.25' }
  });
  assert.equal(getDohRes.status, 200);
  assert.match(getDohRes.headers['content-type'], /application\/dns-message/);
  assert.equal(getDohRes.headers['cache-control'], 'max-age=60');
  const decodedGet = dnsPacket.decode(getDohRes.buffer);
  assert.equal(decodedGet.id, 4444);
  assert.equal(decodedGet.answers[0].data, '203.0.113.42');
  assert.equal(engineCalls[0].meta.clientIp, '198.51.100.25');
  assert.equal(engineCalls[0].meta.protocol, 'DoH');
  assert.equal(engineCalls[0].meta.clientKey, 'client42');

  // 1e. POST /dns-query with raw application/dns-message (no express.raw)
  const postQuery = buildWireDnsQuery('api.tiwlo.com', 'A', 5555);
  const postDohRes = await requestRaw('/dns-query', {
    host: 'safe.tiwlo.com',
    method: 'POST',
    headers: {
      'Content-Type': 'application/dns-message',
      'Content-Length': String(postQuery.length),
      'x-forwarded-for': '203.0.113.99, 10.0.0.1'
    },
    body: postQuery
  });
  assert.equal(postDohRes.status, 200);
  assert.match(postDohRes.headers['content-type'], /application\/dns-message/);
  assert.equal(dnsPacket.decode(postDohRes.buffer).id, 5555);
  assert.equal(engineCalls[1].meta.clientIp, '203.0.113.99');

  // 1f. POST oversized > 8192 bytes returns 413
  const oversized = Buffer.alloc(9000, 0x41);
  const bigRes = await requestRaw('/dns-query', {
    host: 'safe.tiwlo.com',
    method: 'POST',
    headers: {
      'Content-Type': 'application/dns-message',
      'Content-Length': String(oversized.length)
    },
    body: oversized
  });
  assert.equal(bigRes.status, 413);

  // 1g. POST wrong Content-Type returns 415
  const wrongTypeRes = await requestRaw('/dns-query', {
    host: 'safe.tiwlo.com',
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': '2'
    },
    body: Buffer.from('{}')
  });
  assert.equal(wrongTypeRes.status, 415);

  // 1h. JSON DoH (/resolve?name=...&type=A)
  const jsonRes = await requestRaw('/resolve?name=example.org&type=A', {
    host: 'safe.tiwlo.com',
    headers: { Accept: 'application/dns-json' }
  });
  assert.equal(jsonRes.status, 200);
  assert.match(jsonRes.headers['content-type'], /application\/dns-json/);
  const jsonBody = JSON.parse(jsonRes.text);
  assert.equal(jsonBody.Status, 0);
  assert.equal(jsonBody.Question[0].name, 'example.org');
  assert.equal(jsonBody.Answer[0].data, '203.0.113.42');
});

// =====================================================================
// 2. Service Zero-Dummy-Data Guarantee & Strict Validation
// =====================================================================

function createEmptyDbMock(overrides = {}) {
  const state = {
    settings: { ...DEFAULT_SAFEGUARD_SETTINGS, upstreamResolvers: [...DEFAULT_SAFEGUARD_SETTINGS.upstreamResolvers] },
    packages: DEFAULT_SAFEGUARD_PACKAGES.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      category: p.category,
      source_url: p.sourceUrl,
      source_format: p.sourceFormat,
      enabled: p.enabled,
      auto_update: p.autoUpdate,
      rule_count: 0,
      last_synced_at: null,
      last_error: null,
      etag: null,
      updated_at: new Date().toISOString()
    })),
    rules: [],
    schedules: [],
    clients: [],
    logs: [],
    hourlyStats: [],
    quarantinedIps: [],
    ...overrides
  };

  const queryPg = async (sql, params = []) => {
    const q = String(sql).replace(/\s+/g, ' ').trim();

    if (q.startsWith('SELECT settings FROM safeguard_settings')) {
      return { rows: [{ settings: state.settings }] };
    }
    if (q.startsWith('INSERT INTO safeguard_settings')) {
      state.settings = JSON.parse(params[1]);
      return { rows: [{ settings: state.settings }] };
    }

    if (q.includes('FROM safeguard_hourly_stats') && q.includes('GROUP BY hour_bucket')) {
      return { rows: state.hourlyStats };
    }
    if (q.includes('FROM safeguard_hourly_stats') && q.includes('GROUP BY protocol')) {
      return {
        rows: state.hourlyStats.map((h) => ({ key: h.protocol || 'DoH', count: h.total_queries || 0 })).filter((r) => r.count > 0)
      };
    }

    if (q.startsWith('SELECT COUNT(*)::int AS count FROM safeguard_rules')) {
      return { rows: [{ count: state.rules.filter((r) => r.enabled !== false).length }] };
    }
    if (q.startsWith('SELECT COUNT(*)::int AS count FROM safeguard_packages')) {
      return { rows: [{ count: state.packages.filter((p) => p.enabled !== false).length }] };
    }
    if (q.startsWith('SELECT COUNT(*)::int AS count FROM safeguard_schedules')) {
      return { rows: [{ count: state.schedules.filter((s) => s.enabled !== false).length }] };
    }

    if (q.includes('FROM safeguard_quarantined_ips') && q.startsWith('SELECT')) {
      return { rows: state.quarantinedIps };
    }
    if (q.startsWith('DELETE FROM safeguard_quarantined_ips')) {
      const idx = state.quarantinedIps.findIndex((item) => item.ip_address === params[0]);
      if (idx === -1) return { rows: [] };
      const [removed] = state.quarantinedIps.splice(idx, 1);
      return { rows: [removed] };
    }

    if (q.includes('FROM safeguard_query_logs') && q.includes('GROUP BY agent_name')) {
      return { rows: [] };
    }
    if (q.includes('FROM safeguard_query_logs') && q.includes('GROUP BY COALESCE(NULLIF(package_id')) {
      return { rows: [] };
    }
    if (q.includes('FROM safeguard_query_logs') && q.includes('GROUP BY qname')) {
      const blocked = state.logs.filter((l) => ['blocked', 'quarantined'].includes(l.decision));
      const counts = new Map();
      for (const l of blocked) {
        counts.set(l.qname, (counts.get(l.qname) || 0) + 1);
      }
      return {
        rows: [...counts.entries()].map(([qname, count]) => ({
          qname,
          reason: 'blocked',
          agent_name: 'AdShieldAgent',
          package_id: 'adshield_core',
          decision: 'blocked',
          count,
          last_seen: new Date().toISOString()
        }))
      };
    }
    if (q.includes('FROM safeguard_query_logs') && q.includes('GROUP BY COALESCE(client_id')) {
      return { rows: [] };
    }
    if (q.includes('FROM safeguard_query_logs') && q.startsWith('SELECT COUNT(*)')) {
      return { rows: [{ total: state.logs.length }] };
    }
    if (q.includes('FROM safeguard_query_logs') && q.startsWith('SELECT *')) {
      return { rows: state.logs };
    }
    if (q.startsWith('DELETE FROM safeguard_query_logs')) {
      const count = state.logs.length;
      state.logs = [];
      return { rowCount: count, rows: [] };
    }

    if (q.startsWith('SELECT * FROM safeguard_packages ORDER BY')) {
      return { rows: state.packages };
    }
    if (q.startsWith('SELECT * FROM safeguard_packages WHERE id = $1')) {
      const pkg = state.packages.find((p) => p.id === params[0]);
      return { rows: pkg ? [pkg] : [] };
    }
    if (q.startsWith('UPDATE safeguard_packages')) {
      const pkg = state.packages.find((p) => p.id === params[0]);
      if (!pkg) return { rows: [] };
      if (params[1] !== null && params[1] !== undefined) pkg.enabled = params[1];
      if (params[2] !== null && params[2] !== undefined) pkg.auto_update = params[2];
      pkg.updated_at = new Date().toISOString();
      return { rows: [pkg] };
    }

    if (q.includes('FROM safeguard_rules') && q.startsWith('SELECT COUNT(*)')) {
      return { rows: [{ total: state.rules.length }] };
    }
    if (q.includes('FROM safeguard_rules') && q.startsWith('SELECT *')) {
      return { rows: state.rules };
    }
    if (q.startsWith('INSERT INTO safeguard_rules')) {
      const row = {
        id: params[0],
        domain: params[1],
        match_type: params[2],
        action: params[3],
        rewrite_target: params[4],
        category: params[5],
        client_id: params[6],
        note: params[7],
        enabled: params[8],
        hit_count: 0,
        created_by: params[9],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      const existingIdx = state.rules.findIndex((r) => r.id === row.id);
      if (existingIdx >= 0) state.rules[existingIdx] = row;
      else state.rules.push(row);
      return { rows: [row] };
    }
    if (q.startsWith('DELETE FROM safeguard_rules')) {
      const idx = state.rules.findIndex((r) => r.id === params[0]);
      if (idx === -1) return { rows: [] };
      const [removed] = state.rules.splice(idx, 1);
      return { rows: [removed] };
    }

    if (q.startsWith('SELECT * FROM safeguard_schedules')) {
      return { rows: state.schedules };
    }
    if (q.startsWith('INSERT INTO safeguard_schedules')) {
      const row = {
        id: params[0],
        name: params[1],
        enabled: params[2],
        days_of_week: params[3],
        start_time: params[4],
        end_time: params[5],
        timezone: params[6],
        action: params[7],
        target_categories: params[8],
        client_id: params[9],
        created_by: params[10],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString()
      };
      const idx = state.schedules.findIndex((s) => s.id === row.id);
      if (idx >= 0) state.schedules[idx] = row;
      else state.schedules.push(row);
      return { rows: [row] };
    }
    if (q.startsWith('DELETE FROM safeguard_schedules')) {
      const idx = state.schedules.findIndex((s) => s.id === params[0]);
      if (idx === -1) return { rows: [] };
      const [removed] = state.schedules.splice(idx, 1);
      return { rows: [removed] };
    }

    if (q.startsWith('SELECT client_key FROM safeguard_clients')) {
      const found = state.clients.find((c) => c.id === params[0]);
      return { rows: found ? [{ client_key: found.client_key }] : [] };
    }
    if (q.startsWith('SELECT * FROM safeguard_clients')) {
      return { rows: state.clients };
    }
    if (q.startsWith('INSERT INTO safeguard_clients')) {
      const row = {
        id: params[0],
        name: params[1],
        client_key: params[2],
        client_type: params[3],
        ip_address: params[4],
        cidr_range: params[5],
        policy_override: JSON.parse(params[6]),
        paused_until: params[7],
        query_count: 0,
        blocked_count: 0,
        last_seen_at: null,
        enabled: params[8],
        created_at: new Date().toISOString()
      };
      const idx = state.clients.findIndex((c) => c.id === row.id);
      if (idx >= 0) state.clients[idx] = row;
      else state.clients.push(row);
      return { rows: [row] };
    }
    if (q.startsWith('DELETE FROM safeguard_clients')) {
      const idx = state.clients.findIndex((c) => c.id === params[0]);
      if (idx === -1) return { rows: [] };
      const [removed] = state.clients.splice(idx, 1);
      return { rows: [removed] };
    }

    return { rows: [] };
  };

  return { state, queryPg };
}

test('safeGuardService returns honest zeros and empty arrays when DB has no traffic', async () => {
  const { queryPg } = createEmptyDbMock();
  let reloads = 0;
  const mockEngine = {
    getStats: () => ({ started: true, enabled: true, cacheSize: 0, metrics: {} }),
    reloadConfig: async () => { reloads += 1; },
    clearCache: () => true,
    testDomainResolution: async ({ domain }) => ({
      domain,
      qtype: 'A',
      decision: 'blocked',
      reason: 'adshield:ads_trackers',
      agentName: 'AdShieldAgent',
      packageId: 'adshield_core',
      category: 'ads_trackers',
      rewriteTarget: null,
      matchedRule: domain,
      threatScore: 10,
      latencyMs: 0.4,
      upstreamUsed: null,
      rcode: 'NOERROR',
      answers: [],
      cached: false
    })
  };

  const service = createSafeGuardService({ queryPg, engine: mockEngine });
  const overview = await service.getSafeGuardOverview({ range: '24h' });

  assert.equal(overview.range, '24h');
  assert.equal(overview.kpis.totalQueries, 0);
  assert.equal(overview.kpis.blockedQueries, 0);
  assert.equal(overview.kpis.blockRatePct, 0);
  assert.equal(overview.kpis.activeRuleCount, 0);
  assert.equal(overview.kpis.quarantinedCount, 0);
  assert.equal(overview.hourlySeries.length, 24);
  assert.ok(overview.hourlySeries.every((b) => b.totalQueries === 0 && b.blockedQueries === 0));
  assert.deepEqual(overview.categoryBreakdown, []);
  assert.deepEqual(overview.protocolBreakdown, []);
  assert.deepEqual(overview.agentBreakdown, []);
  assert.deepEqual(overview.topBlockedDomains, []);
  assert.deepEqual(overview.topClients, []);
  assert.deepEqual(overview.quarantinedIps, []);
  assert.equal(overview.agents.length, 4);

  // Bulk rule import triggers reloadConfig
  const bulk = await service.saveSafeGuardRule({
    domains: 'ads.example.com\ntracker.example.org, ads.example.com',
    action: 'block',
    matchType: 'exact',
    actorId: 'admin_1'
  });
  assert.equal(bulk.importedCount, 2);
  assert.equal(reloads, 1);

  // Strict settings allowlist rejects unknown keys and bad values
  await assert.rejects(
    () => service.updateSafeGuardSettings({ unknownEvilFlag: true }),
    (err) => err.statusCode === 400
  );
  await assert.rejects(
    () => service.updateSafeGuardSettings({ upstreamResolvers: ['not-an-ip'] }),
    (err) => err.statusCode === 400
  );

  const updated = await service.updateSafeGuardSettings({
    blockGambling: true,
    cacheTtlSeconds: 600
  });
  assert.equal(updated.blockGambling, true);
  assert.equal(updated.cacheTtlSeconds, 600);
  assert.equal(reloads, 2);
});

// =====================================================================
// 3. Admin Router Endpoints, Permissions & Reauth Checks
// =====================================================================

test('safeGuardAdminRoutes enforces permissions, reauth on sensitive mutations, and serves all REST & UI endpoints', async (t) => {
  const nowHour = new Date();
  nowHour.setUTCMinutes(0, 0, 0);
  const { state, queryPg } = createEmptyDbMock({
    hourlyStats: [
      {
        hour_bucket: nowHour.toISOString(),
        protocol: 'DoH',
        total_queries: 100,
        blocked_queries: 25,
        threat_blocked: 5,
        ad_blocked: 15,
        vpn_blocked: 5,
        schedule_blocked: 0,
        cached_hits: 30
      }
    ],
    quarantinedIps: [
      {
        ip_address: '198.51.100.77',
        reason: 'dga_burst',
        agent_name: 'SentinelThreatAgent',
        threat_score: 95,
        blocked_hits: 4,
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        created_at: new Date().toISOString()
      }
    ]
  });

  const mockEngine = {
    quarantinedIps: new Map([['198.51.100.77', { ip_address: '198.51.100.77' }]]),
    pendingQuarantines: new Map(),
    floodTrackers: new Map(),
    getStats: () => ({ started: true, enabled: true, cacheSize: 12, metrics: { totalQueries: 100 } }),
    reloadConfig: async () => true,
    clearCache: () => true,
    testDomainResolution: async ({ domain, qtype }) => ({
      domain,
      qtype,
      decision: 'blocked',
      reason: 'adshield:ads_trackers',
      agentName: 'AdShieldAgent',
      packageId: 'adshield_core',
      category: 'ads_trackers',
      rewriteTarget: null,
      matchedRule: domain,
      threatScore: 10,
      latencyMs: 0.5,
      upstreamUsed: null,
      rcode: 'NOERROR',
      answers: [],
      cached: false
    })
  };

  const service = createSafeGuardService({ queryPg, engine: mockEngine });
  let allowPermission = true;
  let allowReauth = true;

  const requireAdmin = (req, _res, next) => {
    req.adminUser = { id: 'admin_sg_1', email: 'admin@tiwlo.com', role: 'admin' };
    next();
  };
  const requirePermission = (perm) => (_req, res, next) => {
    assert.equal(perm, 'manage_dns_domains');
    if (!allowPermission) return res.status(403).json({ error: 'ADMIN_PERMISSION_DENIED' });
    return next();
  };
  const requireRecentReauth = (_req, res, next) => {
    if (!allowReauth) return res.status(428).json({ error: 'RECENT_VERIFICATION_REQUIRED' });
    return next();
  };

  const app = express();
  app.use(express.json());
  app.use(
    '/api/admin/safeguard',
    createSafeGuardAdminRouter({ requireAdmin, requirePermission, requireRecentReauth, service })
  );

  const { baseUrl } = await startHttpApp(t, app);
  const call = (p, opts) => fetch(`${baseUrl}/api/admin/safeguard${p}`, opts);

  // Overview aggregates real stats
  const ovRes = await call('/overview?range=24h');
  assert.equal(ovRes.status, 200);
  const ovBody = await ovRes.json();
  assert.equal(ovBody.kpis.totalQueries, 100);
  assert.equal(ovBody.kpis.blockedQueries, 25);
  assert.equal(ovBody.kpis.blockRatePct, 25);

  // Permission enforcement
  allowPermission = false;
  const deniedRes = await call('/overview');
  assert.equal(deniedRes.status, 403);
  allowPermission = true;

  // Test-domain works without reauth
  allowReauth = false;
  const testRes = await call('/firewall/test-domain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domain: 'doubleclick.net' })
  });
  assert.equal(testRes.status, 200);
  assert.equal((await testRes.json()).result.decision, 'blocked');

  // Reauth blocks sensitive mutations when missing
  const blockedMutation = await call('/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blockGambling: true })
  });
  assert.equal(blockedMutation.status, 428);
  allowReauth = true;

  // Agent short alias & canonical ID both work
  const agentRes = await call('/firewall/agents/sentinel', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: false })
  });
  assert.equal(agentRes.status, 200);
  const agentJson = await agentRes.json();
  assert.equal(agentJson.agent.id, 'SentinelThreatAgent');
  assert.equal(agentJson.agent.enabled, false);

  // Lockdown toggle
  const lockRes = await call('/schedules/lockdown', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active: true, reason: 'incident' })
  });
  assert.equal(lockRes.status, 200);
  assert.equal((await lockRes.json()).lockdown.active, true);

  // Client creation + mobileconfig download by clientId
  const clientCreate = await call('/clients', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'HQ Office', clientType: 'router', ipAddress: '203.0.113.10' })
  });
  assert.equal(clientCreate.status, 201);
  const { client } = await clientCreate.json();

  const mcRes = await call(`/clients/mobileconfig?clientId=${encodeURIComponent(client.id)}`);
  assert.equal(mcRes.status, 200);
  assert.match(mcRes.headers.get('content-type'), /application\/x-apple-aspen-config/);
  assert.match(await mcRes.text(), new RegExp(client.clientKey));

  // Unquarantine via DELETE /firewall/quarantine/:ipAddress clears DB & in-memory engine
  const unqRes = await call('/firewall/quarantine/198.51.100.77', { method: 'DELETE' });
  assert.equal(unqRes.status, 200);
  assert.equal(state.quarantinedIps.length, 0);
  assert.equal(mockEngine.quarantinedIps.size, 0);
});

// =====================================================================
// 4. GraphQL SDL Build & Admin-Only Resolver Execution
// =====================================================================

test('safeGuardGraphql compiles cleanly with buildSchema and enforces admin-only access', async () => {
  const schema = buildSchema(`
    type Query {
      health: String!
      ${SAFEGUARD_QUERY_FIELDS_SDL}
    }
    type Mutation {
      ping: Boolean!
      ${SAFEGUARD_MUTATION_FIELDS_SDL}
    }
    ${SAFEGUARD_GRAPHQL_SDL}
  `);

  const { queryPg } = createEmptyDbMock();
  const mockEngine = {
    getStats: () => ({ started: true, enabled: true, cacheSize: 0, metrics: {} }),
    reloadConfig: async () => true,
    clearCache: () => true,
    testDomainResolution: async ({ domain }) => ({
      domain,
      qtype: 'A',
      decision: 'allowed',
      reason: 'clean_pass',
      agentName: null,
      packageId: null,
      category: null,
      rewriteTarget: null,
      matchedRule: null,
      threatScore: 0,
      latencyMs: 1.2,
      upstreamUsed: '1.1.1.1',
      rcode: 'NOERROR',
      answers: [{ name: domain, type: 'A', ttl: 60, data: '93.184.216.34' }],
      cached: false
    })
  };
  const service = createSafeGuardService({ queryPg, engine: mockEngine });
  const resolvers = createSafeGuardGraphqlResolvers(service);

  // Every query and mutation field in SDL must exist in SAFEGUARD_ADMIN_ONLY_FIELDS and resolvers
  for (const fieldName of Object.keys(resolvers)) {
    assert.ok(SAFEGUARD_ADMIN_ONLY_FIELDS.has(fieldName), `Missing ${fieldName} in SAFEGUARD_ADMIN_ONLY_FIELDS`);
  }
  assert.equal(Object.keys(resolvers).length, SAFEGUARD_ADMIN_ONLY_FIELDS.size);

  // Reject unauthenticated and non-admin requests
  const unauthRes = await execute({
    schema,
    document: parse('{ safeGuardOverview(range: "24h") { range kpis { totalQueries } } }'),
    rootValue: resolvers,
    contextValue: { activeUser: null }
  });
  assert.ok(unauthRes.errors?.length > 0);
  assert.match(unauthRes.errors[0].message, /Authentication required/);

  const ownerRes = await execute({
    schema,
    document: parse('{ safeGuardSettings { enabled protectionMode } }'),
    rootValue: resolvers,
    contextValue: { activeUser: { id: 'u1', role: 'owner' } }
  });
  assert.ok(ownerRes.errors?.length > 0);
  assert.match(ownerRes.errors[0].message, /Administrator access required/);

  // Admin query & mutation succeed cleanly
  const adminCtx = { activeUser: { id: 'admin_1', role: 'super_admin' } };
  const ovRes = await execute({
    schema,
    document: parse(`{
      safeGuardOverview(range: "24h") {
        range
        kpis { totalQueries blockedQueries enabledPackages }
        agents { id enabled }
        hourlySeries { bucket totalQueries }
      }
    }`),
    rootValue: resolvers,
    contextValue: adminCtx
  });
  assert.equal(ovRes.errors, undefined);
  assert.equal(ovRes.data.safeGuardOverview.range, '24h');
  assert.equal(ovRes.data.safeGuardOverview.kpis.totalQueries, 0);
  assert.equal(ovRes.data.safeGuardOverview.agents.length, 4);

  const fwRes = await execute({
    schema,
    document: parse(`{
      safeGuardFirewall {
        setup { safeHost dohUrl dotHost dotPort }
        scripts { mikrotik openwrt iptables }
        quarantinedIps { ipAddress }
      }
    }`),
    rootValue: resolvers,
    contextValue: adminCtx
  });
  assert.equal(fwRes.errors, undefined);
  assert.ok(fwRes.data.safeGuardFirewall.scripts.mikrotik.includes('/ip firewall'));
  assert.equal(fwRes.data.safeGuardFirewall.setup.dotPort, 853);

  const mutRes = await execute({
    schema,
    document: parse(`mutation($input: SafeGuardRuleInput!) {
      saveSafeGuardRule(input: $input) {
        importedCount
        rule { id domain action matchType }
      }
    }`),
    rootValue: resolvers,
    contextValue: adminCtx,
    variableValues: {
      input: {
        domain: 'tracker.bad.example',
        action: 'block',
        matchType: 'exact',
        category: 'ads'
      }
    }
  });
  assert.equal(mutRes.errors, undefined);
  assert.equal(mutRes.data.saveSafeGuardRule.importedCount, 1);
  assert.equal(mutRes.data.saveSafeGuardRule.rule.domain, 'tracker.bad.example');

  const testDomainRes = await execute({
    schema,
    document: parse(`mutation {
      testSafeGuardDomain(domain: "example.com", qtype: "A") {
        domain
        decision
        rcode
        answers { data }
      }
    }`),
    rootValue: resolvers,
    contextValue: adminCtx
  });
  assert.equal(testDomainRes.errors, undefined);
  assert.equal(testDomainRes.data.testSafeGuardDomain.decision, 'allowed');
  assert.equal(testDomainRes.data.testSafeGuardDomain.answers[0].data, '93.184.216.34');

  const clearCacheRes = await execute({
    schema,
    document: parse('mutation { clearSafeGuardCache { ok cleared clearedAt } }'),
    rootValue: resolvers,
    contextValue: adminCtx
  });
  assert.equal(clearCacheRes.errors, undefined);
  assert.equal(clearCacheRes.data.clearSafeGuardCache.cleared, true);
});

// =====================================================================
// 5. End-to-End Integration Smoke Test with Real SafeGuardEngine
// =====================================================================

test('safeGuardDohMiddleware + real SafeGuardEngine blocks ad trackers and resolves clean domains over DoH', async (t) => {
  const { queryPg } = createEmptyDbMock();
  const engine = new SafeGuardEngine({
    queryFn: queryPg,
    upstreamResolveFn: async ({ qname }) => ({
      rcode: 0,
      answers: [{ type: 'A', class: 'IN', name: qname, ttl: 120, data: '93.184.216.34' }],
      upstreamUsed: '1.1.1.1'
    })
  });
  await engine.start({ queryFn: queryPg, autoSync: false, enableReloadPoller: false });
  t.after(() => engine.stop());

  const app = express();
  app.use(createSafeGuardDohMiddleware({ engine, safeHost: 'safe.tiwlo.com' }));
  const { baseUrl } = await startHttpApp(t, app);

  // Blocked ad domain via DoH POST
  const adQuery = buildWireDnsQuery('doubleclick.net', 'A', 7777);
  const blockedRes = await fetch(`${baseUrl}/dns-query`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/dns-message' },
    body: adQuery
  });
  assert.equal(blockedRes.status, 200);
  const blockedWire = Buffer.from(await blockedRes.arrayBuffer());
  const blockedDecoded = dnsPacket.decode(blockedWire);
  assert.equal(blockedDecoded.id, 7777);
  assert.equal(blockedDecoded.answers[0].data, '0.0.0.0');

  // Clean domain via DoH GET
  const cleanQuery = buildWireDnsQuery('example.com', 'A', 8888);
  const allowRes = await fetch(`${baseUrl}/dns-query?dns=${cleanQuery.toString('base64url')}`);
  assert.equal(allowRes.status, 200);
  const allowWire = Buffer.from(await allowRes.arrayBuffer());
  const allowDecoded = dnsPacket.decode(allowWire);
  assert.equal(allowDecoded.id, 8888);
  assert.equal(allowDecoded.answers[0].data, '93.184.216.34');
});
