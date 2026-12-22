import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { acceptWebSocketUpgrade } from './rfc6455.mjs';

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number.parseInt(process.env.TIWLO_AGENT_PORT || '9443', 10) || 9443;
const SSH_GATEWAY_HOST = String(process.env.TIWLO_SSH_GATEWAY_HOST || '127.0.0.1').trim() || '127.0.0.1';
const SSH_GATEWAY_PORT = Number.parseInt(process.env.TIWLO_SSH_GATEWAY_PORT || '2222', 10) || 2222;
const SHARED_SECRET = String(
  process.env.TIWLO_INTERNAL_IDENTITY_SECRET || process.env.TIWLO_AGENT_TOKEN || ''
).trim();
const VPS_IMAGE = String(process.env.TIWLO_VPS_IMAGE || 'tiwlo-ubuntu-vps:24.04').trim();
const VPS_NETWORK = String(process.env.TIWLO_VPS_NETWORK || 'tiwlo-vps-net').trim();
const TENANTS_ROOT = path.resolve(process.env.TIWLO_TENANTS_ROOT || '/srv/tiwlo-tenants');
const REGISTRY_PATH = path.resolve(
  process.env.TIWLO_VPS_REGISTRY_PATH || '/var/lib/tiwlo-node/vps-registry.json'
);
const FIREWALL_STATE_PATH = path.resolve(
  process.env.TIWLO_VPS_FIREWALL_PATH || '/var/lib/tiwlo-node/vps-firewall.json'
);
const PTY_HELPER_PATH = String(
  process.env.TIWLO_PTY_HELPER_PATH || path.join(__dirname, 'pty-exec.py')
);

const RESERVED_HOST_TCP_PORTS = new Set([22, 25, 53, 80, 443, 465, 587, 853, 2222, 3478, 5000, 5001, 5349, 5432, 6379, 7100, 9443]);
const RESERVED_HOST_UDP_PORTS = new Set([53, 68, 323, 443, 3478]);
const RESERVED_HOST_UDP_RANGES = Object.freeze([[50000, 50100]]);
const VPS_BRIDGE_IFACE = String(process.env.TIWLO_VPS_BRIDGE || 'br-tiwlovps').trim() || 'br-tiwlovps';
const TURN_SIGNAL_PORTS = new Set([3478, 5349]);
const WEBRTC_MEDIA_RELAY_RANGE = Object.freeze({ start: 50000, end: 50100 });

const SAFE_DROPLET_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;
const SAFE_TENANT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,47}$/;
const SAFE_GATEWAY_USER_RE = /^twvps_[a-z0-9_-]{2,26}$/;
const SAFE_LINUX_USER_RE = /^[a-z_][a-z0-9_-]{0,31}$/;
const SAFE_HOSTNAME_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function sanitizeDropletId(raw) {
  const val = String(raw || '').trim();
  if (!SAFE_DROPLET_ID_RE.test(val)) {
    throw new Error('Invalid dropletId');
  }
  return val;
}

export function sanitizeTenantSlug(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (!SAFE_TENANT_SLUG_RE.test(val)) {
    throw new Error('Invalid tenantSlug');
  }
  return val;
}

export function sanitizeGatewayUser(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (!SAFE_GATEWAY_USER_RE.test(val)) {
    throw new Error('Invalid sshGatewayUser (must match twvps_*)');
  }
  return val;
}

export function sanitizeAccessUsername(raw) {
  const val = String(raw || 'root').trim().toLowerCase() || 'root';
  if (!SAFE_LINUX_USER_RE.test(val)) {
    throw new Error('Invalid accessUsername');
  }
  return val;
}

export function sanitizeContainerHostname(raw, fallback = 'tiwlo-vps') {
  const clean = String(raw || '').trim().toLowerCase().slice(0, 63);
  if (SAFE_HOSTNAME_RE.test(clean)) return clean;
  return fallback;
}

export function buildContainerName(dropletId) {
  return `tiwlo-vps-${sanitizeDropletId(dropletId)}`;
}

/**
 * Constant-time scrypt password verification matching server/db/cloud.js hashServerPassword format.
 */
