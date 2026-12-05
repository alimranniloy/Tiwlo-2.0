/**
 * Tiwlo SafeGuard — DoH (RFC 8484 + JSON), Apple MobileConfig & Portal Middleware
 *
 * Serves:
 * - RFC 8484 Wireformat DoH on GET/POST /dns-query and /dns-query/:clientKey
 * - JSON DoH on Accept: application/dns-json and GET /resolve?name=...&type=...
 * - Apple Encrypted DNS profile on /profile.mobileconfig (safeHost) and /api/safeguard/profile.mobileconfig
 * - CSP-safe static SafeGuard status portal on GET / when Host matches safeHost
 */

import crypto from 'node:crypto';
import { isIP } from 'node:net';
import dnsPacket from 'dns-packet';
import dnsTypes from 'dns-packet/types.js';
import dnsRcodes from 'dns-packet/rcodes.js';
import { PLATFORM_CONFIG } from '../config/platformConfig.js';

const MAX_DNS_WIRE_BYTES = 8192;
const MIN_DNS_HEADER_BYTES = 12;
const CLIENT_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+={0,2}$/;
const HOSTNAME_RE = /^(?=.{1,253}\.?$)(?:[a-z0-9_*](?:[a-z0-9_*-]{0,61}[a-z0-9_*])?)(?:\.(?:[a-z0-9_*](?:[a-z0-9_*-]{0,61}[a-z0-9_*])?))*\.?$/i;

let cachedDefaultEngine = null;
let defaultEnginePromise = null;

async function resolveDefaultEngine() {
  if (cachedDefaultEngine) return cachedDefaultEngine;
  if (!defaultEnginePromise) {
    defaultEnginePromise = import('./safeGuardEngine.js')
      .then((mod) => {
        cachedDefaultEngine = mod.safeGuardEngine || mod.default || null;
        return cachedDefaultEngine;
      })
      .catch(() => null)
      .finally(() => {
        defaultEnginePromise = null;
      });
  }
  return defaultEnginePromise;
}

export function cleanHost(value) {
  let raw = String(value || '').split(',')[0].trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const endBracket = raw.indexOf(']');
    raw = endBracket >= 0 ? raw.slice(1, endBracket) : raw;
  } else {
    const colonCount = (raw.match(/:/g) || []).length;
    if (colonCount === 1) {
      raw = raw.replace(/:\d+$/, '');
    }
  }
  return raw.replace(/\.$/, '');
}

export function getDefaultSafeHost() {
  return cleanHost(process.env.SAFEGUARD_HOST) || `safe.${PLATFORM_CONFIG.primaryDomain}`;
}

export function extractRequestHost(req) {
  const forwardedHost = req?.headers?.['x-forwarded-host'];
  const hostHeader = req?.headers?.host;
  return cleanHost(forwardedHost || hostHeader || req?.hostname || '');
}

export function normalizeIpToken(rawValue) {
  if (!rawValue || typeof rawValue !== 'string') return '';
  let candidate = rawValue.split(',')[0].trim();
  if (!candidate) return '';
  if (candidate.startsWith('::ffff:')) {
    candidate = candidate.slice(7);
  }
  if (candidate.startsWith('[') && candidate.includes(']')) {
    candidate = candidate.slice(1, candidate.indexOf(']'));
  } else if (/^\d+\.\d+\.\d+\.\d+:\d+$/.test(candidate)) {
    candidate = candidate.replace(/:\d+$/, '');
  }
  if (candidate === '::1') return '127.0.0.1';
  return isIP(candidate) ? candidate : '';
}

export function extractClientIp(req) {
  const headers = req?.headers || {};
  const candidates = [
    headers['cf-connecting-ip'],
    headers['x-forwarded-for'],
    req?.ip,
    req?.socket?.remoteAddress
  ];
  for (const item of candidates) {
    const normalized = normalizeIpToken(typeof item === 'string' ? item : '');
    if (normalized) return normalized;
  }
  return '127.0.0.1';
}

