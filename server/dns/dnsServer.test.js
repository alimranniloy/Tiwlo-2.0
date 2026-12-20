import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns2 from 'dns2';
import dnsPacket from 'dns-packet';
import { PLATFORM_CONFIG } from '../config/platformConfig.js';
import { DNS_CONFIG, handleDnsRequest } from './dnsServer.js';
import {
  getDefaultPlatformDnsRecords,
  restoreMissingCriticalPlatformDnsRecords
} from './platformDnsRecords.js';

const { Packet } = dns2;

function createQueryPacket(name, type, id = 1234) {
  const packet = new Packet();
  packet.header.id = id;
  packet.header.rd = 1;
  packet.questions.push({
    name,
    type,
    class: Packet.CLASS.IN
  });
  return packet;
}

async function runQuery({ name, type, queryPg, isPgActive = () => true, readState, emailDataDir }) {
  let sent = null;
  await handleDnsRequest(
    createQueryPacket(name, type),
    (resp) => { sent = resp; },
    { address: '203.0.113.10' },
    { queryPg, isPgActive, readState, emailDataDir, bypassRateLimit: true }
  );
  return sent;
}

test('resolves platform CNAME subdomains (www, tpanel, auth, api, tmail, wildcard) for A and AAAA queries', async () => {
  const originalEdgeIpv4 = DNS_CONFIG.PUBLIC_EDGE_IP;
  const originalEdgeIpv6 = DNS_CONFIG.PUBLIC_EDGE_IPV6;
  DNS_CONFIG.PUBLIC_EDGE_IP = '45.127.246.130';
  DNS_CONFIG.PUBLIC_EDGE_IPV6 = '';

  const zoneRows = new Map([
    ['@', [{ type: 'A', content: '45.127.246.130', ttl: 300, enabled: true }]],
    ['www', [{ type: 'CNAME', content: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300, enabled: true }]],
    ['tpanel', [{ type: 'CNAME', content: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300, enabled: true }]],
    ['auth', [{ type: 'CNAME', content: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300, enabled: true }]],
    ['api', [{ type: 'CNAME', content: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300, enabled: true }]],
    ['tmail', [{ type: 'CNAME', content: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300, enabled: true }]],
    ['*', [{ type: 'CNAME', content: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300, enabled: true }]]
  ]);

  const queryPg = async (sql, params = []) => {
    if (sql.includes('FROM system_platform_dns_records')) {
      const lookupName = sql.includes("name='*'") ? '*' : params[1];
      return { rows: zoneRows.get(lookupName) || [] };
    }
    return { rows: [] };
  };

  try {
    for (const label of ['www', 'tpanel', 'auth', 'api', 'tmail', 'custom-sub']) {
      const host = `${label}.${DNS_CONFIG.PRIMARY_DOMAIN}`;
      const mixedHost = host.replace(/^./, c => c.toUpperCase());
      const resA = await runQuery({ name: mixedHost, type: Packet.TYPE.A, queryPg });
      assert.equal(resA.header.rcode, Packet.RCODE.NOERROR);
      assert.equal(resA.answers.length, 2, `Expected CNAME + A for ${host}`);
      assert.equal(resA.answers[0].name, mixedHost);
      assert.equal(resA.answers[0].type, Packet.TYPE.CNAME);
      assert.equal(resA.answers[0].domain, DNS_CONFIG.PRIMARY_DOMAIN);
      assert.equal(resA.answers[1].type, Packet.TYPE.A);
      assert.equal(resA.answers[1].name, DNS_CONFIG.PRIMARY_DOMAIN);
      assert.equal(resA.answers[1].address, '45.127.246.130');

      const resAAAA = await runQuery({ name: host, type: Packet.TYPE.AAAA, queryPg });
      assert.equal(resAAAA.header.rcode, Packet.RCODE.NOERROR);
      assert.equal(resAAAA.answers.length, 1, `Expected CNAME without bogus AAAA for ${host}`);
      assert.equal(resAAAA.answers[0].type, Packet.TYPE.CNAME);

      const resCname = await runQuery({ name: host, type: Packet.TYPE.CNAME, queryPg });
      assert.equal(resCname.answers.length, 1);
      assert.equal(resCname.answers[0].type, Packet.TYPE.CNAME);
      assert.equal(resCname.answers[0].domain, DNS_CONFIG.PRIMARY_DOMAIN);
    }
  } finally {
    DNS_CONFIG.PUBLIC_EDGE_IP = originalEdgeIpv4;
    DNS_CONFIG.PUBLIC_EDGE_IPV6 = originalEdgeIpv6;
  }
});

