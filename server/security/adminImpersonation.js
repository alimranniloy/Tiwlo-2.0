import crypto from 'node:crypto';
import '../config/loadRootEnv.js';
import { PLATFORM_CONFIG } from '../config/platformConfig.js';
import { queryPg } from '../db/postgres.js';
import { MasterDB } from '../db/multiTenant.js';
import { recordSecurityEvent } from '../db/securityPersistence.js';
import { isSuperAdminAccount } from '../administrator/identityRiskGraph.js';
import { getCandidateSessionTokens } from './sessionMetadata.js';

export const IMPERSONATION_COOKIE_NAME = 'tiwlo_admin_impersonation';
export const IMPERSONATION_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const SEAL_AAD = Buffer.from('tiwlo:admin:impersonation:v1', 'utf8');
const DEV_FALLBACK_SECRET = crypto.randomBytes(32).toString('hex');

export const ADMIN_IMPERSONATION_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS admin_impersonation_sessions (
    id VARCHAR(80) PRIMARY KEY,
    admin_user_id VARCHAR(64) NOT NULL,
    admin_session_hash CHAR(64) NOT NULL,
    target_user_id VARCHAR(64) NOT NULL,
    impersonated_session_hash CHAR(64) NOT NULL UNIQUE,
    ip_address VARCHAR(128),
    user_agent TEXT,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    revoked_at TIMESTAMP WITH TIME ZONE,
    revoked_reason VARCHAR(64),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_admin_imp_session_hash
    ON admin_impersonation_sessions(impersonated_session_hash);
  CREATE INDEX IF NOT EXISTS idx_admin_imp_expires
    ON admin_impersonation_sessions(expires_at);
`;

function resolveSecretMaterial(explicitSecret) {
  const candidate = String(
    explicitSecret ||
    process.env.SECURITY_SECRET ||
    process.env.SESSION_SECRET ||
    ''
  );
  if (process.env.NODE_ENV === 'production' && candidate.length < 32) {
    throw new Error(
      'FATAL SECURITY ERROR: SECURITY_SECRET must be at least 32 characters for admin impersonation.'
    );
  }
  if (candidate.length >= 16) return candidate;
  return DEV_FALLBACK_SECRET;
}

function deriveEncryptionKey(secretMaterial) {
  return crypto
    .createHash('sha256')
    .update(`tiwlo:admin-impersonation:aes-256-gcm:v1:${secretMaterial}`)
    .digest();
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || '')).digest('hex');
}

function timingSafeEqualHex(a, b) {
  const strA = String(a || '').toLowerCase();
  const strB = String(b || '').toLowerCase();
  if (!strA || strA.length !== strB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(strA, 'utf8'), Buffer.from(strB, 'utf8'));
  } catch {
    return false;
  }
}

export function parseCookieHeader(header) {
  if (typeof header !== 'string' || !header.trim()) return {};
  const result = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function extractImpersonationCookieToken(req) {
  if (!req) return '';
  const fromCookies = req.cookies?.[IMPERSONATION_COOKIE_NAME];
  if (typeof fromCookies === 'string' && fromCookies.trim()) {
    return fromCookies.trim();
  }
  const parsed = parseCookieHeader(req.headers?.cookie);
  const fromHeader = parsed[IMPERSONATION_COOKIE_NAME];
  return typeof fromHeader === 'string' ? fromHeader.trim() : '';
}

export function getImpersonationCookieOptions(req, platformConfig = PLATFORM_CONFIG) {
  const isSecure =
    process.env.NODE_ENV === 'production' ||
    Boolean(req?.secure) ||
    req?.headers?.['x-forwarded-proto'] === 'https';
  const host = String(req?.headers?.host || req?.hostname || '')
    .toLowerCase()
    .replace(/:\d+$/, '');
  const cookieDomain = [
    platformConfig?.primaryDomain,
    platformConfig?.freeSubdomainDomain
  ]
    .filter(Boolean)
    .find((domain) => host === domain || host.endsWith(`.${domain}`));

  return {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'lax',
    path: '/',
    ...(cookieDomain ? { domain: `.${cookieDomain}` } : {})
  };
}

export function clearImpersonationCookie(res, req, platformConfig = PLATFORM_CONFIG) {
  if (!res || typeof res.clearCookie !== 'function') return;
  const cookieOptions = getImpersonationCookieOptions(req, platformConfig);
  const hostCookieOptions = { ...cookieOptions };
  delete hostCookieOptions.domain;
  res.clearCookie(IMPERSONATION_COOKIE_NAME, cookieOptions);
  res.clearCookie(IMPERSONATION_COOKIE_NAME, hostCookieOptions);
  res.clearCookie(IMPERSONATION_COOKIE_NAME);
}

export function setImpersonationCookie(
  res,
  req,
  sealedValue,
  expiresAtMs,
  platformConfig = PLATFORM_CONFIG
) {
  if (!res || typeof res.cookie !== 'function') return;
  clearImpersonationCookie(res, req, platformConfig);
  const opts = {
    ...getImpersonationCookieOptions(req, platformConfig),
    maxAge: Math.max(60_000, Number(expiresAtMs) - Date.now())
  };
  res.cookie(IMPERSONATION_COOKIE_NAME, sealedValue, opts);
}

export function clearActiveStoreCookie(res, req, platformConfig = PLATFORM_CONFIG) {
  if (!res || typeof res.clearCookie !== 'function') return;
  const cookieOptions = getImpersonationCookieOptions(req, platformConfig);
  const hostCookieOptions = { ...cookieOptions };
  delete hostCookieOptions.domain;
  res.clearCookie('tiwlo_active_store', cookieOptions);
  res.clearCookie('tiwlo_active_store', hostCookieOptions);
  res.clearCookie('tiwlo_active_store');
}

function defaultSetSessionCookie(res, req, sessionToken, platformConfig = PLATFORM_CONFIG) {
  if (!res || typeof res.cookie !== 'function') return;
  const cookieOptions = getImpersonationCookieOptions(req, platformConfig);
  const hostCookieOptions = { ...cookieOptions };
  delete hostCookieOptions.domain;
  for (const domain of new Set([platformConfig?.cookieDomain, platformConfig?.primaryDomain].filter(Boolean))) {
    res.clearCookie('tiwlo_session', { path: '/', domain, secure: cookieOptions.secure, sameSite: 'lax' });
  }
  res.clearCookie('tiwlo_session', { path: '/', secure: cookieOptions.secure, sameSite: 'lax' });
  res.clearCookie('tiwlo_session');
  res.clearCookie('tiwlo_host_session', cookieOptions);
  res.clearCookie('tiwlo_host_session', hostCookieOptions);
  res.clearCookie('tiwlo_host_session');
  res.cookie('tiwlo_host_session', sessionToken, {
    ...cookieOptions,
    maxAge: 30 * 24 * 60 * 60 * 1000
  });
}

function isAdminRole(user) {
  if (!user) return false;
  return user.role === 'admin' || user.role === 'super_admin' || isSuperAdminAccount(user);
}

function isSuperAdminUser(user) {
  if (!user) return false;
  return user.role === 'super_admin' || isSuperAdminAccount(user);
}

function createHttpError(statusCode, message, code = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function assertNotCrossSiteRequest(req) {
  const fetchSite = String(req?.headers?.['sec-fetch-site'] || '').trim().toLowerCase();
  if (fetchSite === 'cross-site') {
    throw createHttpError(
      403,
      'Cross-site requests are not permitted for impersonation control.',
      'CROSS_SITE_BLOCKED'
    );
  }
}

export function sanitizeUserForSessionResponse(user) {
  if (!user) return null;
  const tiwiId = user.tiwiId || user.storeId || null;
  return {
    id: user.id,
    tiwiId,
    storeId: tiwiId,
    storeName: user.storeName || '',
    name: user.name || user.storeName || 'Tiwlo User',
    avatar: user.avatar || '/favicon.png',
    coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
    email: user.email,
    identityVerified: user.identityVerified === true,
    identityVerificationRequired: user.identityVerificationRequired === true,
    addressVerified: user.addressVerified === true,
    role: user.role || 'owner',
    authMethod: user.authMethod || 'credentials',
    planId: user.planId,
    planName: user.planName,
    subdomain: user.subdomain,
    billingDetails: user.billingDetails,
    credits: user.credits !== undefined ? user.credits : 0
  };
}

export async function ensureAdminImpersonationSchema(queryable = null) {
  if (queryable && typeof queryable.query === 'function') {
    await queryable.query(ADMIN_IMPERSONATION_SCHEMA_SQL);
    return;
  }
  await queryPg(ADMIN_IMPERSONATION_SCHEMA_SQL);
}

export function createAdminImpersonationService(deps = {}) {
  const resolveQuery = () => deps.queryPg || queryPg;
  const resolveMasterDb = () => deps.masterDb || MasterDB;
  const resolveAuditEvent = () => deps.recordSecurityEvent || recordSecurityEvent;
  const resolvePlatformConfig = () => deps.platformConfig || PLATFORM_CONFIG;
  const now = deps.now || (() => Date.now());
  const ttlMs = Number.isFinite(Number(deps.ttlMs)) && Number(deps.ttlMs) > 0
    ? Number(deps.ttlMs)
    : IMPERSONATION_TTL_MS;
  const key = deriveEncryptionKey(resolveSecretMaterial(deps.secret));
  const checkStaffActive = typeof deps.verifyAdminActive === 'function'
    ? deps.verifyAdminActive
    : null;

  let schemaPromise = null;

  async function ensureSchema() {
    if (!schemaPromise) {
      schemaPromise = Promise.resolve()
        .then(() => resolveQuery()(ADMIN_IMPERSONATION_SCHEMA_SQL))
        .catch((err) => {
          schemaPromise = null;
          throw err;
        });
    }
    return schemaPromise;
  }

  function sealPayload(payload) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(SEAL_AAD);
    const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${ciphertext.toString('base64url')}`;
  }

  function unsealPayload(sealedToken) {
    if (typeof sealedToken !== 'string' || !sealedToken.startsWith('v1.')) {
      return null;
    }
    const parts = sealedToken.split('.');
    if (parts.length !== 4) return null;
    try {
      const iv = Buffer.from(parts[1], 'base64url');
      const tag = Buffer.from(parts[2], 'base64url');
      const ciphertext = Buffer.from(parts[3], 'base64url');
      if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) {
        return null;
      }
      const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
      decipher.setAAD(SEAL_AAD);
      decipher.setAuthTag(tag);
      const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const parsed = JSON.parse(plaintext.toString('utf8'));
      if (
        !parsed ||
        parsed.v !== 1 ||
        typeof parsed.impId !== 'string' ||
        !parsed.impId ||
        typeof parsed.adminUserId !== 'string' ||
        !parsed.adminUserId ||
        typeof parsed.adminSessionToken !== 'string' ||
        !parsed.adminSessionToken ||
        typeof parsed.adminSessionHash !== 'string' ||
        typeof parsed.targetUserId !== 'string' ||
        !parsed.targetUserId ||
        typeof parsed.impersonatedSessionHash !== 'string' ||
        !Number.isFinite(Number(parsed.exp))
      ) {
        return null;
      }
      if (Number(parsed.exp) <= now()) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  async function safeRevokeRecord(impId, reason) {
    if (!impId) return;
    try {
      await ensureSchema();
      await resolveQuery()(
        `UPDATE admin_impersonation_sessions
         SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP),
             revoked_reason = COALESCE(revoked_reason, $2)
         WHERE id = $1`,
        [String(impId), String(reason || 'invalidated').slice(0, 64)]
      );
    } catch {
      // Non-fatal cleanup error
    }
  }

  async function resolveImpersonation({ req, activeUserId = null, activeSessionToken = null }) {
    const rawCookie = extractImpersonationCookieToken(req);
    if (!rawCookie || !activeSessionToken) return null;

    const payload = unsealPayload(rawCookie);
    if (!payload) return null;

    const activeTokenHash = sha256Hex(activeSessionToken);
    if (!timingSafeEqualHex(activeTokenHash, payload.impersonatedSessionHash)) {
      return null;
    }
    if (
      activeUserId !== null &&
      activeUserId !== undefined &&
      String(activeUserId) !== String(payload.targetUserId)
    ) {
      return null;
    }

    await ensureSchema();
    const dbRes = await resolveQuery()(
      `SELECT id, admin_user_id, admin_session_hash, target_user_id, impersonated_session_hash, expires_at, revoked_at
       FROM admin_impersonation_sessions
       WHERE id = $1 AND impersonated_session_hash = $2
       LIMIT 1`,
      [payload.impId, payload.impersonatedSessionHash]
    );
    const row = dbRes?.rows?.[0];
    if (!row || row.revoked_at) return null;
    if (new Date(row.expires_at).getTime() <= now()) {
      await safeRevokeRecord(row.id, 'expired');
      return null;
    }
    if (
      String(row.admin_user_id) !== String(payload.adminUserId) ||
      String(row.target_user_id) !== String(payload.targetUserId) ||
      !timingSafeEqualHex(row.admin_session_hash, payload.adminSessionHash)
    ) {
      await safeRevokeRecord(row.id, 'mismatch');
      return null;
    }

    const adminSession = await resolveMasterDb().getSession(payload.adminSessionToken, req).catch(() => null);
    const adminUser = adminSession?.user || null;
    if (
      !adminUser ||
      adminUser.isBanned ||
      String(adminUser.id) !== String(payload.adminUserId) ||
      !isAdminRole(adminUser)
    ) {
      await safeRevokeRecord(row.id, 'admin_session_invalid');
      return null;
    }

    if (checkStaffActive) {
      const stillActive = await checkStaffActive(adminUser, req).catch(() => false);
      if (!stillActive) {
        await safeRevokeRecord(row.id, 'admin_access_revoked');
        return null;
      }
    }

    return {
      impersonationId: payload.impId,
      targetUserId: payload.targetUserId,
      impersonatedSessionToken: activeSessionToken,
      adminSessionToken: payload.adminSessionToken,
      adminUser,
      publicInfo: {
        active: true,
        id: payload.impId,
        adminUserId: adminUser.id,
        adminName: adminUser.name || adminUser.storeName || 'Administrator',
        adminEmail: adminUser.email || null,
        targetUserId: payload.targetUserId,
        expiresAt: new Date(payload.exp).toISOString()
      }
    };
  }

  async function startImpersonation({
    adminUser,
    adminSessionToken,
    targetUserId,
    req,
    res,
    setSessionCookie
  }) {
    assertNotCrossSiteRequest(req);
    if (!adminUser || !adminSessionToken || !isAdminRole(adminUser) || adminUser.isBanned) {
      throw createHttpError(401, 'Unauthorized. Active administrator session required.');
    }

    // Prevent nested impersonation sessions
    const existingCookie = unsealPayload(extractImpersonationCookieToken(req));
    if (existingCookie && timingSafeEqualHex(sha256Hex(adminSessionToken), existingCookie.impersonatedSessionHash)) {
      throw createHttpError(
        409,
        'Exit your current user impersonation session before switching to another user.',
        'IMPERSONATION_ALREADY_ACTIVE'
      );
    }

    const masterDb = resolveMasterDb();
    const platformConfig = resolvePlatformConfig();
    const targetUser = await masterDb.findUserByIdentifier(targetUserId);
    if (!targetUser) {
      throw createHttpError(404, 'User not found in system.');
    }
    if (String(targetUser.id) === String(adminUser.id)) {
      throw createHttpError(400, 'You are already signed in to your administrator account.');
    }
    if (isSuperAdminUser(targetUser)) {
      throw createHttpError(403, 'Super Administrator accounts cannot be impersonated.');
    }
    if (targetUser.role === 'admin' && !isSuperAdminUser(adminUser)) {
      throw createHttpError(403, 'Only a super administrator can log in as another administrator.');
    }

    await ensureSchema();

    const targetTiwiId = targetUser.tiwiId || targetUser.storeId || null;
    const { sessionToken: userSessionToken } = await masterDb.createSession(
      targetUser.id,
      targetTiwiId,
      targetUser.email,
      req
    );
    if (!userSessionToken) {
      throw createHttpError(503, 'Could not initialize user session.');
    }

    const impId = `imp_${crypto.randomBytes(16).toString('hex')}`;
    const currentNow = now();
    const expiresAtMs = currentNow + ttlMs;
    const adminSessionHash = sha256Hex(adminSessionToken);
    const impersonatedSessionHash = sha256Hex(userSessionToken);
    const clientIp = req?.ip || req?.socket?.remoteAddress || null;
    const userAgent = typeof req?.headers?.['user-agent'] === 'string'
      ? req.headers['user-agent'].slice(0, 512)
      : null;

    await resolveQuery()(
      `INSERT INTO admin_impersonation_sessions
         (id, admin_user_id, admin_session_hash, target_user_id, impersonated_session_hash, ip_address, user_agent, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        impId,
        String(adminUser.id),
        adminSessionHash,
        String(targetUser.id),
        impersonatedSessionHash,
        clientIp ? String(clientIp).slice(0, 128) : null,
        userAgent,
        new Date(expiresAtMs).toISOString()
      ]
    );

    const sealedCookie = sealPayload({
      v: 1,
      impId,
      adminUserId: String(adminUser.id),
      adminSessionToken: String(adminSessionToken),
      adminSessionHash,
      targetUserId: String(targetUser.id),
      impersonatedSessionHash,
      exp: expiresAtMs
    });

    const cookieSetter = setSessionCookie || ((r, rq, tok) => defaultSetSessionCookie(r, rq, tok, platformConfig));
    cookieSetter(res, req, userSessionToken);
    setImpersonationCookie(res, req, sealedCookie, expiresAtMs, platformConfig);
    clearActiveStoreCookie(res, req, platformConfig);

    await resolveAuditEvent()({
      eventType: 'admin.impersonation_started',
      severity: 'warning',
      userId: adminUser.id,
      subject: targetUser.email || targetUser.id,
      ip: clientIp,
      userAgent,
      details: {
        impId,
        adminEmail: adminUser.email || '',
        targetUserId: targetUser.id,
        targetRole: targetUser.role || 'owner'
      }
    }).catch(() => {});

    const publicInfo = {
      active: true,
      id: impId,
      adminUserId: adminUser.id,
      adminName: adminUser.name || adminUser.storeName || 'Administrator',
      adminEmail: adminUser.email || null,
      targetUserId: targetUser.id,
      expiresAt: new Date(expiresAtMs).toISOString()
    };

    return {
      sessionToken: userSessionToken,
      tiwiId: targetTiwiId,
      storeId: targetTiwiId,
      user: {
        ...sanitizeUserForSessionResponse(targetUser),
        isBanned: Boolean(targetUser.isBanned),
        banReason: targetUser.banReason || '',
        impersonation: publicInfo
      },
      impersonation: publicInfo
    };
  }

  async function exitImpersonation({ req, res, setSessionCookie }) {
    assertNotCrossSiteRequest(req);

    const rawCookie = extractImpersonationCookieToken(req);
    if (!rawCookie) {
      throw createHttpError(403, 'No active administrator impersonation session found.', 'IMPERSONATION_NOT_ACTIVE');
    }

    const masterDb = resolveMasterDb();
    const platformConfig = resolvePlatformConfig();
    const candidates = getCandidateSessionTokens(req);
    let resolved = null;
    let matchedUserToken = null;
    let matchedTargetUser = null;

    for (const candidate of candidates) {
      const sessionData = await masterDb.getSession(candidate, req).catch(() => null);
      if (!sessionData?.user) continue;
      const attempt = await resolveImpersonation({
        req,
        activeUserId: sessionData.user.id,
        activeSessionToken: candidate
      });
      if (attempt) {
        resolved = attempt;
        matchedUserToken = candidate;
        matchedTargetUser = sessionData.user;
        break;
      }
    }

    if (!resolved) {
      clearImpersonationCookie(res, req, platformConfig);
      throw createHttpError(
        403,
        'Impersonation verification failed or the administrator session has expired.',
        'IMPERSONATION_INVALID'
      );
    }

    await safeRevokeRecord(resolved.impersonationId, 'admin_exited');
    if (matchedUserToken) {
      await masterDb.deleteSession(matchedUserToken).catch(() => {});
    }

    clearImpersonationCookie(res, req, platformConfig);
    clearActiveStoreCookie(res, req, platformConfig);
    const cookieSetter = setSessionCookie || ((r, rq, tok) => defaultSetSessionCookie(r, rq, tok, platformConfig));
    cookieSetter(res, req, resolved.adminSessionToken);

    const clientIp = req?.ip || req?.socket?.remoteAddress || null;
    const userAgent = typeof req?.headers?.['user-agent'] === 'string'
      ? req.headers['user-agent'].slice(0, 512)
      : null;

    await resolveAuditEvent()({
      eventType: 'admin.impersonation_ended',
      severity: 'info',
      userId: resolved.adminUser.id,
      subject: matchedTargetUser?.email || resolved.targetUserId,
      ip: clientIp,
      userAgent,
      details: {
        impId: resolved.impersonationId,
        targetUserId: resolved.targetUserId,
        adminEmail: resolved.adminUser.email || ''
      }
    }).catch(() => {});

    const tiwiId = resolved.adminUser.tiwiId || resolved.adminUser.storeId || null;
    return {
      success: true,
      sessionToken: resolved.adminSessionToken,
      tiwiId,
      storeId: tiwiId,
      user: sanitizeUserForSessionResponse(resolved.adminUser),
      redirectPath: '/administrator/customers'
    };
  }

  async function revokeOnLogout({ req, res, sessionTokens = [] }) {
    const platformConfig = resolvePlatformConfig();
    const rawCookie = extractImpersonationCookieToken(req);
    const unsealed = rawCookie ? unsealPayload(rawCookie) : null;
    clearImpersonationCookie(res, req, platformConfig);
    clearActiveStoreCookie(res, req, platformConfig);

    const tokenHashes = (sessionTokens || [])
      .filter((t) => typeof t === 'string' && t.trim())
      .map((t) => sha256Hex(t.trim()));

    if (!unsealed?.impId && tokenHashes.length === 0) return;

    try {
      await ensureSchema();
      await resolveQuery()(
        `UPDATE admin_impersonation_sessions
         SET revoked_at = COALESCE(revoked_at, CURRENT_TIMESTAMP),
             revoked_reason = COALESCE(revoked_reason, 'user_logout')
         WHERE revoked_at IS NULL
           AND (
             ($1::text IS NOT NULL AND id = $1)
             OR (array_length($2::char(64)[], 1) IS NOT NULL AND impersonated_session_hash = ANY($2::char(64)[]))
           )`,
        [unsealed?.impId || null, tokenHashes]
      );
    } catch {
      // Non-fatal cleanup error
    }
  }

  return {
    ensureSchema,
    sealPayload,
    unsealPayload,
    startImpersonation,
    resolveImpersonation,
    exitImpersonation,
    revokeOnLogout
  };
}

export const defaultAdminImpersonationService = createAdminImpersonationService();

export const startAdminImpersonation = (args) => defaultAdminImpersonationService.startImpersonation(args);
export const resolveActiveImpersonationForRequest = (args) =>
  defaultAdminImpersonationService.resolveImpersonation(args);
export const exitAdminImpersonation = (args) => defaultAdminImpersonationService.exitImpersonation(args);
export const revokeImpersonationOnLogout = (args) => defaultAdminImpersonationService.revokeOnLogout(args);