function escapeHtml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeXml(value) {
  return String(value || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function deterministicUuid(seed) {
  const hex = crypto.createHash('sha256').update(String(seed)).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32)
  ].join('-').toUpperCase();
}

export function buildAppleMobileConfigXml({
  safeHost = getDefaultSafeHost(),
  clientKey = null,
  protocol = 'doh'
} = {}) {
  const host = cleanHost(safeHost) || getDefaultSafeHost();
  const cleanKey = clientKey && CLIENT_KEY_RE.test(clientKey) ? clientKey : null;
  const useDot = String(protocol || '').toLowerCase() === 'dot';
  const dohUrl = cleanKey
    ? `https://${host}/dns-query/${encodeURIComponent(cleanKey)}`
    : `https://${host}/dns-query`;

  const rootUuid = deterministicUuid(`tiwlo-safeguard-profile:${host}:${cleanKey || 'default'}:${useDot ? 'dot' : 'doh'}`);
  const payloadUuid = deterministicUuid(`tiwlo-safeguard-dns:${host}:${cleanKey || 'default'}:${useDot ? 'dot' : 'doh'}`);
  const displaySuffix = cleanKey ? ` (${cleanKey})` : '';

  const dnsSettingsXml = useDot
    ? `        <dict>
          <key>DNSProtocol</key>
          <string>TLS</string>
          <key>ServerName</key>
          <string>${escapeXml(host)}</string>
        </dict>`
    : `        <dict>
          <key>DNSProtocol</key>
          <string>HTTPS</string>
          <key>ServerURL</key>
          <string>${escapeXml(dohUrl)}</string>
        </dict>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>DNSSettings</key>
${dnsSettingsXml}
      <key>OnDemandRules</key>
      <array>
        <dict>
          <key>Action</key>
          <string>Connect</string>
        </dict>
      </array>
      <key>PayloadDescription</key>
      <string>Routes system DNS queries through Tiwlo SafeGuard Encrypted DNS.</string>
      <key>PayloadDisplayName</key>
      <string>${escapeXml(`Tiwlo SafeGuard Encrypted DNS${displaySuffix}`)}</string>
      <key>PayloadIdentifier</key>
      <string>${escapeXml(`com.tiwlo.safeguard.dns.${cleanKey || 'default'}`)}</string>
      <key>PayloadType</key>
      <string>com.apple.dnsSettings.managed</string>
      <key>PayloadUUID</key>
      <string>${payloadUuid}</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDescription</key>
  <string>Configures encrypted DNS protection powered by Tiwlo SafeGuard.</string>
  <key>PayloadDisplayName</key>
  <string>${escapeXml(`Tiwlo SafeGuard DNS${displaySuffix}`)}</string>
  <key>PayloadIdentifier</key>
  <string>${escapeXml(`com.tiwlo.safeguard.profile.${cleanKey || 'default'}`)}</string>
  <key>PayloadOrganization</key>
  <string>Tiwlo</string>
  <key>PayloadRemovalDisallowed</key>
  <false/>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>${rootUuid}</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>
`;
}