export function verifyScryptPassword(plainPassword, storedHash) {
  if (typeof plainPassword !== 'string' || !plainPassword || typeof storedHash !== 'string') {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, derivedHex] = parts;
  if (!salt || !derivedHex || derivedHex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(derivedHex)) {
    return false;
  }
  try {
    const expectedBuf = Buffer.from(derivedHex, 'hex');
    const actualBuf = crypto.scryptSync(plainPassword, salt, expectedBuf.length);
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function buildDockerRunArgs(spec) {
  const dropletId = sanitizeDropletId(spec.dropletId);
  const tenantSlug = sanitizeTenantSlug(spec.tenantSlug);
  const containerName = buildContainerName(dropletId);
  const accessUsername = sanitizeAccessUsername(spec.accessUsername);
  const hostname = sanitizeContainerHostname(spec.hostname, tenantSlug.slice(0, 32));
  const ramMb = Math.min(262144, Math.max(128, Number.parseInt(spec.ramMb, 10) || 1024));
  const cpuLimit = Math.min(64, Math.max(0.25, Number(spec.cpuLimit) || 1));
  const tenantDir = path.join(TENANTS_ROOT, tenantSlug);

  return [
    'run',
    '-d',
    '--name',
    containerName,
    '--hostname',
    hostname,
    '--restart',
    'unless-stopped',
    '--network',
    VPS_NETWORK,
    '--dns',
    '1.1.1.1',
    '--dns',
    '8.8.8.8',
    '--pids-limit=256',
    '--memory',
    `${ramMb}m`,
    '--memory-swap',
    `${ramMb}m`,
    '--cpus',
    String(cpuLimit),
    '--cap-drop=SYS_ADMIN',
    '--cap-drop=SYS_MODULE',
    '--cap-drop=SYS_PTRACE',
    '--cap-drop=SYS_RAWIO',
    '--cap-drop=NET_RAW',
    '--cap-drop=MKNOD',
    '--security-opt=no-new-privileges:true',
    '-e',
    `TIWLO_VPS_USER=${accessUsername}`,
    '-e',
    `TIWLO_VPS_HOSTNAME=${hostname}`,
    '-e',
    `TIWLO_VPS_INTERNAL_IP=${String(spec.internalIp || '10.20.0.10').replace(/[^0-9a-fA-F.:]/g, '')}`,
    '-v',
    `${path.join(tenantDir, 'root')}:/root:rw`,
    '-v',
    `${path.join(tenantDir, 'home')}:/home:rw`,
    '-v',
    `${path.join(tenantDir, 'srv')}:/srv:rw`,
    '-v',
    `${path.join(tenantDir, 'www')}:/var/www:rw`,
    '--label',
    'tiwlo.managed=vps',
    '--label',
    `tiwlo.droplet_id=${dropletId}`,
    '--label',
    `tiwlo.gateway_user=${sanitizeGatewayUser(spec.sshGatewayUser)}`,
    VPS_IMAGE
  ];
}

let registryLockChain = Promise.resolve();
function withRegistryLock(taskFn) {
  const next = registryLockChain.then(taskFn, taskFn);
  registryLockChain = next.catch(() => {});
  return next;
}

function loadRegistry() {
  try {
    const raw = fs.readFileSync(REGISTRY_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.droplets && typeof parsed.droplets === 'object') {
      return parsed;
    }
  } catch {}
  return { version: 1, droplets: {} };
}

function saveRegistry(reg) {
  fs.mkdirSync(path.dirname(REGISTRY_PATH), { recursive: true, mode: 0o700 });
  const tmpPath = `${REGISTRY_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(reg, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, REGISTRY_PATH);
}

function findDropletEntryByGatewayUser(reg, gatewayUser) {
  const cleanUser = sanitizeGatewayUser(gatewayUser);
  for (const entry of Object.values(reg.droplets || {})) {
    if (entry?.sshGatewayUser === cleanUser) {
      return entry;
    }
  }
  return null;
}

async function execCmd(bin, args, timeout = 30000) {
  return execFileAsync(bin, args, { timeout, maxBuffer: 1024 * 1024 });
}

async function ensureHostGatewayUser(gatewayUser, accessUsername) {
  const cleanGwUser = sanitizeGatewayUser(gatewayUser);
  await execCmd('groupadd', ['-f', 'tiwlo-vps-users']).catch(() => {});

  let userExists = false;
  try {
    await execCmd('id', ['-u', cleanGwUser]);
    userExists = true;
  } catch {
    userExists = false;
  }

  const loginShell = '/usr/local/bin/tiwlo-vps-login-shell';
  const shellToUse = fs.existsSync(loginShell) ? loginShell : '/bin/sh';

  if (!userExists) {
    await execCmd('useradd', [
      '--no-create-home',
      '--home-dir',
      '/nonexistent',
      '--shell',
      shellToUse,
      '--groups',
      'tiwlo-vps-users',
      '--comment',
      `Tiwlo VPS mux (${sanitizeAccessUsername(accessUsername)})`,
      cleanGwUser
    ]);
  } else {
    await execCmd('usermod', ['-a', '-G', 'tiwlo-vps-users', '-s', shellToUse, cleanGwUser]).catch(() => {});
  }
}

async function removeHostGatewayUser(gatewayUser) {
  const cleanGwUser = sanitizeGatewayUser(gatewayUser);
  await execCmd('pkill', ['-KILL', '-u', cleanGwUser]).catch(() => {});
  await execCmd('userdel', [cleanGwUser]).catch(() => {});
}

async function inspectImageId(imageName) {
  try {
    const { stdout } = await execCmd('docker', ['image', 'inspect', '--format', '{{.Id}}', imageName]);
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function inspectContainer(containerName) {
  try {
    const { stdout } = await execCmd('docker', ['inspect', containerName]);
    const list = JSON.parse(stdout);
    return Array.isArray(list) && list[0] ? list[0] : null;
  } catch {
    return null;
  }
}

async function ensureTenantDirs(tenantSlug) {
  const tenantDir = path.join(TENANTS_ROOT, sanitizeTenantSlug(tenantSlug));
  for (const sub of ['root', 'home', 'srv', 'www']) {
    fs.mkdirSync(path.join(tenantDir, sub), { recursive: true, mode: 0o755 });
  }
  return tenantDir;
}

async function waitForContainerUserReady(containerName, accessUsername, timeoutMs = 4000) {
  const cleanUser = sanitizeAccessUsername(accessUsername);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await execCmd('docker', ['exec', containerName, 'id', '-u', cleanUser], 3000);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 150));
    }
  }
  return false;
}

async function provisionDropletContainer(payload) {
  const dropletId = sanitizeDropletId(payload.dropletId);
  const tenantSlug = sanitizeTenantSlug(payload.tenantSlug);
  const sshGatewayUser = sanitizeGatewayUser(payload.sshGatewayUser);
  const accessUsername = sanitizeAccessUsername(payload.accessUsername);
  const hostname = sanitizeContainerHostname(payload.hostname || tenantSlug, tenantSlug);
  const status = String(payload.status || 'active').trim().toLowerCase();
  const ramMb = Math.min(262144, Math.max(128, Number.parseInt(payload.ramMb, 10) || 1024));
  const cpuLimit = Math.min(64, Math.max(0.25, Number(payload.cpuLimit) || 1));
  const storageGb = Math.max(1, Number.parseInt(payload.storageGb, 10) || 10);
  const internalIp = String(payload.internalIp || '10.20.0.10').trim();
  const accessPasswordHash = typeof payload.accessPasswordHash === 'string' ? payload.accessPasswordHash : null;

  await ensureTenantDirs(tenantSlug);
  await ensureHostGatewayUser(sshGatewayUser, accessUsername);

  await withRegistryLock(() => {
    const reg = loadRegistry();
    const existingEntry = reg.droplets[dropletId] || {};
    const entry = {
      dropletId,
      tenantSlug,
      hostname,
      sshGatewayUser,
      accessUsername,
      accessPasswordHash: accessPasswordHash || existingEntry.accessPasswordHash || null,
      status,
      containerName: buildContainerName(dropletId),
      ramMb,
      cpuLimit,
      storageGb,
      internalIp,
      updatedAt: new Date().toISOString()
    };
    reg.droplets[dropletId] = entry;
    saveRegistry(reg);
  });

  const entry = loadRegistry().droplets[dropletId];

  const containerName = entry.containerName;
  let inspected = await inspectContainer(containerName);
  const currentImageId = await inspectImageId(VPS_IMAGE);
  const imageMismatch =
    inspected &&
    (inspected.Config?.Image !== VPS_IMAGE || (currentImageId && inspected.Image !== currentImageId));

  if (!inspected || imageMismatch) {
    if (inspected) {
      await execCmd('docker', ['rm', '-f', containerName], 20000).catch(() => {});
    }
    const args = buildDockerRunArgs(entry);
    await execCmd('docker', args, 45000);
    inspected = await inspectContainer(containerName);
  }

  const currentlyRunning = Boolean(inspected?.State?.Running);
  if (status === 'active' && !currentlyRunning) {
    await execCmd('docker', ['start', containerName], 20000);
    inspected = await inspectContainer(containerName);
  } else if (status !== 'active' && currentlyRunning) {
    await execCmd('docker', ['stop', '-t', '3', containerName], 20000);
    await execCmd('pkill', ['-KILL', '-u', sshGatewayUser]).catch(() => {});
    inspected = await inspectContainer(containerName);
  }

  if (status === 'active') {
    await waitForContainerUserReady(containerName, accessUsername);
  }

  await triggerFirewallSyncBestEffort();

  return {
    ok: true,
    dropletId,
    containerName,
    sshGatewayUser,
    accessUsername,
    status,
    running: Boolean(inspected?.State?.Running),
    containerId: inspected?.Id ? String(inspected.Id).slice(0, 12) : null
  };
}

async function setDropletPower(dropletId, action) {
  const cleanId = sanitizeDropletId(dropletId);
  const cleanAction = String(action || '').trim().toLowerCase();
  if (!['start', 'stop', 'restart', 'suspend'].includes(cleanAction)) {
    throw new Error('Action must be start, stop, restart, or suspend');
  }
  const newStatus = cleanAction === 'stop' ? 'stopped' : cleanAction === 'suspend' ? 'suspended' : 'active';
  const entry = await withRegistryLock(() => {
    const reg = loadRegistry();
    const existing = reg.droplets[cleanId];
    if (existing) {
      existing.status = newStatus;
      existing.updatedAt = new Date().toISOString();
      saveRegistry(reg);
    }
    return existing || null;
  });
  const containerName = entry?.containerName || buildContainerName(cleanId);

  const inspected = await inspectContainer(containerName);
  if (!inspected) {
    if (entry && newStatus === 'active') {
      return provisionDropletContainer({ ...entry, status: 'active' });
    }
    return { ok: true, dropletId: cleanId, containerName, status: newStatus, running: false, missing: true };
  }

  if (cleanAction === 'start') {
    await execCmd('docker', ['start', containerName], 20000);
  } else if (cleanAction === 'restart') {
    await execCmd('docker', ['restart', '-t', '3', containerName], 25000);
  } else {
    await execCmd('docker', ['stop', '-t', '3', containerName], 20000);
    if (entry?.sshGatewayUser) {
      await execCmd('pkill', ['-KILL', '-u', entry.sshGatewayUser]).catch(() => {});
    }
  }

  const updated = await inspectContainer(containerName);
  if (newStatus === 'active' && entry?.accessUsername) {
    await waitForContainerUserReady(containerName, entry.accessUsername);
  }

  await triggerFirewallSyncBestEffort();

  return {
    ok: true,
    dropletId: cleanId,
    containerName,
    status: newStatus,
    running: Boolean(updated?.State?.Running)
  };
}

async function destroyDropletContainer(dropletId, payload = {}) {
  const cleanId = sanitizeDropletId(dropletId);
  const reg = loadRegistry();
  const entry = reg.droplets[cleanId];
  const containerName = entry?.containerName || buildContainerName(cleanId);
  const gatewayUser = entry?.sshGatewayUser || (payload.sshGatewayUser ? sanitizeGatewayUser(payload.sshGatewayUser) : null);
  const tenantSlug = entry?.tenantSlug || (payload.tenantSlug ? sanitizeTenantSlug(payload.tenantSlug) : null);

  await execCmd('docker', ['rm', '-f', containerName], 20000).catch(() => {});
  if (gatewayUser) {
    await removeHostGatewayUser(gatewayUser);
  }
  if (tenantSlug) {
    const dir = path.join(TENANTS_ROOT, tenantSlug);
    if (dir.startsWith(`${TENANTS_ROOT}${path.sep}`)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  await withRegistryLock(() => {
    const reg = loadRegistry();
    if (reg.droplets[cleanId]) {
      delete reg.droplets[cleanId];
      saveRegistry(reg);
    }
  });
  updateFirewallState((fwState) => {
    if (fwState.droplets[cleanId]) {
      delete fwState.droplets[cleanId];
    }
    return fwState;
  });
  await triggerFirewallSyncBestEffort();
  return { ok: true, dropletId: cleanId, destroyed: true };
}

async function getContainerStats(dropletId) {
  const cleanId = sanitizeDropletId(dropletId);
  const reg = loadRegistry();
  const entry = reg.droplets[cleanId];
  const containerName = entry?.containerName || buildContainerName(cleanId);
  const inspected = await inspectContainer(containerName);
  if (!inspected) {
    return { ok: false, dropletId: cleanId, running: false, status: 'missing' };
  }
  if (!inspected.State?.Running) {
    return { ok: true, dropletId: cleanId, running: false, status: 'stopped', cpuPercent: 0, memoryPercent: 0 };
  }
  try {
    const { stdout } = await execCmd(
      'docker',
      ['stats', '--no-stream', '--format', '{{json .}}', containerName],
      10000
    );
    const parsed = JSON.parse(stdout.trim().split('\n')[0] || '{}');
    const parsePct = (s) => {
      const n = Number.parseFloat(String(s || '0').replace('%', ''));
      return Number.isFinite(n) ? n : 0;
    };
    return {
      ok: true,
      dropletId: cleanId,
      running: true,
      status: 'running',
      cpuPercent: parsePct(parsed.CPUPerc),
      memoryPercent: parsePct(parsed.MemPerc),
      memoryUsage: parsed.MemUsage || null,
      netIo: parsed.NetIO || null,
      blockIo: parsed.BlockIO || null,
      pids: Number.parseInt(parsed.PIDs || '0', 10) || 0
    };
  } catch (err) {
    return { ok: true, dropletId: cleanId, running: true, status: 'running', error: err.message };
  }
}

function detectHostHardwareHealth() {
  const ipv4 = [];
  const ipv6 = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const iface of entries || []) {
      if (!iface || iface.internal) continue;
      const addr = String(iface.address || '').split('%')[0];
      if (!addr) continue;
      if (iface.family === 'IPv4') {
        if (!addr.startsWith('172.17.') && !addr.startsWith('172.30.') && !addr.startsWith('172.31.')) {
          ipv4.push(addr);
        }
      } else if (iface.family === 'IPv6' && !addr.startsWith('fe80:')) {
        ipv6.push(addr);
      }
    }
  }
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const ramGb = Math.max(1, Math.round(totalMem / 1024 ** 3));
  const ramFreeGb = Number((freeMem / 1024 ** 3).toFixed(1));
  const memPressurePct = totalMem > 0 ? Math.min(100, Math.round(((totalMem - freeMem) / totalMem) * 100)) : 0;
  let diskTotalGb = 20;
  let diskFreeGb = 10;
  let diskPressurePct = 50;
  try {
    const stats = fs.statfsSync('/');
    const totalBytes = Number(stats.blocks) * Number(stats.bsize);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    if (totalBytes > 0) {
      diskTotalGb = Math.max(1, Math.round(totalBytes / 1024 ** 3));
      diskFreeGb = Number((freeBytes / 1024 ** 3).toFixed(1));
      diskPressurePct = Math.min(100, Math.round(((totalBytes - freeBytes) / totalBytes) * 100));
    }
  } catch {}

  const cpuCores = Math.max(1, os.cpus()?.length || 1);

  return {
    ok: true,
    hostname: os.hostname(),
    cpuCores,
    ramGb,
    ramFreeGb,
    memPressurePct,
    storageGb: diskTotalGb,
    storageTotalGb: diskTotalGb,
    storageFreeGb: diskFreeGb,
    diskPressurePct,
    loadPct: Math.min(100, Math.round(((os.loadavg()?.[0] || 0) / cpuCores) * 100)),
    networkAddresses: { ipv4, ipv6 },
    detectedOsId: 'ubuntu-24',
    vpsDaemonVersion: '1.0.0'
  };
}

function isAuthorized(authHeader) {
  if (!SHARED_SECRET || typeof authHeader !== 'string') return false;
  const expected = `Bearer ${SHARED_SECRET}`;
  const a = Buffer.from(authHeader, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const containerIpCache = new Map();

async function resolveRunningContainerIp(entry, inspectRunning = inspectContainer) {
  const cached = containerIpCache.get(entry.containerName);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.ip;
  }
  const inspected = await inspectRunning(entry.containerName);
  if (!inspected?.State?.Running) {
    containerIpCache.delete(entry.containerName);
    return null;
  }
  const networks = inspected.NetworkSettings?.Networks || {};
  const primary = networks[VPS_NETWORK]?.IPAddress;
  const fallback = Object.values(networks).find((n) => n?.IPAddress)?.IPAddress;
  const ip = String(primary || fallback || '').trim();
  if (!ip) return null;
  containerIpCache.set(entry.containerName, { ip, expiresAt: Date.now() + 5000 });
  return ip;
}

function parseProxyTargetPort(raw) {
  const num = Number.parseInt(String(raw ?? '80'), 10);
  if (!Number.isInteger(num) || num < 1 || num > 65535) return null;
  return num;
}

export function parsePortRangeSpec(rawPortRange) {
  const clean = String(rawPortRange ?? '').trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'all' || clean === '*') {
    return { start: 1, end: 65535 };
  }
  const singleMatch = clean.match(/^(\d{1,5})$/);
  if (singleMatch) {
    const port = Number.parseInt(singleMatch[1], 10);
    if (port < 1 || port > 65535) return null;
    return { start: port, end: port };
  }
  const rangeMatch = clean.match(/^(\d{1,5})\s*[-:]\s*(\d{1,5})$/);
  if (!rangeMatch) return null;
  const start = Number.parseInt(rangeMatch[1], 10);
  const end = Number.parseInt(rangeMatch[2], 10);
  if (start < 1 || end > 65535 || start > end) return null;
  return { start, end };
}

export function expandProtocolList(rawProto) {
  const p = String(rawProto || 'tcp').trim().toLowerCase();
  if (p === 'udp') return ['udp'];
  if (p === 'tcp+udp' || p === 'both' || p === 'all') return ['tcp', 'udp'];
  if (p === 'icmp') return ['icmp'];
  return ['tcp'];
}

export function parseIpv4SourceCidrs(rawSource) {
  const raw = String(rawSource || '').trim();
  if (!raw) return ['0.0.0.0/0'];
  const tokens = raw
    .split(/[\s,;]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return ['0.0.0.0/0'];

  const v4Cidrs = [];
  let hasAnyV6Wildcard = false;
  let hasSpecificV6Only = false;
  for (const tok of tokens) {
    if (tok === '::/0' || tok === 'any' || tok === '*') {
      hasAnyV6Wildcard = true;
      continue;
    }
    const [ipPart, prefixPart] = tok.split('/');
    if (net.isIPv4(ipPart)) {
      if (prefixPart === undefined) {
        v4Cidrs.push(`${ipPart}/32`);
      } else {
        const prefix = Number.parseInt(prefixPart, 10);
        if (Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
          v4Cidrs.push(`${ipPart}/${prefix}`);
        }
      }
    } else if (net.isIPv6(ipPart)) {
      hasSpecificV6Only = true;
    }
  }
  if (v4Cidrs.length > 0) return Array.from(new Set(v4Cidrs));
  if (hasSpecificV6Only && !hasAnyV6Wildcard) return [];
  return ['0.0.0.0/0'];
}

export function subtractBlockedPortIntervals(startPort, endPort, blockedSetOrIntervals) {
  let intervals = [[startPort, endPort]];
  const blocks = [];
  if (blockedSetOrIntervals instanceof Set) {
    for (const p of blockedSetOrIntervals) {
      blocks.push([p, p]);
    }
  } else if (Array.isArray(blockedSetOrIntervals)) {
    for (const item of blockedSetOrIntervals) {
      if (Array.isArray(item)) blocks.push([item[0], item[1]]);
      else if (item && typeof item.start === 'number' && typeof item.end === 'number') {
        blocks.push([item.start, item.end]);
      } else if (Number.isInteger(item)) {
        blocks.push([item, item]);
      }
    }
  }
  for (const [bs, be] of blocks) {
    if (!Number.isInteger(bs) || !Number.isInteger(be) || be < bs) continue;
    const next = [];
    for (const [cs, ce] of intervals) {
      if (be < cs || bs > ce) {
        next.push([cs, ce]);
        continue;
      }
      if (bs > cs) next.push([cs, bs - 1]);
      if (be < ce) next.push([be + 1, ce]);
    }
    intervals = next;
    if (intervals.length === 0) break;
  }
  return intervals;
}

export function subtractReservedPorts(proto, startPort, endPort) {
  if (proto === 'icmp') return [];
  const reserved = proto === 'udp'
    ? [...RESERVED_HOST_UDP_PORTS, ...RESERVED_HOST_UDP_RANGES]
    : RESERVED_HOST_TCP_PORTS;
  return subtractBlockedPortIntervals(startPort, endPort, reserved);
}

function isLoopbackProcHexAddr(hexAddr, isV6) {
  const clean = String(hexAddr || '').trim().toUpperCase();
  if (!clean) return true;
  if (!isV6 && clean.length === 8) {
    if (clean === '00000000') return false; // 0.0.0.0
    const bytes = Buffer.from(clean, 'hex');
    const firstOctet = os.endianness() === 'LE' ? bytes[3] : bytes[0];
    return firstOctet === 127;
  }
  if (isV6 && clean.length === 32) {
    if (clean === '00000000000000000000000000000000') return false; // ::
    const word3 = clean.slice(24, 32);
    const tailBytes = Buffer.from(word3, 'hex');
    const firstV4Octet = os.endianness() === 'LE' ? tailBytes[3] : tailBytes[0];
    if (clean.startsWith('000000000000000000000000') && word3 === (os.endianness() === 'LE' ? '01000000' : '00000001')) {
      return true; // ::1
    }
    if (clean.startsWith('0000000000000000FFFF0000') && firstV4Octet === 127) {
      return true; // ::ffff:127.x.x.x
    }
    return false;
  }
  return false;
}

export function parseProcNetSocketTable(content, { proto = 'tcp', isV6 = false } = {}) {
  const ports = new Set();
  if (typeof content !== 'string' || !content) return ports;
  const targetState = proto === 'tcp' ? '0A' : '07';
  const lines = content.split('\n');
  for (let i = 1; i < lines.length; i += 1) {
    const parts = lines[i].trim().split(/\s+/);
    if (parts.length < 4) continue;
    const localCol = parts[1];
    const stateCol = parts[3]?.toUpperCase();
    if (stateCol !== targetState) continue;
    const colonIdx = localCol.indexOf(':');
    if (colonIdx <= 0) continue;
    const hexAddr = localCol.slice(0, colonIdx);
    const hexPort = localCol.slice(colonIdx + 1);
    const port = Number.parseInt(hexPort, 16);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    if (isLoopbackProcHexAddr(hexAddr, isV6)) continue;
    ports.add(port);
  }
  return ports;
}

function readContainerListeningPortsByPid(pid) {
  const tcp = new Set();
  const udp = new Set();
  const numPid = Number.parseInt(String(pid || ''), 10);
  if (!Number.isInteger(numPid) || numPid <= 0) return { tcp, udp };

  const files = [
    { file: `/proc/${numPid}/net/tcp`, proto: 'tcp', isV6: false, target: tcp },
    { file: `/proc/${numPid}/net/tcp6`, proto: 'tcp', isV6: true, target: tcp },
    { file: `/proc/${numPid}/net/udp`, proto: 'udp', isV6: false, target: udp },
    { file: `/proc/${numPid}/net/udp6`, proto: 'udp', isV6: true, target: udp }
  ];
  for (const spec of files) {
    try {
      const content = fs.readFileSync(spec.file, 'utf8');
      for (const p of parseProcNetSocketTable(content, { proto: spec.proto, isV6: spec.isV6 })) {
        spec.target.add(p);
      }
    } catch {}
  }
  return { tcp, udp };
}

function loadFirewallState() {
  try {
    const raw = fs.readFileSync(FIREWALL_STATE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.droplets && typeof parsed.droplets === 'object') {
      return parsed;
    }
  } catch {}
  return { version: 1, droplets: {} };
}

function saveFirewallState(state) {
  fs.mkdirSync(path.dirname(FIREWALL_STATE_PATH), { recursive: true, mode: 0o700 });
  const tmpPath = `${FIREWALL_STATE_PATH}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmpPath, 0o600);
  fs.renameSync(tmpPath, FIREWALL_STATE_PATH);
}

function updateFirewallState(mutator) {
  const curr = loadFirewallState();
  const next = mutator(curr) || curr;
  saveFirewallState(next);
  return next;
}

function mergeIntervals(list) {
  if (!Array.isArray(list) || list.length === 0) return [];
  const sorted = [...list].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = out[out.length - 1];
    const [s, e] = sorted[i];
    if (s <= prev[1] + 1) {
      prev[1] = Math.max(prev[1], e);
    } else {
      out.push([s, e]);
    }
  }
  return out;
}

