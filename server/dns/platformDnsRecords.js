import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isIPv4, isIPv6 } from 'node:net';
import { PLATFORM_CONFIG, getSubdomain } from '../config/platformConfig.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PLATFORM_DNS_RECORD_TYPES = Object.freeze(['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT']);

const makeId = (value) => `dns_${createHash('sha256').update(String(value)).digest('hex').slice(0, 32)}`;

function addressConfig() {
  return {
    edge4: process.env.DNS_PUBLIC_EDGE_IP || PLATFORM_CONFIG.serverIpv4,
    edge6: process.env.DNS_PUBLIC_EDGE_IPV6 || PLATFORM_CONFIG.serverIpv6,
    dns4: process.env.DNS_PUBLIC_IP || PLATFORM_CONFIG.serverIpv4,
    dns6: process.env.DNS_PUBLIC_IPV6 || PLATFORM_CONFIG.serverIpv6,
    mail4: process.env.DNS_PUBLIC_MAIL_IP || PLATFORM_CONFIG.serverIpv4,
    mail6: process.env.DNS_PUBLIC_MAIL_IPV6 || PLATFORM_CONFIG.serverIpv6
  };
}

export function getDefaultPlatformDnsRecords() {
  const zone = PLATFORM_CONFIG.primaryDomain;
  const { edge4, edge6, dns4, dns6, mail4, mail6 } = addressConfig();
  const ns1 = getSubdomain(PLATFORM_CONFIG.dns1Subdomain, zone);
  const ns2 = getSubdomain(PLATFORM_CONFIG.dns2Subdomain, zone);
  const mailHost = getSubdomain(PLATFORM_CONFIG.mtaSubdomain, zone);
  const records = [];
  const add = (systemKey, name, type, content, ttl = PLATFORM_CONFIG.dnsTtl, priority = null) => {
    if (!content) return;
    records.push({
      id: makeId(`${zone}:${systemKey}`),
      zone,
      name,
      type,
      content: String(content),
      ttl: Number(ttl) || 300,
      priority,
      systemKey
    });
  };
  const addAddress = (prefix, name, ipv4, ipv6) => {
    if (isIPv4(ipv4 || '')) add(`${prefix}:a`, name, 'A', ipv4);
    if (isIPv6(ipv6 || '')) add(`${prefix}:aaaa`, name, 'AAAA', ipv6);
  };

  addAddress('apex', '@', edge4, edge6);
  addAddress('dns1', PLATFORM_CONFIG.dns1Subdomain, dns4, dns6);
  addAddress('dns2', PLATFORM_CONFIG.dns2Subdomain, dns4, dns6);
  addAddress('mail', PLATFORM_CONFIG.mtaSubdomain, mail4, mail6);
  addAddress('server', 'server', edge4, edge6);
  addAddress('safe', PLATFORM_CONFIG.safeSubdomain, edge4, edge6);

  add('ns:primary', '@', 'NS', ns1, PLATFORM_CONFIG.dnsNsTtl);
  add('ns:secondary', '@', 'NS', ns2, PLATFORM_CONFIG.dnsNsTtl);
  add('mx:primary', '@', 'MX', mailHost, PLATFORM_CONFIG.dnsTtl, 10);

  const spfMechanisms = [
    'v=spf1',
    'mx',
    ...(isIPv4(mail4 || '') ? [`ip4:${mail4}`] : []),
    ...(isIPv6(mail6 || '') ? [`ip6:${mail6}`] : []),
    PLATFORM_CONFIG.dnsSpfPolicy
  ];
  add('txt:spf', '@', 'TXT', spfMechanisms.join(' '));
  add('txt:google-site-verification', '@', 'TXT', 'google-site-verification=gNviPOn475ByHIpDN8Ew3_Ln2071le7v3wML5As3ywk');
  add(
    'txt:dmarc',
    '_dmarc',
    'TXT',
    `v=DMARC1; p=${PLATFORM_CONFIG.dnsDmarcPolicy}; rua=mailto:${PLATFORM_CONFIG.securityEmail}; pct=100; sp=${PLATFORM_CONFIG.dnsDmarcPolicy}`
  );

  const dkimRecordPath = path.join(__dirname, '../data/email', `${PLATFORM_CONFIG.dkimSelector}.txt`);
  if (fs.existsSync(dkimRecordPath)) {
    const keyRecord = fs.readFileSync(dkimRecordPath, 'utf8');
    const content = [...keyRecord.matchAll(/"([^"]*)"/g)].map((match) => match[1]).join('');
    if (content) add('txt:dkim', `${PLATFORM_CONFIG.dkimSelector}._domainkey`, 'TXT', content);
  }

  const aliasLabels = new Set([
    PLATFORM_CONFIG.wwwSubdomain,
    'api',
    'pick',
    PLATFORM_CONFIG.authSubdomain,
    PLATFORM_CONFIG.tpanelSubdomain,
    PLATFORM_CONFIG.mailSubdomain,
    PLATFORM_CONFIG.driveSubdomain
  ]);
  for (const label of aliasLabels) {
    if ([
      PLATFORM_CONFIG.dns1Subdomain,
      PLATFORM_CONFIG.dns2Subdomain,
      PLATFORM_CONFIG.mtaSubdomain,
      PLATFORM_CONFIG.safeSubdomain
    ].includes(label)) continue;
    add(`cname:${label}`, label, 'CNAME', zone);
  }
  add('cname:wildcard', '*', 'CNAME', zone);

  return records;
}

