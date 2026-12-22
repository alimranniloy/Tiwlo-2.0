import crypto from 'node:crypto';
import { isPgActive, queryPg } from './postgres.js';
import { SHARED_UBUNTU_RUNTIME_IMAGE } from '../ubuntu/constants.js';
import { DROPLET_IMAGE_CATALOG, DROPLET_REGION_CATALOG } from './cloudCatalogConstants.js';
export { DROPLET_IMAGE_CATALOG, DROPLET_REGION_CATALOG };
import {
  ensureUbuntuTenantSchema,
  reclaimUbuntuTenant,
  registerUbuntuTenant,
  updateUbuntuTenantStatus
} from '../ubuntu/tenantLayout.js';
import {
  adjustNodeActiveDroplets,
  getServerNodeById,
  listServerNodes,
  selectBestClusterNodeForDroplet
} from '../administrator/serverFleetService.js';
import {
  getCustomBuilderConfig,
  getServerOsImageById,
  listServerOsImages,
  listServerPackages,
  resolveEffectivePackageForOrder
} from '../administrator/serverPackageService.js';
import {
  allocateDropletIpv6,
  ensureIpv6PoolSchema,
  formatIpv6SshCommand,
  holdDropletIpAllocations,
  releaseDropletIpAllocations,
  restoreDropletIpAllocations
} from '../ubuntu/ipv6PoolService.js';
import {
  allocateInternalDeviceIp,
  buildDropletNetworkProfile,
  isPublicRoutableIpv4
} from '../ubuntu/sshGatewayService.js';
import {
  ensureDropletBillingSchema,
  initializeMonthlyDropletSubscription,
  rollbackInitialDropletCharge
} from './cloudDropletBilling.js';
import {
  buildSshGatewayUsername,
  destroyDropletOnHost,
  formatGatewaySshCommand,
  getDropletFirewallStatusFromHost,
  getDropletStatsFromHost,
  provisionDropletOnHost,
  resolvePublicSshGatewayHost,
  setDropletPowerOnHost,
  syncDropletsFirewallOnHost
} from '../ubuntu/hostProvisionerClient.js';
import { buildSshRelayMetadata } from '../ubuntu/sshBridgeScripts.js';
import { listDropletDomainsForUser } from '../ubuntu/dropletDomainService.js';

function mapDroplet(row, { node = null } = {}) {
  if (!row) return null;
  const { access_password_hash: _omit, ...safeRow } = row;
  const accessUsername = row.access_username || 'root';
  const sshGatewayUser = row.ssh_gateway_user || buildSshGatewayUsername({ hostname: row.name, dropletId: row.id });
  const sshGatewayHost = resolvePublicSshGatewayHost({ node, droplet: row });
  const sshGatewayCommand = formatGatewaySshCommand({ gatewayUser: sshGatewayUser, gatewayHost: sshGatewayHost });
  const rawSshPort = row.ssh_port ? Number(row.ssh_port) : null;
  const sshPort = sshGatewayCommand ? 22 : rawSshPort || 22;
  const publicIpValid = isPublicRoutableIpv4(row.ip);
  const ipv6 = row.ipv6 || null;
  const internalIp = row.internal_ip || allocateInternalDeviceIp(row.id);
  const sshCommand =
    sshGatewayCommand ||
    (publicIpValid && sshPort && sshPort !== 22
      ? `ssh ${accessUsername}@${row.ip} -p ${sshPort}`
      : publicIpValid
        ? `ssh ${accessUsername}@${row.ip}`
        : ipv6
          ? formatIpv6SshCommand({ username: accessUsername, ipv6, port: sshPort || 22 })
          : null);
  const sshIpv6Command =
    sshGatewayUser && sshGatewayHost && sshGatewayHost.includes(':')
      ? formatGatewaySshCommand({ gatewayUser: sshGatewayUser, gatewayHost: sshGatewayHost })
      : ipv6
        ? formatIpv6SshCommand({ username: accessUsername, ipv6, port: sshPort || 22 })
        : null;
  const sshRelayCommands = buildSshRelayMetadata({
    dropletId: row.id,
    gatewayUser: sshGatewayUser,
    hostname: row.name
  });

  return {
    ...safeRow,
    ip: publicIpValid ? row.ip : sshGatewayHost || 'Unavailable',
    publicIpv4: publicIpValid ? row.ip : null,
    publicIpv4Available: publicIpValid,
    ipv6,
    ipv6Prefix: row.ipv6_prefix || null,
    internalIp,
    userId: row.user_id,
    regionCode: row.region_code,
    accessUsername,
    sshGatewayUser,
    sshGatewayHost,
    sshGatewayCommand,
    sshBridgeUrl: sshRelayCommands?.sshBridgeUrl || null,
    sshPortalUrl: sshRelayCommands?.sshPortalUrl || null,
    sshHttpsUrl: sshRelayCommands?.webConsoleUrl || null,
    sshRelayCommands,
    sshPort,
    sshCommand,
    sshIpv6Command,
    tenantId: row.tenant_id || null,
    nodeId: row.node_id || null,
    monthlyPrice: row.monthly_price !== null && row.monthly_price !== undefined ? Number(row.monthly_price) : null,
    billingCycle: row.billing_cycle || 'monthly',
    nextBillingAt: row.next_billing_at || null,
    graceUntil: row.grace_until || null,
    suspendedAt: row.suspended_at || null,
    purgeAt: row.purge_at || null,
    lastInvoiceId: row.last_invoice_id || null,
    created: row.created || (row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || row.createdAt || new Date().toISOString())),
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at || row.createdAt || new Date().toISOString())
  };
}

function createInputError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function hashServerPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