export function renderSafeGuardPortalHtml(safeHost = getDefaultSafeHost()) {
  const host = escapeHtml(cleanHost(safeHost) || getDefaultSafeHost());
  const dohUrl = `https://${host}/dns-query`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="robots" content="noindex,nofollow">
  <title>Tiwlo SafeGuard — Encrypted DNS</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background: #070b14;
      color: #f8fafc;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .page {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: radial-gradient(circle at top right, rgba(30, 215, 96, 0.14), transparent 45%),
                  radial-gradient(circle at bottom left, rgba(56, 189, 248, 0.12), transparent 45%),
                  #070b14;
    }
    .card {
      width: 100%;
      max-width: 600px;
      background: rgba(15, 23, 42, 0.92);
      border: 1px solid rgba(148, 163, 184, 0.18);
      border-radius: 20px;
      padding: 32px;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .status {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 6px 14px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.03em;
      text-transform: uppercase;
      color: #4ade80;
      background: rgba(34, 197, 94, 0.14);
      border: 1px solid rgba(74, 222, 128, 0.3);
      margin-bottom: 18px;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #22c55e;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 28px;
      line-height: 1.2;
      font-weight: 800;
      letter-spacing: -0.02em;
    }
    .subtitle {
      margin: 0 0 24px;
      font-size: 14px;
      line-height: 1.6;
      color: #94a3b8;
    }
    .endpoints {
      display: grid;
      gap: 12px;
      margin-bottom: 24px;
    }
    .endpoint {
      background: rgba(2, 6, 23, 0.72);
      border: 1px solid rgba(148, 163, 184, 0.16);
      border-radius: 12px;
      padding: 14px 16px;
    }
    .label {
      display: block;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #64748b;
      margin-bottom: 6px;
    }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 13.5px;
      color: #e2e8f0;
      word-break: break-all;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      align-items: center;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 11px 20px;
      border-radius: 10px;
      background: #1ed760;
      color: #052e16;
      font-size: 14px;
      font-weight: 700;
      text-decoration: none;
    }
    .btn-secondary {
      background: rgba(148, 163, 184, 0.14);
      color: #e2e8f0;
      border: 1px solid rgba(148, 163, 184, 0.22);
    }
    .foot {
      margin-top: 24px;
      padding-top: 16px;
      border-top: 1px solid rgba(148, 163, 184, 0.14);
      font-size: 12px;
      color: #64748b;
    }
  </style>
</head>
<body>
  <main class="page">
    <section class="card">
      <div class="status"><span class="dot"></span>Tiwlo SafeGuard Active</div>
      <h1>Encrypted DNS Defense Endpoint</h1>
      <p class="subtitle">Zero-log threat filtering, anti-tracking, and encrypted DNS transport over HTTPS (DoH) and TLS (DoT).</p>
      <div class="endpoints">
        <div class="endpoint">
          <span class="label">DNS-over-HTTPS (DoH · RFC 8484)</span>
          <code>DoH: ${dohUrl}</code>
        </div>
        <div class="endpoint">
          <span class="label">DNS-over-TLS (DoT · Port 853)</span>
          <code>DoT: ${host}</code>
        </div>
      </div>
      <div class="actions">
        <a class="btn" href="/profile.mobileconfig">Download Apple profile.mobileconfig</a>
        <a class="btn btn-secondary" href="/profile.mobileconfig?protocol=dot">Apple DoT Profile</a>
      </div>
      <p class="foot">Configure Android Private DNS with <code>${host}</code> or point your browser DoH provider to <code>${dohUrl}</code>.</p>
    </section>
  </main>