function formatPortSpan(start, end) {
  return start === end ? String(start) : `${start}-${end}`;
}

export function computeDesiredFirewallRules({ containers = [], firewallByDroplet = {} } = {}) {
  const activeContainers = containers.filter((c) => c && c.status === 'active' && net.isIPv4(String(c.containerIp || '')));
  const dnatRules = [];
  const fwdAcceptRules = [];
  const fwdDenyRules = [];
  const outDenyRules = [];
  const claimedSlots = { tcp: [], udp: [] };
  const deniedInboundByDroplet = new Map();
  const summaryByDroplet = new Map();

  const ensureSummary = (dropletId) => {
    if (!summaryByDroplet.has(dropletId)) {
      summaryByDroplet.set(dropletId, {
        dropletId,
        explicitPorts: [],
        autoDetectedPorts: [],
        pairedRanges: [],
        outboundDeniedPorts: [],
        skippedConflicts: []
      });
    }
    return summaryByDroplet.get(dropletId);
  };

  for (const c of activeContainers) {
    ensureSummary(c.dropletId);
    deniedInboundByDroplet.set(c.dropletId, { tcp: [], udp: [] });
  }

  const parsedExplicitAllows = [];

  for (const c of activeContainers) {
    const rules = Array.isArray(firewallByDroplet[c.dropletId]) ? firewallByDroplet[c.dropletId] : [];
    const deniedMap = deniedInboundByDroplet.get(c.dropletId);
    const summary = ensureSummary(c.dropletId);

    for (const r of rules) {
      if (r?.enabled === false) continue;
      const direction = String(r?.direction || 'inbound').trim().toLowerCase() === 'outbound' ? 'outbound' : 'inbound';
      const action = String(r?.action || 'allow').trim().toLowerCase() === 'deny' ? 'deny' : 'allow';
      const range = parsePortRangeSpec(r?.port ?? r?.portRange ?? r?.port_range ?? '');
      if (!range) continue;
      const protos = expandProtocolList(r?.protocol || 'tcp').filter((p) => p === 'tcp' || p === 'udp');
      if (protos.length === 0) continue;
      const sources = parseIpv4SourceCidrs(r?.source ?? r?.sourceCidr ?? r?.source_cidr ?? '0.0.0.0/0');
      if (sources.length === 0) continue;

      if (action === 'deny') {
        for (const proto of protos) {
          if (direction === 'inbound') {
            deniedMap[proto].push([range.start, range.end]);
            fwdDenyRules.push({
              proto,
              dportStart: range.start,
              dportEnd: range.end,
              targetIp: c.containerIp,
              sources,
              dropletId: c.dropletId
            });
          } else {
            outDenyRules.push({
              proto,
              dportStart: range.start,
              dportEnd: range.end,
              sourceIp: c.containerIp,
              destinations: sources,
              dropletId: c.dropletId
            });
            summary.outboundDeniedPorts.push(`${proto.toUpperCase()} ${formatPortSpan(range.start, range.end)}`);
          }
        }
      } else if (direction === 'inbound') {
        const span = range.end - range.start + 1;
        parsedExplicitAllows.push({
          container: c,
          protos,
          range,
          span,
          sources,
          label: String(r?.label || r?.description || 'Explicit Rule')
        });
      }
    }
  }

  const claimAndBind = (container, proto, start, end, sources, mode, label) => {
    const safeSegments = subtractReservedPorts(proto, start, end);
    const deniedForDroplet = deniedInboundByDroplet.get(container.dropletId)?.[proto] || [];
    const summary = ensureSummary(container.dropletId);

    for (const [ss, se] of safeSegments) {
      const afterDropletDeny = subtractBlockedPortIntervals(ss, se, deniedForDroplet);
      for (const [ds, de] of afterDropletDeny) {
        const freeSegments = subtractBlockedPortIntervals(ds, de, claimedSlots[proto]);
        if (freeSegments.length === 0) {
          if (mode === 'explicit') {
            summary.skippedConflicts.push(`${proto.toUpperCase()} ${formatPortSpan(ds, de)}`);
          }
          continue;
        }
        for (const [fs0, fe0] of freeSegments) {
          claimedSlots[proto] = mergeIntervals([...claimedSlots[proto], [fs0, fe0]]);
          dnatRules.push({
            proto,
            dportStart: fs0,
            dportEnd: fe0,
            targetIp: container.containerIp,
            sources,
            dropletId: container.dropletId,
            mode,
            label
          });
          fwdAcceptRules.push({
            proto,
            dportStart: fs0,
            dportEnd: fe0,
            targetIp: container.containerIp,
            sources,
            dropletId: container.dropletId
          });
          const tag = `${proto.toUpperCase()} ${formatPortSpan(fs0, fe0)}`;
          if (mode === 'explicit') summary.explicitPorts.push(tag);
          else if (mode === 'auto') summary.autoDetectedPorts.push(tag);
          else if (mode === 'webrtc-pair') summary.pairedRanges.push(tag);
        }
      }
    }
  };

  // Priority 1: Narrow explicit allow rules (span <= 500, e.g. 3478, 5349, 50000-50100)
  for (const item of parsedExplicitAllows.filter((x) => x.span <= 500)) {
    for (const proto of item.protos) {
      claimAndBind(item.container, proto, item.range.start, item.range.end, item.sources, 'explicit', item.label);
    }
  }

  // Priority 2: Auto-detected listening sockets across ALL containers (non-reserved ports)
  for (const c of activeContainers) {
    const tcpPorts = Array.from(c.listening?.tcp || []).sort((a, b) => a - b);
    const udpPorts = Array.from(c.listening?.udp || []).sort((a, b) => a - b);
    for (const port of tcpPorts) {
      if (port < 1024 && !TURN_SIGNAL_PORTS.has(port)) continue;
      claimAndBind(c, 'tcp', port, port, ['0.0.0.0/0'], 'auto', 'Auto-detected TCP listener');
    }
    for (const port of udpPorts) {
      if (port < 1024 && !TURN_SIGNAL_PORTS.has(port)) continue;
      claimAndBind(c, 'udp', port, port, ['0.0.0.0/0'], 'auto', 'Auto-detected UDP listener');
    }
  }

  // Priority 3: Auto-pair WebRTC TURN relay range (UDP 50000-50100) when a container listens on STUN/TURN 3478/5349
  for (const c of activeContainers) {
    const hasTurnSignal =
      c.listening?.udp?.has(3478) ||
      c.listening?.tcp?.has(3478) ||
      c.listening?.tcp?.has(5349);
    if (hasTurnSignal) {
      claimAndBind(
        c,
        'udp',
        WEBRTC_MEDIA_RELAY_RANGE.start,
        WEBRTC_MEDIA_RELAY_RANGE.end,
        ['0.0.0.0/0'],
        'webrtc-pair',
        'WebRTC TURN media relay auto-pair'
      );
    }
  }

  // Priority 4: Wide catch-all explicit allow rules (span > 500, e.g. 1024-65535 Open All Public Ports)
  for (const item of parsedExplicitAllows.filter((x) => x.span > 500)) {
    for (const proto of item.protos) {
      claimAndBind(item.container, proto, item.range.start, item.range.end, item.sources, 'explicit', item.label);
    }
  }

  return {
    dnatRules,
    fwdAcceptRules,
    fwdDenyRules,
    outDenyRules,
    summaryByDroplet: Object.fromEntries(summaryByDroplet.entries())
  };
}