function normalizeFleetRegionId(rawRegion) {
  const val = String(rawRegion || '').trim().toLowerCase();
  if (!val) return null;
  if (val.includes('dhk') || val.includes('dhaka') || val === 'bd') return 'dhk1';
  if (val.includes('sgp') || val.includes('singapore') || val === 'ap-southeast-1') return 'sgp1';
  if (val.includes('fra') || val.includes('frankfurt') || val === 'eu-central-1') return 'fra1';
  if (val.includes('nyc') || val.includes('new york') || val === 'us-east-1') return 'nyc1';
  if (val.includes('lon') || val.includes('london') || val === 'eu-west-2') return 'lon1';
  if (val.includes('tyo') || val.includes('tokyo') || val === 'ap-northeast-1') return 'tyo1';
  if (val.includes('tor') || val.includes('toronto') || val === 'ca-central-1') return 'tor1';
  return val;
}

function normalizeDetectedOsToCatalogId(rawOs) {
  const val = String(rawOs || '').trim().toLowerCase();
  if (!val) return null;
  if (val.startsWith('ubuntu-24')) return 'ubuntu-24';
  if (val.startsWith('ubuntu-22')) return 'ubuntu-22';
  if (val.startsWith('debian-12')) return 'debian-12';
  if (val.startsWith('almalinux-9') || val.startsWith('rocky-9')) return 'almalinux-9';
  if (val.startsWith('fedora-40')) return 'fedora-40';
  return val;
}

function normalizeFirewallRuleInput(body = {}) {
  const cleanDir = String(body.direction || 'inbound').trim().toLowerCase() === 'outbound' ? 'outbound' : 'inbound';
  const rawProto = String(body.protocol || 'tcp').trim().toLowerCase();
  const cleanProto = ['tcp', 'udp', 'tcp+udp', 'both', 'all', 'icmp'].includes(rawProto)
    ? (rawProto === 'both' || rawProto === 'all' ? 'tcp+udp' : rawProto)
    : 'tcp';
  const rawPort = String(body.port ?? body.portRange ?? body.port_range ?? '').trim();
  let cleanPort = rawPort.replace(/\s+/g, '').replace(':', '-').slice(0, 32);
  if (cleanPort.toLowerCase() === 'all' || cleanPort === '*') {
    cleanPort = '1-65535';
  }
  if (cleanProto === 'icmp') {
    cleanPort = '*';
  } else {
    const m = cleanPort.match(/^(\d{1,5})(?:-(\d{1,5}))?$/);
    if (!m) {
      throw createInputError('Valid port or port range required (e.g. 3478 or 50000-50100).');
    }
    const start = Number.parseInt(m[1], 10);
    const end = m[2] ? Number.parseInt(m[2], 10) : start;
    if (start < 1 || end > 65535 || start > end) {
      throw createInputError('Port numbers must be between 1 and 65535.');
    }
    cleanPort = start === end ? String(start) : `${start}-${end}`;
  }
  const cleanAction = String(body.action || 'allow').trim().toLowerCase() === 'deny' ? 'deny' : 'allow';
  const cleanSource = String(body.source ?? body.sourceCidr ?? body.source_cidr ?? '0.0.0.0/0, ::/0').trim().slice(0, 64) || '0.0.0.0/0, ::/0';
  const cleanDesc = String(body.label ?? body.description ?? '').trim().slice(0, 160);
  const enabled = body.enabled !== false;
  return {
    direction: cleanDir,
    protocol: cleanProto,
    portRange: cleanPort,
    sourceCidr: cleanSource,
    action: cleanAction,
    description: cleanDesc,
    enabled
  };
}

function mapFirewallRuleRow(row) {
  if (!row) return null;
  const port = row.port || row.port_range || '22';
  const source = row.source || row.source_cidr || '0.0.0.0/0, ::/0';
  const action = String(row.action || 'allow').toLowerCase() === 'deny' ? 'deny' : 'allow';
  const label = row.label || row.description || 'Custom Rule';
  return {
    ...row,
    dropletId: row.droplet_id || row.dropletId,
    direction: row.direction || 'inbound',
    protocol: row.protocol || 'tcp',
    port,
    portRange: port,
    source,
    sourceCidr: source,
    action,
    label,
    description: label,
    enabled: row.enabled !== false,
    system: false
  };
}

const RESERVED_SINGLE_INBOUND_PORTS = new Set([22, 25, 53, 80, 443, 853, 2222, 5000, 5001, 5432, 6379, 7100, 9443]);

async function ensureDropletFirewallSchema() {
  await queryPg(`
    CREATE TABLE IF NOT EXISTS cloud_droplet_firewall_rules (
      id VARCHAR(64) PRIMARY KEY,
      droplet_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      direction VARCHAR(16) NOT NULL DEFAULT 'inbound',
      protocol VARCHAR(16) NOT NULL DEFAULT 'tcp',
      port_range VARCHAR(32) NOT NULL,
      source_cidr VARCHAR(64) NOT NULL DEFAULT '0.0.0.0/0, ::/0',
      action VARCHAR(16) NOT NULL DEFAULT 'allow',
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      description VARCHAR(160),
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );
    ALTER TABLE cloud_droplet_firewall_rules ADD COLUMN IF NOT EXISTS action VARCHAR(16) NOT NULL DEFAULT 'allow';
    ALTER TABLE cloud_droplet_firewall_rules ADD COLUMN IF NOT EXISTS enabled BOOLEAN NOT NULL DEFAULT TRUE;
    CREATE TABLE IF NOT EXISTS cloud_droplet_snapshots (
      id VARCHAR(64) PRIMARY KEY,
      droplet_id VARCHAR(64) NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      name VARCHAR(120) NOT NULL,
      size_gb INT DEFAULT 1,
      status VARCHAR(32) DEFAULT 'available',
      created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
    );
  `).catch(() => {});
}

async function ensureDropletTurnApiKeySchema() {
  await queryPg(`
    CREATE TABLE IF NOT EXISTS cloud_droplet_turn_api_keys (
      droplet_id VARCHAR(64) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      token_hash VARCHAR(64) NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      revoked_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_cloud_droplet_turn_api_keys_user
      ON cloud_droplet_turn_api_keys (user_id);
  `);
}