</body>
</html>`;
}

async function readRawBodyBuffer(req, maxBytes = MAX_DNS_WIRE_BYTES) {
  if (Buffer.isBuffer(req.body)) {
    if (req.body.length === 0) {
      throw Object.assign(new Error('Empty DNS message body'), { statusCode: 400 });
    }
    if (req.body.length > maxBytes) {
      throw Object.assign(new Error('DNS message exceeds maximum allowed size'), { statusCode: 413 });
    }
    return req.body;
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > maxBytes) {
        req.pause?.();
        fail(Object.assign(new Error('DNS message exceeds 8192 byte limit'), { statusCode: 413 }));
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (totalBytes === 0) {
        reject(Object.assign(new Error('Empty DNS message body'), { statusCode: 400 }));
        return;
      }
      resolve(Buffer.concat(chunks, totalBytes));
    });

    req.on('error', (err) => {
      fail(Object.assign(new Error(err?.message || 'Failed to read DNS body'), { statusCode: 400 }));
    });
  });
}

function normalizeJsonQtype(rawType) {
  if (rawType === undefined || rawType === null || rawType === '') return 'A';
  const trimmed = String(rawType).trim();
  if (/^\d+$/.test(trimmed)) {
    const code = Number.parseInt(trimmed, 10);
    const resolved = dnsTypes.toString(code);
    if (!resolved || resolved.startsWith('UNKNOWN_')) {
      throw Object.assign(new Error('Unsupported DNS record type'), { statusCode: 400 });
    }
    return resolved;
  }
  const upper = trimmed.toUpperCase();
  const numeric = dnsTypes.toType(upper);
  if (!numeric && upper !== 'HTTPS' && upper !== 'SVCB') {
    throw Object.assign(new Error('Unsupported DNS record type'), { statusCode: 400 });
  }
  return upper;
}

function formatAnswerDataForJson(answer) {
  const data = answer?.data;
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) {
    return data.map((part) => (Buffer.isBuffer(part) ? part.toString('utf8') : String(part))).join('');
  }
  if (Buffer.isBuffer(data)) {
    return data.toString('hex');
  }
  if (data && typeof data === 'object') {
    if (data.exchange !== undefined && data.preference !== undefined) {
      return `${data.preference} ${data.exchange}`;
    }
    if (data.target !== undefined && data.port !== undefined) {
      return `${data.priority ?? 0} ${data.weight ?? 0} ${data.port} ${data.target}`;
    }
    if (data.mname !== undefined) {
      return `${data.mname} ${data.rname || ''} ${data.serial || 0} ${data.refresh || 0} ${data.retry || 0} ${data.expire || 0} ${data.minimum || 0}`;
    }
    if (data.value !== undefined) {
      return String(data.value);
    }
    return JSON.stringify(data);
  }
  return '';
}

function packetToDohJson(responseBuffer, meta = null) {
  const decoded = dnsPacket.decode(responseBuffer);
  const status = typeof decoded.rcode === 'number'
    ? decoded.rcode
    : dnsRcodes.toRcode(String(decoded.rcode || 'NOERROR'));

  const payload = {
    Status: status,
    TC: Boolean(decoded.flag_tc),
    RD: Boolean(decoded.flag_rd),
    RA: Boolean(decoded.flag_ra),
    AD: Boolean(decoded.flag_ad),
    CD: Boolean(decoded.flag_cd),
    Question: (decoded.questions || []).map((q) => ({
      name: q.name,
      type: dnsTypes.toType(String(q.type || 'A').toUpperCase())
    })),
    Answer: (decoded.answers || []).map((a) => ({
      name: a.name,
      type: dnsTypes.toType(String(a.type || 'A').toUpperCase()),
      TTL: Number.isFinite(Number(a.ttl)) ? Number(a.ttl) : 60,
      data: formatAnswerDataForJson(a)
    }))
  };

  if (meta?.reason) {
    payload.Comment = String(meta.reason);
  }
  return payload;
}

function extractResolvedPacket(result) {
  if (Buffer.isBuffer(result)) {
    return { packet: result, meta: null };
  }
  if (result && typeof result === 'object') {
    const packet = result.packet || result.buffer || result.responseBuffer || result.wire;
    if (Buffer.isBuffer(packet)) {
      return { packet, meta: result };
    }
  }
  return { packet: null, meta: null };
}

function matchDohPath(pathname) {
  const cleanPath = String(pathname || '').replace(/\/+$/, '') || '/';
  const directMatch = cleanPath.match(/^\/dns-query(?:\/([^/]+))?$/);
  if (directMatch) {
    return { matched: true, kind: 'wire', rawClientKey: directMatch[1] || null };
  }
  const apiMatch = cleanPath.match(/^\/api\/safeguard\/dns-query(?:\/([^/]+))?$/);
  if (apiMatch) {
    return { matched: true, kind: 'wire', rawClientKey: apiMatch[1] || null };
  }
  if (cleanPath === '/resolve' || cleanPath === '/api/safeguard/resolve') {
    return { matched: true, kind: 'json', rawClientKey: null };
  }
  return { matched: false, kind: null, rawClientKey: null };
}

export function createSafeGuardDohMiddleware({ engine = null, safeHost = null } = {}) {
  const configuredSafeHost = cleanHost(safeHost) || getDefaultSafeHost();

  return async function safeGuardDohMiddleware(req, res, next) {
    try {
      const requestPath = String(req.path || req.url?.split('?')[0] || '/');
      const host = extractRequestHost(req);
      const isSafeHost = Boolean(host && host === configuredSafeHost);

      // 1. SafeGuard Portal HTML strictly on safeHost GET /
      if ((req.method === 'GET' || req.method === 'HEAD') && requestPath === '/') {
        if (!isSafeHost) return next();
        res.vary('Host');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.status(200).type('html');
        if (req.method === 'HEAD') return res.end();
        return res.send(renderSafeGuardPortalHtml(configuredSafeHost));
      }

      // 2. Apple .mobileconfig endpoint on safeHost OR /api/safeguard/profile.mobileconfig
      if (
        (req.method === 'GET' || req.method === 'HEAD') &&
        ((requestPath === '/profile.mobileconfig' && isSafeHost) ||
          requestPath === '/api/safeguard/profile.mobileconfig')
      ) {
        const rawKey = req.query?.clientKey ? String(req.query.clientKey).trim() : null;
        if (rawKey && !CLIENT_KEY_RE.test(rawKey)) {
          return res.status(400).json({ error: 'Invalid clientKey format.' });
        }
        const protocol = req.query?.protocol || req.query?.mode || 'doh';
        const xml = buildAppleMobileConfigXml({
          safeHost: configuredSafeHost,
          clientKey: rawKey,
          protocol
        });
        res.vary('Host');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="tiwlo-safeguard.mobileconfig"');
        res.status(200);
        if (req.method === 'HEAD') return res.end();
        return res.send(xml);
      }

      // 3. DoH endpoints (/dns-query, /dns-query/:clientKey, /resolve)
      const dohMatch = matchDohPath(requestPath);
      if (!dohMatch.matched) {
        return next();
      }

      // On /resolve, only handle when safeHost, /api/safeguard/resolve, or explicit JSON DoH
      if (dohMatch.kind === 'json' && requestPath === '/resolve') {
        const accept = String(req.headers?.accept || '').toLowerCase();
        if (!isSafeHost && !accept.includes('application/dns-json') && !req.query?.name) {
          return next();
        }
      }

      const clientKeyCandidate = dohMatch.rawClientKey || (req.query?.clientKey ? String(req.query.clientKey).trim() : null);
      if (clientKeyCandidate && !CLIENT_KEY_RE.test(clientKeyCandidate)) {
        return res.status(400).json({ error: 'Invalid clientKey parameter.' });
      }
      const clientKey = clientKeyCandidate || null;
      const clientIp = extractClientIp(req);

      const activeEngine = engine || (await resolveDefaultEngine());
      if (!activeEngine || typeof activeEngine.resolveDnsPacket !== 'function') {
        return res.status(503).json({ error: 'SafeGuard DNS engine is currently unavailable.' });
      }

      if (req.method === 'POST' && dohMatch.kind === 'wire') {
        const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
        if (!contentType.includes('application/dns-message')) {
          return res.status(415).json({ error: 'Unsupported Media Type: expected application/dns-message.' });
        }

        const queryBuf = await readRawBodyBuffer(req, MAX_DNS_WIRE_BYTES);
        if (queryBuf.length < MIN_DNS_HEADER_BYTES) {
          return res.status(400).json({ error: 'Malformed DNS packet: header shorter than 12 bytes.' });
        }
        try {
          dnsPacket.decode(queryBuf);
        } catch {
          return res.status(400).json({ error: 'Malformed DNS wireformat payload.' });
        }

        const resolved = await activeEngine.resolveDnsPacket(queryBuf, {
          clientIp,
          protocol: 'DoH',
          clientKey
        });
        const { packet, meta } = extractResolvedPacket(resolved);
        if (!packet) {
          return res.status(502).json({ error: 'Invalid DNS engine response.' });
        }

        const accept = String(req.headers?.accept || '').toLowerCase();
        res.setHeader('Cache-Control', 'max-age=60');
        if (accept.includes('application/dns-json') && !accept.includes('application/dns-message')) {
          res.setHeader('Content-Type', 'application/dns-json; charset=utf-8');
          return res.status(200).json(packetToDohJson(packet, meta));
        }
        res.setHeader('Content-Type', 'application/dns-message');
        return res.status(200).send(packet);
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        const accept = String(req.headers?.accept || '').toLowerCase();
        const dnsParam = typeof req.query?.dns === 'string' ? req.query.dns.trim() : '';

        if (dnsParam && dohMatch.kind === 'wire') {
          if (dnsParam.length > 12000 || !BASE64URL_RE.test(dnsParam)) {
            return res.status(400).json({ error: 'Invalid base64url dns parameter.' });
          }
          const queryBuf = Buffer.from(dnsParam, 'base64url');
          if (queryBuf.length < MIN_DNS_HEADER_BYTES || queryBuf.length > MAX_DNS_WIRE_BYTES) {
            return res.status(400).json({ error: 'Invalid DNS packet size.' });
          }
          try {
            dnsPacket.decode(queryBuf);
          } catch {
            return res.status(400).json({ error: 'Malformed DNS wireformat payload.' });
          }

          const resolved = await activeEngine.resolveDnsPacket(queryBuf, {
            clientIp,
            protocol: 'DoH',
            clientKey
          });
          const { packet, meta } = extractResolvedPacket(resolved);
          if (!packet) {
            return res.status(502).json({ error: 'Invalid DNS engine response.' });
          }

          res.setHeader('Cache-Control', 'max-age=60');
          if (accept.includes('application/dns-json') && !accept.includes('application/dns-message')) {
            res.setHeader('Content-Type', 'application/dns-json; charset=utf-8');
            if (req.method === 'HEAD') return res.status(200).end();
            return res.status(200).json(packetToDohJson(packet, meta));
          }
          res.setHeader('Content-Type', 'application/dns-message');
          if (req.method === 'HEAD') return res.status(200).end();
          return res.status(200).send(packet);
        }

        // JSON DoH (?name=...&type=...) via /resolve or /dns-query with Accept: application/dns-json
        const qname = typeof req.query?.name === 'string' ? req.query.name.trim().replace(/\.$/, '').toLowerCase() : '';
        if (qname && (dohMatch.kind === 'json' || accept.includes('application/dns-json') || !dnsParam)) {
          if (qname.length > 253 || !HOSTNAME_RE.test(qname)) {
            return res.status(400).json({ error: 'Invalid DNS query name.' });
          }
          const qtype = normalizeJsonQtype(req.query?.type);
          const queryBuf = dnsPacket.encode({
            type: 'query',
            id: 0,
            flags: dnsPacket.RECURSION_DESIRED,
            questions: [{ type: qtype, name: qname }]
          });

          const resolved = await activeEngine.resolveDnsPacket(queryBuf, {
            clientIp,
            protocol: 'DoH',
            clientKey
          });
          const { packet, meta } = extractResolvedPacket(resolved);
          if (!packet) {
            return res.status(502).json({ error: 'Invalid DNS engine response.' });
          }

          res.setHeader('Cache-Control', 'max-age=60');
          res.setHeader('Content-Type', 'application/dns-json; charset=utf-8');
          if (req.method === 'HEAD') return res.status(200).end();
          return res.status(200).json(packetToDohJson(packet, meta));
        }

        return res.status(400).json({ error: 'Missing required dns or name parameter.' });
      }

      res.setHeader('Allow', 'GET, HEAD, POST');
      return res.status(405).json({ error: 'Method Not Allowed' });
    } catch (error) {
      const status = Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 500
        ? error.statusCode
        : 500;
      return res.status(status).json({
        error: status >= 500 ? 'SafeGuard DoH processing failed.' : error.message
      });
    }
  };
}

export default createSafeGuardDohMiddleware;