let lastAppliedFirewallHash = '';
let lastFirewallSummary = {};
let firewallSyncChain = Promise.resolve();

function buildIptablesRestorePayload(computed) {
  const natLines = [
    '*nat',
    ':TIWLO-VPS-DNAT - [0:0]',
    '-F TIWLO-VPS-DNAT',
    '-A TIWLO-VPS-DNAT -i lo -j RETURN',
    '-A TIWLO-VPS-DNAT -i docker0 -j RETURN',
    '-A TIWLO-VPS-DNAT -i br-+ -j RETURN'
  ];

  for (const r of computed.dnatRules) {
    const dport = r.dportStart === r.dportEnd ? String(r.dportStart) : `${r.dportStart}:${r.dportEnd}`;
    for (const src of r.sources) {
      const srcFlag = src && src !== '0.0.0.0/0' ? `-s ${src} ` : '';
      natLines.push(
        `-A TIWLO-VPS-DNAT ${srcFlag}-p ${r.proto} -m ${r.proto} --dport ${dport} -j DNAT --to-destination ${r.targetIp}:${dport}`
      );
    }
  }
  natLines.push('COMMIT');

  const filterLines = [
    '*filter',
    ':TIWLO-VPS-FWD - [0:0]',
    ':TIWLO-VPS-OUT - [0:0]',
    '-F TIWLO-VPS-FWD',
    '-F TIWLO-VPS-OUT'
  ];

  for (const r of computed.fwdDenyRules) {
    const dport = r.dportStart === r.dportEnd ? String(r.dportStart) : `${r.dportStart}:${r.dportEnd}`;
    for (const src of r.sources) {
      const srcFlag = src && src !== '0.0.0.0/0' ? `-s ${src} ` : '';
      filterLines.push(
        `-A TIWLO-VPS-FWD -o ${VPS_BRIDGE_IFACE} ${srcFlag}-d ${r.targetIp}/32 -p ${r.proto} -m ${r.proto} --dport ${dport} -j DROP`
      );
    }
  }
  for (const r of computed.fwdAcceptRules) {
    const dport = r.dportStart === r.dportEnd ? String(r.dportStart) : `${r.dportStart}:${r.dportEnd}`;
    for (const src of r.sources) {
      const srcFlag = src && src !== '0.0.0.0/0' ? `-s ${src} ` : '';
      filterLines.push(
        `-A TIWLO-VPS-FWD -o ${VPS_BRIDGE_IFACE} ${srcFlag}-d ${r.targetIp}/32 -p ${r.proto} -m ${r.proto} --dport ${dport} -j ACCEPT`
      );
    }
  }

  for (const r of computed.outDenyRules) {
    const dport = r.dportStart === r.dportEnd ? String(r.dportStart) : `${r.dportStart}:${r.dportEnd}`;
    for (const dst of r.destinations) {
      const dstFlag = dst && dst !== '0.0.0.0/0' ? `-d ${dst} ` : '';
      filterLines.push(
        `-A TIWLO-VPS-OUT -i ${VPS_BRIDGE_IFACE} -s ${r.sourceIp}/32 ${dstFlag}-p ${r.proto} -m ${r.proto} --dport ${dport} -j DROP`
      );
    }
  }
  filterLines.push('COMMIT');

  return `${natLines.join('\n')}\n${filterLines.join('\n')}\n`;
}

