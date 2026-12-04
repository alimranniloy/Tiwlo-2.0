import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dns2 from 'dns2';
import { DNS_CONFIG, handleDnsRequest } from './dnsServer.js';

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