async function syncAllActiveDropletFirewallsToHost() {
  try {
    await ensureDropletFirewallSchema();
    const [dropRes, fwRes] = await Promise.all([
      queryPg(`SELECT id FROM cloud_droplets WHERE LOWER(COALESCE(status, 'active')) <> 'deleted'`),
      queryPg(`SELECT * FROM cloud_droplet_firewall_rules WHERE enabled = TRUE ORDER BY created_at ASC`)
    ]);
    const byDroplet = new Map();
    for (const d of dropRes.rows || []) {
      byDroplet.set(d.id, []);
    }
    for (const row of fwRes.rows || []) {
      if (!byDroplet.has(row.droplet_id)) continue;
      byDroplet.get(row.droplet_id).push(mapFirewallRuleRow(row));
    }
    const payload = Array.from(byDroplet.entries()).map(([dropletId, rules]) => ({ dropletId, rules }));
    return await syncDropletsFirewallOnHost(payload, { replaceAll: true });
  } catch (err) {
    console.warn('[Cloud] Host firewall sync notice:', err?.message || err);
    return { ok: false, error: err?.message || String(err) };
  }
}

export const CloudDB = {
  init() {},

  async getDropletCatalog() {
    const primaryRegionId = normalizeFleetRegionId(process.env.TIWLO_PRIMARY_REGION || 'dhk1') || 'dhk1';
    const availableRegionNodes = new Map([
      [primaryRegionId, 'primary-ubuntu-node']
    ]);
    const availableOsIds = new Set(['ubuntu-24']);
    let clusterPool = null;
    let adminPackages = [];
    let adminImages = [];
    let customBuilder = { enabled: false };

    if (isPgActive()) {
      try {
        const [fleet, pkgsRes, imgsRes, builderCfg] = await Promise.all([
          listServerNodes({ page: 1, pageSize: 200 }),
          listServerPackages({ includeInactive: false, page: 1, pageSize: 100 }).catch(() => ({ packages: [] })),
          listServerOsImages({ onlyAvailable: false }).catch(() => []),
          getCustomBuilderConfig().catch(() => ({ enabled: false }))
        ]);
        adminPackages = pkgsRes.packages || [];
        adminImages = Array.isArray(imgsRes) ? imgsRes : [];
        customBuilder = builderCfg || { enabled: false };

        for (const node of fleet.nodes || []) {
          const st = String(node.status || '').toLowerCase();
          if (!['online', 'healthy', 'connected', 'active', 'degraded'].includes(st)) continue;
          const regionId = normalizeFleetRegionId(node.region);
          if (regionId && !availableRegionNodes.has(regionId)) {
            availableRegionNodes.set(regionId, node.id);
          }
          const primaryOs = normalizeDetectedOsToCatalogId(node.detectedOsId);
          if (primaryOs) availableOsIds.add(primaryOs);
          for (const extraOs of node.capabilities?.osImages || []) {
            const norm = normalizeDetectedOsToCatalogId(extraOs);
            if (norm) availableOsIds.add(norm);
          }
        }
        if (fleet.summary) {
          clusterPool = {
            available: Number(fleet.summary.online || 0) > 0,
            onlineNodesCount: Number(fleet.summary.online || 0)
          };
        }
      } catch {
        // Ignore if server fleet schema is not initialized yet
      }
    }

    const regions = DROPLET_REGION_CATALOG.map((region) => ({
      id: region.id,
      name: region.name,
      code: region.code,
      flag: region.flag,
      flagUrl: region.flagUrl,
      available: availableRegionNodes.has(region.id)
    }));

    const mergedImageMap = new Map(DROPLET_IMAGE_CATALOG.map((img) => [img.id, { ...img }]));
    for (const admImg of adminImages) {
      mergedImageMap.set(admImg.id, {
        ...(mergedImageMap.get(admImg.id) || {}),
        ...admImg,
        badge: admImg.available ? 'Available' : 'Unavailable'
      });
    }

    const images = Array.from(mergedImageMap.values()).map((img) => {
      const adminExplicit = adminImages.find((a) => a.id === img.id);
      const isAvail = adminExplicit ? Boolean(adminExplicit.available) : availableOsIds.has(img.id);
      return {
        id: img.id,
        name: img.name,
        os: img.os,
        version: img.version,
        type: img.type,
        iconUrl: img.iconUrl,
        description: img.description,
        available: isAvail,
        monthlySurchargeUsd: Number(img.monthlySurchargeUsd || 0),
        badge: isAvail ? 'Available' : 'Unavailable'
      };
    });

    const customerPackages = adminPackages.map((pkg) => ({
      id: pkg.id,
      name: pkg.name,
      slug: pkg.slug,
      category: pkg.category,
      description: pkg.description,
      badge: pkg.badge || '',
      displayedVcpus: pkg.displayedVcpus,
      displayedRamGb: pkg.displayedRamGb,
      displayedStorageGb: pkg.displayedStorageGb,
      displayedBandwidthTb: pkg.displayedBandwidthTb,
      vcpus: pkg.displayedVcpus,
      ramGb: pkg.displayedRamGb,
      storageGb: pkg.displayedStorageGb,
      bandwidthTb: pkg.displayedBandwidthTb,
      monthlyPriceUsd: pkg.monthlyPriceUsd,
      monthlyPrice: pkg.monthlyPriceUsd,
      hourlyPriceUsd: pkg.hourlyPriceUsd,
      isPopular: Boolean(pkg.isPopular),
      isActive: Boolean(pkg.isActive),
      sortOrder: pkg.sortOrder
    }));

    return {
      images,
      regions,
      packages: customerPackages,
      customBuilder,
      clusterPool
    };
  },

  async checkDropletAvailability({ userId = null, hostname = '', username = '' } = {}) {
    const cleanHost = String(hostname || '').trim().toLowerCase();
    const cleanUser = String(username || '').trim().toLowerCase();

    const hostResult = {
      value: cleanHost,
      valid: false,
      available: false,
      reason: ''
    };
    if (!cleanHost) {
      hostResult.reason = 'Enter a hostname';
    } else if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(cleanHost)) {
      hostResult.reason = 'Use 3–63 lowercase letters, numbers, or hyphens';
    } else {
      hostResult.valid = true;
      hostResult.available = true;
      hostResult.reason = 'Available';
      if (isPgActive() && userId) {
        try {
          const { rows } = await queryPg(
            `SELECT 1 FROM cloud_droplets WHERE user_id = $1 AND LOWER(name) = $2 LIMIT 1`,
            [userId, cleanHost]
          );
          if (rows.length > 0) {
            hostResult.available = false;
            hostResult.reason = 'Already used in your account';
          }
        } catch {
          // If table isn't ready yet, leave format-valid
        }
      }
    }

    // Because each droplet lives inside its own isolated container namespace
    // with its own dedicated SSH port/IP, any valid Linux username (including 'root')
    // is permitted per droplet without colliding with other users or droplets.
    const userResult = {
      value: cleanUser,
      valid: false,
      available: false,
      reason: ''
    };
    if (!cleanUser) {
      userResult.reason = 'Enter a server username (e.g. root)';
    } else if (!/^[a-z_][a-z0-9_-]{1,31}$/.test(cleanUser)) {
      userResult.reason = 'Use 2–32 lowercase letters, numbers, _ or -';
    } else {
      userResult.valid = true;
      userResult.available = true;
      userResult.reason = 'Isolated per droplet';
    }

    return {
      hostname: hostResult,
      username: userResult
    };
  },

  async getDroplets(userId) {
    if (!userId) return [];
    const { rows } = await queryPg('SELECT * FROM cloud_droplets WHERE user_id = $1 ORDER BY created_at DESC', [userId]);
    return rows.map(mapDroplet);
  },

  async getDropletById(id) {
    const { rows } = await queryPg('SELECT * FROM cloud_droplets WHERE id = $1', [id]);
    return mapDroplet(rows[0]);
  },

  async createDropletTurnApiKey(userId, dropletId) {
    await ensureDropletTurnApiKeySchema();
    const droplet = await this.getDropletById(dropletId);
    if (!droplet || droplet.userId !== userId) return null;
    const token = `twturn_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const { rows } = await queryPg(
      `INSERT INTO cloud_droplet_turn_api_keys (droplet_id, user_id, token_hash, created_at, revoked_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP, NULL)
       ON CONFLICT (droplet_id) DO UPDATE
       SET user_id = EXCLUDED.user_id, token_hash = EXCLUDED.token_hash,
           created_at = CURRENT_TIMESTAMP, revoked_at = NULL
       RETURNING created_at`,
      [dropletId, userId, tokenHash]
    );
    return { token, createdAt: rows[0]?.created_at || new Date().toISOString() };
  },

  async revokeDropletTurnApiKey(userId, dropletId) {
    await ensureDropletTurnApiKeySchema();
    const { rowCount } = await queryPg(
      `UPDATE cloud_droplet_turn_api_keys
       SET revoked_at = CURRENT_TIMESTAMP
       WHERE droplet_id = $1 AND user_id = $2 AND revoked_at IS NULL`,
      [dropletId, userId]
    );
    return rowCount > 0;
  },

  async getDropletTurnApiKeyUser(dropletId, token) {
    await ensureDropletTurnApiKeySchema();
    const clean = String(token || '').trim();
    if (!/^twturn_[A-Za-z0-9_-]{40,64}$/.test(clean)) return null;
    const tokenHash = crypto.createHash('sha256').update(clean).digest('hex');
    const { rows } = await queryPg(
      `SELECT user_id FROM cloud_droplet_turn_api_keys
       WHERE droplet_id = $1 AND token_hash = $2 AND revoked_at IS NULL
       LIMIT 1`,
      [dropletId, tokenHash]
    );
    return rows[0]?.user_id || null;
  },

  async renameDroplet(userId, id, name) {
    const normalizedName = String(name || '').replace(/[\r\n\0<>'"]/g, '').trim();
    if (!normalizedName || normalizedName.length > 255) {
      throw createInputError('Droplet name must be between 1 and 255 characters without HTML or control characters.');
    }
    const { rows } = await queryPg(
      'UPDATE cloud_droplets SET name = $1 WHERE id = $2 AND user_id = $3 RETURNING *',
      [normalizedName, id, userId]
    );
    return mapDroplet(rows[0]);
  },

  async createDroplet(userId, payload = {}) {
    if (!userId) throw createInputError('User authentication is required.');

    const catalog = await this.getDropletCatalog();
    const requestedImage = String(payload.imageId || payload.image || '').trim();
    const selectedImage = catalog.images.find(
      (img) =>
        img.id === requestedImage ||
        img.name.toLowerCase() === requestedImage.toLowerCase() ||
        img.runtimeImage === requestedImage
    );
    if (!selectedImage || !selectedImage.available) {
      throw createInputError('Selected OS image is unavailable. Choose the connected Ubuntu server image.');
    }

    const requestedRegion = String(payload.regionId || payload.regionCode || payload.region || '').trim().toLowerCase();
    const selectedRegion = catalog.regions.find(
      (r) =>
        r.id === requestedRegion ||
        r.code.toLowerCase() === requestedRegion ||
        r.name.toLowerCase() === requestedRegion
    );
    if (!selectedRegion || !selectedRegion.available) {
      throw createInputError('Selected region is currently unavailable on connected servers.');
    }

    const hostname = String(payload.hostname || payload.name || '')
      .trim()
      .toLowerCase();
    const accessUsername = String(payload.username || payload.accessUsername || 'root')
      .trim()
      .toLowerCase();

    const availability = await this.checkDropletAvailability({
      userId,
      hostname,
      username: accessUsername
    });
    if (!availability.hostname.valid) {
      throw createInputError('Hostname must be 3–63 characters using lowercase letters, numbers, or hyphens.');
    }
    if (!availability.hostname.available) {
      throw createInputError('Hostname is already used in your account. Please choose a distinct hostname.', 409);
    }
    if (!availability.username.valid) {
      throw createInputError('Server username must be 2–32 characters (lowercase letters, numbers, underscore, or hyphen).');
    }

    const rawPassword = typeof payload.password === 'string' ? payload.password : '';
    if (rawPassword.length < 8 || rawPassword.length > 128) {
      throw createInputError('Server login password must be between 8 and 128 characters.');
    }

    const resolvedPkg = await resolveEffectivePackageForOrder({
      packageId: payload.packageId || 'pkg-micro',
      vcpus: payload.vcpus,
      ramGb: payload.ramGb,
      storageGb: payload.storageGb,
      imageId: selectedImage.id
    });

    const vcpus = resolvedPkg.displayedVcpus;
    const memory = `${resolvedPkg.displayedRamGb} GB`;
    const storage = `${resolvedPkg.displayedStorageGb} GB NVMe`;
    const storageLimitGb = Math.max(1, resolvedPkg.backendStorageGb);
    const ramLimitMb = Math.max(128, resolvedPkg.backendRamMb);
    const cpuQuotaPercent = resolvedPkg.backendCpuQuotaPct;
    const monthlyPrice = Number(resolvedPkg.monthlyPrice);
    const tags = typeof payload.tags === 'string' ? payload.tags.trim().slice(0, 255) : '';

    const fullImageRecord = await getServerOsImageById(selectedImage.id).catch(() => null);
    const staticImageRecord = DROPLET_IMAGE_CATALOG.find((img) => img.id === selectedImage.id);
    const serverRuntimeImage =
      fullImageRecord?.runtimeImage ||
      staticImageRecord?.runtimeImage ||
      SHARED_UBUNTU_RUNTIME_IMAGE;

    const dropletId = `drp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const uniqueSlug = `${hostname}_${dropletId.slice(-6)}`;

    // Pick best healthy node via weighted load balancer + automatic storage overflow across cluster nodes
    const chosenNode = await selectBestClusterNodeForDroplet({
      requiredStorageGb: storageLimitGb,
      requiredRamGb: Math.max(1, Math.round(ramLimitMb / 1024)),
      regionId: selectedRegion.id,
      imageId: selectedImage.id
    }).catch(() => null);
    const assignedNodeId = chosenNode?.id || 'primary-ubuntu-node';

    await ensureUbuntuTenantSchema();
    const tenant = await registerUbuntuTenant({
      userId,
      tenantSlug: uniqueSlug,
      nodeId: assignedNodeId,
      sharedImage: serverRuntimeImage,
      cpuQuotaPercent,
      ramLimitMb,
      storageLimitGb
    });

    await ensureIpv6PoolSchema().catch(() => {});
    await ensureDropletBillingSchema().catch(() => {});
    await queryPg('ALTER TABLE cloud_droplets ADD COLUMN IF NOT EXISTS ssh_gateway_user VARCHAR(64)').catch(() => {});

    const existingGwRes = await queryPg(
      'SELECT ssh_gateway_user FROM cloud_droplets WHERE ssh_gateway_user IS NOT NULL'
    ).catch(() => ({ rows: [] }));
    const takenGwUsers = new Set(existingGwRes.rows.map((r) => String(r.ssh_gateway_user || '').toLowerCase()));
    const sshGatewayUser = buildSshGatewayUsername({
      hostname,
      dropletId,
      existingUsers: takenGwUsers
    });
    const sshPort = 22;
    const passwordHash = hashServerPassword(rawPassword);
    const nodePublicIpCandidate = chosenNode?.ipAddress || process.env.VITE_SERVER_IPV4 || null;
    const serverIp = isPublicRoutableIpv4(nodePublicIpCandidate) ? nodePublicIpCandidate : 'Unavailable';
    const internalIp = allocateInternalDeviceIp(dropletId);
    const ipv6Alloc = await allocateDropletIpv6({
      nodeId: assignedNodeId,
      dropletId,
      preferredPrefix: chosenNode?.ipv6Address || process.env.VITE_SERVER_IPV6 || null
    }).catch(() => null);
    const dropletIpv6 = ipv6Alloc?.ipv6 || null;
    const dropletIpv6Prefix = ipv6Alloc?.prefix || null;
    const dropletIpv6Suffix = ipv6Alloc?.hostSuffix || null;
    const specs = `${vcpus} vCPU · ${memory} · ${storage}`;

    const { rows } = await queryPg(
      `INSERT INTO cloud_droplets (
         id, user_id, name, specs, vcpus, memory, storage, ip, internal_ip,
         ipv6, ipv6_prefix, ipv6_host_suffix,
         region, region_code, status, image, access_username, access_password_hash,
         ssh_gateway_user, ssh_port, tenant_id, node_id, tags, monthly_price, billing_cycle
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'active', $15, $16, $17, $18, $19, $20, $21, $22, $23, 'monthly')
       RETURNING *`,
      [
        dropletId,
        userId,
        hostname,
        specs,
        vcpus,
        memory,
        storage,
        serverIp,
        internalIp,
        dropletIpv6,
        dropletIpv6Prefix,
        dropletIpv6Suffix,
        `${selectedRegion.name} (${selectedRegion.code})`,
        selectedRegion.code,
        selectedImage.name,
        accessUsername,
        passwordHash,
        sshGatewayUser,
        sshPort,
        tenant.tenantId,
        assignedNodeId,
        tags,
        monthlyPrice
      ]
    );

    await adjustNodeActiveDroplets(assignedNodeId, 1).catch(() => {});

    const mappedDroplet = mapDroplet(rows[0], { node: chosenNode });
    const billingInit = await initializeMonthlyDropletSubscription({
      userId,
      droplet: mappedDroplet,
      monthlyPrice
    });

    if (monthlyPrice > 0 && billingInit?.invoice?.status !== 'paid') {
      await queryPg('DELETE FROM cloud_droplets WHERE id = $1 AND user_id = $2', [dropletId, userId]).catch(() => {});
      await releaseDropletIpAllocations({ dropletId }).catch(() => {});
      await reclaimUbuntuTenant({ tenantId: tenant.tenantId, userId }).catch(() => {});
      await adjustNodeActiveDroplets(assignedNodeId, -1).catch(() => {});
      throw createInputError(
        `Insufficient cloud credits ($${monthlyPrice.toFixed(2)} USD required). Top up your billing wallet to deploy this server.`,
        402
      );
    }

    // Provision the real Ubuntu container and single-port SSH multiplexer account on the host
    try {
      await provisionDropletOnHost({
        dropletId,
        tenantSlug: tenant.tenantSlug,
        hostname,
        sshGatewayUser,
        accessUsername,
        accessPasswordHash: passwordHash,
        ramMb: ramLimitMb,
        cpuLimit: Math.max(0.25, Number((cpuQuotaPercent / 100).toFixed(2)) || 1),
        storageGb: storageLimitGb,
        internalIp,
        status: 'active'
      });
    } catch (hostErr) {
      await rollbackInitialDropletCharge({
        userId,
        cashCreditUsed: billingInit?.chargeBreakdown?.cashCreditUsed || 0,
        promoCreditUsed: billingInit?.chargeBreakdown?.promoCreditUsed || 0,
        invoiceId: billingInit?.invoice?.id || null
      }).catch(() => {});
      await queryPg('DELETE FROM cloud_droplets WHERE id = $1 AND user_id = $2', [dropletId, userId]).catch(() => {});
      await releaseDropletIpAllocations({ dropletId }).catch(() => {});
      await reclaimUbuntuTenant({ tenantId: tenant.tenantId, userId }).catch(() => {});
      await adjustNodeActiveDroplets(assignedNodeId, -1).catch(() => {});
      throw createInputError(
        hostErr?.message || 'Unable to provision real Ubuntu container right now; any deducted credits were returned.',
        hostErr?.statusCode || 503
      );
    }

    const activityId = `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await queryPg(
      `INSERT INTO cloud_activities (id, user_id, action, target, type)
       VALUES ($1, $2, $3, $4, 'droplet')`,
      [activityId, userId, `Provisioned ${selectedImage.name} (${selectedRegion.code})`, hostname]
    ).catch(() => {});

    syncAllActiveDropletFirewallsToHost().catch(() => {});

    return {
      droplet: billingInit?.droplet || mappedDroplet,
      tenant,
      invoice: billingInit?.invoice || null
    };
  },

  async updateDropletStatus(userId, id, status) {
    const cleanStatus = String(status || '').trim().toLowerCase();
    if (!['active', 'stopped'].includes(cleanStatus)) {
      throw createInputError('Droplet status must be active or stopped.');
    }
    const existingRes = await queryPg(
      'SELECT * FROM cloud_droplets WHERE id = $1 AND user_id = $2 LIMIT 1',
      [id, userId]
    );
    const current = existingRes.rows?.[0];
    if (!current) return null;
    const currentStatus = String(current.status || '').toLowerCase();
    const graceExpired = current.grace_until && Date.parse(String(current.grace_until)) <= Date.now();
    if (cleanStatus === 'active' && (currentStatus === 'suspended' || currentStatus === 'purged' || current.suspended_at || graceExpired)) {
      throw createInputError(
        'This server is suspended for unpaid billing or an active policy hold. Add credits to reactivate automatically.',
        402
      );
    }
    await setDropletPowerOnHost(id, cleanStatus === 'active' ? 'start' : 'stop');

    const { rows } = await queryPg(
      'UPDATE cloud_droplets SET status = $1 WHERE id = $2 AND user_id = $3 RETURNING *',
      [cleanStatus, id, userId]
    );
    const updated = rows[0];
    if (!updated) return null;
    if (updated.tenant_id) {
      await updateUbuntuTenantStatus({
        tenantId: updated.tenant_id,
        status: cleanStatus,
        userId
      }).catch(() => {});
    }
    if (cleanStatus === 'stopped') {
      await holdDropletIpAllocations({ dropletId: id }).catch(() => {});
    } else if (cleanStatus === 'active') {
      await restoreDropletIpAllocations({ dropletId: id }).catch(() => {});
    }
    syncAllActiveDropletFirewallsToHost().catch(() => {});
    return mapDroplet(updated);
  },

  async deleteDroplet(userId, id) {
    const preRes = await queryPg(
      `SELECT d.ssh_gateway_user, t.tenant_slug
       FROM cloud_droplets d
       LEFT JOIN system_ubuntu_tenants t ON t.id = d.tenant_id
       WHERE d.id = $1 AND d.user_id = $2
       LIMIT 1`,
      [id, userId]
    ).catch(() => ({ rows: [] }));
    const preRow = preRes.rows?.[0] || null;

    const { rows } = await queryPg(
      'DELETE FROM cloud_droplets WHERE id = $1 AND user_id = $2 RETURNING *',
      [id, userId]
    );
    const removed = rows[0];
    if (!removed) return false;

    await destroyDropletOnHost(id, {
      sshGatewayUser: removed.ssh_gateway_user || preRow?.ssh_gateway_user || null,
      tenantSlug: preRow?.tenant_slug || null
    }).catch((err) => console.warn('[Cloud] Host container cleanup notice:', err?.message || err));
    await releaseDropletIpAllocations({ dropletId: id }).catch(() => {});
    if (removed.tenant_id) {
      await reclaimUbuntuTenant({ tenantId: removed.tenant_id, userId }).catch(() => {});
    }
    if (removed.node_id) {
      await adjustNodeActiveDroplets(removed.node_id, -1).catch(() => {});
    }

    const activityId = `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    await queryPg(
      `INSERT INTO cloud_activities (id, user_id, action, target, type)
       VALUES ($1, $2, $3, $4, 'droplet')`,
      [activityId, userId, `Destroyed droplet and reclaimed ${removed.storage || 'storage'} + IP`, removed.name]
    ).catch(() => {});

    syncAllActiveDropletFirewallsToHost().catch(() => {});

    return true;
  },

  async getDropletDetail(userId, id) {
    const { rows } = await queryPg('SELECT * FROM cloud_droplets WHERE id = $1 AND user_id = $2 LIMIT 1', [id, userId]);
    const row = rows[0];
    if (!row) return null;

    const node = row.node_id ? await getServerNodeById(row.node_id).catch(() => null) : null;
    const droplet = mapDroplet(row, { node });
    const networkProfile = buildDropletNetworkProfile({ droplet, node });
    const liveStats = await getDropletStatsFromHost(id).catch(() => null);

    const [fwRes, snapRes, invRes, ipv6EventsRes, dnsRecords, liveFwStatus] = await Promise.all([
      ensureDropletFirewallSchema().then(() =>
        queryPg('SELECT * FROM cloud_droplet_firewall_rules WHERE droplet_id = $1 AND user_id = $2 ORDER BY created_at DESC', [id, userId])
      ).catch(() => ({ rows: [] })),
      queryPg('SELECT * FROM cloud_droplet_snapshots WHERE droplet_id = $1 AND user_id = $2 ORDER BY created_at DESC', [id, userId]).catch(() => ({ rows: [] })),
      queryPg('SELECT * FROM cloud_droplet_invoices WHERE droplet_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 24', [id, userId]).catch(() => ({ rows: [] })),
      queryPg(
        'SELECT * FROM system_ipv6_change_events WHERE droplet_id = $1 OR (droplet_id IS NULL AND node_id = $2) ORDER BY created_at DESC LIMIT 10',
        [id, row.node_id || 'primary-ubuntu-node']
      ).catch(() => ({ rows: [] })),
      listDropletDomainsForUser({ userId, dropletId: id }).catch(() => []),
      getDropletFirewallStatusFromHost(id).catch(() => null)
    ]);

    const userRules = (fwRes.rows || []).map(mapFirewallRuleRow).filter(Boolean);
    const systemRules = [
      { id: 'default-ssh', direction: 'inbound', protocol: 'tcp', port: String(droplet.sshPort || 22), source: '0.0.0.0/0, ::/0', action: 'allow', label: 'SSH Access (Gateway)', enabled: true, system: true },
      { id: 'default-http', direction: 'inbound', protocol: 'tcp', port: '80', source: '0.0.0.0/0, ::/0', action: 'allow', label: 'HTTP Edge Proxy', enabled: true, system: true },
      { id: 'default-https', direction: 'inbound', protocol: 'tcp', port: '443', source: '0.0.0.0/0, ::/0', action: 'allow', label: 'HTTPS Edge Proxy', enabled: true, system: true },
      { id: 'default-auto-listen', direction: 'inbound', protocol: 'tcp+udp', port: 'Auto (All Listening Ports)', source: '0.0.0.0/0, ::/0', action: 'allow', label: 'Auto-Forwarded Active Services (Excluding Core Ports)', enabled: true, system: true },
      { id: 'default-outbound-udp', direction: 'outbound', protocol: 'udp', port: '1-65535', source: '0.0.0.0/0, ::/0', action: 'allow', label: 'Outbound UDP All Open (STUN/TURN/Media Replies)', enabled: true, system: true }
    ];

    return {
      droplet,
      networkProfile,
      liveStats,
      dnsRecords,
      firewallRules: [...systemRules, ...userRules],
      firewallStatus: liveFwStatus || null,
      snapshots: snapRes.rows,
      invoices: invRes.rows,
      ipv6Events: ipv6EventsRes.rows,
      sslPolicy: 'Managed Edge SSL (Auto HTTPS 443 via Tiwlo Nameservers / Cloudflare) & User-Managed Inside VPS'
    };
  },

  async addDropletFirewallRule(userId, dropletId, body = {}) {
    await ensureDropletFirewallSchema();
    const normalized = normalizeFirewallRuleInput(body);
    if (
      normalized.direction === 'inbound' &&
      normalized.action === 'allow' &&
      !normalized.portRange.includes('-') &&
      RESERVED_SINGLE_INBOUND_PORTS.has(Number(normalized.portRange))
    ) {
      throw createInputError(
        `Port ${normalized.portRange} is reserved by the Tiwlo platform host (use a custom port or Web Domains / SSH Gateway).`
      );
    }
    const id = `fw_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const { rows } = await queryPg(
      `INSERT INTO cloud_droplet_firewall_rules (id, droplet_id, user_id, direction, protocol, port_range, source_cidr, action, enabled, description)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
      [
        id,
        dropletId,
        userId,
        normalized.direction,
        normalized.protocol,
        normalized.portRange,
        normalized.sourceCidr,
        normalized.action,
        normalized.enabled,
        normalized.description
      ]
    );
    const syncResult = await syncAllActiveDropletFirewallsToHost();
    return { ...mapFirewallRuleRow(rows[0]), hostSync: syncResult };
  },

  async toggleDropletFirewallRule(userId, dropletId, ruleId, enabled) {
    await ensureDropletFirewallSchema();
    const nextEnabled = Boolean(enabled);
    const { rows } = await queryPg(
      `UPDATE cloud_droplet_firewall_rules
       SET enabled = $4
       WHERE id = $1 AND droplet_id = $2 AND user_id = $3
       RETURNING *`,
      [ruleId, dropletId, userId, nextEnabled]
    );
    if (!rows[0]) return null;
    const syncResult = await syncAllActiveDropletFirewallsToHost();
    return { ...mapFirewallRuleRow(rows[0]), hostSync: syncResult };
  },

  async applyDropletFirewallPreset(userId, dropletId, { presetId, enabled = true } = {}) {
    await ensureDropletFirewallSchema();
    const presets = {
      'webrtc-turn': [
        { direction: 'inbound', protocol: 'udp', portRange: '3478', description: 'WebRTC STUN/TURN UDP' },
        { direction: 'inbound', protocol: 'udp', portRange: '50000-50100', description: 'WebRTC TURN Media Relay UDP' },
        { direction: 'inbound', protocol: 'tcp', portRange: '3478', description: 'WebRTC STUN/TURN TCP' },
        { direction: 'inbound', protocol: 'tcp', portRange: '5349', description: 'WebRTC TURNS TLS TCP' }
      ],
      'open-all-public': [
        { direction: 'inbound', protocol: 'tcp+udp', portRange: '1024-65535', description: 'Open All Public Ports A-Z' }
      ]
    };
    const specs = presets[String(presetId || '').trim().toLowerCase()];
    if (!specs) {
      throw createInputError('Unknown firewall preset.');
    }

    const nextEnabled = Boolean(enabled);
    const updatedRules = [];
    for (const spec of specs) {
      const { rows: existing } = await queryPg(
        `SELECT * FROM cloud_droplet_firewall_rules
         WHERE droplet_id = $1 AND user_id = $2 AND direction = $3 AND protocol = $4 AND port_range = $5
         LIMIT 1`,
        [dropletId, userId, spec.direction, spec.protocol, spec.portRange]
      );
      if (existing[0]) {
        const { rows } = await queryPg(
          `UPDATE cloud_droplet_firewall_rules SET enabled = $2, action = 'allow', description = $3 WHERE id = $1 RETURNING *`,
          [existing[0].id, nextEnabled, spec.description]
        );
        if (rows[0]) updatedRules.push(mapFirewallRuleRow(rows[0]));
      } else if (nextEnabled) {
        const id = `fw_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
        const { rows } = await queryPg(
          `INSERT INTO cloud_droplet_firewall_rules (id, droplet_id, user_id, direction, protocol, port_range, source_cidr, action, enabled, description)
           VALUES ($1, $2, $3, $4, $5, $6, '0.0.0.0/0, ::/0', 'allow', TRUE, $7) RETURNING *`,
          [id, dropletId, userId, spec.direction, spec.protocol, spec.portRange, spec.description]
        );
        if (rows[0]) updatedRules.push(mapFirewallRuleRow(rows[0]));
      }
    }

    const syncResult = await syncAllActiveDropletFirewallsToHost();
    return { presetId, enabled: nextEnabled, rules: updatedRules, hostSync: syncResult };
  },

  async removeDropletFirewallRule(userId, dropletId, ruleId) {
    await ensureDropletFirewallSchema();
    const { rowCount } = await queryPg(
      'DELETE FROM cloud_droplet_firewall_rules WHERE id = $1 AND droplet_id = $2 AND user_id = $3',
      [ruleId, dropletId, userId]
    );
    if (rowCount > 0) {
      await syncAllActiveDropletFirewallsToHost();
      return true;
    }
    return false;
  },

  async createDropletSnapshot(userId, dropletId, name = null) {
    const cleanName = String(name || `snap-${new Date().toISOString().slice(0, 10)}`).trim().slice(0, 120);
    const id = `snp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const { rows } = await queryPg(
      `INSERT INTO cloud_droplet_snapshots (id, droplet_id, user_id, name, size_gb, status)
       VALUES ($1, $2, $3, $4, 2, 'available') RETURNING *`,
      [id, dropletId, userId, cleanName]
    );
    return rows[0];
  },

  async removeDropletSnapshot(userId, dropletId, snapId) {
    const { rowCount } = await queryPg(
      'DELETE FROM cloud_droplet_snapshots WHERE id = $1 AND droplet_id = $2 AND user_id = $3',
      [snapId, dropletId, userId]
    );
    return rowCount > 0;
  },

  async getCloudActivities(userId) {
    if (!userId) return [];
    const { rows } = await queryPg('SELECT * FROM cloud_activities WHERE user_id = $1 ORDER BY created_at DESC LIMIT 10', [userId]);
    return rows.map((row) => {
      const rawTime = row.created_at || row.createdAt || row.time;
      const isoTime = rawTime instanceof Date
        ? rawTime.toISOString()
        : String(rawTime || new Date().toISOString());
      return {
        ...row,
        action: row.action || 'Workspace activity',
        target: row.target || '',
        type: row.type || 'cloud',
        time: row.time || isoTime,
        userId: row.user_id,
        createdAt: isoTime
      };
    });
  },

  async getPopularImages() {
    return DROPLET_IMAGE_CATALOG.slice(0, 5).map((img) => ({
      id: img.id,
      name: img.name,
      os: img.os,
      version: img.version,
      icon: img.os.toLowerCase(),
      iconUrl: img.iconUrl,
      available: img.available,
      featured: img.available
    }));
  },

  async getCloudMetrics(userId) {
    const droplets = await this.getDroplets(userId);
    const totalVcpus = droplets.reduce((sum, row) => sum + Number(row.vcpus || 0), 0);
    const totalStorage = droplets.reduce((sum, row) => sum + (parseFloat(row.storage) || 0), 0);
    return {
      totalDroplets: droplets.length,
      totalVcpus,
      totalStorage: totalStorage + ' GB',
      dropletsGrowth: '',
      vcpusGrowth: '',
      storageGrowth: '',
      totalBandwidth: 'Unavailable',
      bandwidthGrowth: '',
      cpuPercent: null,
      memoryPercent: null,
      storagePercent: null,
      bandwidthPercent: null,
      cpuUsed: 'Unavailable',
      memoryUsed: 'Unavailable',
      storageUsed: 'Unavailable',
      bandwidthUsed: 'Unavailable'
    };
  },

  async getCloudDashboardData(userId) {
    const [metrics, droplets, activities, popularImages, catalog] = await Promise.all([
      this.getCloudMetrics(userId),
      this.getDroplets(userId),
      this.getCloudActivities(userId),
      this.getPopularImages(),
      this.getDropletCatalog()
    ]);

    return {
      metrics,
      droplets,
      activities,
      popularImages,
      catalog
    };
  }
};