async function ensureIptablesHookJumps() {
  const checks = [
    ['nat', '-C PREROUTING -m addrtype --dst-type LOCAL -j TIWLO-VPS-DNAT',
            '-I PREROUTING 1 -m addrtype --dst-type LOCAL -j TIWLO-VPS-DNAT'],
    ['nat', '-C OUTPUT ! -d 127.0.0.0/8 -m addrtype --dst-type LOCAL -j TIWLO-VPS-DNAT',
            '-I OUTPUT 1 ! -d 127.0.0.0/8 -m addrtype --dst-type LOCAL -j TIWLO-VPS-DNAT'],
    ['nat', `-C POSTROUTING -s 172.31.0.0/16 -d 172.31.0.0/16 -j MASQUERADE`,
            `-A POSTROUTING -s 172.31.0.0/16 -d 172.31.0.0/16 -j MASQUERADE`],
    ['filter', `-C DOCKER-USER -o ${VPS_BRIDGE_IFACE} -j TIWLO-VPS-FWD`,
               `-I DOCKER-USER 1 -o ${VPS_BRIDGE_IFACE} -j TIWLO-VPS-FWD`],
    ['filter', `-C DOCKER-USER -i ${VPS_BRIDGE_IFACE} -j TIWLO-VPS-OUT`,
               `-I DOCKER-USER 2 -i ${VPS_BRIDGE_IFACE} -j TIWLO-VPS-OUT`]
  ];
  for (const [table, checkExpr, addExpr] of checks) {
    try {
      await execCmd('iptables', ['-t', table, ...checkExpr.split(' ')], 5000);
    } catch {
      await execCmd('iptables', ['-t', table, ...addExpr.split(' ')], 5000).catch(() => {});
    }
  }
}