export async function ensurePlatformDnsSchema(database) {
  await database.query(`
    CREATE TABLE IF NOT EXISTS system_platform_dns_records (
      id VARCHAR(64) PRIMARY KEY,
      zone VARCHAR(253) NOT NULL,
      name VARCHAR(253) NOT NULL,
      type VARCHAR(8) NOT NULL CHECK (type IN ('A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT')),
      content TEXT NOT NULL,
      ttl INTEGER NOT NULL DEFAULT 300 CHECK (ttl BETWEEN 60 AND 86400),
      priority INTEGER,
      system_key VARCHAR(255),
      is_system BOOLEAN NOT NULL DEFAULT FALSE,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      created_by VARCHAR(64),
      updated_by VARCHAR(64),
      created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
      CHECK ((type = 'MX' AND priority BETWEEN 0 AND 65535) OR (type <> 'MX' AND priority IS NULL))
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_platform_dns_system_key
      ON system_platform_dns_records(zone, system_key)
      WHERE system_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_platform_dns_zone_name
      ON system_platform_dns_records(zone, name, type, enabled);
  `);

  const defaults = getDefaultPlatformDnsRecords();
  const activeAddressKeys = new Set(
    defaults
      .filter((r) => r.type === 'A' || r.type === 'AAAA')
      .map((r) => `${r.zone}:${r.systemKey}`)
  );

  for (const record of defaults) {
    await database.query(
      `INSERT INTO system_platform_dns_records
         (id, zone, name, type, content, ttl, priority, system_key, is_system, enabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, TRUE)
       ON CONFLICT (zone, system_key) WHERE system_key IS NOT NULL
       DO UPDATE SET
         name = EXCLUDED.name,
         type = EXCLUDED.type,
         content = EXCLUDED.content,
         ttl = EXCLUDED.ttl,
         priority = EXCLUDED.priority,
         is_system = TRUE,
         enabled = TRUE,
         updated_at = CURRENT_TIMESTAMP`,
      [record.id, record.zone, record.name, record.type, record.content, record.ttl, record.priority, record.systemKey]
    );
  }

  // Prune stale system A/AAAA rows when the server switches between IPv6-only, IPv4-only, or dual-stack.
  await database.query(
    `DELETE FROM system_platform_dns_records
     WHERE zone = $1
       AND is_system = TRUE
       AND type IN ('A', 'AAAA')
       AND system_key IS NOT NULL
       AND NOT ((zone || ':' || system_key) = ANY($2::text[]))`,
    [PLATFORM_CONFIG.primaryDomain, [...activeAddressKeys]]
  ).catch(() => {});

  // Database-level protection: critical nameserver records (ns:primary, ns:secondary / dns1 & dns2)
  // can NEVER be deleted, disabled, or repointed even via raw SQL queries.
  await database.query(`
    CREATE OR REPLACE FUNCTION prevent_critical_platform_ns_mutation()
    RETURNS trigger AS $$
    BEGIN
      IF OLD.system_key IN ('ns:primary', 'ns:secondary') THEN
        IF TG_OP = 'DELETE' THEN
          RAISE EXCEPTION 'Protected nameserver record (%) cannot be deleted.', OLD.content;
        END IF;
        IF NEW.enabled IS DISTINCT FROM TRUE
          OR NEW.is_system IS DISTINCT FROM TRUE
          OR NEW.name IS DISTINCT FROM OLD.name
          OR NEW.type IS DISTINCT FROM OLD.type
          OR NEW.content IS DISTINCT FROM OLD.content THEN
          RAISE EXCEPTION 'Protected nameserver record (%) cannot be disabled or altered.', OLD.content;
        END IF;
      END IF;
      IF TG_OP = 'DELETE' THEN
        RETURN OLD;
      END IF;
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql;

    DROP TRIGGER IF EXISTS trg_protect_critical_platform_ns ON system_platform_dns_records;
    CREATE TRIGGER trg_protect_critical_platform_ns
      BEFORE UPDATE OR DELETE ON system_platform_dns_records
      FOR EACH ROW
      EXECUTE FUNCTION prevent_critical_platform_ns_mutation();
  `).catch((err) => {
    console.warn('[PlatformDNS] Could not attach NS immutability trigger:', err?.message || err);
  });
}