test('serves DKIM TXT record instead of falling back to wildcard CNAME when absent from DB', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tiwlo-dns-dkim-'));
  const selector = process.env.VITE_DKIM_SELECTOR || 'tiwlo';
  const dkimHost = `${selector}._domainkey.${DNS_CONFIG.PRIMARY_DOMAIN}`;
  fs.writeFileSync(
    path.join(tmpDir, `${selector}.txt`),
    `${selector}._domainkey\tIN\tTXT\t( "v=DKIM1; h=sha256; k=rsa; "\n  "p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA" )\n`
  );

  const queryPg = async (sql, params = []) => {
    if (sql.includes('FROM system_platform_dns_records') && params[1] === '*') {
      return { rows: [{ type: 'CNAME', content: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300, enabled: true }] };
    }
    return { rows: [] };
  };

  try {
    const res = await runQuery({
      name: dkimHost,
      type: Packet.TYPE.TXT,
      queryPg,
      emailDataDir: tmpDir
    });
    assert.equal(res.header.rcode, Packet.RCODE.NOERROR);
    assert.equal(res.answers.length, 1);
    assert.equal(res.answers[0].type, Packet.TYPE.TXT);
    assert.ok(String(res.answers[0].data).includes('v=DKIM1'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolves free subdomain and droplet CNAME targets cleanly and guards against loops', async () => {
  const originalEdgeIpv4 = DNS_CONFIG.PUBLIC_EDGE_IP;
  DNS_CONFIG.PUBLIC_EDGE_IP = '45.127.246.130';
  const freeZoneDomain = `shop.${process.env.VITE_FREE_SUBDOMAIN_DOMAIN || 'uids.app'}`;

  const queryPg = async (sql, params = []) => {
    if (sql.includes('FROM system_free_subdomains')) {
      return { rows: [{ id: 'sub_1', domain: freeZoneDomain }] };
    }
    if (sql.includes('FROM system_free_subdomain_records')) {
      return {
        rows: [
          { type: 'CNAME', name: '@', value: DNS_CONFIG.PRIMARY_DOMAIN, ttl: 300 },
          { type: 'CNAME', name: 'loop1', value: `loop2.${freeZoneDomain}`, ttl: 300 },
          { type: 'CNAME', name: 'loop2', value: `loop1.${freeZoneDomain}`, ttl: 300 },
          { type: 'CNAME', name: 'ext', value: 'cname.external-cdn.example', ttl: 300 }
        ]
      };
    }
    if (sql.includes('FROM system_platform_dns_records') && params[1] === '@') {
      return { rows: [{ type: 'A', content: '45.127.246.130', ttl: 300, enabled: true }] };
    }
    return { rows: [] };
  };

  try {
    const inZoneRes = await runQuery({ name: freeZoneDomain, type: Packet.TYPE.A, queryPg });
    assert.equal(inZoneRes.answers.length, 2);
    assert.equal(inZoneRes.answers[0].type, Packet.TYPE.CNAME);
    assert.equal(inZoneRes.answers[1].type, Packet.TYPE.A);
    assert.equal(inZoneRes.answers[1].address, '45.127.246.130');

    const externalRes = await runQuery({ name: `ext.${freeZoneDomain}`, type: Packet.TYPE.A, queryPg });
    assert.equal(externalRes.answers.length, 1);
    assert.equal(externalRes.answers[0].type, Packet.TYPE.CNAME);
    assert.equal(externalRes.answers[0].domain, 'cname.external-cdn.example');

    const loopRes = await runQuery({ name: `loop1.${freeZoneDomain}`, type: Packet.TYPE.A, queryPg });
    assert.equal(loopRes.header.rcode, Packet.RCODE.NOERROR);
    assert.equal(loopRes.answers.length, 2);
  } finally {
    DNS_CONFIG.PUBLIC_EDGE_IP = originalEdgeIpv4;
  }
});

test('getDefaultPlatformDnsRecords() includes permanent safe:a record and excludes safe from CNAME aliases', () => {
  const prevEdge4 = process.env.DNS_PUBLIC_EDGE_IP;
  process.env.DNS_PUBLIC_EDGE_IP = '45.127.246.130';
  try {
    const records = getDefaultPlatformDnsRecords();
    const safeA = records.find(
      (record) => record.systemKey === 'safe:a' && record.zone === PLATFORM_CONFIG.primaryDomain
    );
    assert.ok(safeA, 'Expected safe:a system DNS record');
    assert.equal(safeA.name, PLATFORM_CONFIG.safeSubdomain);
    assert.equal(safeA.type, 'A');
    assert.equal(safeA.content, '45.127.246.130');

    const safeCname = records.find(
      (record) => record.name === PLATFORM_CONFIG.safeSubdomain && record.type === 'CNAME'
    );
    assert.equal(safeCname, undefined, 'Expected safe subdomain not to have a CNAME alias');
  } finally {
    if (prevEdge4 === undefined) delete process.env.DNS_PUBLIC_EDGE_IP;
    else process.env.DNS_PUBLIC_EDGE_IP = prevEdge4;
  }
});

test('restoreMissingCriticalPlatformDnsRecords() restores safe record if deleted or disabled in PostgreSQL', async () => {
  const prevEdge4 = process.env.DNS_PUBLIC_EDGE_IP;
  process.env.DNS_PUBLIC_EDGE_IP = '45.127.246.130';

  const zone = PLATFORM_CONFIG.primaryDomain;
  const rowsBySystemKey = new Map();
  for (const record of getDefaultPlatformDnsRecords()) {
    rowsBySystemKey.set(`${record.zone}:${record.systemKey}`, {
      id: record.id,
      zone: record.zone,
      name: record.name,
      type: record.type,
      content: record.content,
      ttl: record.ttl,
      priority: record.priority,
      system_key: record.systemKey,
      is_system: true,
      enabled: true
    });
  }

  const mockDb = {
    async query(sql, params = []) {
      if (sql.includes('INSERT INTO system_platform_dns_records')) {
        const [id, rowZone, name, type, content, ttl, priority, systemKey] = params;
        const compositeKey = `${rowZone}:${systemKey}`;
        const existing = rowsBySystemKey.get(compositeKey);
        if (!existing) {
          rowsBySystemKey.set(compositeKey, {
            id,
            zone: rowZone,
            name,
            type,
            content,
            ttl,
            priority,
            system_key: systemKey,
            is_system: true,
            enabled: true
          });
          return { rowCount: 1 };
        }
        const needsRestore = existing.enabled === false
          || existing.is_system === false
          || existing.name !== name
          || existing.type !== type
          || existing.content !== content
          || existing.ttl !== ttl
          || existing.priority !== priority;
        if (needsRestore) {
          rowsBySystemKey.set(compositeKey, {
            ...existing,
            name,
            type,
            content,
            ttl,
            priority,
            is_system: true,
            enabled: true
          });
          return { rowCount: 1 };
        }
        return { rowCount: 0 };
      }
      if (sql.includes('DELETE FROM system_platform_dns_records')) {
        const [targetZone, activeKeys = []] = params;
        const activeSet = new Set(activeKeys);
        let deleted = 0;
        for (const [key, row] of rowsBySystemKey.entries()) {
          if (row.zone === targetZone && row.is_system && (row.type === 'A' || row.type === 'AAAA') && row.system_key && !activeSet.has(key)) {
            rowsBySystemKey.delete(key);
            deleted++;
          }
        }
        return { rowCount: deleted };
      }
      return { rowCount: 0, rows: [] };
    }
  };

  try {
    const safeKey = `${zone}:safe:a`;
    assert.ok(rowsBySystemKey.has(safeKey));

    const cleanRes = await restoreMissingCriticalPlatformDnsRecords(mockDb);
    assert.equal(cleanRes.restoredCount, 0);

    rowsBySystemKey.delete(safeKey);
    const afterDeleteRes = await restoreMissingCriticalPlatformDnsRecords(mockDb);
    assert.equal(afterDeleteRes.restoredCount, 1);
    const restoredAfterDelete = rowsBySystemKey.get(safeKey);
    assert.ok(restoredAfterDelete);
    assert.equal(restoredAfterDelete.name, PLATFORM_CONFIG.safeSubdomain);
    assert.equal(restoredAfterDelete.type, 'A');
    assert.equal(restoredAfterDelete.content, '45.127.246.130');
    assert.equal(restoredAfterDelete.is_system, true);
    assert.equal(restoredAfterDelete.enabled, true);

    rowsBySystemKey.set(safeKey, {
      ...restoredAfterDelete,
      enabled: false,
      is_system: false,
      content: '198.51.100.99'
    });
    const afterDisableRes = await restoreMissingCriticalPlatformDnsRecords(mockDb);
    assert.equal(afterDisableRes.restoredCount, 1);
    const healedRow = rowsBySystemKey.get(safeKey);
    assert.equal(healedRow.enabled, true);
    assert.equal(healedRow.is_system, true);
    assert.equal(healedRow.content, '45.127.246.130');
  } finally {
    if (prevEdge4 === undefined) delete process.env.DNS_PUBLIC_EDGE_IP;
    else process.env.DNS_PUBLIC_EDGE_IP = prevEdge4;
  }
});

test('handleDnsRequest delegates external queries to SafeGuard engine when enabled and refuses when disabled', async () => {
  let received = null;
  const mockEngine = {
    started: true,
    settings: { resolverPort53Mode: 'open_shielded' },
    async resolveDnsQuery(wireBuf, meta) {
      const req = dnsPacket.decode(wireBuf);
      const q = req.questions[0];
      const blocked = q.name.includes('doubleclick.net');
      return {
        decision: blocked ? 'blocked' : 'allowed',
        responseBuffer: dnsPacket.encode({
          type: 'response',
          id: req.id,
          flags: dnsPacket.RECURSION_DESIRED | dnsPacket.RECURSION_AVAILABLE,
          questions: req.questions,
          answers: [{
            type: 'A',
            class: 'IN',
            name: q.name,
            ttl: 60,
            data: blocked ? '0.0.0.0' : '93.184.216.34'
          }]
        }),
        protocol: meta.protocol
      };
    }
  };

  await handleDnsRequest(
    createQueryPacket('doubleclick.net', Packet.TYPE.A, 4242),
    (resp) => { received = resp; },
    { address: '198.51.100.55', family: 'IPv4' },
    {
      isPgActive: () => false,
      queryPg: async () => ({ rows: [] }),
      bypassRateLimit: true,
      safeguardEngine: mockEngine
    }
  );
  assert.ok(Buffer.isBuffer(received), 'Expected raw wire response buffer for Port 53 SafeGuard');
  const decodedBlocked = dnsPacket.decode(received);
  assert.equal(decodedBlocked.id, 4242);
  assert.equal(decodedBlocked.answers[0].data, '0.0.0.0');

  let refusedResp = null;
  await handleDnsRequest(
    createQueryPacket('example.com', Packet.TYPE.A, 4343),
    (resp) => { refusedResp = resp; },
    { address: '198.51.100.55', family: 'IPv4' },
    {
      isPgActive: () => false,
      queryPg: async () => ({ rows: [] }),
      bypassRateLimit: true,
      safeguardEngine: {
        started: true,
        settings: { resolverPort53Mode: 'disabled' }
      }
    }
  );
  assert.equal(refusedResp.header.rcode, Packet.RCODE.REFUSED);
});

test('authoritatively resolves active Newsroom domain (dailybulletin.site & dynamically switched domains) without manual DNS records', async () => {
  const originalEdgeIpv4 = DNS_CONFIG.PUBLIC_EDGE_IP;
  const originalDnsIpv4 = DNS_CONFIG.PUBLIC_DNS_IP;
  DNS_CONFIG.PUBLIC_EDGE_IP = '45.127.246.130';
  DNS_CONFIG.PUBLIC_DNS_IP = '45.127.246.130';

  let activeNewsDomain = 'dailybulletin.site';
  const resolveNewsHost = async (host) => {
    if (host === activeNewsDomain || host.endsWith(`.${activeNewsDomain}`)) {
      return { domain: host, canonicalDomain: activeNewsDomain, siteName: 'Daily Bulletin' };
    }
    return null;
  };

  const queryPg = async () => ({ rows: [] });
  try {
    let apexA = null;
    await handleDnsRequest(
      createQueryPacket('dailybulletin.site', Packet.TYPE.A, 5001),
      (resp) => { apexA = resp; },
      { address: '203.0.113.10' },
      { queryPg, isPgActive: () => true, bypassRateLimit: true, resolveNewsHost }
    );
    assert.equal(apexA.header.aa, 1);
    assert.equal(apexA.header.rcode, Packet.RCODE.NOERROR);
    assert.equal(apexA.answers[0].address, '45.127.246.130');

    let apexNs = null;
    await handleDnsRequest(
      createQueryPacket('dailybulletin.site', Packet.TYPE.NS, 5002),
      (resp) => { apexNs = resp; },
      { address: '203.0.113.10' },
      { queryPg, isPgActive: () => true, bypassRateLimit: true, resolveNewsHost }
    );
    const nsHosts = apexNs.answers.filter((a) => a.type === Packet.TYPE.NS).map((a) => a.ns);
    assert.deepEqual(nsHosts, [DNS_CONFIG.NS1, DNS_CONFIG.NS2]);

    // Simulate admin switching website domain to another domain -> authoritative DNS follows automatically
    activeNewsDomain = 'globalchronicle.org';
    let switchedA = null;
    await handleDnsRequest(
      createQueryPacket('www.globalchronicle.org', Packet.TYPE.A, 5003),
      (resp) => { switchedA = resp; },
      { address: '203.0.113.10' },
      { queryPg, isPgActive: () => true, bypassRateLimit: true, resolveNewsHost }
    );
    assert.equal(switchedA.header.aa, 1);
    assert.equal(switchedA.header.rcode, Packet.RCODE.NOERROR);
    assert.equal(switchedA.answers[0].address, '45.127.246.130');

    // Verify MX, SPF, and DMARC TXT records track the dynamically switched domain automatically
    let switchedMx = null;
    await handleDnsRequest(
      createQueryPacket('globalchronicle.org', Packet.TYPE.MX, 5004),
      (resp) => { switchedMx = resp; },
      { address: '203.0.113.10' },
      { queryPg, isPgActive: () => true, bypassRateLimit: true, resolveNewsHost }
    );
    assert.equal(switchedMx.header.rcode, Packet.RCODE.NOERROR);
    assert.ok(switchedMx.answers.some((a) => a.type === Packet.TYPE.MX && a.exchange === DNS_CONFIG.MAIL_HOST));

    let switchedSpf = null;
    await handleDnsRequest(
      createQueryPacket('globalchronicle.org', Packet.TYPE.TXT, 5005),
      (resp) => { switchedSpf = resp; },
      { address: '203.0.113.10' },
      { queryPg, isPgActive: () => true, bypassRateLimit: true, resolveNewsHost }
    );
    assert.ok(switchedSpf.answers.some((a) => a.type === Packet.TYPE.TXT && String(a.data).includes('v=spf1')));

    let switchedDmarc = null;
    await handleDnsRequest(
      createQueryPacket('_dmarc.globalchronicle.org', Packet.TYPE.TXT, 5006),
      (resp) => { switchedDmarc = resp; },
      { address: '203.0.113.10' },
      { queryPg, isPgActive: () => true, bypassRateLimit: true, resolveNewsHost }
    );
    assert.ok(switchedDmarc.answers.some((a) => a.type === Packet.TYPE.TXT && String(a.data).includes('rua=mailto:desk@globalchronicle.org')));
  } finally {
    DNS_CONFIG.PUBLIC_EDGE_IP = originalEdgeIpv4;
    DNS_CONFIG.PUBLIC_DNS_IP = originalDnsIpv4;
  }
});

test('never drops dns1.tiwlo.com or dns2.tiwlo.com from authoritative NS answers even if DB lacks NS rows', async () => {
  const originalDnsIpv4 = DNS_CONFIG.PUBLIC_DNS_IP;
  DNS_CONFIG.PUBLIC_DNS_IP = '45.127.246.130';
  const queryPg = async (sql, params = []) => {
    // Return only an A record for '@' (simulating missing NS rows)
    if (sql.includes('FROM system_platform_dns_records') && params[1] === '@') {
      return { rows: [{ type: 'A', content: '45.127.246.130', ttl: 300, priority: null, enabled: true }] };
    }
    return { rows: [] };
  };
  try {
    const resNs = await runQuery({ name: DNS_CONFIG.PRIMARY_DOMAIN, type: Packet.TYPE.NS, queryPg });
    const nsNames = resNs.answers.filter((a) => a.type === Packet.TYPE.NS).map((a) => a.ns);
    assert.ok(nsNames.includes(DNS_CONFIG.NS1));
    assert.ok(nsNames.includes(DNS_CONFIG.NS2));
  } finally {
    DNS_CONFIG.PUBLIC_DNS_IP = originalDnsIpv4;
  }
});