function applyIptablesRestoreStdin(payload) {
  return new Promise((resolve, reject) => {
    const child = spawn('iptables-restore', ['--noflush'], { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(stderr.trim() || `iptables-restore exited with ${code}`));
    });
    child.stdin.write(payload);
    child.stdin.end();
  });
}

async function inspectRunningVpsContainersForFirewall() {
  const reg = loadRegistry();
  const entries = Object.values(reg.droplets || {});
  const results = [];
  for (const entry of entries) {
    if (!entry || entry.status !== 'active') continue;
    const inspected = await inspectContainer(entry.containerName);
    if (!inspected?.State?.Running) continue;
    const networks = inspected.NetworkSettings?.Networks || {};
    const containerIp = String(networks[VPS_NETWORK]?.IPAddress || Object.values(networks).find((n) => n?.IPAddress)?.IPAddress || '').trim();
    if (!net.isIPv4(containerIp)) continue;
    const pid = inspected.State?.Pid || 0;
    const listening = readContainerListeningPortsByPid(pid);
    results.push({
      dropletId: entry.dropletId,
      containerName: entry.containerName,
      containerIp,
      status: entry.status,
      pid,
      listening
    });
  }
  return results;
}

export async function syncHostVpsFirewallAndNat({ force = false } = {}) {
  const run = async () => {
    const containers = await inspectRunningVpsContainersForFirewall();
    const fwState = loadFirewallState();
    const computed = computeDesiredFirewallRules({
      containers,
      firewallByDroplet: fwState.droplets || {}
    });
    lastFirewallSummary = computed.summaryByDroplet;

    const payload = buildIptablesRestorePayload(computed);
    const nextHash = crypto.createHash('sha256').update(payload).digest('hex');
    if (!force && nextHash === lastAppliedFirewallHash) {
      return {
        ok: true,
        unchanged: true,
        dnatCount: computed.dnatRules.length,
        summaryByDroplet: lastFirewallSummary
      };
    }

    await applyIptablesRestoreStdin(payload);
    await ensureIptablesHookJumps();
    lastAppliedFirewallHash = nextHash;

    return {
      ok: true,
      unchanged: false,
      dnatCount: computed.dnatRules.length,
      fwdAcceptCount: computed.fwdAcceptRules.length,
      fwdDenyCount: computed.fwdDenyRules.length,
      outDenyCount: computed.outDenyRules.length,
      summaryByDroplet: lastFirewallSummary
    };
  };

  firewallSyncChain = firewallSyncChain.then(run, run);
  return firewallSyncChain;
}

async function triggerFirewallSyncBestEffort() {
  try {
    return await syncHostVpsFirewallAndNat();
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

const HOP_BY_HOP_PROXY_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'x-tiwlo-daemon-auth',
  'x-tiwlo-proxy-port',
  'x-tiwlo-proxy-path',
  'x-tiwlo-proxy-host',
  'x-tiwlo-proxy-proto'
]);