/**
 * Self-healing restore: ensures critical system/Google verification/email/NS DNS records
 * can never remain missing or disabled even if altered directly in the database.
 */
export async function restoreMissingCriticalPlatformDnsRecords(database) {
  let restoredCount = 0;
  const defaults = getDefaultPlatformDnsRecords();
  const activeAddressKeys = new Set(
    defaults
      .filter((r) => r.type === 'A' || r.type === 'AAAA')
      .map((r) => `${r.zone}:${r.systemKey}`)
  );
  for (const record of defaults) {
    const { rowCount } = await database.query(
      `INSERT INTO system_platform_dns_records
         (id, zone, name, type, content, ttl, priority, system_key, is_system, enabled)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, TRUE)
       ON CONFLICT (zone, system_key) WHERE system_key IS NOT NULL
       DO UPDATE SET
         name = EXCLUDED.name,
         type = EXCLUDED.type,
         content = EXCLUDED.content,
         ttl = EXCLUDED.ttl,
         priority = EXCLUDED.priority,
         is_system = TRUE,
         enabled = TRUE,
         updated_at = CURRENT_TIMESTAMP
       WHERE system_platform_dns_records.enabled = FALSE
          OR system_platform_dns_records.is_system = FALSE
          OR system_platform_dns_records.name IS DISTINCT FROM EXCLUDED.name
          OR system_platform_dns_records.type IS DISTINCT FROM EXCLUDED.type
          OR system_platform_dns_records.content IS DISTINCT FROM EXCLUDED.content
          OR system_platform_dns_records.ttl IS DISTINCT FROM EXCLUDED.ttl
          OR system_platform_dns_records.priority IS DISTINCT FROM EXCLUDED.priority`,
      [record.id, record.zone, record.name, record.type, record.content, record.ttl, record.priority, record.systemKey]
    );
    if (rowCount > 0) restoredCount += rowCount;
  }
  const delRes = await database.query(
    `DELETE FROM system_platform_dns_records
     WHERE zone = $1
       AND is_system = TRUE
       AND type IN ('A', 'AAAA')
       AND system_key IS NOT NULL
       AND NOT ((zone || ':' || system_key) = ANY($2::text[]))`,
    [PLATFORM_CONFIG.primaryDomain, [...activeAddressKeys]]
  ).catch(() => ({ rowCount: 0 }));
  if (delRes?.rowCount > 0) restoredCount += delRes.rowCount;
  return { restoredCount };
}
