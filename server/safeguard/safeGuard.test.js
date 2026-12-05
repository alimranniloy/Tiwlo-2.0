import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import dnsPacket from 'dns-packet';

import {
  DEFAULT_SAFEGUARD_PACKAGES,
  DEFAULT_SAFEGUARD_SETTINGS,
  ensureSafeGuardSchema
} from './safeGuardSchema.js';
import {
  SafeGuardBlocklistManager,
  parseBlocklistContent
} from './safeGuardBlocklists.js';
import {
  AGENT_CATALOG,
  computeDomainEntropy,
  evaluateQueryWithAgents,
  isScheduleActiveNow
} from './safeGuardAgents.js';
import {
  COMPETING_DOH_IPS_V4,
  generateFirewallScripts
} from './firewallScripts.js';
import { SafeGuardEngine } from './safeGuardEngine.js';

function makeDnsQuery(name, type = 'A', id = 0x1234) {
  return dnsPacket.encode({
    type: 'query',
    id,
    flags: dnsPacket.RECURSION_DESIRED,
    questions: [{ type, class: 'IN', name }]
  });
}

test('ensureSafeGuardSchema creates all tables idempotently and seeds defaults', async () => {
  const db = new PGlite();
  try {
    const first = await ensureSafeGuardSchema(db);
    assert.equal(first.ok, true);
    assert.equal(first.tablesEnsured, 8);
    assert.equal(first.packagesSeeded, DEFAULT_SAFEGUARD_PACKAGES.length);

    // Calling a second time must succeed idempotently without duplicating rows.
    const second = await ensureSafeGuardSchema(db);
    assert.equal(second.ok, true);

    const tablesRes = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name LIKE 'safeguard_%'
       ORDER BY table_name`
    );
    const tableNames = tablesRes.rows.map((r) => r.table_name);
    assert.deepEqual(tableNames, [
      'safeguard_clients',
      'safeguard_hourly_stats',
      'safeguard_packages',
      'safeguard_quarantined_ips',
      'safeguard_query_logs',
      'safeguard_rules',
      'safeguard_schedules',
      'safeguard_settings'
    ]);

    const settingsRes = await db.query("SELECT settings FROM safeguard_settings WHERE key = 'default'");
    assert.equal(settingsRes.rows.length, 1);
    assert.equal(settingsRes.rows[0].settings.enabled, DEFAULT_SAFEGUARD_SETTINGS.enabled);
    assert.equal(settingsRes.rows[0].settings.protectionMode, 'strict');
    assert.equal(settingsRes.rows[0].settings.timezone, 'Asia/Dhaka');

    const pkgRes = await db.query('SELECT id, enabled, source_format FROM safeguard_packages ORDER BY id');
    assert.equal(pkgRes.rows.length, DEFAULT_SAFEGUARD_PACKAGES.length);
    const socialPkg = pkgRes.rows.find((p) => p.id === 'social_media_apps');
    const adShieldPkg = pkgRes.rows.find((p) => p.id === 'adshield_core');
    assert.equal(socialPkg.enabled, false);
    assert.equal(adShieldPkg.enabled, true);
  } finally {
    await db.close();
  }
});

test('parseBlocklistContent parses hosts, domains, wildcard, and adblock formats cleanly', () => {
  const hostsParsed = parseBlocklistContent(
    [
      '# comment line',
      '127.0.0.1 localhost',
      '0.0.0.0 0.0.0.0',
      '0.0.0.0 ads.example.com # inline comment',
      '127.0.0.1 tracker.example.org'
    ].join('\n'),
    'hosts'
  );
  assert.equal(hostsParsed.domains.has('ads.example.com'), true);
  assert.equal(hostsParsed.domains.has('tracker.example.org'), true);
  assert.equal(hostsParsed.domains.has('localhost'), false);
  assert.equal(hostsParsed.count, 2);

  const domainsParsed = parseBlocklistContent(
    '# header\ntracking.badsite.net\nSUB.Telemetry.Example.COM.\n192.168.1.1\n',
    'domains'
  );
  assert.equal(domainsParsed.domains.has('tracking.badsite.net'), true);
  assert.equal(domainsParsed.domains.has('sub.telemetry.example.com'), true);
  assert.equal(domainsParsed.domains.has('192.168.1.1'), false);

  const wildcardParsed = parseBlocklistContent(
    '! OISD wildcard\n*.pixel.example.net\n.beacon.example.org\n',
    'wildcard'
  );
  assert.equal(wildcardParsed.domains.has('pixel.example.net'), true);
  assert.equal(wildcardParsed.domains.has('beacon.example.org'), true);

  const adblockParsed = parseBlocklistContent(
    [
      '[Adblock Plus 2.0]',
      '! Title: Sample Filter',
      'example.com##.banner-ad',
      '||adserver.example.com^',
      '||metrics.example.org^$important',
      '@@||good-metrics.example.org^'
    ].join('\n'),
    'adblock'
  );
  assert.equal(adblockParsed.domains.has('adserver.example.com'), true);
  assert.equal(adblockParsed.domains.has('metrics.example.org'), true);
  assert.equal(adblockParsed.exceptions.has('good-metrics.example.org'), true);
  assert.equal(adblockParsed.adblockLines.some((l) => l.includes('##')), false);
});

test('SafeGuardBlocklistManager syncs packages atomically and rejects oversized (>20MB) feeds', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiwlo-safeguard-lists-'));
  const db = new PGlite();
  try {
    await ensureSafeGuardSchema(db);
    const manager = new SafeGuardBlocklistManager({ listDir: tmpDir });
    await manager.initialize({ queryFn: db.query.bind(db), autoSync: false });

    const syncOk = await manager.syncPackage('hagezi_pro_plus', {
      queryFn: db.query.bind(db),
      fetchFn: async () => ({
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === 'etag' ? '"v1-etag"' : null) },
        text: async () => 'telemetry.vendor-example.com\nads-cdn.vendor-example.net\n'
      })
    });
    assert.equal(syncOk.ok, true);
    assert.equal(syncOk.ruleCount, 2);
    assert.equal(fs.existsSync(path.join(tmpDir, 'hagezi_pro_plus.txt')), true);

    const matchedSub = manager.matchDomain('sub.telemetry.vendor-example.com', DEFAULT_SAFEGUARD_SETTINGS);
    assert.equal(matchedSub.matched, true);
    assert.equal(matchedSub.packageId, 'hagezi_pro_plus');

    // Reject oversized package via Content-Length header
    const oversized = await manager.syncPackage('oisd_small', {
      queryFn: db.query.bind(db),
      fetchFn: async () => ({
        ok: true,
        status: 200,
        headers: { get: (name) => (name.toLowerCase() === 'content-length' ? String(25 * 1024 * 1024) : null) },
        text: async () => ''
      })
    });
    assert.equal(oversized.ok, false);
    assert.match(oversized.error, /20MB/i);
  } finally {
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('AdShieldAgent blocks ads, trackers, App Ad SDKs, and Meta/Social ads via @ghostery/adblocker', () => {
  assert.equal(AGENT_CATALOG.length, 4);
  const blocklists = new SafeGuardBlocklistManager();

  for (const domain of [
    'doubleclick.net',
    'stats.g.doubleclick.net',
    'googleadservices.com',
    'an.facebook.com',
    'pixel.facebook.com',
    'd.applovin.com',
    'config.unityads.unity3d.com',
    'ads.tiktok.com'
  ]) {
    const res = evaluateQueryWithAgents({
      qname: domain,
      qtype: 'A',
      settings: DEFAULT_SAFEGUARD_SETTINGS,
      blocklists
    });
    assert.equal(res.decision, 'blocked', `Expected ${domain} to be blocked`);
    assert.equal(res.agentName, 'AdShieldAgent');
  }

  for (const safeDomain of ['example.com', 'github.com', 'tiwlo.com', 'safe.tiwlo.com']) {
    const res = evaluateQueryWithAgents({
      qname: safeDomain,
      qtype: 'A',
      settings: DEFAULT_SAFEGUARD_SETTINGS,
      blocklists
    });
    assert.equal(res.decision, 'allowed', `Expected ${safeDomain} to be allowed`);
  }
});

test('ZeroBypassVpnAgent blocks canaries, DoH, VPN, NSFW, gambling, and enforces SafeSearch rewrites', () => {
  const blocklists = new SafeGuardBlocklistManager();

  for (const canary of ['use-application-dns.net', 'mask.icloud.com', 'mask-h2.icloud.com', '_dns.resolver.arpa']) {
    const res = evaluateQueryWithAgents({ qname: canary, settings: DEFAULT_SAFEGUARD_SETTINGS, blocklists });
    assert.equal(res.decision, 'blocked');
    assert.equal(res.agentName, 'ZeroBypassVpnAgent');
    assert.equal(res.category, 'canaries');
  }

  for (const doh of ['dns.google', 'cloudflare-dns.com', 'mozilla.cloudflare-dns.com', 'dns.quad9.net']) {
    const res = evaluateQueryWithAgents({ qname: doh, settings: DEFAULT_SAFEGUARD_SETTINGS, blocklists });
    assert.equal(res.decision, 'blocked');
    assert.equal(res.agentName, 'ZeroBypassVpnAgent');
    assert.equal(res.category, 'doh_bypass');
  }

  for (const vpn of ['nordvpn.com', 'api.nordvpn.com', 'cloudflareclient.com', 'engage.cloudflareclient.com', 'torproject.org']) {
    const res = evaluateQueryWithAgents({ qname: vpn, settings: DEFAULT_SAFEGUARD_SETTINGS, blocklists });
    assert.equal(res.decision, 'blocked');
    assert.equal(res.agentName, 'ZeroBypassVpnAgent');
    assert.equal(res.category, 'vpn_bypass');
  }

  const nsfw = evaluateQueryWithAgents({ qname: 'www.pornhub.com', settings: DEFAULT_SAFEGUARD_SETTINGS, blocklists });
  assert.equal(nsfw.decision, 'blocked');
  assert.equal(nsfw.category, 'adult_nsfw');

  const gamblingOff = evaluateQueryWithAgents({ qname: 'bet365.com', settings: DEFAULT_SAFEGUARD_SETTINGS, blocklists });
  assert.equal(gamblingOff.decision, 'allowed');

  const gamblingOn = evaluateQueryWithAgents({
    qname: 'bet365.com',
    settings: { ...DEFAULT_SAFEGUARD_SETTINGS, blockGambling: true },
    blocklists
  });
  assert.equal(gamblingOn.decision, 'blocked');
  assert.equal(gamblingOn.category, 'gambling');

  const safeSearchSettings = {
    ...DEFAULT_SAFEGUARD_SETTINGS,
    safeSearchEnabled: true,
    youtubeRestrictedMode: true
  };
  const googleRewrite = evaluateQueryWithAgents({ qname: 'www.google.com', settings: safeSearchSettings, blocklists });
  assert.equal(googleRewrite.decision, 'rewritten');
  assert.equal(googleRewrite.agentName, 'ZeroBypassVpnAgent');
  assert.equal(googleRewrite.rewriteTarget, 'forcesafesearch.google.com');

  const mailGoogle = evaluateQueryWithAgents({ qname: 'mail.google.com', settings: safeSearchSettings, blocklists });
  assert.equal(mailGoogle.decision, 'allowed');

  const ytRewrite = evaluateQueryWithAgents({ qname: 'www.youtube.com', settings: safeSearchSettings, blocklists });
  assert.equal(ytRewrite.decision, 'rewritten');
  assert.equal(ytRewrite.rewriteTarget, 'restrict.youtube.com');
});

test('SentinelThreatAgent catches DNS tunneling, high-entropy DGA, ANY amplification, and avoids false positives', () => {
  const blocklists = new SafeGuardBlocklistManager();

  const anyRes = evaluateQueryWithAgents({
    qname: 'example.com',
    qtype: 'ANY',
    settings: DEFAULT_SAFEGUARD_SETTINGS,
    blocklists
  });
  assert.equal(anyRes.decision, 'blocked');
  assert.equal(anyRes.agentName, 'SentinelThreatAgent');
  assert.equal(anyRes.category, 'amplification');

  const longLabel = `${'a1b2c3d4e5f6g7h8i9j0'.repeat(3)}.tunnel.example.net`;
  const tunnelRes = evaluateQueryWithAgents({
    qname: longLabel,
    qtype: 'TXT',
    settings: DEFAULT_SAFEGUARD_SETTINGS,
    blocklists
  });
  assert.equal(tunnelRes.decision, 'blocked');
  assert.equal(tunnelRes.agentName, 'SentinelThreatAgent');
  assert.equal(tunnelRes.category, 'tunneling');

  const dgaLabel = 'x7k2p9m4q8w1v5n3z6b0r8t4';
  assert.ok(computeDomainEntropy(dgaLabel) >= 4.15);
  const dgaRes = evaluateQueryWithAgents({
    qname: `${dgaLabel}.com`,
    qtype: 'A',
    settings: DEFAULT_SAFEGUARD_SETTINGS,
    blocklists
  });
  assert.equal(dgaRes.decision, 'blocked');
  assert.equal(dgaRes.agentName, 'SentinelThreatAgent');
  assert.equal(dgaRes.category, 'dga');

  // Normal long dictionary/hyphenated domains must NOT trigger DGA false positives
  for (const normal of ['internationalization.org', 'docs.github.com', 'cdn-static-assets-example.com']) {
    const okRes = evaluateQueryWithAgents({ qname: normal, settings: DEFAULT_SAFEGUARD_SETTINGS, blocklists });
    assert.equal(okRes.decision, 'allowed', `False positive on ${normal}`);
  }
});

test('GuardianScheduleAgent enforces timezone overnight schedules, kill-switch exemptions, and allowlist overrides', () => {
  const blocklists = new SafeGuardBlocklistManager();

  // Overnight schedule: Sun-Thu 23:00-06:00 Asia/Dhaka (UTC+6).
  // 2026-12-06T18:00:00Z = Mon 00:00 Asia/Dhaka (carryover from Sun 23:00!)
  const overnightSchedule = {
    id: 'sched_bedtime',
    name: 'Bedtime Lock',
    enabled: true,
    days_of_week: [0, 1, 2, 3, 4],
    start_time: '23:00',
    end_time: '06:00',
    timezone: 'Asia/Dhaka',
    action: 'block_all_internet',
    target_categories: []
  };

  const dhakaMidnight = new Date('2026-12-06T18:00:00Z');
  assert.equal(isScheduleActiveNow(overnightSchedule, dhakaMidnight, 'Asia/Dhaka'), true);

  // 2026-12-07T06:00:00Z = Mon 12:00 Asia/Dhaka (outside 23:00-06:00)
  const dhakaNoon = new Date('2026-12-07T06:00:00Z');
  assert.equal(isScheduleActiveNow(overnightSchedule, dhakaNoon, 'Asia/Dhaka'), false);

  const blockedBySchedule = evaluateQueryWithAgents({
    qname: 'example.com',
    settings: DEFAULT_SAFEGUARD_SETTINGS,
    schedules: [overnightSchedule],
    blocklists,
    now: dhakaMidnight
  });
  assert.equal(blockedBySchedule.decision, 'blocked');
  assert.equal(blockedBySchedule.agentName, 'GuardianScheduleAgent');
  assert.equal(blockedBySchedule.category, 'schedule');

  // Control hosts must stay reachable during both schedules & emergencyKillSwitch
  for (const controlHost of ['safe.tiwlo.com', 'tiwlo.com']) {
    const exemptSched = evaluateQueryWithAgents({
      qname: controlHost,
      settings: { ...DEFAULT_SAFEGUARD_SETTINGS, emergencyKillSwitch: true },
      schedules: [overnightSchedule],
      blocklists,
      now: dhakaMidnight
    });
    assert.equal(exemptSched.decision, 'allowed');
  }

  // Custom allow rule overrides both blocklists and schedules
  const allowOverride = evaluateQueryWithAgents({
    qname: 'doubleclick.net',
    settings: DEFAULT_SAFEGUARD_SETTINGS,
    rules: [
      { id: 'rule_allow_dc', domain: 'doubleclick.net', match_type: 'exact', action: 'allow', enabled: true }
    ],
    schedules: [overnightSchedule],
    blocklists,
    now: dhakaMidnight
  });
  assert.equal(allowOverride.decision, 'allowed');
  assert.equal(allowOverride.reason, 'custom_allow_rule');
});

test('generateFirewallScripts generates MikroTik, OpenWrt, and iptables rules blocking DoT, DoH, and VPN ports', () => {
  const scripts = generateFirewallScripts({
    ipv4: '203.0.113.10',
    ipv6: '2001:db8::10',
    safeHost: 'safe.tiwlo.com'
  });

  for (const name of ['mikrotik', 'openwrt', 'iptables']) {
    const script = scripts[name];
    assert.ok(script.includes('203.0.113.10'), `${name} missing ipv4`);
    assert.ok(script.includes('853'), `${name} missing DoT port 853`);
    assert.ok(script.includes('51820'), `${name} missing WireGuard 51820`);
    assert.ok(script.includes('1194'), `${name} missing OpenVPN 1194`);
    assert.ok(script.includes('1701') && script.includes('1723'), `${name} missing L2TP/PPTP`);
    for (const dohIp of COMPETING_DOH_IPS_V4) {
      assert.ok(script.includes(dohIp), `${name} missing competing DoH IP ${dohIp}`);
    }
  }
});

test('SafeGuardEngine resolves wire-format DNS packets (0.0.0.0 sinkhole, NXDOMAIN, SafeSearch CNAME+A, LRUCache, PGlite telemetry)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiwlo-safeguard-engine-'));
  const db = new PGlite();
  let upstreamCalls = 0;

  const engine = new SafeGuardEngine({
    upstreamResolveFn: async ({ qname, qtype }) => {
      upstreamCalls += 1;
      if (qname === 'forcesafesearch.google.com' && qtype === 'A') {
        return {
          rcode: 'NOERROR',
          upstreamUsed: '1.1.1.1',
          answers: [{ type: 'A', class: 'IN', name: qname, ttl: 120, data: '216.239.38.120' }]
        };
      }
      return {
        rcode: 'NOERROR',
        upstreamUsed: '1.1.1.1',
        answers: [{ type: qtype, class: 'IN', name: qname, ttl: 120, data: qtype === 'AAAA' ? '2606:2800:220:1:248:1893:25c8:1946' : '93.184.216.34' }]
      };
    }
  });

  try {
    await ensureSafeGuardSchema(db);
    await engine.start({
      queryFn: db.query.bind(db),
      listDir: tmpDir,
      autoSync: false,
      enableReloadPoller: false
    });

    // 1. Blocked domain -> zero_ip (0.0.0.0 for A, :: for AAAA)
    const blockedABuf = await engine.resolveDnsPacket(makeDnsQuery('doubleclick.net', 'A', 101), {
      clientIp: '192.168.10.25',
      protocol: 'udp'
    });
    const blockedA = dnsPacket.decode(blockedABuf);
    assert.equal(blockedA.id, 101);
    assert.equal(blockedA.rcode, 'NOERROR');
    assert.equal(blockedA.answers[0].data, '0.0.0.0');

    const blockedAAAABuf = await engine.resolveDnsPacket(makeDnsQuery('an.facebook.com', 'AAAA', 102), {
      clientIp: '192.168.10.25',
      protocol: 'udp'
    });
    const blockedAAAA = dnsPacket.decode(blockedAAAABuf);
    assert.equal(blockedAAAA.answers[0].data, '::');

    // 2. SafeSearch rewrite when enabled -> CNAME + A
    await db.query(
      `UPDATE safeguard_settings SET settings = settings || $1::jsonb WHERE key = 'default'`,
      [JSON.stringify({ safeSearchEnabled: true, youtubeRestrictedMode: true })]
    );
    await engine.reloadConfig();
    const safeSearchBuf = await engine.resolveDnsPacket(makeDnsQuery('www.google.com', 'A', 103), {
      clientIp: '192.168.10.25',
      protocol: 'doh'
    });
    const safeSearch = dnsPacket.decode(safeSearchBuf);
    assert.equal(safeSearch.rcode, 'NOERROR');
    assert.equal(safeSearch.answers[0].type, 'CNAME');
    assert.equal(safeSearch.answers[0].data, 'forcesafesearch.google.com');
    assert.equal(safeSearch.answers[1].type, 'A');
    assert.equal(safeSearch.answers[1].data, '216.239.38.120');

    // 3. Upstream resolution + LRUCache hit on repeat query
    const callsBefore = upstreamCalls;
    const missBuf = await engine.resolveDnsPacket(makeDnsQuery('example.com', 'A', 201), {
      clientIp: '192.168.10.25',
      protocol: 'udp'
    });
    const missRes = dnsPacket.decode(missBuf);
    assert.equal(missRes.id, 201);
    assert.equal(missRes.answers[0].data, '93.184.216.34');
    assert.equal(upstreamCalls, callsBefore + 1);

    const hitBuf = await engine.resolveDnsPacket(makeDnsQuery('example.com', 'A', 202), {
      clientIp: '192.168.10.25',
      protocol: 'udp'
    });
    const hitRes = dnsPacket.decode(hitBuf);
    assert.equal(hitRes.id, 202);
    assert.equal(hitRes.answers[0].data, '93.184.216.34');
    assert.equal(upstreamCalls, callsBefore + 1);
    assert.equal(engine.getStats().metrics.cachedHits, 1);

    // 4. Switch blockResponseMode to nxdomain via PostgreSQL & reloadConfig()
    await db.query(
      `UPDATE safeguard_settings
       SET settings = jsonb_set(settings, '{blockResponseMode}', '"nxdomain"')
       WHERE key = 'default'`
    );
    await engine.reloadConfig();

    const nxBuf = await engine.resolveDnsPacket(makeDnsQuery('doubleclick.net', 'A', 301), {
      clientIp: '192.168.10.25',
      protocol: 'udp'
    });
    const nxRes = dnsPacket.decode(nxBuf);
    assert.equal(nxRes.rcode, 'NXDOMAIN');
    assert.equal(nxRes.answers.length, 0);

    // 5. Auto-quarantine abusive client IP after repeated DGA queries
    for (let i = 0; i < 2; i += 1) {
      await engine.resolveDnsPacket(makeDnsQuery(`x7k2p9m4q8w1v5n3z6b${i}.com`, 'A', 400 + i), {
        clientIp: '198.51.100.77',
        protocol: 'udp'
      });
    }
    const afterQuarantineBuf = await engine.resolveDnsPacket(makeDnsQuery('example.com', 'A', 403), {
      clientIp: '198.51.100.77',
      protocol: 'udp'
    });
    const afterQuarantine = dnsPacket.decode(afterQuarantineBuf);
    assert.equal(afterQuarantine.rcode, 'REFUSED');

    // Control host safe.tiwlo.com stays reachable even from quarantined IP
    const controlFromQuarantined = await engine.testDomainResolution({
      domain: 'safe.tiwlo.com',
      qtype: 'A',
      clientIp: '198.51.100.77'
    });
    assert.equal(controlFromQuarantined.decision, 'allowed');

    // 6. Flush telemetry & verify real PostgreSQL rows
    await engine.flushTelemetry();
    const logCount = (await db.query('SELECT COUNT(*)::int AS cnt FROM safeguard_query_logs')).rows[0].cnt;
    assert.ok(logCount >= 8);

    const statsRows = (await db.query('SELECT * FROM safeguard_hourly_stats')).rows;
    assert.ok(statsRows.length >= 1);

    const qRows = (await db.query('SELECT * FROM safeguard_quarantined_ips WHERE ip_address = $1', ['198.51.100.77'])).rows;
    assert.equal(qRows.length, 1);
  } finally {
    await engine.stop();
    await db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('SafeGuardEngine forwards masked EDNS0 Client Subnet per public ISP and returns NXDOMAIN for blocked HTTPS RR', async () => {
  const seenEcs = [];
  const db = new PGlite();
  const engine = new SafeGuardEngine({
    upstreamResolveFn: async ({ qname, qtype, ecs }) => {
      seenEcs.push(ecs ? ecs.bucket : 'none');
      const data = ecs?.ip === '103.108.140.0'
        ? '103.108.140.99'
        : (ecs?.ip === '203.76.96.0' ? '203.76.96.99' : '1.2.3.4');
      return {
        rcode: 'NOERROR',
        upstreamUsed: '8.8.8.8',
        answers: [{ type: qtype, class: 'IN', name: qname, ttl: 120, data }]
      };
    }
  });

  try {
    await ensureSafeGuardSchema(db);
    await db.query(
      `UPDATE safeguard_settings SET settings = $1::jsonb WHERE key = 'default'`,
      [JSON.stringify({ ...DEFAULT_SAFEGUARD_SETTINGS, upstreamResolvers: ['1.1.1.1', '9.9.9.9', '8.8.8.8'], safeSearchEnabled: true, youtubeRestrictedMode: true })]
    );
    await ensureSafeGuardSchema(db);
    const migrated = (await db.query("SELECT settings FROM safeguard_settings WHERE key = 'default'")).rows[0].settings;
    assert.equal(migrated.upstreamResolvers[0], '8.8.8.8');
    assert.equal(migrated.youtubeRestrictedMode, false);

    await engine.start({ queryFn: db.query.bind(db), autoSync: false, enableReloadPoller: false });

    const r1 = dnsPacket.decode(await engine.resolveDnsPacket(makeDnsQuery('edge.cdn.example', 'A', 501), { clientIp: '103.108.140.55', protocol: 'doh' }));
    const r2 = dnsPacket.decode(await engine.resolveDnsPacket(makeDnsQuery('edge.cdn.example', 'A', 502), { clientIp: '203.76.96.12', protocol: 'doh' }));
    const r3 = dnsPacket.decode(await engine.resolveDnsPacket(makeDnsQuery('edge.cdn.example', 'A', 503), { clientIp: '192.168.1.50', protocol: 'udp' }));
    assert.equal(r1.answers[0].data, '103.108.140.99');
    assert.equal(r2.answers[0].data, '203.76.96.99');
    assert.equal(r3.answers[0].data, '1.2.3.4');
    assert.deepEqual(seenEcs, ['103.108.140.0/24', '203.76.96.0/24', 'none']);

    const httpsWireQuery = makeDnsQuery('doubleclick.net', 'A', 504);
    httpsWireQuery.writeUInt16BE(65, httpsWireQuery.length - 4); // DNS TYPE=HTTPS (65)
    const httpsBlocked = dnsPacket.decode(await engine.resolveDnsPacket(httpsWireQuery, { clientIp: '103.108.140.55', protocol: 'doh' }));
    assert.equal(httpsBlocked.rcode, 'NXDOMAIN');
  } finally {
    await engine.stop();
    await db.close();
  }
});