function forwardHttpToContainer(req, res, { containerIp, targetPort, targetPath, targetHost, proto }) {
  const headers = {};
  for (const [key, value] of Object.entries(req.headers || {})) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_PROXY_HEADERS.has(lower) || value === undefined) continue;
    headers[lower] = value;
  }
  if (req.headers['transfer-encoding']) {
    delete headers['content-length'];
  }
  if (targetHost) headers.host = targetHost;
  headers['x-forwarded-proto'] = proto || 'https';
  if (!headers['x-forwarded-host'] && targetHost) headers['x-forwarded-host'] = targetHost;

  const upstreamReq = http.request(
    {
      hostname: containerIp,
      port: targetPort,
      path: targetPath || '/',
      method: req.method || 'GET',
      headers,
      timeout: 30000
    },
    (upstreamRes) => {
      const respHeaders = {};
      for (const [k, v] of Object.entries(upstreamRes.headers || {})) {
        if (k.toLowerCase() === 'transfer-encoding' || v === undefined) continue;
        respHeaders[k] = v;
      }
      res.writeHead(upstreamRes.statusCode || 502, respHeaders);
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on('timeout', () => {
    upstreamReq.destroy(Object.assign(new Error('Upstream VPS request timed out'), { code: 'ETIMEDOUT' }));
  });

  upstreamReq.on('error', (err) => {
    if (!res.headersSent) {
      const code = err?.code || 'UPSTREAM_ERROR';
      res.writeHead(502, {
        'Content-Type': 'application/json',
        'X-Tiwlo-Upstream-Error': code
      });
      res.end(JSON.stringify({ ok: false, error: err?.message || 'Upstream container connection failed', code }));
    } else {
      try { res.destroy(); } catch {}
    }
  });

  req.pipe(upstreamReq);
}

function bridgeTcpSocketToWebSocket(req, socket, head, targetHost, targetPort) {
  const tcp = net.createConnection({ host: targetHost, port: targetPort });
  let upgraded = false;
  const connectTimer = setTimeout(() => {
    if (!upgraded) {
      try { tcp.destroy(); } catch {}
      rejectUpgrade(socket, 504, 'Gateway Timeout');
    }
  }, 5000);

  tcp.once('error', () => {
    clearTimeout(connectTimer);
    if (!upgraded) {
      rejectUpgrade(socket, 503, 'Service Unavailable');
    }
  });

  tcp.once('connect', () => {
    clearTimeout(connectTimer);
    if (socket.destroyed) {
      try { tcp.destroy(); } catch {}
      return;
    }
    tcp.setNoDelay(true);
    upgraded = true;
    const ws = acceptWebSocketUpgrade(req, socket, head);
    if (!ws) {
      try { tcp.destroy(); } catch {}
      return;
    }

    ws.on('error', () => {
      try { tcp.destroy(); } catch {}
    });
    tcp.on('data', (chunk) => {
      if (!ws.isClosed) ws.sendBinary(chunk);
    });
    tcp.on('end', () => {
      if (!ws.isClosed) ws.close(1000, 'Upstream ended');
    });
    tcp.on('close', () => {
      if (!ws.isClosed) ws.close(1000, 'Upstream closed');
    });
    tcp.on('error', () => {
      if (!ws.isClosed) ws.close(1011, 'Upstream error');
    });
    ws.on('message', ({ data }) => {
      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      if (!tcp.destroyed && buf.length > 0) {
        tcp.write(buf);
      }
    });
    ws.on('close', () => {
      try { tcp.destroy(); } catch {}
    });
  });
}

async function readJsonBody(req, limitBytes = 2 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limitBytes) {
      throw Object.assign(new Error('Request body too large'), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? JSON.parse(raw) : {};
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function isLoopbackRemoteAddress(addr) {
  const clean = String(addr || '').replace(/^::ffff:/, '');
  return clean === '127.0.0.1' || clean === '::1';
}

function rejectUpgrade(socket, status, message) {
  try {
    socket.write(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\n\r\n`);
    socket.destroy();
  } catch {}
}

async function resolveActiveRunningEntry(dropletId, {
  readRegistry = loadRegistry,
  inspectRunning = inspectContainer,
  expectedGatewayUser = ''
} = {}, socket) {
  const reg = readRegistry();
  const entry = reg?.droplets?.[dropletId];
  if (!entry || entry.status !== 'active') {
    rejectUpgrade(socket, 409, 'Conflict');
    return null;
  }
  if (expectedGatewayUser && entry.sshGatewayUser && entry.sshGatewayUser !== expectedGatewayUser) {
    rejectUpgrade(socket, 403, 'Forbidden');
    return null;
  }
  const inspected = await inspectRunning(entry.containerName);
  if (!inspected?.State?.Running) {
    rejectUpgrade(socket, 503, 'Service Unavailable');
    return null;
  }
  return entry;
}

export function createVpsDaemonServer(options = {}) {
  const secretToken = String(options.sharedSecret ?? SHARED_SECRET ?? '').trim();
  const checkAuth = (authHeader) => {
    if (!secretToken || typeof authHeader !== 'string') return false;
    const expected = `Bearer ${secretToken}`;
    const a = Buffer.from(authHeader);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const sshGatewayHost = String(options.sshGatewayHost || SSH_GATEWAY_HOST).trim() || '127.0.0.1';
  const sshGatewayPort = Number.parseInt(String(options.sshGatewayPort ?? SSH_GATEWAY_PORT), 10) || 2222;
  const readRegistry = typeof options.loadRegistry === 'function' ? options.loadRegistry : loadRegistry;
  const inspectRunning = typeof options.inspectContainer === 'function' ? options.inspectContainer : inspectContainer;

  const server = http.createServer(async (req, res) => {
    try {
      if (!secretToken) {
        return sendJson(res, 503, { ok: false, error: 'Host daemon secret not configured' });
      }
      if (!checkAuth(req.headers['x-tiwlo-daemon-auth'] || req.headers.authorization)) {
        return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
      }

      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      const pathname = urlObj.pathname;

      const httpProxyMatch = pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/http-proxy$/);
      if (httpProxyMatch) {
        const dropletId = sanitizeDropletId(httpProxyMatch[1]);
        const reg = readRegistry();
        const entry = reg?.droplets?.[dropletId];
        if (!entry || entry.status !== 'active') {
          return sendJson(res, 409, { ok: false, error: 'Instance inactive or missing', code: 'DROPLET_INACTIVE' });
        }
        const targetPort = parseProxyTargetPort(req.headers['x-tiwlo-proxy-port'] || urlObj.searchParams.get('port') || '80');
        if (!targetPort) {
          return sendJson(res, 400, { ok: false, error: 'Invalid target port' });
        }
        const containerIp = await resolveRunningContainerIp(entry, inspectRunning);
        if (!containerIp) {
          return sendJson(res, 503, { ok: false, error: 'VPS container is not running', code: 'CONTAINER_STOPPED' });
        }
        const rawTargetPath = String(req.headers['x-tiwlo-proxy-path'] || '/');
        const targetPath = rawTargetPath.startsWith('/') ? rawTargetPath : `/${rawTargetPath}`;
        const targetHost = String(req.headers['x-tiwlo-proxy-host'] || '').slice(0, 255);
        const proto = String(req.headers['x-tiwlo-proxy-proto'] || 'https') === 'http' ? 'http' : 'https';
        return forwardHttpToContainer(req, res, { containerIp, targetPort, targetPath, targetHost, proto });
      }

      if (req.method === 'GET' && pathname === '/agent/v1/health') {
        const reg = loadRegistry();
        return sendJson(res, 200, {
          ...detectHostHardwareHealth(),
          registeredDroplets: Object.keys(reg.droplets || {}).length
        });
      }

      if (req.method === 'POST' && pathname === '/host/v1/ssh/verify-password') {
        if (!isLoopbackRemoteAddress(req.socket?.remoteAddress)) {
          return sendJson(res, 403, { ok: false, error: 'Loopback only' });
        }
        const body = await readJsonBody(req, 32768);
        const reg = loadRegistry();
        const entry = findDropletEntryByGatewayUser(reg, body.sshGatewayUser);
        if (!entry || entry.status !== 'active') {
          return sendJson(res, 403, { ok: false, error: 'Instance inactive or missing' });
        }
        if (!verifyScryptPassword(body.password, entry.accessPasswordHash)) {
          return sendJson(res, 401, { ok: false, error: 'Invalid credentials' });
        }
        return sendJson(res, 200, {
          ok: true,
          dropletId: entry.dropletId,
          containerName: entry.containerName,
          accessUsername: entry.accessUsername
        });
      }

      if (req.method === 'GET' && pathname === '/host/v1/ssh/resolve-user') {
        if (!isLoopbackRemoteAddress(req.socket?.remoteAddress)) {
          return sendJson(res, 403, { ok: false, error: 'Loopback only' });
        }
        const rawUser = urlObj.searchParams.get('user') || '';
        const reg = loadRegistry();
        const entry = findDropletEntryByGatewayUser(reg, rawUser);
        if (!entry) {
          return sendJson(res, 404, { ok: false, error: 'Unknown SSH gateway user' });
        }
        return sendJson(res, 200, {
          ok: true,
          dropletId: entry.dropletId,
          containerName: entry.containerName,
          accessUsername: entry.accessUsername,
          status: entry.status,
          hostname: entry.hostname
        });
      }

      if (req.method === 'POST' && pathname === '/host/v1/droplets/provision') {
        const body = await readJsonBody(req);
        const result = await provisionDropletContainer(body);
        return sendJson(res, 200, result);
      }

      if (req.method === 'POST' && pathname === '/host/v1/droplets/reconcile') {
        const body = await readJsonBody(req, 8 * 1024 * 1024);
        const list = Array.isArray(body?.droplets) ? body.droplets : [];
        const results = [];
        const errors = [];
        for (const item of list) {
          try {
            results.push(await provisionDropletContainer(item));
          } catch (err) {
            errors.push({ dropletId: item?.dropletId || null, error: err?.message || String(err) });
          }
        }
        return sendJson(res, 200, {
          ok: errors.length === 0,
          reconciled: results.length,
          started: results.filter((r) => r.running).length,
          stopped: results.filter((r) => !r.running).length,
          errors,
          results
        });
      }

      if (req.method === 'POST' && pathname === '/host/v1/droplets/firewall-sync') {
        const body = await readJsonBody(req, 4 * 1024 * 1024);
        const list = Array.isArray(body?.droplets) ? body.droplets : [];
        updateFirewallState((fwState) => {
          if (body?.replaceAll === true) {
            fwState.droplets = {};
          }
          for (const item of list) {
            if (!item?.dropletId) continue;
            const cleanId = sanitizeDropletId(item.dropletId);
            fwState.droplets[cleanId] = Array.isArray(item.rules) ? item.rules : [];
          }
          return fwState;
        });
        const syncResult = await syncHostVpsFirewallAndNat({ force: true });
        return sendJson(res, 200, syncResult);
      }

      const fwStatusMatch = pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/firewall-status$/);
      if (req.method === 'GET' && fwStatusMatch) {
        const cleanId = sanitizeDropletId(fwStatusMatch[1]);
        const syncResult = await triggerFirewallSyncBestEffort();
        const dropletSummary = lastFirewallSummary[cleanId] || syncResult?.summaryByDroplet?.[cleanId] || {
          dropletId: cleanId,
          explicitPorts: [],
          autoDetectedPorts: [],
          pairedRanges: [],
          outboundDeniedPorts: [],
          skippedConflicts: []
        };
        return sendJson(res, 200, {
          ok: true,
          ...dropletSummary
        });
      }

      const powerMatch = pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/power$/);
      if (req.method === 'POST' && powerMatch) {
        const body = await readJsonBody(req);
        const result = await setDropletPower(powerMatch[1], body.action);
        return sendJson(res, 200, result);
      }

      const destroyMatch = pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/destroy$/);
      if (req.method === 'POST' && destroyMatch) {
        const body = await readJsonBody(req);
        const result = await destroyDropletContainer(destroyMatch[1], body);
        return sendJson(res, 200, result);
      }

      const statsMatch = pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/stats$/);
      if (req.method === 'GET' && statsMatch) {
        const result = await getContainerStats(statsMatch[1]);
        return sendJson(res, 200, result);
      }

      return sendJson(res, 404, { ok: false, error: 'Not found' });
    } catch (err) {
      const code = Number.isInteger(err?.statusCode) ? err.statusCode : 400;
      return sendJson(res, code, { ok: false, error: err?.message || 'Host daemon error' });
    }
  });

  server.on('upgrade', async (req, socket, head) => {
    try {
      if (!secretToken || !checkAuth(req.headers['x-tiwlo-daemon-auth'] || req.headers.authorization)) {
        return rejectUpgrade(socket, 401, 'Unauthorized');
      }
      const urlObj = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
      const termMatch = urlObj.pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/terminal$/);
      const sshBridgeMatch = urlObj.pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/ssh-bridge$/);
      const tcpTunnelMatch = urlObj.pathname.match(/^\/host\/v1\/droplets\/([a-zA-Z0-9_-]+)\/tcp-tunnel$/);
      if (!termMatch && !sshBridgeMatch && !tcpTunnelMatch) {
        return rejectUpgrade(socket, 404, 'Not Found');
      }

      const rawId = termMatch ? termMatch[1] : sshBridgeMatch ? sshBridgeMatch[1] : tcpTunnelMatch[1];
      const dropletId = sanitizeDropletId(rawId);

      if (sshBridgeMatch) {
        const expectedGatewayUser = String(urlObj.searchParams.get('gatewayUser') || '').trim();
        if (expectedGatewayUser && !SAFE_GATEWAY_USER_RE.test(expectedGatewayUser)) {
          return rejectUpgrade(socket, 400, 'Bad Request');
        }
        const entry = await resolveActiveRunningEntry(
          dropletId,
          { readRegistry, inspectRunning, expectedGatewayUser },
          socket
        );
        if (!entry) return;
        return bridgeTcpSocketToWebSocket(req, socket, head, sshGatewayHost, sshGatewayPort);
      }

      if (tcpTunnelMatch) {
        const targetPort = parseProxyTargetPort(urlObj.searchParams.get('port') || '80');
        if (!targetPort) {
          return rejectUpgrade(socket, 400, 'Bad Request');
        }
        const entry = await resolveActiveRunningEntry(dropletId, { readRegistry, inspectRunning }, socket);
        if (!entry) return;
        const containerIp = await resolveRunningContainerIp(entry, inspectRunning);
        if (!containerIp) {
          return rejectUpgrade(socket, 503, 'Service Unavailable');
        }
        return bridgeTcpSocketToWebSocket(req, socket, head, containerIp, targetPort);
      }

      const entry = await resolveActiveRunningEntry(dropletId, { readRegistry, inspectRunning }, socket);
      if (!entry) return;

      const ws = acceptWebSocketUpgrade(req, socket, head);
      if (!ws) return;
      ws.on('error', () => {});

      const cols = Math.min(500, Math.max(20, Number.parseInt(urlObj.searchParams.get('cols') || '120', 10) || 120));
      const rows = Math.min(200, Math.max(5, Number.parseInt(urlObj.searchParams.get('rows') || '32', 10) || 32));
      const proc = spawn(
        'python3',
        [PTY_HELPER_PATH, entry.containerName, sanitizeAccessUsername(entry.accessUsername), String(cols), String(rows)],
        { stdio: ['pipe', 'pipe', 'pipe'] }
      );

      let lineBuf = '';
      proc.stdout.on('data', (chunk) => {
        lineBuf += chunk.toString('utf8');
        let idx;
        while ((idx = lineBuf.indexOf('\n')) !== -1) {
          const rawLine = lineBuf.slice(0, idx).trim();
          lineBuf = lineBuf.slice(idx + 1);
          if (!rawLine) continue;
          try {
            const msg = JSON.parse(rawLine);
            if (msg.t === 'o' && typeof msg.d === 'string') {
              ws.sendText(JSON.stringify({ type: 'output', data: Buffer.from(msg.d, 'base64').toString('utf8') }));
            } else if (msg.t === 'e') {
              ws.sendText(JSON.stringify({ type: 'exit', code: msg.code ?? 0 }));
              ws.close(1000, 'Shell exited');
            }
          } catch {}
        }
      });

      proc.stderr.on('data', (chunk) => {
        ws.sendText(JSON.stringify({ type: 'output', data: chunk.toString('utf8') }));
      });

      ws.on('message', ({ data }) => {
        try {
          const text = typeof data === 'string' ? data : data.toString('utf8');
          const parsed = JSON.parse(text);
          if (parsed.type === 'input' && typeof parsed.data === 'string' && proc.stdin.writable) {
            proc.stdin.write(JSON.stringify({ t: 'i', d: Buffer.from(parsed.data, 'utf8').toString('base64') }) + '\n');
          } else if (parsed.type === 'resize' && proc.stdin.writable) {
            proc.stdin.write(JSON.stringify({ t: 'r', c: Number(parsed.cols) || 120, r2: Number(parsed.rows) || 32 }) + '\n');
          }
        } catch {}
      });

      const terminatePty = () => {
        try {
          if (proc.stdin.writable) proc.stdin.write(JSON.stringify({ t: 'k' }) + '\n');
        } catch {}
        setTimeout(() => {
          try { proc.kill('SIGKILL'); } catch {}
        }, 400);
      };

      ws.on('close', terminatePty);
      proc.on('exit', () => {
        if (!ws.isClosed) ws.close(1000, 'Terminal closed');
      });
    } catch {
      try { socket.destroy(); } catch {}
    }
  });

  return server;
}

export function resolveDaemonBindHosts() {
  const hosts = new Set(['127.0.0.1']);
  const explicit = String(process.env.TIWLO_DOCKER_BRIDGE_IP || '').trim();
  if (explicit) hosts.add(explicit);

  // Also bind Docker Compose platform bridge (br-*, excluding tenant br-tiwlovps) automatically
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    if (name === 'br-tiwlovps') continue;
    if (name === 'docker0' || name.startsWith('br-')) {
      for (const iface of entries || []) {
        if (iface.family === 'IPv4' && iface.address) {
          hosts.add(iface.address);
        }
      }
    }
  }
  return Array.from(hosts);
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const bindHosts = resolveDaemonBindHosts();
  for (const host of bindHosts) {
    const srv = createVpsDaemonServer();
    srv.listen(PORT, host, () => {
      console.log(`[TiwloVpsDaemon] Listening on http://${host}:${PORT}`);
    });
  }
  syncHostVpsFirewallAndNat({ force: true }).catch((err) => {
    console.warn('[TiwloVpsDaemon] Initial firewall/NAT sync notice:', err?.message || err);
  });
  const fwTimer = setInterval(() => {
    syncHostVpsFirewallAndNat().catch(() => {});
  }, 10_000);
  if (typeof fwTimer.unref === 'function') fwTimer.unref();
}
