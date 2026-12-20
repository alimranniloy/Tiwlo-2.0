import express from 'express';
import crypto from 'node:crypto';
import { MasterDB } from '../db/multiTenant.js';
import { identityReviewStore } from '../db/identityReviewStore.js';
import { hasUnverifiedSsoIdentity } from '../security/authGuards.js';
import {
  BruteForceShield,
  SsoSecurity
} from '../security/cryptoSecurity.js';
import {
  completeMfaSetupWithRust,
  hashPasswordWithRust,
  verifyPasswordWithRust
} from '../security/rustAuthSessionClient.js';
import {
  consumeSecureGrant,
  completeEmailVerificationWithRust,
  completeMfaLoginWithRust,
  createSecureGrant,
  generateSecureOtp,
  verifySecureOtp,
  getOtpSession,
  deleteOtpSession,
  sendTwoFactorOtpEmail,
  sendSignupVerificationOtpEmail,
  sendPasswordResetOtpEmail,
  sendLoginActivityAlertEmail,
  getEmailConfig,
  verifySmtpConnection,
  sendTiwloEmail
} from '../db/emailService.js';
import { listEmailDeliveries } from '../db/securityPersistence.js';
import { renderBaseEmail } from '../email/index.js';
import { logActivity } from '../db/storeDataAdapter.js';
import { requireAdmin } from '../administrator/adminRoutes.js';
import { enforceStaffIpForLogin } from '../administrator/staffSecurityService.js';
import { SocialDB } from '../social/socialDb.js';
import { getNewsEmailBrandConfig, listConfiguredNewsHostVariants, refreshNewsHostCache, resolveNewsHostAsync } from '../news/newsDb.js';

async function resolveAuthEmailBrand(req) {
  try {
    const rawHost = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
    const match = await resolveNewsHostAsync(rawHost);
    if (match) {
      return getNewsEmailBrandConfig(match);
    }
    const originHeader = String(req?.headers?.origin || req?.headers?.referer || '').trim();
    if (originHeader) {
      const originHost = new URL(originHeader).hostname;
      const originMatch = await resolveNewsHostAsync(originHost);
      if (originMatch) {
        return getNewsEmailBrandConfig(originMatch);
      }
    }
  } catch {
    // Fallback to default Tiwlo brand
  }
  return null;
}
import { PLATFORM_CONFIG } from '../config/platformConfig.js';
import {
  getWebSsoBridgeUrl,
  isAllowedSocialReturnUrl,
  isPickMobileSsoReturnUrl,
  MOBILE_APP_SSO_RETURN_TO,
  isAllowedWebSsoReturnUrl
} from '../security/webSsoReturnUrl.js';
import {
  createPickAppealSession,
  createPickMobileHandoff,
  isValidPickCodeChallenge
} from '../../pick/routes.js';
import { getCandidateSessionTokens } from '../security/sessionMetadata.js';
import { recordSecurityEvent } from '../db/securityPersistence.js';
import {
  securityLimiters,
  registrationGuards,
  pickRegistrationGuards
} from '../plugins/security/index.js';
import {
  normalizePhoneIdentifier,
  normalizeSignupEmail,
  isDuplicateAccountError,
  isDuplicatePhoneError,
  isDuplicateBrowserError
} from '../security/signupIdentity.js';
import { recordDuplicateSignupSignal } from '../security/signupBrowser.js';
import { blockBannedDeviceMiddleware, recordDeviceIdentityLink } from '../security/freeTierAbuseGuard.js';
import { evaluateMultiAccountStepUpRisk } from '../security/identityVerificationEngine.js';
import { recordSuccessfulLoginDevice } from '../security/loginRisk.js';
import { getUserTwoFactorStatus, verifyUserTotpOrRecoveryCode } from './userAccountRoutes.js';
import { requireRecentReauth } from '../security/recentReauth.js';
import { getPgPool, queryPg } from '../db/postgres.js';
import {
  exitAdminImpersonation,
  resolveActiveImpersonationForRequest,
  revokeImpersonationOnLogout
} from '../security/adminImpersonation.js';
import {
  isValidLiveLocation,
  reverseGeocodeAddress
} from '../db/addressVerification.js';
import { getGoogleMapsApiKey } from '../db/googleMapsSettings.js';
import {
  findOrCreateSocialUser,
  getSocialCallbackUrl,
  getSocialProviderCredentials,
  getSocialProviderStatuses,
  getSocialStateCookieOptions
} from '../security/socialAuth.js';

const router = express.Router();

function requiresPickAddressVerification(req, user) {
  return (
    req.body?.clientSource === 'pick_app' ||
    user.authMethod === 'pick_credentials'
  ) && user.addressVerified !== true;
}

router.post('/auth/pick-address-verification', securityLimiters.addressVerification, async (req, res) => {
  const { tempToken, latitude, longitude, accuracy } = req.body || {};
  if (typeof tempToken !== 'string' || !tempToken) {
    return res.status(401).json({ error: 'Your sign-in verification expired. Start again.' });
  }
  if (!isValidLiveLocation({ latitude, longitude, accuracy })) {
    return res.status(400).json({
      error: 'Valid GPS coordinates and reported accuracy are required.'
    });
  }

  try {
    const challenge = await getOtpSession(tempToken);
    if (!challenge || !['login_2fa', 'setup_2fa'].includes(challenge.type)) {
      return res.status(401).json({ error: 'Your sign-in verification expired. Start again.' });
    }
    const user = await MasterDB.findUserByIdentifier(challenge.email);
    if (!user) return res.status(404).json({ error: 'User account not found.' });
    if (user.isDeleted) {
      return res.status(403).json({
        error: "You deleted this account and can't login.",
        isDeleted: true,
        deletedAt: user.deletedAt || null
      });
    }

    if (user.isBanned) {
      return res.status(403).json({ error: 'Your Tiwlo account is disabled.', code: 'ACCOUNT_DISABLED' });
    }
    const location = {
      latitude,
      longitude,
      accuracyMeters: accuracy,
      ...await reverseGeocodeAddress({
        latitude,
        longitude,
        apiKey: await getGoogleMapsApiKey()
      })
    };

    const tokenHash = crypto.createHash('sha256').update(tempToken).digest('hex');
    await queryPg(
      `DELETE FROM pick.pending_auth_addresses
       WHERE expires_at <= CURRENT_TIMESTAMP`
    );
    await queryPg(
      `INSERT INTO pick.pending_auth_addresses
         (token_hash, tiwlo_user_id, location, expires_at)
       VALUES ($1, $2, $3::jsonb, CURRENT_TIMESTAMP + INTERVAL '15 minutes')
       ON CONFLICT (token_hash) DO UPDATE
       SET location = EXCLUDED.location,
           expires_at = EXCLUDED.expires_at`,
      [tokenHash, user.id, JSON.stringify(location)]
    );

    res.setHeader('Cache-Control', 'no-store');
    return res.json({ success: true, verified: true });
  } catch (error) {
    console.error('[PICK AddressVerification] Pre-auth verification failed:', error.message);
    return res.status(error instanceof TypeError ? 400 : 503).json({
      error: error instanceof TypeError
        ? error.message
        : 'Tiwlo could not verify your current location. Please try again.'
    });
  }
});

async function completePendingPickAddressVerification(tempToken, user, req) {
  const tokenHash = crypto.createHash('sha256').update(tempToken).digest('hex');
  const pool = getPgPool();
  if (!pool) throw new Error('PostgreSQL is unavailable.');
  const client = await pool.connect();
  let completed = false;
  let verifiedAccuracyMeters = 0;
  try {
    await client.query('BEGIN');
    const pending = await client.query(
      `SELECT tiwlo_user_id, location
       FROM pick.pending_auth_addresses
       WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP
       FOR UPDATE`,
      [tokenHash]
    );
    if (!pending.rows[0]) {
      await client.query('COMMIT');
      return false;
    }
    if (pending.rows[0].tiwlo_user_id !== user.id) {
      throw new Error('Pending address verification does not match the signed-in account.');
    }

    const location = pending.rows[0].location;
    verifiedAccuracyMeters = location.accuracyMeters;
    const updatedUser = await client.query(
      `UPDATE system_users
       SET address_verified_at = CURRENT_TIMESTAMP,
           address_verified_location = $2::jsonb,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING id`,
      [user.id, JSON.stringify(location)]
    );
    if (!updatedUser.rows[0]) throw new Error('The signed-in account could not be found.');

    await client.query(
      `INSERT INTO pick.users (tiwlo_user_id, registration_source)
       VALUES ($1, $2)
       ON CONFLICT (tiwlo_user_id) DO NOTHING`,
      [user.id, user.authMethod === 'pick_credentials' ? 'pick_app' : 'tiwlo']
    );
    await client.query(
      `INSERT INTO pick.profiles
         (tiwlo_user_id, display_name, phone, delivery_address, delivery_latitude,
          delivery_longitude, delivery_accuracy, delivery_area, delivery_postal_code,
          delivery_plus_code, delivery_place_id, delivery_address_verified_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
       ON CONFLICT (tiwlo_user_id) DO UPDATE SET
         delivery_address = EXCLUDED.delivery_address,
         delivery_latitude = EXCLUDED.delivery_latitude,
         delivery_longitude = EXCLUDED.delivery_longitude,
         delivery_accuracy = EXCLUDED.delivery_accuracy,
         delivery_area = EXCLUDED.delivery_area,
         delivery_postal_code = EXCLUDED.delivery_postal_code,
         delivery_plus_code = EXCLUDED.delivery_plus_code,
         delivery_place_id = EXCLUDED.delivery_place_id,
         delivery_address_verified_at = CURRENT_TIMESTAMP,
         updated_at = CURRENT_TIMESTAMP`,
      [
        user.id,
        user.name || user.storeName || '',
        user.phone || '',
        location.formattedAddress,
        location.latitude,
        location.longitude,
        location.accuracyMeters,
        location.area,
        location.postalCode,
        location.plusCode,
        location.placeId
      ]
    );
    await client.query(
      'DELETE FROM pick.pending_auth_addresses WHERE token_hash = $1',
      [tokenHash]
    );
    await client.query('COMMIT');
    completed = true;
    user.addressVerified = true;
    user.address = location.formattedAddress;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }

  if (completed) {
    recordSecurityEvent({
      eventType: 'address_verification.succeeded',
      severity: 'info',
      userId: user.id,
      ip: req.ip,
      userAgent: req.get('user-agent'),
      details: { provider: 'google', accuracyMeters: verifiedAccuracyMeters, client: 'pick_app' }
    }).catch(error => {
      console.error('[PICK AddressVerification] Could not record success audit event:', error.message);
    });
  }
  return completed;
}

async function movePendingPickAddressVerification(oldToken, newToken, userId) {
  const oldTokenHash = crypto.createHash('sha256').update(oldToken).digest('hex');
  const newTokenHash = crypto.createHash('sha256').update(newToken).digest('hex');
  await queryPg(
    `UPDATE pick.pending_auth_addresses
     SET token_hash = $2, expires_at = CURRENT_TIMESTAMP + INTERVAL '15 minutes'
     WHERE token_hash = $1 AND tiwlo_user_id = $3`,
    [oldTokenHash, newTokenHash, userId]
  );
}

function getRequestSessionToken(req) {
  return getCandidateSessionTokens(req)[0] || null;
}

async function resolveAuthRequestSession(req) {
  const candidates = getCandidateSessionTokens(req);
  for (const candidate of candidates) {
    const sessionData = await MasterDB.getSession(candidate, req);
    if (sessionData?.user) {
      return { ...sessionData, token: candidate };
    }
  }
  return null;
}

const PLAN_CATALOG = {
  free: { planId: 'free', planName: 'Free Starter', price: 0, productLimit: 50, warehouseLimit: 1, hasCustomDomain: false },
  growth: { planId: 'growth', planName: 'Growth Retailer', price: 19, productLimit: 500, warehouseLimit: 2, hasCustomDomain: true },
  pro: { planId: 'pro', planName: 'Pro Business', price: 49, productLimit: 5000, warehouseLimit: 5, hasCustomDomain: true },
  enterprise: { planId: 'enterprise', planName: 'Enterprise VIP', price: 129, productLimit: 999999, warehouseLimit: 99, hasCustomDomain: true }
};

function getSessionCookieOptions(req) {
  const isSecure = process.env.NODE_ENV === 'production' || req?.secure || req?.headers?.['x-forwarded-proto'] === 'https';
  const host = String(req?.headers?.host || req?.hostname || '').toLowerCase().replace(/:\d+$/, '');
  const cookieDomain = [PLATFORM_CONFIG.primaryDomain, PLATFORM_CONFIG.freeSubdomainDomain]
    .find(domain => host === domain || host.endsWith(`.${domain}`));

  return {
    httpOnly: true,
    secure: isSecure,
    sameSite: 'lax',
    path: '/',
    ...(cookieDomain ? { domain: `.${cookieDomain}` } : {})
  };
}

function clearLegacySessionCookies(res, req) {
  const isSecure = process.env.NODE_ENV === 'production' || req?.secure || req?.headers?.['x-forwarded-proto'] === 'https';
  for (const domain of new Set([PLATFORM_CONFIG.cookieDomain, PLATFORM_CONFIG.primaryDomain])) {
    res.clearCookie('tiwlo_session', { path: '/', domain, secure: isSecure, sameSite: 'lax' });
  }
  res.clearCookie('tiwlo_session', { path: '/', secure: isSecure, sameSite: 'lax' });
  res.clearCookie('tiwlo_session');
}

export function setSessionCookie(res, req, sessionToken) {
  clearSessionCookie(res, req);
  const opts = {
    ...getSessionCookieOptions(req),
    maxAge: 30 * 24 * 60 * 60 * 1000
  };
  res.cookie('tiwlo_host_session', sessionToken, opts);
}

export function clearSessionCookie(res, req) {
  clearLegacySessionCookies(res, req);
  const cookieOptions = getSessionCookieOptions(req);
  const hostCookieOptions = { ...cookieOptions };
  delete hostCookieOptions.domain;
  res.clearCookie('tiwlo_host_session', cookieOptions);
  res.clearCookie('tiwlo_host_session', hostCookieOptions);
  res.clearCookie('tiwlo_host_session');
}

function migrateSessionCookie(res, req, sessionToken) {
  const host = (req?.headers?.host || req?.hostname || '').toLowerCase().replace(/:\d+$/, '');
  const cookieParentDomain = PLATFORM_CONFIG.cookieDomain.replace(/^\./, '');
  const isSharedCookieHost = [
    PLATFORM_CONFIG.primaryDomain,
    PLATFORM_CONFIG.storeDomain,
    cookieParentDomain,
    PLATFORM_CONFIG.authDomain
  ].some(domain => host === domain || host.endsWith(`.${domain}`));

  if (isSharedCookieHost && sessionToken) {
    setSessionCookie(res, req, sessionToken);
  }
}

function maskEmail(em) {
  if (!em || !em.includes('@')) return em || '';
  const [u, d] = em.split('@');
  if (u.length <= 2) return `${u[0]}***@${d}`;
  return `${u[0]}${'*'.repeat(Math.max(3, u.length - 2))}${u[u.length - 1]}@${d}`;
}

function formatRemainingWaitTime(seconds) {
  if (!seconds || seconds <= 0) return 'a few moments';
  if (seconds < 60) return `${seconds} seconds`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes > 1 ? 's' : ''}`;
}

async function createWebSsoHandoff(userId, returnTo) {
  const code = crypto.randomBytes(32).toString('base64url');
  const codeHash = crypto.createHash('sha256').update(code).digest('hex');
  await queryPg(`
    INSERT INTO system_sso_handoffs (code_hash, user_id, return_to, expires_at)
    VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '60 seconds')
  `, [codeHash, userId, returnTo]);
  return { code, consumeUrl: `${new URL(returnTo).origin}/api/auth/sso/consume-handoff` };
}

function renderWebSsoHandoff(res, consumeUrl, code, sessionToken) {
  const nonce = crypto.randomBytes(18).toString('base64url');
  const safeAction = consumeUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  res.set({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': `default-src 'none'; form-action ${new URL(consumeUrl).origin}; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`
  });
  return res.status(200).type('html').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>Signing in</title></head><body><form id="handoff" method="post" action="${safeAction}" hidden><input type="hidden" name="handoffCode" value="${code}"><input type="hidden" name="sessionToken" value="${sessionToken}"></form><script nonce="${nonce}">document.getElementById('handoff').submit()</script></body></html>`);
}

function getSocialLoginUrl(provider, {
  returnTo,
  error = '',
  pickCodeChallenge,
  pickState
} = {}) {
  const authOrigin = PLATFORM_CONFIG.authDomain.startsWith('http')
    ? PLATFORM_CONFIG.authDomain
    : `https://${PLATFORM_CONFIG.authDomain}`;
  const loginUrl = new URL('/login', authOrigin);
  loginUrl.searchParams.set('social_flow', '1');
  if (returnTo) loginUrl.searchParams.set('return_to', returnTo);
  if (pickCodeChallenge) loginUrl.searchParams.set('pick_code_challenge', pickCodeChallenge);
  if (pickState) loginUrl.searchParams.set('pick_state', pickState);
  if (error) loginUrl.searchParams.set('social_error', `${provider}:${error}`);
  return loginUrl.toString();
}

function getSocialDefaultReturnTo(user) {
  const isSuperAdmin = user?.role === 'super_admin' ||
    user?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com';
  const path = isSuperAdmin ? '/administrator' : '/workspace';
  return `https://${PLATFORM_CONFIG.primaryDomain}${path}`;
}

function getSocialProfileCompletionUrl(provider, {
  returnTo,
  challengeToken,
  pickCodeChallenge,
  pickState
}) {
  const authOrigin = PLATFORM_CONFIG.authDomain.startsWith('http')
    ? PLATFORM_CONFIG.authDomain
    : `https://${PLATFORM_CONFIG.authDomain}`;
  const profileUrl = new URL('/create-account', authOrigin);
  profileUrl.searchParams.set('social_flow', '1');
  profileUrl.searchParams.set('social_profile', 'required');
  profileUrl.searchParams.set('social_provider', provider);
  if (returnTo) profileUrl.searchParams.set('return_to', returnTo);
  if (pickCodeChallenge) profileUrl.searchParams.set('pick_code_challenge', pickCodeChallenge);
  if (pickState) profileUrl.searchParams.set('pick_state', pickState);
  profileUrl.hash = new URLSearchParams({ social_profile_token: challengeToken }).toString();
  return profileUrl.toString();
}

function clearOAuthMfaCookie(res, req) {
  const cookieOptions = { ...getSocialMfaCookieOptions(req) };
  delete cookieOptions.maxAge;
  res.clearCookie('tiwlo_oauth_mfa', cookieOptions);
  const legacyOptions = { ...getSocialStateCookieOptions(req) };
  delete legacyOptions.maxAge;
  res.clearCookie('tiwlo_oauth_mfa', legacyOptions);
}

function getSocialMfaCookieOptions(req) {
  return { ...getSocialStateCookieOptions(req), path: '/api', maxAge: 15 * 60 * 1000 };
}

function setSocialMfaCookie(res, req, token) {
  const legacyOptions = { ...getSocialStateCookieOptions(req) };
  delete legacyOptions.maxAge;
  res.clearCookie('tiwlo_oauth_mfa', legacyOptions);
  res.cookie('tiwlo_oauth_mfa', token, getSocialMfaCookieOptions(req));
}

async function createMobileSocialAuthChallenge(user) {
  const challengeType = user.twoFactorEnabled ? 'login_2fa' : 'setup_2fa';
  const challenge = await generateSecureOtp(
    user.email,
    challengeType,
    challengeType === 'login_2fa' ? 10 : 15
  );
  const emailResult = await sendTwoFactorOtpEmail({
    to: user.email,
    name: user.name || user.storeName,
    code: challenge.code
  }).catch(error => ({ success: false, delivered: false, error: error.message }));
  if (!emailResult?.success) {
    await deleteOtpSession(challenge.token);
    throw new Error('We could not send your verification code. Please try signing in again shortly.');
  }
  const displayedType = challengeType === 'login_2fa' ? '2fa' : 'setup2fa';
  return {
    type: displayedType,
    tempToken: challenge.token,
    emailMasked: maskEmail(user.email),
    message: `Enter the 6-digit code sent to ${maskEmail(user.email)}.`
  };
}

function getMobileAppCallbackUrl(params) {
  const callback = new URL(MOBILE_APP_SSO_RETURN_TO);
  callback.hash = new URLSearchParams(params).toString();
  return callback.toString();
}

function getSocialProfileChallengeCookieOptions(req) {
  return { ...getSocialStateCookieOptions(req), path: '/', maxAge: 30 * 60 * 1000 };
}

function getSocialProfileChallengeToken(req) {
  const headerToken = req.get('x-social-profile-challenge');
  const bodyToken = req.body?.challengeToken;
  const token = typeof headerToken === 'string' ? headerToken : bodyToken;
  return typeof token === 'string' && token ? token : req.cookies?.tiwlo_social_profile;
}

function hashSocialProfileChallenge(token) {
  return crypto.createHash('sha256').update(token).digest();
}

const MONTH_NAME_TO_NUMBER = {
  jan: '01', january: '01',
  feb: '02', february: '02',
  mar: '03', march: '03',
  apr: '04', april: '04',
  may: '05',
  jun: '06', june: '06',
  jul: '07', july: '07',
  aug: '08', august: '08',
  sep: '09', sept: '09', september: '09',
  oct: '10', october: '10',
  nov: '11', november: '11',
  dec: '12', december: '12'
};

function formatIsoDateOnly(value) {
  if (!value) return '';
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return '';
    return [
      String(value.getFullYear()).padStart(4, '0'),
      String(value.getMonth() + 1).padStart(2, '0'),
      String(value.getDate()).padStart(2, '0')
    ].join('-');
  }
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|T|\s)/.exec(trimmed);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
  }
  const dmyMatch = /^(\d{1,2})\s+([a-zA-Z]+),?\s+(\d{4})$/.exec(trimmed);
  if (dmyMatch) {
    const month = MONTH_NAME_TO_NUMBER[dmyMatch[2].toLowerCase()];
    if (month) return `${dmyMatch[3]}-${month}-${dmyMatch[1].padStart(2, '0')}`;
  }
  const mdyMatch = /^([a-zA-Z]+)\s+(\d{1,2}),?\s+(\d{4})$/.exec(trimmed);
  if (mdyMatch) {
    const month = MONTH_NAME_TO_NUMBER[mdyMatch[1].toLowerCase()];
    if (month) return `${mdyMatch[3]}-${month}-${mdyMatch[2].padStart(2, '0')}`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime()) && /\b\d{4}\b/.test(trimmed)) {
    return [
      String(parsed.getFullYear()).padStart(4, '0'),
      String(parsed.getMonth() + 1).padStart(2, '0'),
      String(parsed.getDate()).padStart(2, '0')
    ].join('-');
  }
  return '';
}

function isValidSocialBirthDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value &&
    parsed <= new Date();
}

function sameState(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function clearSocialStateCookie(res, req, provider) {
  const cookieName = `tiwlo_${provider}_oauth_state`;
  const sharedOptions = { ...getSocialStateCookieOptions(req) };
  const hostOnlyOptions = { ...sharedOptions };
  delete sharedOptions.maxAge;
  delete hostOnlyOptions.domain;
  delete hostOnlyOptions.maxAge;
  res.clearCookie(cookieName, sharedOptions);
  res.clearCookie(cookieName, hostOnlyOptions);
}

function maskSocialEmail(email) {
  return maskEmail(email);
}

async function readOAuthJson(url, options, provider) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(`${provider} returned an unsuccessful OAuth response.`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function fetchSocialProfile(provider, code, credentials) {
  const callbackUrl = getSocialCallbackUrl(provider);
  if (provider === 'google') {
    const token = await readOAuthJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        code,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        redirect_uri: callbackUrl,
        grant_type: 'authorization_code'
      })
    }, 'Google');
    if (!token.access_token) throw new Error('Google did not return an access token.');
    const profile = await readOAuthJson('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${token.access_token}` }
    }, 'Google');
    if (profile.email_verified !== true || !profile.sub || !profile.email) {
      throw new Error('Google account does not have a verified email address.');
    }
    let dateOfBirth = '';
    let address = '';
    try {
      const personalProfile = await readOAuthJson(
        'https://people.googleapis.com/v1/people/me?personFields=birthdays,addresses',
        { headers: { Authorization: `Bearer ${token.access_token}` } },
        'Google People API'
      );
      const birthday = personalProfile.birthdays?.find(item => item.metadata?.primary && item.date?.year && item.date?.month && item.date?.day)?.date ||
        personalProfile.birthdays?.find(item => item.date?.year && item.date?.month && item.date?.day)?.date;
      if (birthday?.year && birthday.month && birthday.day) {
        const candidateDob = [
          String(birthday.year).padStart(4, '0'),
          String(birthday.month).padStart(2, '0'),
          String(birthday.day).padStart(2, '0')
        ].join('-');
        if (isValidSocialBirthDate(candidateDob)) {
          dateOfBirth = candidateDob;
        }
      }
      address = personalProfile.addresses?.find(item => item.metadata?.primary)?.formattedValue ||
        personalProfile.addresses?.find(item => item.formattedValue)?.formattedValue ||
        '';
    } catch (error) {
      console.warn('[SocialAuth] Google did not provide optional birthday/address data:', error.message);
    }
    return {
      providerUserId: String(profile.sub),
      email: profile.email,
      name: profile.name || profile.given_name || '',
      avatar: profile.picture || '',
      dateOfBirth,
      address
    };
  }

  const token = await readOAuthJson('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      code,
      redirect_uri: callbackUrl
    })
  }, 'GitHub');
  if (!token.access_token) throw new Error('GitHub did not return an access token.');
  const headers = {
    Authorization: `Bearer ${token.access_token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
  const [profile, emailList] = await Promise.all([
    readOAuthJson('https://api.github.com/user', { headers }, 'GitHub'),
    readOAuthJson('https://api.github.com/user/emails', { headers }, 'GitHub')
  ]);
  if (!Number.isSafeInteger(profile.id) || !Array.isArray(emailList)) {
    throw new Error('GitHub returned an invalid identity response.');
  }
  const verifiedEmail = emailList.find(item => item.primary === true && item.verified === true) ||
    emailList.find(item => item.verified === true);
  if (!verifiedEmail?.email) throw new Error('GitHub account does not have a verified email address.');
  return {
    providerUserId: String(profile.id),
    email: verifiedEmail.email,
    name: profile.name || profile.login || '',
    avatar: profile.avatar_url || ''
  };
}

async function startSocialLogin(provider, req, res) {
  const credentials = await getSocialProviderCredentials(provider);
  if (!credentials) return res.status(503).send(`${provider} sign-in is not configured yet.`);

  const hasRequestedReturnTo = typeof req.query.return_to === 'string' && req.query.return_to.length > 0;
  const requestedReturnTo = hasRequestedReturnTo
    ? req.query.return_to
    : `https://${PLATFORM_CONFIG.primaryDomain}/workspace`;
  await refreshNewsHostCache(false);
  const returnAllowlist = {
    dashboardHost: PLATFORM_CONFIG.dashboardHost,
    dashboardHosts: [PLATFORM_CONFIG.freeSubdomainDomain, PLATFORM_CONFIG.pickDashboardHost],
    mailHost: `${PLATFORM_CONFIG.mailSubdomain}.${PLATFORM_CONFIG.primaryDomain}`,
    platformHost: PLATFORM_CONFIG.primaryDomain,
    extraHosts: listConfiguredNewsHostVariants()
  };
  if (!isAllowedSocialReturnUrl(requestedReturnTo, returnAllowlist)) {
    return res.status(400).send('Invalid sign-in return destination.');
  }
  if (isPickMobileSsoReturnUrl(requestedReturnTo) &&
      (!isValidPickCodeChallenge(req.query.pick_code_challenge) ||
       typeof req.query.pick_state !== 'string' ||
       !/^[A-Za-z0-9_-]{32,128}$/.test(req.query.pick_state))) {
    return res.status(400).send('Invalid PICK sign-in request.');
  }

  const state = crypto.randomBytes(32).toString('base64url');
  const cookieName = `tiwlo_${provider}_oauth_state`;
  clearSocialStateCookie(res, req, provider);
  res.cookie(
    cookieName,
    JSON.stringify({
      state,
      returnTo: requestedReturnTo,
      returnToExplicit: hasRequestedReturnTo,
      pickCodeChallenge: req.query.pick_code_challenge,
      pickState: req.query.pick_state
    }),
    getSocialStateCookieOptions(req)
  );
  const callbackUrl = getSocialCallbackUrl(provider);

  if (provider === 'google') {
    const authorizeUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authorizeUrl.search = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: callbackUrl,
      response_type: 'code',
      scope: [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/user.birthday.read',
        'https://www.googleapis.com/auth/user.addresses.read'
      ].join(' '),
      state,
      prompt: 'select_account'
    }).toString();
    return res.redirect(authorizeUrl.toString());
  }

  const authorizeUrl = new URL('https://github.com/login/oauth/authorize');
  authorizeUrl.search = new URLSearchParams({
    client_id: credentials.clientId,
    redirect_uri: callbackUrl,
    scope: 'read:user user:email',
    state,
    allow_signup: 'true'
  }).toString();
  return res.redirect(authorizeUrl.toString());
}

async function completeSocialLogin(provider, req, res) {
  const callbackState = req.query.state;
  const cookieName = `tiwlo_${provider}_oauth_state`;
  let savedState;
  try {
    savedState = JSON.parse(req.cookies?.[cookieName] || 'null');
  } catch {
    savedState = null;
  }
  clearSocialStateCookie(res, req, provider);
  await refreshNewsHostCache(false);
  if (!savedState || !sameState(callbackState, savedState.state) ||
      typeof savedState.returnTo !== 'string' ||
      !isAllowedSocialReturnUrl(savedState.returnTo, {
        dashboardHost: PLATFORM_CONFIG.dashboardHost,
        dashboardHosts: [PLATFORM_CONFIG.freeSubdomainDomain, PLATFORM_CONFIG.pickDashboardHost],
        mailHost: `${PLATFORM_CONFIG.mailSubdomain}.${PLATFORM_CONFIG.primaryDomain}`,
        platformHost: PLATFORM_CONFIG.primaryDomain,
        extraHosts: listConfiguredNewsHostVariants()
      })) {
    return res.status(400).send('Social sign-in could not verify the OAuth state. Please try again.');
  }
  if (isPickMobileSsoReturnUrl(savedState.returnTo) &&
      (!isValidPickCodeChallenge(savedState.pickCodeChallenge) ||
       typeof savedState.pickState !== 'string' ||
       !/^[A-Za-z0-9_-]{32,128}$/.test(savedState.pickState))) {
    return res.status(400).send('PICK sign-in could not verify the app request. Please try again.');
  }

  if (typeof req.query.error === 'string' || typeof req.query.code !== 'string') {
    return res.redirect(getSocialLoginUrl(provider, {
      returnTo: savedState.returnTo,
      error: 'cancelled',
      pickCodeChallenge: savedState.pickCodeChallenge,
      pickState: savedState.pickState
    }));
  }

  let socialIdentity = null;
  try {
    const credentials = await getSocialProviderCredentials(provider);
    if (!credentials) {
      return res.redirect(getSocialLoginUrl(provider, {
        returnTo: savedState.returnTo,
        error: 'unavailable',
        pickCodeChallenge: savedState.pickCodeChallenge,
        pickState: savedState.pickState
      }));
    }
    const identity = await fetchSocialProfile(provider, req.query.code, credentials);
    socialIdentity = identity;
    const user = await findOrCreateSocialUser({
      provider,
      ...identity,
      signupSource: isPickMobileSsoReturnUrl(savedState.returnTo) ? 'pick_app' : 'tiwlo'
    });
    const staffIpCheck = await enforceStaffIpForLogin(user, req);
    if (!staffIpCheck.allowed) {
      return res.status(403).json({ error: staffIpCheck.error, code: staffIpCheck.code });
    }
    const socialReturnTo = savedState.returnToExplicit === true
      ? savedState.returnTo
      : getSocialDefaultReturnTo(user);
    const socialData = await SocialDB.getData();
    const socialProfile = socialData.profiles?.[user.id] || {};
    const isPickMobileLogin = isPickMobileSsoReturnUrl(socialReturnTo);
    if (
      !user.dateOfBirth ||
      !user.phone?.trim() ||
      (!isPickMobileLogin && (
        !user.address?.trim() ||
        !user.billingDetails?.city?.trim() ||
        !user.billingDetails?.country?.trim()
      )) ||
      !socialProfile.handle?.trim()
    ) {
      const challengeToken = crypto.randomBytes(32).toString('base64url');
      await queryPg(
        'DELETE FROM system_social_profile_challenges WHERE expires_at <= CURRENT_TIMESTAMP'
      );
      await queryPg(
        `INSERT INTO system_social_profile_challenges (token_hash, user_id, return_to, expires_at)
         VALUES ($1, $2, $3, CURRENT_TIMESTAMP + INTERVAL '30 minutes')`,
        [
          hashSocialProfileChallenge(challengeToken),
          user.id,
          socialReturnTo || ''
        ]
      );
      res.cookie('tiwlo_social_profile', challengeToken, getSocialProfileChallengeCookieOptions(req));
      return res.redirect(getSocialProfileCompletionUrl(provider, {
        returnTo: socialReturnTo,
        challengeToken,
        pickCodeChallenge: savedState.pickCodeChallenge,
        pickState: savedState.pickState
      }));
    }
    const tiwiId = user.tiwiId || user.storeId || null;
    if (socialReturnTo === MOBILE_APP_SSO_RETURN_TO) {
      const challenge = await createMobileSocialAuthChallenge(user);
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(303, getMobileAppCallbackUrl({
        auth_challenge: challenge.type,
        temp_token: challenge.tempToken,
        message: challenge.message
      }));
    }
    if (isPickMobileSsoReturnUrl(socialReturnTo)) {
      const challenge = await createMobileSocialAuthChallenge(user);
      const callback = new URL(socialReturnTo);
      callback.hash = new URLSearchParams({
        state: savedState.pickState,
        auth_challenge: challenge.type,
        temp_token: challenge.tempToken,
        requires_address_verification: user.addressVerified === true ? 'false' : 'true',
        email_masked: challenge.emailMasked,
        message: challenge.message
      }).toString();
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(303, callback.toString());
    }

    const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
    await recordSuccessfulLoginDevice(user, req).catch(error => {
      console.warn('[Login Risk] Could not record trusted device:', error.message);
    });
    await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
    setSessionCookie(res, req, sessionToken);
    clearOAuthMfaCookie(res, req);
    await logActivity(
      'auth',
      'User signed in with social authentication',
      `Provider: ${provider}; Store: ${user.storeName} (${tiwiId})`,
      tiwiId
    );
    sendLoginActivityAlertEmail({
      to: user.email,
      name: user.name || user.storeName,
      ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'Web Browser',
      location: 'Dhaka, Bangladesh',
      timestamp: new Date().toUTCString()
    }).catch(error => console.error('[Login Alert Email Error]', error));
    const handoff = await createWebSsoHandoff(user.id, socialReturnTo);
    return renderWebSsoHandoff(res, handoff.consumeUrl, handoff.code, sessionToken);
  } catch (error) {
    if (error.code === 'ACCOUNT_DISABLED') {
      if (isPickMobileSsoReturnUrl(savedState.returnTo) && socialIdentity?.email) {
        try {
          const disabledUser = await MasterDB.findUserByIdentifier(socialIdentity.email);
          if (disabledUser?.isBanned) {
            const callbackUrl = await createPickMobileHandoff({
              userId: disabledUser.id,
              codeChallenge: savedState.pickCodeChallenge,
              state: savedState.pickState,
              callbackUrl: savedState.returnTo
            });
            res.setHeader('Cache-Control', 'no-store');
            return res.redirect(303, callbackUrl);
          }
        } catch (handoffError) {
          console.error('[SocialAuth] Could not start PICK disabled-account review flow:', handoffError.message);
        }
      }
      return res.redirect(getSocialLoginUrl(provider, {
        returnTo: savedState.returnTo,
        error: 'disabled',
        pickCodeChallenge: savedState.pickCodeChallenge,
        pickState: savedState.pickState
      }));
    }
    console.error(`[SocialAuth] ${provider} callback failed:`, error.message);
    return res.redirect(getSocialLoginUrl(provider, {
      returnTo: savedState.returnTo,
      error: 'failed',
      pickCodeChallenge: savedState.pickCodeChallenge,
      pickState: savedState.pickState
    }));
  }
}

// ==========================================
// 1. SOCIAL SSO CHECK
// ==========================================
router.get('/auth/social/profile-challenge', async (req, res) => {
  const challengeToken = getSocialProfileChallengeToken(req);
  if (!challengeToken) return res.status(401).json({ error: 'Profile completion session expired. Please sign in again.' });
  try {
    const { rows } = await queryPg(
      `SELECT c.user_id, u.name, u.store_name, u.email, u.date_of_birth, u.address, u.avatar,
              u.phone, u.city, u.country, u.postal_code
       FROM system_social_profile_challenges c
       JOIN system_users u ON u.id = c.user_id
       WHERE c.token_hash = $1 AND c.expires_at > CURRENT_TIMESTAMP`,
      [hashSocialProfileChallenge(challengeToken)]
    );
    if (!rows[0]) return res.status(401).json({ error: 'Profile completion session expired. Please sign in again.' });
    const socialData = await SocialDB.getData();
    const socialProfile = socialData.profiles?.[rows[0].user_id] || {};
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      profile: {
        name: rows[0].name || rows[0].store_name || '',
        email: rows[0].email,
        dateOfBirth: formatIsoDateOnly(rows[0].date_of_birth),
        address: rows[0].address || '',
        avatar: rows[0].avatar || '',
        phone: rows[0].phone || '',
        city: rows[0].city || '',
        country: rows[0].country || 'Bangladesh',
        postalCode: rows[0].postal_code || '',
        handle: socialProfile.handle || '',
        gender: socialProfile.gender || ''
      }
    });
  } catch (error) {
    console.error('[SocialAuth] Could not load required profile details:', error.message);
    return res.status(503).json({ error: 'Required profile details are temporarily unavailable.' });
  }
});

router.get('/auth/social/mfa-challenge', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const tempToken = req.cookies?.tiwlo_oauth_mfa;
  if (!tempToken) return res.status(401).json({ error: 'Social sign-in verification expired. Please sign in again.' });
  try {
    const challenge = await getOtpSession(tempToken);
    if (!challenge || !['login_2fa', 'setup_2fa'].includes(challenge.type)) {
      return res.status(401).json({ error: 'Social sign-in verification expired. Please sign in again.' });
    }
    return res.json({
      success: true,
      challenge: challenge.type === 'login_2fa' ? 'login' : 'setup',
      emailMasked: maskSocialEmail(challenge.email)
    });
  } catch (error) {
    console.error('[SocialAuth] Could not verify MFA challenge:', error.message);
    return res.status(503).json({ error: 'Could not verify social sign-in. Please try again.' });
  }
});

router.post('/auth/social/check-handle', async (req, res) => {
  const challengeToken = getSocialProfileChallengeToken(req);
  const handle = typeof req.body?.handle === 'string' ? req.body.handle.trim() : '';
  if (!challengeToken) return res.status(401).json({ error: 'Profile completion session expired. Please sign in again.' });
  if (!/^[a-zA-Z0-9_]{3,30}$/.test(handle)) {
    return res.status(422).json({
      handleAvailable: false,
      handleError: 'Username must be 3-30 letters, numbers, or underscores.'
    });
  }
  try {
    const { rows } = await queryPg(
      `SELECT user_id FROM system_social_profile_challenges
       WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP`,
      [hashSocialProfileChallenge(challengeToken)]
    );
    if (!rows[0]) return res.status(401).json({ error: 'Profile completion session expired. Please sign in again.' });
    const availability = await SocialDB.checkAvailability({
      handle,
      userId: rows[0].user_id
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      handleAvailable: availability.handleAvailable,
      handleError: availability.handleError
    });
  } catch (error) {
    console.error('[SocialAuth] Could not check profile username:', error.message);
    return res.status(503).json({ error: 'Could not check username availability. Please try again.' });
  }
});

router.post('/auth/social/complete-profile', async (req, res) => {
  const challengeToken = getSocialProfileChallengeToken(req);
  const rawDateOfBirth = req.body?.dateOfBirth;
  const dateOfBirth = typeof rawDateOfBirth === 'string'
    ? (formatIsoDateOnly(rawDateOfBirth) || rawDateOfBirth.trim())
    : rawDateOfBirth;
  let address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const handle = typeof req.body?.handle === 'string'
    ? req.body.handle.trim().replace(/^@/, '').toLowerCase()
    : '';
  const requestedPhone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
  const city = typeof req.body?.city === 'string' ? req.body.city.trim() : '';
  const country = typeof req.body?.country === 'string' ? req.body.country.trim() : '';
  const postalCode = typeof req.body?.postalCode === 'string' ? req.body.postalCode.trim() : '';
  const gender = typeof req.body?.gender === 'string' ? req.body.gender.trim() : '';
  if (!challengeToken) return res.status(401).json({ error: 'Profile completion session expired. Please sign in again.' });
  if (!isValidSocialBirthDate(dateOfBirth)) {
    return res.status(422).json({ error: 'Enter a valid date of birth that is not in the future.' });
  }
  if (!name || name.length > 255) {
    return res.status(422).json({ error: 'Enter your full name.' });
  }
  if (!/^[a-z0-9_]{3,30}$/.test(handle)) {
    return res.status(422).json({ error: 'Username must be 3-30 characters and can only contain letters, numbers, and underscores.' });
  }
  if (address.length > 2000 || city.length > 100 || country.length > 100) {
    return res.status(422).json({ error: 'Some address details are too long.' });
  }
  const phone = normalizePhoneIdentifier(requestedPhone);
  if (!phone || requestedPhone.length > 32) {
    return res.status(422).json({ error: 'Enter a valid phone number.' });
  }
  if (postalCode.length > 32 || gender.length > 50) {
    return res.status(422).json({ error: 'Some profile details are too long.' });
  }

  const pool = getPgPool();
  const client = await pool.connect();
  let userId;
  let profileReturnTo = '';
  try {
    await client.query('BEGIN');
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
      [`social-handle:${handle}`]
    );
    const challenge = await client.query(
      `SELECT user_id, return_to FROM system_social_profile_challenges
       WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP
       FOR UPDATE`,
      [hashSocialProfileChallenge(challengeToken)]
    );
    if (!challenge.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(401).json({ error: 'Profile completion session expired. Please sign in again.' });
    }
    userId = challenge.rows[0].user_id;
    profileReturnTo = challenge.rows[0].return_to || '';
    const pickAppProfile = isPickMobileSsoReturnUrl(profileReturnTo);
    if (pickAppProfile && !/^\+8801[3-9]\d{8}$/.test(phone)) {
      await client.query('ROLLBACK');
      return res.status(422).json({ error: 'Enter a valid Bangladesh mobile number.' });
    }
    if (!pickAppProfile && (!address || !city || !country)) {
      await client.query('ROLLBACK');
      return res.status(422).json({ error: 'Enter your street address, city, and country.' });
    }
    if (pickAppProfile) address = '';
    if (await MasterDB.isSignupPhoneTaken(phone, userId)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'This mobile number is already linked to an account.' });
    }
    if (await SocialDB.isHandleTaken(handle, userId)) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'That username is already taken. Choose another.' });
    }
    await client.query(
      `UPDATE system_users
       SET name = $2,
           store_name = CASE WHEN COALESCE(account_type, 'personal') = 'personal' THEN $2 ELSE store_name END,
           date_of_birth = $3::date, address = $4,
           phone = $5, city = $6, country = $7, postal_code = $8, updated_at = CURRENT_TIMESTAMP
       WHERE id = $1`,
      [userId, name, dateOfBirth, address, phone, city, country, postalCode]
    );
    const socialProfileWrite = await client.query(
      `INSERT INTO social_profiles
         (id, tiwi_id, name, handle, location, phone, gender, birthday, updated_at)
       SELECT id, tiwi_id, $2, $3, $4, $5, $6, $7, CURRENT_TIMESTAMP
       FROM system_users
       WHERE id = $1
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         handle = EXCLUDED.handle,
         location = EXCLUDED.location,
         phone = EXCLUDED.phone,
         gender = EXCLUDED.gender,
         birthday = EXCLUDED.birthday,
         updated_at = CURRENT_TIMESTAMP
       RETURNING id`,
      [userId, name, `@${handle}`, [city, country].filter(Boolean).join(', '), phone, gender || 'Rather not say', dateOfBirth]
    );
    if (!socialProfileWrite.rows[0]) {
      throw new Error('Could not persist the social username.');
    }
    await client.query('COMMIT');

    const user = await MasterDB.findUserByIdentifier(userId);
    if (!user) throw new Error('Could not resolve the account after profile completion.');
    if (user.isDeleted) {
      return res.status(403).json({ error: "You deleted this account and can't login.", isDeleted: true });
    }
    if (user.isDeleted) {
      return res.status(403).json({
        error: "You deleted this account and can't login.",
        isDeleted: true,
        deletedAt: user.deletedAt || null
      });
    }

    if (user.isBanned) {
      return res.status(403).json({ error: 'This Tiwlo account has been disabled.' });
    }
    const socialData = await SocialDB.getData();
    const currentProfile = socialData.profiles?.[userId] || {};
    const normalizedHandle = `@${handle}`;
    const billingAddress = {
      ...(currentProfile.billingAddress || {}),
      address,
      city,
      country,
      postalCode,
      phone
    };
    const updatedProfile = await SocialDB.updateProfile(userId, {
      name,
      handle: normalizedHandle,
      phone,
      birthday: dateOfBirth,
      gender: gender || currentProfile.gender || 'Rather not say',
      location: `${city}, ${country}`,
      billingAddress
    });
    if (!updatedProfile) throw new Error('Could not save the social profile details.');
    await queryPg(
      'DELETE FROM system_social_profile_challenges WHERE token_hash = $1',
      [hashSocialProfileChallenge(challengeToken)]
    );
    if (isPickMobileSsoReturnUrl(profileReturnTo)) {
      const challenge = await createMobileSocialAuthChallenge(user);
      clearOAuthMfaCookie(res, req);
      res.clearCookie('tiwlo_social_profile', {
        ...getSocialProfileChallengeCookieOptions(req),
        maxAge: undefined
      });
      res.setHeader('Cache-Control', 'no-store');
      return res.json({
        success: true,
        pickAuthChallenge: {
          challengeType: challenge.type,
          tempToken: challenge.tempToken,
          requiresAddressVerification: user.addressVerified !== true,
          emailMasked: challenge.emailMasked,
          message: challenge.message
        }
      });
    }
    const tiwiId = user.tiwiId || user.storeId || null;
    const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
    await recordSuccessfulLoginDevice(user, req).catch(error => {
      console.warn('[Login Risk] Could not record trusted device:', error.message);
    });
    await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
    setSessionCookie(res, req, sessionToken);
    clearOAuthMfaCookie(res, req);
    res.clearCookie('tiwlo_social_profile', {
      ...getSocialProfileChallengeCookieOptions(req),
      maxAge: undefined
    });
    await logActivity(
      'auth',
      'User completed social profile and signed in',
      `Store: ${user.storeName} (${tiwiId})`,
      tiwiId
    );
    sendLoginActivityAlertEmail({
      to: user.email,
      name: user.name || user.storeName,
      ip: req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1',
      userAgent: req.headers['user-agent'] || 'Web Browser',
      location: 'Dhaka, Bangladesh',
      timestamp: new Date().toUTCString()
    }).catch(error => console.error('[Login Alert Email Error]', error));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      success: true,
      sessionToken,
      returnTo: profileReturnTo || '',
      user: {
        id: user.id,
        tiwiId,
        storeId: tiwiId,
        storeName: user.storeName || user.name,
        name: user.name || user.storeName,
        avatar: user.avatar || '/favicon.png',
        coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
        email: user.email,
        role: user.role || 'owner',
        authMethod: user.authMethod || 'credentials',
        planId: user.planId,
        planName: user.planName,
        subdomain: user.subdomain,
        billingDetails: user.billingDetails,
        accountType: user.accountType,
        address: user.address,
        dateOfBirth: formatIsoDateOnly(user.dateOfBirth),
        phone: user.phone,
        identityVerified: user.identityVerified === true,
        identityVerificationRequired: user.identityVerificationRequired === true,
        addressVerified: user.addressVerified === true
      }
    });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (isDuplicatePhoneError(error)) {
      return res.status(409).json({ error: 'This mobile number is already linked to an account.' });
    }
    if (error.code === '23505') {
      return res.status(409).json({ error: 'That username is already taken. Choose another.' });
    }
    console.error('[SocialAuth] Could not complete required profile details:', error.message);
    return res.status(503).json({ error: 'Profile details could not be saved. Please try again.' });
  } finally {
    client.release();
  }
});

router.get('/auth/social/providers', async (_req, res) => {
  try {
    const providers = await getSocialProviderStatuses();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      google: providers.google.enabled,
      github: providers.github.enabled
    });
  } catch (error) {
    console.error('[SocialAuth] Could not read provider status:', error.message);
    res.status(503).json({ error: 'Social sign-in status is unavailable.' });
  }
});

router.get('/auth/google', (req, res, next) => startSocialLogin('google', req, res).catch(next));
router.get('/auth/google/callback', (req, res) => completeSocialLogin('google', req, res));
router.get('/auth/github', (req, res, next) => startSocialLogin('github', req, res).catch(next));
router.get('/auth/github/callback', (req, res) => completeSocialLogin('github', req, res));

router.post('/auth/social-check', (_req, res) => {
  return res.status(503).json({
    error: 'Google and GitHub sign-in are unavailable until provider identity tokens can be verified securely.'
  });
});

// Check Email
router.post('/auth/check-email', securityLimiters.emailAvailability, async (req, res) => {
  try {
    const { email } = req.body;
    if (!normalizeSignupEmail(email)) {
      return res.status(400).json({ error: 'A valid email address is required.' });
    }
    const normalized = email.trim().toLowerCase();
    const existing = await MasterDB.isSignupEmailTaken(normalized);
    if (existing) {
      return res.json({
        exists: true,
        message: 'That email is already in use.'
      });
    }
    return res.json({ exists: false });
  } catch (err) {
    console.error('Check email error:', err);
    return res.status(503).json({ error: 'Email availability is temporarily unavailable.' });
  }
});

router.post('/auth/check-phone', securityLimiters.phoneAvailability, async (req, res) => {
  try {
    const phone = normalizePhoneIdentifier(req.body?.phone);
    if (!phone) {
      return res.status(400).json({ error: 'Enter a valid phone number.' });
    }
    let excludeUserId = null;
    const challengeToken = getSocialProfileChallengeToken(req);
    if (challengeToken) {
      const { rows } = await queryPg(
        `SELECT user_id FROM system_social_profile_challenges
         WHERE token_hash = $1 AND expires_at > CURRENT_TIMESTAMP`,
        [hashSocialProfileChallenge(challengeToken)]
      );
      excludeUserId = rows[0]?.user_id || null;
    }
    const available = !(await MasterDB.isSignupPhoneTaken(phone, excludeUserId));
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      available,
      message: available ? undefined : 'This mobile number is already linked to an account.'
    });
  } catch (error) {
    console.error('Check phone availability error:', error);
    return res.status(503).json({ error: 'Phone availability is temporarily unavailable.' });
  }
});

// Availability Checker (Unified Email & Username/Handle Availability)
router.all('/auth/check-availability', securityLimiters.emailAvailability, async (req, res) => {
  try {
    const email = req.query.email || req.body?.email || '';
    const handle = req.query.handle || req.query.username || req.body?.handle || req.body?.username || '';
    // A caller must not be able to make an existing email/handle appear free
    // by supplying somebody else's ID in the request.
    const userId = req.activeUser?.id || req.user?.id || req.session?.userId || null;
    const result = await SocialDB.checkAvailability({ email, handle, userId });
    return res.json(result);
  } catch (err) {
    console.error('Check availability error:', err);
    return res.status(500).json({ error: 'Availability check failed' });
  }
});

function selectRegistrationGuards(req, res, next) {
  const guards = req.body?.signupSource === 'pick_app'
    ? pickRegistrationGuards
    : registrationGuards;
  let index = 0;
  const run = (error) => {
    if (error) return next(error);
    const guard = guards[index++];
    if (!guard) return next();
    try {
      return guard(req, res, run);
    } catch (guardError) {
      return next(guardError);
    }
  };
  return run();
}

// Register
router.post('/auth/register', selectRegistrationGuards, blockBannedDeviceMiddleware, async (req, res) => {
  try {
    if (hasUnverifiedSsoIdentity(req.body)) {
      return res.status(400).json({
        error: 'Social sign-up is unavailable until the identity provider can be verified securely. Register with email and password instead.'
      });
    }

    const {
      email,
      password,
      storeName,
      name,
      handle,
      username,
      businessName,
      accountType = 'personal',
      address,
      phone,
      dateOfBirth,
      birthday,
      gender,
      billingDetails,
    } = req.body;
    const signupSource = req.body?.signupSource === 'pick_app' ? 'pick_app' : 'tiwlo';

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'A valid email address is required' });
    }

    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long' });
    }

    const effectiveDisplayName = (accountType === 'business' ? (businessName || storeName) : (name || storeName))?.trim();
    if (!effectiveDisplayName) {
      return res.status(400).json({
        error: accountType === 'business' ? 'Business or company name is required' : 'Full name is required'
      });
    }

    let billingAddress = billingDetails?.address?.trim() || address?.trim() || '';
    if (signupSource !== 'pick_app' && !billingAddress) {
      return res.status(400).json({ error: 'Billing address is required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const requestedPhone = typeof phone === 'string' && phone.trim()
      ? phone.trim()
      : typeof billingDetails?.phone === 'string'
        ? billingDetails.phone.trim()
        : '';
    const accountPhone = requestedPhone ? normalizePhoneIdentifier(requestedPhone) : '';
    if (requestedPhone && !accountPhone) {
      return res.status(400).json({ error: 'Enter a valid phone number.' });
    }
    if (signupSource === 'pick_app') {
      if (!/^\+8801[3-9]\d{8}$/.test(accountPhone)) {
        return res.status(400).json({ error: 'Enter a valid Bangladesh mobile number.' });
      }
      billingAddress = '';
    }
    if (accountPhone && await MasterDB.isSignupPhoneTaken(accountPhone)) {
      recordDuplicateSignupSignal(req, 'phone_already_registered')
        .catch(error => console.warn('[Register] Could not record duplicate phone signal:', error.message));
      return res.status(409).json({ error: 'This mobile number is already linked to an account.' });
    }

    // 1. Strict Email Uniqueness Check (Shield against duplicate accounts)
    const emailTaken = await SocialDB.isEmailTaken(normalizedEmail);
    const existing = await MasterDB.findUserByIdentifier(normalizedEmail);

    if (existing || emailTaken) {
      recordDuplicateSignupSignal(req, 'email_already_registered')
        .catch(error => console.warn('[Register] Could not record duplicate email signal:', error.message));
      return res.status(409).json({ error: 'That email is already in use. Please sign in or use another email.' });
    }

    // 2. Strict Handle / Username Format & Collision Shield
    let candidateHandle = (handle || username || '').trim().toLowerCase();
    if (candidateHandle.startsWith('@')) candidateHandle = candidateHandle.substring(1);
    if (!candidateHandle) {
      candidateHandle = effectiveDisplayName.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'user';
    }

    if (!/^[a-zA-Z0-9_]{3,30}$/.test(candidateHandle)) {
      return res.status(400).json({ error: 'Username must be 3-30 characters and can only contain letters, numbers, and underscores.' });
    }

    const handleTaken = await SocialDB.isHandleTaken(candidateHandle);
    if (handleTaken) {
      return res.status(409).json({ error: 'That username is already taken. Please choose another username.' });
    }

    const users = await MasterDB.getUsers();
    let tiwiId;
    let isUnique = false;
    while (!isUnique) {
      const randomNum = Math.floor(10000 + Math.random() * 90000);
      tiwiId = `TIW-${randomNum}`;
      if (!users.some(u => u.tiwiId === tiwiId || u.storeId === tiwiId)) {
        isUnique = true;
      }
    }

    const cleanSlug = candidateHandle.toLowerCase().replace(/[^a-z0-9]/g, '') || 'store';
    const subdomain = '';
    // Public signup must never grant a paid plan; upgrades require a verified payment flow.
    const selectedPlan = PLAN_CATALOG.free;
    const finalBillingDetails = {
      address: billingAddress,
      city: billingDetails?.city || '',
      country: billingDetails?.country || '',
      phone: accountPhone,
      postalCode: billingDetails?.postalCode || ''
    };

    const rawRegisterDob = dateOfBirth || birthday || '';
    const normalizedRegisterDob = typeof rawRegisterDob === 'string' && rawRegisterDob.trim()
      ? (formatIsoDateOnly(rawRegisterDob) || rawRegisterDob.trim())
      : '';

    const newUser = await MasterDB.createUser({
      signupBrowserKey: req.signupBrowserKey,
      tiwiId,
      storeName: effectiveDisplayName,
      name: (accountType === 'business' ? (name || effectiveDisplayName) : effectiveDisplayName)?.trim(),
      businessName: businessName?.trim() || (accountType === 'business' ? effectiveDisplayName : ''),
      accountType,
      address: billingAddress,
      phone: accountPhone,
      email: normalizedEmail,
      password,
      dateOfBirth: normalizedRegisterDob,
      birthday: normalizedRegisterDob,
      gender: gender || '',
      billingDetails: finalBillingDetails,
      planId: selectedPlan.planId,
      planName: selectedPlan.planName,
      subdomain,
      authMethod: signupSource === 'pick_app' ? 'pick_credentials' : 'credentials',
      emailVerified: false,
      twoFactorEnabled: false
    });

    if (signupSource === 'pick_app') {
      await queryPg(
        `INSERT INTO pick.users (tiwlo_user_id, registration_source)
         VALUES ($1, 'pick_app')
         ON CONFLICT (tiwlo_user_id) DO NOTHING`,
        [newUser.id]
      );
      await queryPg(
        `INSERT INTO pick.profiles
           (tiwlo_user_id, display_name, phone, delivery_address,
            delivery_latitude, delivery_longitude, delivery_area,
            delivery_postal_code, delivery_plus_code, delivery_place_id,
            delivery_address_verified_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL)
         ON CONFLICT (tiwlo_user_id) DO UPDATE SET
           display_name = EXCLUDED.display_name,
           phone = EXCLUDED.phone,
           delivery_address = EXCLUDED.delivery_address,
           delivery_latitude = EXCLUDED.delivery_latitude,
           delivery_longitude = EXCLUDED.delivery_longitude,
           delivery_area = EXCLUDED.delivery_area,
           delivery_postal_code = EXCLUDED.delivery_postal_code,
           delivery_plus_code = EXCLUDED.delivery_plus_code,
           delivery_place_id = EXCLUDED.delivery_place_id,
           delivery_address_verified_at = NULL,
           updated_at = CURRENT_TIMESTAMP`,
        [
          newUser.id,
          newUser.name || effectiveDisplayName,
          accountPhone,
          '',
          null,
          null,
          '',
          '',
          '',
          ''
        ]
      );
    }

    // 3. Immediately Provision Unique Profile in SocialDB to prevent any profile routing collisions
    try {
      const socialData = (await SocialDB.getData());
      if (!socialData.profiles) socialData.profiles = {};
      const defaultAvatar = `https://ui-avatars.com/api/?name=${encodeURIComponent(newUser.name || effectiveDisplayName)}&background=0B57D0&color=fff&size=256&bold=true`;
      socialData.profiles[newUser.id] = {
        name: newUser.name || effectiveDisplayName,
        handle: `@${candidateHandle}`,
        avatar: defaultAvatar,
        coverPhoto: null,
        accountType: newUser.accountType || 'personal',
        bio: newUser.accountType === 'business' ? 'Official Business Account • Tiwlo' : 'Tiwlo Member',
        location: finalBillingDetails.city ? `${finalBillingDetails.city}, ${finalBillingDetails.country || 'Bangladesh'}` : '',
        website: '',
        isVerified: newUser.accountType === 'business',
        birthday: newUser.birthday || '',
        gender: newUser.gender || 'Rather not say',
        phone: newUser.phone || '',
        backupPhones: [],
        recoveryEmail: '',
        billingAddress: finalBillingDetails,
        workAddress: '',
        privacySettings: {
          protectPosts: false,
          photoTagging: true,
          locationSharing: false,
          discoverability: true,
        },
        advancedSettings: {
          personalizedAds: true,
          dataCollection: true,
          reduceMotion: false,
          increaseContrast: false,
          language: 'English (United States)',
          appIcon: 'Default',
        },
      };
      (await SocialDB.saveData(socialData));
    } catch (socErr) {
      console.warn('[Register] SocialDB profile provisioning warning:', socErr.message);
    }

    (await logActivity('auth', `Store "${newUser.storeName}" Created`, `Tiwi ID: ${tiwiId} • Email: ${normalizedEmail}`, tiwiId));
    await recordDeviceIdentityLink({ userId: newUser.id, req }).catch(() => {});
    await evaluateMultiAccountStepUpRisk({ userId: newUser.id, user: newUser, req }).catch(() => {});

    const verifyOtp = await generateSecureOtp(newUser.email, 'email_verify', 15);
    const masked = maskEmail(newUser.email);
    const emailBrand = await resolveAuthEmailBrand(req);
    const emailResult = await sendSignupVerificationOtpEmail({
      to: newUser.email,
      name: newUser.name || newUser.storeName,
      code: verifyOtp.code,
      brand: emailBrand
    }).catch(e => ({ success: false, delivered: false, status: 'failed', error: e.message }));

    return res.status(201).json({
      success: true,
      requiresEmailVerification: true,
      tempToken: verifyOtp.token,
      email: newUser.email,
      emailMasked: masked,
      tiwiId,
      storeId: tiwiId,
      subdomain: newUser.subdomain,
      user: {
        id: newUser.id,
        tiwiId,
        storeId: tiwiId,
        storeName: newUser.storeName,
        name: newUser.name,
        email: newUser.email,
        role: newUser.role || 'owner',
        authMethod: newUser.authMethod || 'credentials',
        accountType: newUser.accountType,
        planId: newUser.planId,
        planName: newUser.planName,
        subdomain: newUser.subdomain,
        addressVerified: newUser.addressVerified === true
      },
      delivered: emailResult?.delivered || false,
      deliveryStatus: emailResult?.status || 'failed',
      message: emailResult?.success
        ? `Store "${newUser.storeName}" created! A 6-digit verification code was sent to ${masked}. Please verify your email to activate your store.`
        : `Store "${newUser.storeName}" created, but we could not deliver a verification code to ${masked}. Use Resend code to try again.`
    });
  } catch (err) {
    if (isDuplicateBrowserError(err)) {
      recordDuplicateSignupSignal(req, 'browser_claim_already_used')
        .catch(error => console.warn('[Register] Could not record duplicate browser signal:', error.message));
      return res.status(409).json({ error: 'This browser already created an account. Please sign in or contact support for help with a shared device.' });
    }
    if (isDuplicateAccountError(err)) {
      recordDuplicateSignupSignal(req, 'email_insert_conflict')
        .catch(error => console.warn('[Register] Could not record duplicate email signal:', error.message));
      return res.status(409).json({ error: 'An account already uses this email. Please sign in or recover your existing account.' });
    }
    if (isDuplicatePhoneError(err)) {
      return res.status(409).json({ error: 'This mobile number is already linked to an account.' });
    }
    console.error('Registration error:', err);
    res.status(500).json({ error: 'Failed to create new account' });
  }
});

// Login
router.post('/auth/login', securityLimiters.login, securityLimiters.otpRequestIp, securityLimiters.otpRequestAccount, async (req, res) => {
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Please enter your phone, email, or Tiwi ID and password.' });
    }

    const clientIp = req.ip || req.socket?.remoteAddress || '127.0.0.1';
    const cleanId = identifier.trim().toLowerCase();

    const ipLocked = await BruteForceShield.isLocked(clientIp);
    if (ipLocked) {
      const waitTime = formatRemainingWaitTime(ipLocked.remainingSeconds);
      return res.status(429).json({
        error: `Too many unsuccessful sign-in attempts. For your security, access has been temporarily paused. Please try again in ${waitTime}.`,
        isLocked: true,
        remainingSeconds: ipLocked.remainingSeconds
      });
    }

    const acctLocked = await BruteForceShield.isLocked(cleanId);
    if (acctLocked) {
      const waitTime = formatRemainingWaitTime(acctLocked.remainingSeconds);
      return res.status(429).json({
        error: `Too many unsuccessful attempts for this account. For your security, sign-in is temporarily paused. Please try again in ${waitTime}.`,
        isLocked: true,
        remainingSeconds: acctLocked.remainingSeconds
      });
    }

    const user = await MasterDB.findUserByIdentifier(cleanId);
    const passwordCheck = user?.password
      ? await verifyPasswordWithRust(user.id, password)
      : { valid: false, rehashPerformed: false };

    if (!user || !passwordCheck.valid) {
      await BruteForceShield.recordFailure(clientIp);
      const acctRecord = await BruteForceShield.recordFailure(cleanId);
      await recordSecurityEvent({
        eventType: 'auth.login_failed',
        severity: 'warning',
        subject: cleanId,
        ip: clientIp,
        userAgent: req.get('user-agent'),
        details: { accountExists: Boolean(user) }
      });
      (await logActivity('alert', `Failed Login Attempt`, `Target: ${cleanId} from IP ${clientIp}`));

      const remaining = acctRecord?.remainingAttempts ?? 0;
      let errorMsg = 'Incorrect email, Tiwi ID, or password. Please verify and try again.';
      if (remaining === 1) {
        errorMsg = 'Incorrect password. 1 attempt remaining before temporary security pause.';
      } else if (remaining === 0) {
        errorMsg = 'Too many unsuccessful attempts. For your security, sign-in is temporarily paused for 15 minutes.';
      }

      return res.status(401).json({
        error: errorMsg,
        remainingAttempts: remaining
      });
    }

    if (user.isDeleted) {
      return res.status(403).json({
        error: "You deleted this account and can't login.",
        isDeleted: true,
        deletedAt: user.deletedAt || null
      });
    }

    if (user.isBanned) {
      await recordSecurityEvent({
        eventType: 'auth.disabled_account_login_blocked',
        severity: 'warning',
        userId: user.id,
        subject: cleanId,
        ip: clientIp,
        userAgent: req.get('user-agent')
      });
      (await logActivity('alert', `Disabled Account Sign-In Blocked`, `Target: ${cleanId} from IP ${clientIp}`));
      const disabledResponse = {
        error: 'Your Tiwlo Account has been disabled.',
        isBanned: true,
        email: user.email,
        name: user.name || user.storeName,
        avatar: user.avatar || null,
        storeName: user.storeName || user.name || 'Store',
        tiwiId: user.tiwiId || user.storeId || null,
        banReason: user.banReason || 'Your account was disabled due to a violation of platform policies.',
        bannedAt: user.bannedAt
      };
      if (req.body?.clientSource === 'pick_app') {
        disabledResponse.appealSessionToken = await createPickAppealSession(user.id);
      }
      return res.status(403).json(disabledResponse);
    }

    const staffIpCheck = await enforceStaffIpForLogin(user, req);
    if (!staffIpCheck.allowed) {
      return res.status(403).json({
        error: staffIpCheck.error,
        code: staffIpCheck.code
      });
    }

    if (user.otpDisabled === true) {
      const tiwiId = user.tiwiId || user.storeId;
      const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
      await recordSuccessfulLoginDevice(user, req).catch(error => {
        console.warn('[Login Risk] Could not record trusted device:', error.message);
      });
      await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
      setSessionCookie(res, req, sessionToken);
      (await logActivity('auth', 'User logged in (OTP disabled by admin)', `Store: ${user.storeName} (${tiwiId})`, tiwiId));
      return res.json({
        success: true,
        sessionToken,
        tiwiId,
        storeId: tiwiId,
        subdomain: user.subdomain,
        requiresAddressVerification: requiresPickAddressVerification(req, user),
        user: {
          id: user.id,
          tiwiId,
          storeId: tiwiId,
          storeName: user.storeName,
          name: user.name || user.storeName,
          avatar: user.avatar || '/favicon.png',
          coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
          email: user.email,
          role: user.role || 'owner',
          authMethod: user.authMethod || 'credentials',
          planId: user.planId,
          planName: user.planName,
          subdomain: user.subdomain,
          billingDetails: user.billingDetails,
          accountType: user.accountType,
          address: user.address,
          dateOfBirth: formatIsoDateOnly(user.dateOfBirth),
          phone: user.phone,
          identityVerified: user.identityVerified === true,
          identityVerificationRequired: user.identityVerificationRequired === true,
          addressVerified: user.addressVerified === true
        },
        message: `Welcome back, ${user.name || user.storeName}!`
      });
    }

    await BruteForceShield.recordSuccess(clientIp);
    await BruteForceShield.recordSuccess(cleanId);
    await recordSecurityEvent({
      eventType: 'auth.password_verified',
      userId: user.id,
      subject: cleanId,
      ip: clientIp,
      userAgent: req.get('user-agent')
    });

    const emailBrand = await resolveAuthEmailBrand(req);
    const isEmailVerified = user.emailVerified === true;
    if (!isEmailVerified) {
      const otpResult = await generateSecureOtp(user.email, 'email_verify', 15);
      const masked = maskEmail(user.email);

      const emailResult = await sendSignupVerificationOtpEmail({
        to: user.email,
        name: user.name || user.storeName,
        code: otpResult.code,
        brand: emailBrand
      }).catch(err => ({ success: false, delivered: false, error: err.message }));
      if (!emailResult?.success) {
        await deleteOtpSession(otpResult.token);
        return res.status(503).json({ error: 'We could not send your email verification code. Please try signing in again shortly.' });
      }

      (await logActivity('auth', `Email Verification Required`, `Target: ${cleanId} • Code dispatched to ${masked}`));

      return res.json({
        success: true,
        requiresEmailVerification: true,
        tempToken: otpResult.token,
        email: user.email,
        emailMasked: masked,
        delivered: emailResult?.delivered || false,
        deliveryStatus: emailResult?.status || 'queued_in_outbox',
        message: `Please verify your email address. A 6-digit code was sent to ${masked}`
      });
    }

    if (!user.twoFactorEnabled) {
      const otpResult = await generateSecureOtp(user.email, 'setup_2fa', 15);
      const masked = maskEmail(user.email);

      const emailResult = await sendTwoFactorOtpEmail({
        to: user.email,
        name: user.name || user.storeName,
        code: otpResult.code,
        brand: emailBrand
      }).catch(error => ({ success: false, delivered: false, error: error.message }));
      if (!emailResult?.success) {
        await deleteOtpSession(otpResult.token);
        return res.status(503).json({ error: 'We could not send your 2-Step Verification code. Please try signing in again shortly.' });
      }

      (await logActivity('auth', `2FA Setup Challenge Initiated`, `Target: ${cleanId} • Status: ${emailResult?.status}`));

      return res.json({
        success: true,
        requires2FASetup: true,
        requiresAddressVerification: requiresPickAddressVerification(req, user),
        tempToken: otpResult.token,
        email: user.email,
        emailMasked: masked,
        delivered: emailResult?.delivered || false,
        deliveryStatus: emailResult?.status,
        message: `Two-Step verification setup required. A 6-digit confirmation code was sent to ${masked}`
      });
    }

    const twoFaStatus = await getUserTwoFactorStatus(user.id, user).catch(() => ({
      totpEnabled: false,
      activeMethod: user.twoFactorEnabled ? 'email' : 'off'
    }));

    const otpResult = await generateSecureOtp(user.email, 'login_2fa', 10);
    const masked = maskEmail(user.email);

    const emailResult = await sendTwoFactorOtpEmail({
      to: user.email,
      name: user.name || user.storeName,
      code: otpResult.code,
      brand: emailBrand
    }).catch(error => ({ success: false, delivered: false, error: error.message }));
    if (!emailResult?.success && !twoFaStatus.totpEnabled) {
      await deleteOtpSession(otpResult.token);
      return res.status(503).json({ error: 'We could not send your 2-Step Verification code. Please try signing in again shortly.' });
    }

    (await logActivity('auth', `2FA Challenge Initiated`, `Target: ${cleanId} • Method: ${twoFaStatus.totpEnabled ? 'totp' : 'email'} • Status: ${emailResult?.status}`));

    return res.json({
      success: true,
      requires2FA: true,
      twoFactorMethod: twoFaStatus.totpEnabled ? 'totp' : 'email',
      totpEnabled: Boolean(twoFaStatus.totpEnabled),
      requiresAddressVerification: requiresPickAddressVerification(req, user),
      tempToken: otpResult.token,
      email: user.email,
      emailMasked: masked,
      delivered: emailResult?.delivered || false,
      deliveryStatus: emailResult?.status,
      message: twoFaStatus.totpEnabled
        ? 'Enter the 6-digit code from your authenticator app or a recovery code.'
        : `Two-Step verification code sent to ${masked}`
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: 'Failed to process login' });
  }
});

router.post('/auth/reauth/request', securityLimiters.sensitiveReauth, securityLimiters.otpRequestIp, securityLimiters.otpRequestAccount, async (req, res) => {
  const user = req.activeUser;
  if (!user?.id || !user.email || user.emailVerified !== true) {
    return res.status(401).json({ error: 'Sign in with a verified account before confirming a sensitive change.' });
  }
  try {
    const challenge = await generateSecureOtp(user.email, 'sensitive_action', 10);
    const delivery = await sendTwoFactorOtpEmail({
      to: user.email,
      name: user.name || user.storeName,
      code: challenge.code
    }).catch(error => ({ success: false, error: error.message }));
    if (!delivery?.success) {
      await deleteOtpSession(challenge.token);
      return res.status(503).json({ error: 'Could not send the confirmation code. Try again shortly.' });
    }
    return res.json({
      success: true,
      tempToken: challenge.token,
      emailMasked: maskEmail(user.email),
      expiresInSeconds: 600,
      message: 'A confirmation code was sent to your verified email.'
    });
  } catch (error) {
    console.error('[RecentReauth] Could not start email verification:', error.message);
    return res.status(503).json({ error: 'Could not start verification. Try again shortly.' });
  }
});

router.post('/auth/reauth/verify', securityLimiters.otpVerifyIp, securityLimiters.otpVerifyToken, async (req, res) => {
  const user = req.activeUser;
  const { tempToken, otpCode } = req.body || {};
  if (!user?.id || !user.email || !tempToken || !otpCode) {
    return res.status(400).json({ error: 'Sign in and enter the email confirmation code.' });
  }
  try {
    const verification = await verifySecureOtp(tempToken, otpCode, 'sensitive_action');
    if (!verification.valid || String(verification.email || '').toLowerCase() !== String(user.email).toLowerCase()) {
      return res.status(400).json({ error: verification.error || 'The code is invalid or has expired.' });
    }
    const grant = await createSecureGrant(user.email, 'sensitive_action_grant', 5);
    return res.json({ success: true, grant, expiresInSeconds: 300 });
  } catch (error) {
    console.error('[RecentReauth] Could not verify email code:', error.message);
    return res.status(503).json({ error: 'Could not verify the code. Try again shortly.' });
  }
});

// Verify 2FA
router.post('/auth/verify-2fa', securityLimiters.otpVerifyIp, securityLimiters.otpVerifyToken, async (req, res) => {
  try {
    const tempToken = req.body?.tempToken || req.cookies?.tiwlo_oauth_mfa;
    const { otpCode, recoveryCode } = req.body || {};
    const submittedCode = String(recoveryCode || otpCode || '').trim();
    if (!tempToken || !submittedCode) {
      return res.status(400).json({ error: 'Verification token and 6-digit code are required.' });
    }

    let verification = null;
    const pendingChallenge = await getOtpSession(tempToken).catch(() => null);
    if (pendingChallenge && pendingChallenge.type === 'login_2fa') {
      const candidateUser = await MasterDB.findUserByIdentifier(pendingChallenge.email);
      if (candidateUser && !candidateUser.isBanned) {
        const totpResult = await verifyUserTotpOrRecoveryCode(candidateUser.id, submittedCode);
        if (totpResult.valid) {
          const tiwiId = candidateUser.tiwiId || candidateUser.storeId;
          const { sessionToken } = await MasterDB.createSession(candidateUser.id, tiwiId, candidateUser.email, req);
          await deleteOtpSession(tempToken).catch(() => {});
          verification = {
            valid: true,
            userId: candidateUser.id,
            email: candidateUser.email,
            sessionToken
          };
        }
      }
    }

    if (!verification) {
      verification = await completeMfaLoginWithRust(tempToken, submittedCode, req);
    }

    if (!verification.valid) {
      return res.status(verification.notFound ? 404 : 400).json({ error: verification.error });
    }

    const user = await MasterDB.findUserByIdentifier(verification.userId);
    if (!user || user.email.toLowerCase() !== verification.email.toLowerCase()) {
      await MasterDB.deleteSession(verification.sessionToken);
      return res.status(404).json({ error: 'User account not found.' });
    }
    const staffIpCheck = await enforceStaffIpForLogin(user, req);
    if (!staffIpCheck.allowed) {
      await MasterDB.deleteSession(verification.sessionToken);
      return res.status(403).json({
        error: staffIpCheck.error,
        code: staffIpCheck.code
      });
    }
    try {
      await completePendingPickAddressVerification(tempToken, user, req);
    } catch (error) {
      await MasterDB.deleteSession(verification.sessionToken);
      throw error;
    }

    const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
    const tiwiId = user.tiwiId || user.storeId;

    const { sessionToken } = verification;
    await recordSuccessfulLoginDevice(user, req).catch(error => {
      console.warn('[Login Risk] Could not record trusted device:', error.message);
    });
    await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
    setSessionCookie(res, req, sessionToken);
    clearOAuthMfaCookie(res, req);

    (await logActivity('auth', `User completed 2FA login`, `Store: ${user.storeName} (${tiwiId})`, tiwiId));

    sendLoginActivityAlertEmail({
      to: user.email,
      name: user.name || user.storeName,
      ip: clientIp,
      userAgent: req.headers['user-agent'] || 'Web Browser',
      location: 'Dhaka, Bangladesh',
      timestamp: new Date().toUTCString()
    }).catch(e => console.error('[Login Alert Email Error]', e));

    return res.json({
      success: true,
      sessionToken,
      tiwiId,
      storeId: tiwiId,
      subdomain: user.subdomain,
      user: {
        id: user.id,
        tiwiId,
        storeId: tiwiId,
        storeName: user.storeName,
        name: user.name || user.storeName,
        avatar: user.avatar || '/favicon.png',
        coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
        email: user.email,
        role: user.role || 'owner',
        authMethod: user.authMethod || 'credentials',
        planId: user.planId,
        planName: user.planName,
        subdomain: user.subdomain,
        billingDetails: user.billingDetails,
        accountType: user.accountType,
        address: user.address,
        dateOfBirth: formatIsoDateOnly(user.dateOfBirth),
        phone: user.phone,
        identityVerified: user.identityVerified === true,
        identityVerificationRequired: user.identityVerificationRequired === true,
        addressVerified: user.addressVerified === true
      },
      message: `Two-Step verification successful. Welcome back, ${user.name || user.storeName}!`
    });
  } catch (err) {
    console.error('2FA verification error:', err);
    res.status(500).json({ error: 'Failed to complete two-step verification' });
  }
});

// Resend 2FA
router.post('/auth/resend-2fa', securityLimiters.otpRequestIp, securityLimiters.otpRequestAccount, async (req, res) => {
  try {
    const tempToken = req.body?.tempToken || req.cookies?.tiwlo_oauth_mfa;
    if (!tempToken) {
      return res.status(400).json({ error: 'Temporary verification token is required.' });
    }

    const session = await getOtpSession(tempToken);
    if (!session) {
      return res.status(404).json({ error: 'Verification session expired. Please sign in again.' });
    }

    const user = await MasterDB.findUserByIdentifier(session.email);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    await deleteOtpSession(tempToken);
    const newOtp = await generateSecureOtp(user.email, 'login_2fa', 10);
    await movePendingPickAddressVerification(tempToken, newOtp.token, user.id);
    if (req.cookies?.tiwlo_oauth_mfa) {
      setSocialMfaCookie(res, req, newOtp.token);
    }
    const [u, d] = user.email.split('@');
    const masked = `${u[0]}***@${d}`;

    const emailBrand = await resolveAuthEmailBrand(req);
    const emailResult = await sendTwoFactorOtpEmail({
      to: user.email,
      name: user.name || user.storeName,
      code: newOtp.code,
      brand: emailBrand
    }).catch(error => ({ success: false, delivered: false, status: 'failed', error: error.message }));

    (await logActivity('auth', '2FA Code Resent', `Target: ${user.email} • Status: ${emailResult?.status}`));

    return res.json({
      success: true,
      newTempToken: newOtp.token,
      emailMasked: masked,
      delivered: emailResult?.delivered || false,
      deliveryStatus: emailResult?.status,
      message: emailResult?.success
        ? `A fresh 6-digit code has been sent to ${masked}`
        : `We could not deliver a new code to ${masked}. Please try again shortly.`
    });
  } catch (err) {
    console.error('Resend 2FA error:', err);
    res.status(500).json({ error: 'Failed to resend verification code' });
  }
});

// Resend 2FA Setup Code
router.post('/auth/resend-setup-2fa', securityLimiters.otpRequestIp, securityLimiters.otpRequestAccount, async (req, res) => {
  try {
    const tempToken = req.body?.tempToken || req.cookies?.tiwlo_oauth_mfa;
    if (!tempToken) {
      return res.status(400).json({ error: 'Temporary verification token is required.' });
    }

    const session = await getOtpSession(tempToken);
    if (!session) {
      return res.status(404).json({ error: 'Verification session expired. Please sign in again.' });
    }

    const user = await MasterDB.findUserByIdentifier(session.email);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    await deleteOtpSession(tempToken);
    const newOtp = await generateSecureOtp(user.email, 'setup_2fa', 15);
    await movePendingPickAddressVerification(tempToken, newOtp.token, user.id);
    if (req.cookies?.tiwlo_oauth_mfa) {
      setSocialMfaCookie(res, req, newOtp.token);
    }
    const [u, d] = user.email.split('@');
    const masked = `${u[0]}***@${d}`;

    const emailBrand = await resolveAuthEmailBrand(req);
    const emailResult = await sendTwoFactorOtpEmail({
      to: user.email,
      name: user.name || user.storeName,
      code: newOtp.code,
      brand: emailBrand
    }).catch(error => ({ success: false, delivered: false, status: 'failed', error: error.message }));

    (await logActivity('auth', '2FA Setup Code Resent', `Target: ${user.email} • Status: ${emailResult?.status}`));

    return res.json({
      success: true,
      newTempToken: newOtp.token,
      emailMasked: masked,
      delivered: emailResult?.delivered || false,
      deliveryStatus: emailResult?.status,
      message: emailResult?.success
        ? `A fresh 6-digit confirmation code has been sent to ${masked}`
        : `We could not deliver a new confirmation code to ${masked}. Please try again shortly.`
    });
  } catch (err) {
    console.error('Resend 2FA setup error:', err);
    res.status(500).json({ error: 'Failed to resend confirmation code' });
  }
});

// Setup 2FA
router.post('/auth/setup-2fa', securityLimiters.otpVerifyIp, securityLimiters.otpVerifyToken, async (req, res) => {
  try {
    const tempToken = req.body?.tempToken || req.cookies?.tiwlo_oauth_mfa;
    const { otpCode } = req.body || {};
    if (!tempToken || !otpCode) {
      return res.status(400).json({ error: 'Verification token and 6-digit code are required.' });
    }

    const verification = await completeMfaSetupWithRust(tempToken, otpCode);
    if (!verification.valid) {
      return res.status(verification.notFound ? 404 : 400).json({ error: verification.error });
    }

    const user = await MasterDB.findUserByIdentifier(verification.email);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }
    const staffIpCheck = await enforceStaffIpForLogin(user, req);
    if (!staffIpCheck.allowed) {
      return res.status(403).json({
        error: staffIpCheck.error,
        code: staffIpCheck.code
      });
    }

    if (user.otpDisabled === true) {
      const tiwiId = user.tiwiId || user.storeId;
      const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
      await recordSuccessfulLoginDevice(user, req).catch(error => {
        console.warn('[Login Risk] Could not record trusted device:', error.message);
      });
      await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
      setSessionCookie(res, req, sessionToken);
      (await logActivity('auth', 'User logged in (OTP disabled by admin)', `Store: ${user.storeName} (${tiwiId})`, tiwiId));
      return res.json({
        success: true,
        sessionToken,
        tiwiId,
        storeId: tiwiId,
        subdomain: user.subdomain,
        requiresAddressVerification: requiresPickAddressVerification(req, user),
        user: {
          id: user.id,
          tiwiId,
          storeId: tiwiId,
          storeName: user.storeName,
          name: user.name || user.storeName,
          avatar: user.avatar || '/favicon.png',
          coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
          email: user.email,
          role: user.role || 'owner',
          authMethod: user.authMethod || 'credentials',
          planId: user.planId,
          planName: user.planName,
          subdomain: user.subdomain,
          billingDetails: user.billingDetails,
          accountType: user.accountType,
          address: user.address,
          dateOfBirth: formatIsoDateOnly(user.dateOfBirth),
          phone: user.phone,
          identityVerified: user.identityVerified === true,
          identityVerificationRequired: user.identityVerificationRequired === true,
          addressVerified: user.addressVerified === true
        },
        message: `Welcome back, ${user.name || user.storeName}!`
      });
    }
    await completePendingPickAddressVerification(tempToken, user, req);

    const clientIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
    const tiwiId = user.tiwiId || user.storeId;

    const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
    await recordSuccessfulLoginDevice(user, req).catch(error => {
      console.warn('[Login Risk] Could not record trusted device:', error.message);
    });
    await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
    setSessionCookie(res, req, sessionToken);
    clearOAuthMfaCookie(res, req);

    (await logActivity('auth', `User completed 2FA setup & signed in`, `Store: ${user.storeName} (${tiwiId})`, tiwiId));

    sendLoginActivityAlertEmail({
      to: user.email,
      name: user.name || user.storeName,
      ip: clientIp,
      userAgent: req.headers['user-agent'] || 'Web Browser',
      location: 'Dhaka, Bangladesh',
      timestamp: new Date().toUTCString()
    }).catch(e => console.error('[Login Alert Email Error]', e));

    return res.json({
      success: true,
      sessionToken,
      tiwiId,
      storeId: tiwiId,
      subdomain: user.subdomain,
      user: {
        id: user.id,
        tiwiId,
        storeId: tiwiId,
        storeName: user.storeName,
        name: user.name || user.storeName,
        avatar: user.avatar || '/favicon.png',
        coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
        email: user.email,
        role: user.role || 'owner',
        authMethod: user.authMethod || 'credentials',
        planId: user.planId,
        planName: user.planName,
        subdomain: user.subdomain,
        billingDetails: user.billingDetails,
        accountType: user.accountType,
        address: user.address,
        dateOfBirth: formatIsoDateOnly(user.dateOfBirth),
        phone: user.phone,
        identityVerified: user.identityVerified === true,
        identityVerificationRequired: user.identityVerificationRequired === true,
        addressVerified: user.addressVerified === true
      },
      message: `2-Step Verification activated successfully! Welcome to Tiwlo, ${user.name || user.storeName}!`
    });
  } catch (err) {
    console.error('Setup 2FA error:', err);
    res.status(500).json({ error: 'Failed to complete 2-Step Verification setup' });
  }
});

// Verify Email
router.post('/auth/verify-email', securityLimiters.otpVerifyIp, securityLimiters.otpVerifyToken, async (req, res) => {
  try {
    const { tempToken, otpCode } = req.body;
    if (!tempToken || !otpCode) {
      return res.status(400).json({ error: 'Verification token and 6-digit code are required.' });
    }

    const verification = await completeEmailVerificationWithRust(tempToken, otpCode);
    if (!verification.valid) {
      return res.status(verification.notFound ? 404 : 400).json({ error: verification.error });
    }

    const user = await MasterDB.findUserByIdentifier(verification.email);
    if (!user) {
      return res.status(404).json({ error: 'User account not found.' });
    }
    const staffIpCheck = await enforceStaffIpForLogin(user, req);
    if (!staffIpCheck.allowed) {
      return res.status(403).json({
        error: staffIpCheck.error,
        code: staffIpCheck.code
      });
    }

    if (user.otpDisabled === true) {
      const tiwiId = user.tiwiId || user.storeId;
      const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
      await recordSuccessfulLoginDevice(user, req).catch(error => {
        console.warn('[Login Risk] Could not record trusted device:', error.message);
      });
      await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
      setSessionCookie(res, req, sessionToken);
      (await logActivity('auth', 'User logged in (OTP disabled by admin)', `Store: ${user.storeName} (${tiwiId})`, tiwiId));
      return res.json({
        success: true,
        sessionToken,
        tiwiId,
        storeId: tiwiId,
        subdomain: user.subdomain,
        requiresAddressVerification: requiresPickAddressVerification(req, user),
        user: {
          id: user.id,
          tiwiId,
          storeId: tiwiId,
          storeName: user.storeName,
          name: user.name || user.storeName,
          avatar: user.avatar || '/favicon.png',
          coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
          email: user.email,
          role: user.role || 'owner',
          authMethod: user.authMethod || 'credentials',
          planId: user.planId,
          planName: user.planName,
          subdomain: user.subdomain,
          billingDetails: user.billingDetails,
          accountType: user.accountType,
          address: user.address,
          dateOfBirth: formatIsoDateOnly(user.dateOfBirth),
          phone: user.phone,
          identityVerified: user.identityVerified === true,
          identityVerificationRequired: user.identityVerificationRequired === true,
          addressVerified: user.addressVerified === true
        },
        message: `Welcome back, ${user.name || user.storeName}!`
      });
    }

    (await logActivity('auth', 'Email Address Verified', `User: ${user.email} (${user.tiwiId})`, user.tiwiId));

    if (user.otpDisabled === true) {
      const tiwiId = user.tiwiId || user.storeId;
      const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
      setSessionCookie(res, req, sessionToken);
      return res.json({
        success: true,
        emailVerified: true,
        sessionToken,
        tiwiId,
        storeId: tiwiId,
        subdomain: user.subdomain,
        requiresAddressVerification: user.authMethod === 'pick_credentials' && user.addressVerified !== true,
        user: {
          id: user.id,
          tiwiId,
          storeId: tiwiId,
          storeName: user.storeName,
          name: user.name || user.storeName,
          avatar: user.avatar || '/favicon.png',
          email: user.email,
          role: user.role || 'owner',
          authMethod: user.authMethod || 'credentials',
          planId: user.planId,
          planName: user.planName,
          subdomain: user.subdomain,
          phone: user.phone,
          addressVerified: user.addressVerified === true
        },
        message: 'Email verified successfully!'
      });
    }

    const masked = maskEmail(user.email);
    const emailBrand = await resolveAuthEmailBrand(req);

    if (user.twoFactorEnabled === true) {
      const twoFaOtp = await generateSecureOtp(user.email, 'login_2fa', 10);
      const emailResult = await sendTwoFactorOtpEmail({
        to: user.email,
        name: user.name || user.storeName,
        code: twoFaOtp.code,
        brand: emailBrand
      }).catch(err => ({ success: false, delivered: false, error: err.message }));

      return res.json({
        success: true,
        emailVerified: true,
        requires2FA: true,
        requiresAddressVerification: user.authMethod === 'pick_credentials' && user.addressVerified !== true,
        tempToken: twoFaOtp.token,
        email: user.email,
        emailMasked: masked,
        delivered: emailResult?.delivered || false,
        deliveryStatus: emailResult?.status || 'queued_in_outbox',
        message: 'Email verified successfully! Please enter your Two-Step verification code.'
      });
    } else {
      const setupOtp = await generateSecureOtp(user.email, 'setup_2fa', 15);
      const emailResult = await sendTwoFactorOtpEmail({
        to: user.email,
        name: user.name || user.storeName,
        code: setupOtp.code,
        brand: emailBrand
      }).catch(err => ({ success: false, delivered: false, error: err.message }));

      return res.json({
        success: true,
        emailVerified: true,
        requires2FASetup: true,
        requiresAddressVerification: user.authMethod === 'pick_credentials' && user.addressVerified !== true,
        tempToken: setupOtp.token,
        email: user.email,
        emailMasked: masked,
        delivered: emailResult?.delivered || false,
        deliveryStatus: emailResult?.status || 'queued_in_outbox',
        message: 'Email verified successfully! Please enter the 6-digit confirmation code to set up 2-Step Verification.'
      });
    }
  } catch (err) {
    console.error('Verify email error:', err);
    res.status(500).json({ error: 'Failed to verify email address.' });
  }
});

// Change Email
export async function authorizeEmailCorrection(req, res, next) {
  const { tempToken, password } = req.body || {};
  if (typeof password !== 'string' || !password || typeof tempToken !== 'string' || !tempToken) {
    return res.status(401).json({ error: 'Confirm your account password to correct your email address.' });
  }
  try {
    const challenge = await getOtpSession(tempToken);
    if (!challenge || challenge.type !== 'email_verify') {
      return res.status(403).json({ error: 'A pending email verification is required.' });
    }
    const user = await MasterDB.findUserByIdentifier(challenge.email);
    // This is only a signup typo-correction flow. Verified accounts and accounts
    // with 2FA must not be downgraded to password-only account recovery.
    if (!user || user.emailVerified || user.twoFactorEnabled || user.isBanned ||
        (req.activeUser && req.activeUser.id !== user.id)) {
      return res.status(403).json({ error: 'This account is not eligible for email correction.' });
    }
    const lockKey = `email-correction:${user.id}`;
    const locked = await BruteForceShield.isLocked(lockKey);
    if (locked) return res.status(429).json({ error: 'Too many attempts. Please try again later.' });
    const passwordCheck = await verifyPasswordWithRust(user.id, password);
    if (!passwordCheck.valid) {
      await BruteForceShield.recordFailure(lockKey);
      return res.status(401).json({ error: 'Incorrect account password.' });
    }
    req.emailCorrection = { user, challenge };
    return next();
  } catch (error) {
    return next(error);
  }
}

router.post('/auth/change-email', authorizeEmailCorrection, async (req, res) => {
  try {
    const { tempToken, newEmail } = req.body;
    if (!tempToken || !normalizeSignupEmail(newEmail)) {
      return res.status(400).json({ error: 'Please provide a valid new email address.' });
    }

    const cleanNewEmail = newEmail.trim().toLowerCase();
    const { user, challenge: session } = req.emailCorrection;

    const existing = await MasterDB.isSignupEmailTaken(cleanNewEmail, user.id);
    if (existing) {
      return res.status(400).json({ error: 'This email address is already associated with another account.' });
    }

    await MasterDB.updateUser(user.id, {
      email: cleanNewEmail,
      emailVerified: false
    });

    await deleteOtpSession(tempToken);
    const newOtp = await generateSecureOtp(cleanNewEmail, 'email_verify', 15);
    const [u, d] = cleanNewEmail.split('@');
    const masked = `${u[0]}***@${d}`;

    const emailBrand = await resolveAuthEmailBrand(req);
    const emailResult = await sendSignupVerificationOtpEmail({
      to: cleanNewEmail,
      name: user.name || user.storeName,
      code: newOtp.code,
      brand: emailBrand
    }).catch(err => ({ success: false, delivered: false, status: 'failed', error: err.message }));

    (await logActivity('auth', 'User Updated Email Address', `Old: ${session.email} • New: ${cleanNewEmail}`, user.tiwiId));

    return res.json({
      success: true,
      newTempToken: newOtp.token,
      email: cleanNewEmail,
      emailMasked: masked,
      delivered: emailResult?.delivered || false,
      deliveryStatus: emailResult?.status || 'failed',
      message: emailResult?.success
        ? `Email address changed to ${cleanNewEmail}. Verification passcode sent.`
        : `Email address changed to ${cleanNewEmail}, but the verification code could not be delivered. Use Resend code to try again.`
    });
  } catch (err) {
    if (isDuplicateAccountError(err)) {
      return res.status(409).json({ error: 'This email address is already associated with another account.' });
    }
    console.error('Change email error:', err);
    res.status(500).json({ error: 'Failed to change email address.' });
  }
});

// Resend Email Verification
router.post('/auth/resend-email-verification', securityLimiters.otpRequestIp, securityLimiters.otpRequestAccount, async (req, res) => {
  try {
    const { tempToken } = req.body;
    if (!tempToken) {
      return res.status(400).json({ error: 'Verification session token is required.' });
    }

    const session = await getOtpSession(tempToken);
    if (!session) {
      return res.status(404).json({ error: 'Verification session expired. Please sign in again.' });
    }

    const user = await MasterDB.findUserByIdentifier(session.email);
    if (!user) {
      return res.status(404).json({ error: 'User not found.' });
    }

    await deleteOtpSession(tempToken);
    const newOtp = await generateSecureOtp(user.email, 'email_verify', 15);
    const [u, d] = user.email.split('@');
    const masked = `${u[0]}***@${d}`;

    const emailBrand = await resolveAuthEmailBrand(req);
    const emailResult = await sendSignupVerificationOtpEmail({
      to: user.email,
      name: user.name || user.storeName,
      code: newOtp.code,
      brand: emailBrand
    }).catch(err => ({ success: false, delivered: false, status: 'failed', error: err.message }));

    return res.json({
      success: true,
      newTempToken: newOtp.token,
      email: user.email,
      emailMasked: masked,
      delivered: emailResult?.delivered || false,
      deliveryStatus: emailResult?.status || 'failed',
      message: emailResult?.success
        ? `A fresh 6-digit verification code has been dispatched to ${masked}`
        : `We could not deliver a verification code to ${masked}. Please try again shortly.`
    });
  } catch (err) {
    console.error('Resend verification error:', err);
    res.status(500).json({ error: 'Failed to resend verification code.' });
  }
});

// Forgot Password Request
router.post('/auth/forgot-password/request', securityLimiters.otpRequestIp, securityLimiters.otpRequestAccount, async (req, res) => {
  try {
    const { identifier } = req.body;
    if (!identifier || !identifier.trim()) {
      return res.status(400).json({ error: 'Please enter your registered Email or Tiwi ID.' });
    }

    const user = await MasterDB.findUserByIdentifier(identifier.trim().toLowerCase());
    if (!user) {
      return res.status(404).json({
        success: false,
        error: 'No registered account found with this Email or Tiwi ID. Please check the spelling.'
      });
    }

    const otp = await generateSecureOtp(user.email, 'forgot_password', 15);
    const [u, d] = user.email.split('@');
    const masked = `${u[0]}***@${d}`;

    const emailBrand = await resolveAuthEmailBrand(req);
    const emailResult = await sendPasswordResetOtpEmail({
      to: user.email,
      name: user.name || user.storeName,
      code: otp.code,
      brand: emailBrand
    }).catch(error => ({ success: false, delivered: false, status: 'failed', error: error.message }));

    if (!emailResult?.success) {
      await deleteOtpSession(otp.token);
      return res.status(503).json({ error: 'We could not deliver a recovery code. Please try again shortly.' });
    }

    (await logActivity('auth', 'Password Recovery Dispatched', `Target: ${user.email} • Status: ${emailResult?.status}`));

    return res.json({
      success: true,
      resetToken: otp.token,
      emailMasked: masked,
      delivered: emailResult?.delivered || false,
      deliveryStatus: emailResult?.status,
      message: `Password recovery passcode sent to ${masked}`
    });
  } catch (err) {
    console.error('Forgot password error:', err);
    res.status(500).json({ error: 'Failed to process password recovery request' });
  }
});

router.post('/auth/forgot-password/verify-code', securityLimiters.otpVerifyIp, securityLimiters.otpVerifyToken, async (req, res) => {
  const { resetToken, otpCode } = req.body;
  if (!resetToken || !otpCode) {
    return res.status(400).json({ error: 'Reset token and 6-digit code are required.' });
  }
  const verification = await verifySecureOtp(resetToken, otpCode, 'forgot_password');
  if (!verification.valid) {
    return res.status(400).json({ error: verification.error });
  }

  const passwordResetToken = await createSecureGrant(verification.email, 'password_reset_grant', 15);
  res.json({ success: true, valid: true, resetToken: passwordResetToken });
});

router.post('/auth/forgot-password/reset', async (req, res) => {
  const { resetToken, newPassword } = req.body;
  if (!resetToken || !newPassword) {
    return res.status(400).json({ error: 'Reset token and new password are required.' });
  }
  if (newPassword.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }
  try {
    const email = await consumeSecureGrant(resetToken, 'password_reset_grant');
    if (!email) {
      return res.status(400).json({ error: 'Password reset session expired. Please request a new code.' });
    }
    const user = await MasterDB.findUserByIdentifier(email);
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    const passwordHash = await hashPasswordWithRust(newPassword);
    await MasterDB.updatePasswordAndRevokeSessions(user.id, passwordHash);
    (await logActivity('security', 'Password reset completed', `User: ${user.email} (${user.tiwiId})`, user.tiwiId));
    res.json({
      success: true,
      message: 'Password reset successful! You can now sign in with your new password.'
    });
  } catch (err) {
    console.error('App password reset error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// Forgot Password Verify
router.post('/auth/forgot-password/verify', securityLimiters.otpVerifyIp, securityLimiters.otpVerifyToken, async (req, res) => {
  try {
    const { resetToken, otpCode, newPassword } = req.body;
    if (!resetToken || !otpCode || !newPassword) {
      return res.status(400).json({ error: 'Reset token, 6-digit code, and new password are required.' });
    }

    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const verification = await verifySecureOtp(resetToken, otpCode, 'forgot_password');
    if (!verification.valid) {
      return res.status(400).json({ error: verification.error });
    }

    const user = await MasterDB.findUserByIdentifier(verification.email);
    if (!user) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    const hashedPassword = await hashPasswordWithRust(newPassword);
    await MasterDB.updatePasswordAndRevokeSessions(user.id, hashedPassword);

    (await logActivity('security', 'Password reset completed', `User: ${user.email} (${user.tiwiId})`, user.tiwiId));

    return res.json({
      success: true,
      message: 'Password reset successful! You can now sign in with your new password.'
    });
  } catch (err) {
    console.error('Password reset verify error:', err);
    res.status(500).json({ error: 'Failed to reset password.' });
  }
});

// Admin Email Config
router.get('/admin/email-config', requireAdmin, async (req, res) => {
  try {
    const config = getEmailConfig();
    res.json({ success: true, config });
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch email config' });
  }
});

router.get('/admin/email-outbox', requireAdmin, async (req, res) => {
  try {
    const limit = parseInt(req.query.limit || '100', 10);
    const type = req.query.type || null;
    const outbox = await listEmailDeliveries({ limit, type });
    res.json({ success: true, count: outbox.length, outbox });
  } catch (e) {
    res.status(500).json({ error: 'Failed to fetch outbox' });
  }
});

router.post('/admin/email-test', requireAdmin, async (req, res) => {
  try {
    const { to } = req.body || {};
    const target = (to || '').trim().toLowerCase();
    if (!target || !target.includes('@')) {
      return res.status(400).json({ success: false, error: 'Recipient email address ("to") is required.' });
    }
    const config = getEmailConfig();

    const verification = await verifySmtpConnection();
    if (!verification.ok) {
      return res.status(400).json({
        success: false,
        delivered: false,
        error: verification.error,
        smtpConfig: {
          host: config.smtp?.host,
          port: config.smtp?.port,
          provider: config.smtp?.provider,
          credentialsConfigured: Boolean(process.env.SMTP_USER && process.env.SMTP_PASS)
        },
        troubleshooting: 'Outbound port 25 is blocked by VPS provider. Please configure an authenticated SMTP relay on port 465 or 587.'
      });
    }

    const sendRes = await sendTiwloEmail({
      to: target,
      subject: 'Tiwlo: Live SMTP Deliverability Test',
      html: renderBaseEmail({
        title: 'Tiwlo SMTP Relay Test',
        recipientEmail: target,
        contentHtml: `
          <h1 style="margin: 0 0 16px 0; font-size: 22px; font-weight: 500; line-height: 28px; color: #202124; text-align: center;">
            SMTP Deliverability Test
          </h1>
          <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 22px; color: #3c4043; text-align: center;">
            Your Tiwlo SMTP relay configuration to <strong>${target}</strong> is active and delivering verified messages.
          </p>
        `
      }),
      type: 'test'
    });

    return res.json({ success: sendRes.delivered, result: sendRes });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Session
router.get('/auth/session', async (req, res) => {
  try {
    const sessionData = await resolveAuthRequestSession(req);
    if (!sessionData || !sessionData.user) {
      if (req.cookies?.tiwlo_host_session) clearSessionCookie(res, req);
      return res.json({ authenticated: false });
    }

    const { user, token } = sessionData;
    const tiwiId = user.tiwiId || user.storeId;
    migrateSessionCookie(res, req, token);

    res.json({
      authenticated: true,
      user: {
        id: user.id,
        tiwiId,
        storeId: tiwiId,
        storeName: user.storeName,
        name: user.name || user.storeName,
        avatar: user.avatar || '/favicon.png',
        coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
        email: user.email,
        role: user.role || 'owner',
        authMethod: user.authMethod || 'credentials',
        identityVerified: user.identityVerified === true,
        identityVerificationRequired: user.identityVerificationRequired === true,
        addressVerified: user.addressVerified === true,
        planId: user.planId,
        planName: user.planName,
        subdomain: user.subdomain
      }
    });
  } catch (err) {
    res.json({ authenticated: false });
  }
});

// Me
router.get('/auth/me', async (req, res) => {
  try {
    const sessionData = await resolveAuthRequestSession(req);
    const targetUser = sessionData?.user || null;
    const token = sessionData?.token || null;

    if (!targetUser) {
      if (req.cookies?.tiwlo_host_session) clearSessionCookie(res, req);
      return res.json({ success: false, authenticated: false, user: null });
    }

    const allUsers = await MasterDB.getUsers();
    const freshUser = allUsers.find(u => u.id === targetUser.id || u.tiwiId === targetUser.tiwiId) || targetUser;
    const meImpersonationState = await resolveActiveImpersonationForRequest({
      req,
      activeUserId: freshUser.id,
      activeSessionToken: token
    }).catch(() => null);
    const meImpersonation = meImpersonationState?.publicInfo || null;

    if (freshUser.isBanned) {
      return res.json({
        success: false,
        authenticated: false,
        isBanned: true,
        email: freshUser.email,
        name: freshUser.name || freshUser.storeName,
        avatar: freshUser.avatar || null,
        storeName: freshUser.storeName || freshUser.name || 'Store',
        tiwiId: freshUser.tiwiId || freshUser.storeId || null,
        banReason: freshUser.banReason || 'Your account was disabled due to a violation of platform policies.',
        ...(meImpersonation ? { impersonation: meImpersonation } : {}),
        user: null
      });
    }

    const tiwiId = freshUser.tiwiId || freshUser.storeId || null;
    migrateSessionCookie(res, req, token);

    let identityReviewFields = { identityReviewStatus: null, identityReviewId: null, identityReviewReason: null };
    if (freshUser.identityVerificationRequired === true && freshUser.identityVerified !== true) {
      try {
        const resReviews = await identityReviewStore.listReviews({ userId: freshUser.id, limit: 1 });
        const latestRev = Array.isArray(resReviews?.reviews) ? resReviews.reviews[0] : null;
        if (latestRev) {
          identityReviewFields = {
            identityReviewStatus: latestRev.isPermanentlyClosed ? 'permanently_closed' : (latestRev.status || null),
            identityReviewId: latestRev.id || null,
            identityReviewReason: latestRev.reviewReason || null
          };
        }
      } catch {
        // Non-fatal lookup
      }
    }

    res.json({
      success: true,
      authenticated: true,
      sessionToken: token || null,
      ...(meImpersonation ? { impersonation: meImpersonation } : {}),
      tiwiId,
      storeId: tiwiId,
      user: {
        id: freshUser.id,
        tiwiId,
        storeId: tiwiId,
        storeName: freshUser.storeName || '',
        name: freshUser.name || freshUser.storeName || 'Tiwlo User',
        avatar: freshUser.avatar || '/favicon.png',
        coverPhoto: freshUser.coverPhoto || '/cloud-hero-full-bg.jpg',
        email: freshUser.email,
        identityVerified: freshUser.identityVerified === true,
        identityVerificationRequired: freshUser.identityVerificationRequired === true,
        ...identityReviewFields,
        addressVerified: freshUser.addressVerified === true,
        role: freshUser.role || 'owner',
        authMethod: freshUser.authMethod || 'credentials',
        planId: freshUser.planId,
        planName: freshUser.planName,
        subdomain: freshUser.subdomain,
        billingDetails: freshUser.billingDetails,
        credits: freshUser.credits !== undefined ? freshUser.credits : 0,
        ...(meImpersonation ? { impersonation: meImpersonation } : {})
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch live user' });
  }
});

// Sync Session
router.get('/auth/sync-session', async (req, res) => {
  try {
    const sessionData = await resolveAuthRequestSession(req);
    if (!sessionData || !sessionData.user) {
      if (req.cookies?.tiwlo_host_session) clearSessionCookie(res, req);
      return res.json({ success: false, authenticated: false, user: null });
    }

    const targetUser = sessionData.user;
    const token = sessionData.token;
    const allUsers = await MasterDB.getUsers();
    const freshUser = allUsers.find(u => u.id === targetUser.id || u.tiwiId === targetUser.tiwiId) || targetUser;
    const impersonationState = await resolveActiveImpersonationForRequest({
      req,
      activeUserId: freshUser.id,
      activeSessionToken: token
    }).catch(() => null);
    const impersonation = impersonationState?.publicInfo || null;

    if (freshUser.isBanned) {
      return res.json({
        success: false,
        authenticated: false,
        isBanned: true,
        email: freshUser.email,
        name: freshUser.name || freshUser.storeName,
        avatar: freshUser.avatar || null,
        storeName: freshUser.storeName || freshUser.name || 'Store',
        tiwiId: freshUser.tiwiId || freshUser.storeId || null,
        banReason: freshUser.banReason || 'Your account was disabled due to a violation of platform policies.',
        ...(impersonation ? { impersonation } : {}),
        user: null
      });
    }

    const tiwiId = freshUser.tiwiId || freshUser.storeId || null;
    migrateSessionCookie(res, req, token);

    let syncReviewFields = { identityReviewStatus: null, identityReviewId: null, identityReviewReason: null };
    if (freshUser.identityVerificationRequired === true && freshUser.identityVerified !== true) {
      try {
        const resReviews = await identityReviewStore.listReviews({ userId: freshUser.id, limit: 1 });
        const latestRev = Array.isArray(resReviews?.reviews) ? resReviews.reviews[0] : null;
        if (latestRev) {
          syncReviewFields = {
            identityReviewStatus: latestRev.isPermanentlyClosed ? 'permanently_closed' : (latestRev.status || null),
            identityReviewId: latestRev.id || null,
            identityReviewReason: latestRev.reviewReason || null
          };
        }
      } catch {
        // Non-fatal lookup
      }
    }

    res.json({
      success: true,
      authenticated: true,
      sessionToken: token,
      tiwiId,
      storeId: tiwiId,
      ...(impersonation ? { impersonation } : {}),
      user: {
        id: freshUser.id,
        tiwiId,
        storeId: tiwiId,
        storeName: freshUser.storeName || '',
        name: freshUser.name || freshUser.storeName || 'Tiwlo User',
        avatar: freshUser.avatar || '/favicon.png',
        coverPhoto: freshUser.coverPhoto || '/cloud-hero-full-bg.jpg',
        email: freshUser.email,
        identityVerified: freshUser.identityVerified === true,
        identityVerificationRequired: freshUser.identityVerificationRequired === true,
        ...syncReviewFields,
        addressVerified: freshUser.addressVerified === true,
        role: freshUser.role || 'owner',
        authMethod: freshUser.authMethod || 'credentials',
        planId: freshUser.planId,
        planName: freshUser.planName,
        subdomain: freshUser.subdomain,
        billingDetails: freshUser.billingDetails,
        credits: freshUser.credits !== undefined ? freshUser.credits : 0,
        ...(impersonation ? { impersonation } : {})
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Failed to sync session' });
  }
});

router.get('/auth/sso/web-start', async (req, res) => {
  try {
    const returnTo = String(req.query.return_to || '').trim();
    await refreshNewsHostCache(false);
    const allowedReturn = isAllowedWebSsoReturnUrl(returnTo, {
      dashboardHost: PLATFORM_CONFIG.dashboardHost,
      dashboardHosts: [PLATFORM_CONFIG.freeSubdomainDomain, PLATFORM_CONFIG.pickDashboardHost],
      mailHost: `${PLATFORM_CONFIG.mailSubdomain}.${PLATFORM_CONFIG.primaryDomain}`,
      platformHost: PLATFORM_CONFIG.primaryDomain,
      extraHosts: listConfiguredNewsHostVariants()
    });
    if (!allowedReturn) return res.status(400).json({ error: 'Invalid SSO return URL' });

    const sessionData = await resolveAuthRequestSession(req);
    if (!sessionData?.user) {
      if (req.cookies?.tiwlo_host_session) clearSessionCookie(res, req);
      const dashboardBridgeUrl = getWebSsoBridgeUrl(returnTo, {
        platformUrl: `https://${PLATFORM_CONFIG.primaryDomain}`,
        dashboardHost: PLATFORM_CONFIG.dashboardHost,
        mailHost: `${PLATFORM_CONFIG.mailSubdomain}.${PLATFORM_CONFIG.primaryDomain}`
      });
      if (dashboardBridgeUrl) return res.redirect(dashboardBridgeUrl);
      return res.redirect(`${PLATFORM_CONFIG.authDomain.startsWith('http') ? PLATFORM_CONFIG.authDomain : `https://${PLATFORM_CONFIG.authDomain}`}/login?return_to=${encodeURIComponent(returnTo)}&sso_login=1`);
    }

    const handoff = await createWebSsoHandoff(sessionData.user.id, returnTo);
    return renderWebSsoHandoff(res, handoff.consumeUrl, handoff.code, sessionData.session.sessionToken);
  } catch (err) {
    console.error('Web SSO start error:', err);
    res.status(500).json({ error: 'Failed to start web SSO' });
  }
});

router.post('/auth/sso/web-start', async (req, res) => {
  try {
    const returnTo = String(req.body?.return_to || '').trim();
    await refreshNewsHostCache(false);
    const allowedReturn = isAllowedWebSsoReturnUrl(returnTo, {
      dashboardHost: PLATFORM_CONFIG.dashboardHost,
      dashboardHosts: [PLATFORM_CONFIG.freeSubdomainDomain, PLATFORM_CONFIG.pickDashboardHost],
      mailHost: `${PLATFORM_CONFIG.mailSubdomain}.${PLATFORM_CONFIG.primaryDomain}`,
      platformHost: PLATFORM_CONFIG.primaryDomain,
      extraHosts: listConfiguredNewsHostVariants()
    });
    if (!allowedReturn) return res.status(400).json({ error: 'Invalid SSO return URL' });

    res.setHeader('Cache-Control', 'no-store');
    const sessionData = await resolveAuthRequestSession(req);
    if (!sessionData?.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const handoff = await createWebSsoHandoff(sessionData.user.id, returnTo);
    return res.json({ handoffUrl: handoff.consumeUrl, handoffCode: handoff.code, sessionToken: sessionData.session.sessionToken });
  } catch (err) {
    console.error('Web SSO session handoff error:', err);
    return res.status(500).json({ error: 'Failed to start web SSO' });
  }
});

router.post('/auth/sso/consume-handoff', async (req, res) => {
  try {
    const code = typeof req.body?.handoffCode === 'string' ? req.body.handoffCode : '';
    const sessionToken = typeof req.body?.sessionToken === 'string' ? req.body.sessionToken : '';
    if (!/^[A-Za-z0-9_-]{40,50}$/.test(code)) {
      return res.status(400).send('Invalid sign-in handoff. Please return to Tiwlo and try again.');
    }
    if (!sessionToken || sessionToken.length > 128) {
      return res.status(400).send('Invalid sign-in session. Please return to Tiwlo and try again.');
    }
    const codeHash = crypto.createHash('sha256').update(code).digest('hex');
    const { rows } = await queryPg(`
      DELETE FROM system_sso_handoffs
      WHERE code_hash = $1 AND expires_at > CURRENT_TIMESTAMP
      RETURNING user_id, return_to
    `, [codeHash]);
    const handoff = rows[0];
    if (!handoff) return res.status(401).send('This sign-in link expired or has already been used. Please try again.');

    await refreshNewsHostCache(false);
    const allowlist = {
      dashboardHost: PLATFORM_CONFIG.dashboardHost,
      dashboardHosts: [PLATFORM_CONFIG.freeSubdomainDomain, PLATFORM_CONFIG.pickDashboardHost],
      mailHost: `${PLATFORM_CONFIG.mailSubdomain}.${PLATFORM_CONFIG.primaryDomain}`,
      platformHost: PLATFORM_CONFIG.primaryDomain,
      extraHosts: listConfiguredNewsHostVariants()
    };
    if (!isAllowedWebSsoReturnUrl(handoff.return_to, allowlist)) {
      return res.status(400).send('Invalid sign-in destination.');
    }

    const sessionData = await MasterDB.getSession(sessionToken, req);
    const user = sessionData?.user;
    if (!user || user.id !== handoff.user_id) return res.status(401).send('This sign-in session expired. Please sign in again.');
    if (user.isBanned) return res.status(403).send('This Tiwlo account is disabled.');

    const tiwiId = user.tiwiId || user.storeId || null;
    setSessionCookie(res, req, sessionToken);
    await logActivity('auth', 'Web SSO Verified', `User: ${user.name} (${tiwiId}) signed in through a secure web handoff`, tiwiId);
    return res.redirect(303, handoff.return_to);
  } catch (err) {
    console.error('Web SSO handoff consumption error:', err);
    return res.status(500).send('Could not complete sign-in. Please try again.');
  }
});

// Mobile social sign-in verification
router.post('/auth/sso/mobile-social-challenge', securityLimiters.otpRequestIp, async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const token = getRequestSessionToken(req);
    const sessionData = token ? await MasterDB.getSession(token, req) : null;
    const user = sessionData?.user;
    if (!user) return res.status(401).json({ error: 'Your social sign-in session expired. Please sign in again.' });
    if (user.isBanned) return res.status(403).json({ error: 'This Tiwlo account is disabled.' });

    const challenge = await createMobileSocialAuthChallenge(user);
    return res.json({
      success: true,
      challengeType: challenge.type,
      tempToken: challenge.tempToken,
      emailMasked: challenge.emailMasked,
      message: challenge.message
    });
  } catch (error) {
    console.error('Mobile social verification challenge error:', error);
    return res.status(500).json({ error: error.message || 'Could not start social sign-in verification.' });
  }
});

// SSO Handshake Generation
router.post('/auth/sso/generate-handshake', async (req, res) => {
  try {
    const authHeader = req.headers.authorization;
    const token = req.cookies?.tiwlo_host_session ||
      (authHeader && authHeader.startsWith('Bearer ') ? authHeader.substring(7) : null);

    let targetUser = null;
    if (token) {
      const sessionData = await MasterDB.getSession(token, req);
      if (sessionData && sessionData.user) {
        targetUser = sessionData.user;
      }
    }

    if (!targetUser) {
      return res.status(401).json({ error: 'Authentication required: Valid session token must be provided to initiate SSO handshake.' });
    }

    const tiwiId = targetUser.tiwiId || targetUser.storeId || null;

    const deviceData = {
      platform: req.body.platform || 'mobile',
      osVersion: req.body.osVersion || 'unknown',
      deviceModel: req.body.deviceModel || 'Tiwi Mobile Device',
      appVersion: req.body.appVersion || '1.0.0',
      networkType: req.body.networkType || 'cellular/wifi'
    };

    const handshake = await SsoSecurity.generateHandshakeTicket({
      userId: targetUser.id,
      tiwiId,
      email: targetUser.email,
      deviceData,
      appTrustToken: req.headers['x-tiwi-app-trust'] || req.body.appTrustToken,
      origin: 'tiwi_mobile_app',
      req
    });

    (await logActivity('security', 'SSO Handshake Generated', `User: ${targetUser.name} (${tiwiId}) via Mobile App`, tiwiId));

    res.json({
      success: true,
      ssoToken: handshake.ssoToken,
      nonce: handshake.nonce,
      expiresAt: handshake.expiresAt,
      isAppTrusted: handshake.isAppTrusted,
      deviceFingerprint: handshake.deviceFingerprint
    });
  } catch (err) {
    console.error('SSO Handshake generation error:', err);
    res.status(500).json({ error: 'Failed to generate SSO handshake' });
  }
});

// SSO Handshake Consumption
router.post('/auth/sso/consume-handshake', async (req, res) => {
  try {
    const { ssoToken, nonce } = req.body;

    if (!ssoToken || !nonce) {
      return res.status(400).json({ error: 'Missing SSO token or nonce in handshake request' });
    }

    const verification = await SsoSecurity.verifyAndConsumeTicket({ ssoToken, nonce, req });

    if (!verification.valid) {
      return res.status(401).json({
        success: false,
        authenticated: false,
        error: verification.error
      });
    }

    const user = await MasterDB.findUserByIdentifier(verification.user.id);
    if (!user || user.id !== verification.user.id) {
      return res.status(404).json({ error: 'SSO user not found in database' });
    }
    if (user.isBanned) return res.status(403).json({ error: 'Account disabled' });

    const staffIpCheck = await enforceStaffIpForLogin(user, req);
    if (!staffIpCheck.allowed) {
      return res.status(403).json({
        error: staffIpCheck.error,
        code: staffIpCheck.code
      });
    }

    if (user.otpDisabled === true) {
      const tiwiId = user.tiwiId || user.storeId;
      const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
      await recordSuccessfulLoginDevice(user, req).catch(error => {
        console.warn('[Login Risk] Could not record trusted device:', error.message);
      });
      await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});
      setSessionCookie(res, req, sessionToken);
      (await logActivity('auth', 'User logged in (OTP disabled by admin)', `Store: ${user.storeName} (${tiwiId})`, tiwiId));
      return res.json({
        success: true,
        sessionToken,
        tiwiId,
        storeId: tiwiId,
        subdomain: user.subdomain,
        requiresAddressVerification: requiresPickAddressVerification(req, user),
        user: {
          id: user.id,
          tiwiId,
          storeId: tiwiId,
          storeName: user.storeName,
          name: user.name || user.storeName,
          avatar: user.avatar || '/favicon.png',
          coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
          email: user.email,
          role: user.role || 'owner',
          authMethod: user.authMethod || 'credentials',
          planId: user.planId,
          planName: user.planName,
          subdomain: user.subdomain,
          billingDetails: user.billingDetails,
          accountType: user.accountType,
          address: user.address,
          dateOfBirth: formatIsoDateOnly(user.dateOfBirth),
          phone: user.phone,
          identityVerified: user.identityVerified === true,
          identityVerificationRequired: user.identityVerificationRequired === true,
          addressVerified: user.addressVerified === true
        },
        message: `Welcome back, ${user.name || user.storeName}!`
      });
    }

    const tiwiId = user.tiwiId || user.storeId || null;
    const { sessionToken } = await MasterDB.createSession(user.id, tiwiId, user.email, req);
    await recordSuccessfulLoginDevice(user, req).catch(error => {
      console.warn('[Login Risk] Could not record trusted device:', error.message);
    });
    await evaluateMultiAccountStepUpRisk({ userId: user.id, user, req }).catch(() => {});

    setSessionCookie(res, req, sessionToken);

    (await logActivity('auth', 'SSO Auto-Login Verified', `User: ${user.name} (${tiwiId}) logged in via Mobile App Trust Handshake`, tiwiId));

    res.json({
      success: true,
      authenticated: true,
      sessionToken,
      clientSource: 'tiwi_mobile_app',
      isAppTrusted: verification.isAppTrusted,
      deviceFingerprint: verification.deviceFingerprint,
      user: {
        id: user.id,
        tiwiId,
        storeId: tiwiId,
        storeName: user.storeName || '',
        name: user.name || user.storeName || 'Tiwlo User',
        avatar: user.avatar || '/favicon.png',
        coverPhoto: user.coverPhoto || '/cloud-hero-full-bg.jpg',
        email: user.email,
        role: user.role || 'owner',
        authMethod: user.authMethod || 'credentials',
        identityVerified: user.identityVerified === true,
        identityVerificationRequired: user.identityVerificationRequired === true,
        addressVerified: user.addressVerified === true,
        planId: user.planId,
        planName: user.planName,
        subdomain: user.subdomain,
        billingDetails: user.billingDetails
      },
      message: `Authenticated securely via Tiwi Mobile SSO Handshake`
    });
  } catch (err) {
    console.error('SSO Handshake consumption error:', err);
    res.status(500).json({ error: 'Failed to consume SSO handshake' });
  }
});

// Admin Users List
router.get('/admin/users', requireAdmin, async (req, res) => {
  try {
    const users = await MasterDB.getUsers();
    const safeUsers = users.map(u => ({
      id: u.id,
      tiwiId: u.tiwiId || u.storeId,
      storeName: u.storeName,
      name: u.name || u.storeName,
      avatar: u.avatar || '/tiwlo-icon.png',
      coverPhoto: u.coverPhoto || '/cloud-hero-full-bg.jpg',
      email: u.email,
      planId: u.planId,
      planName: u.planName,
      subdomain: u.subdomain,
      createdAt: u.createdAt
    }));
    res.json({ success: true, count: safeUsers.length, users: safeUsers });
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// Update Profile
router.put('/auth/profile', async (req, res) => {
  try {
    const token = getRequestSessionToken(req);
    const sessionData = token ? await MasterDB.getSession(token, req) : null;
    const userId = sessionData?.user?.id || req.activeUser?.id || req.user?.id || req.session?.userId;
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const { name, storeName, avatar, coverPhoto, address, dateOfBirth } = req.body;
    const updates = {};
    if (name) updates.name = name;
    if (storeName) updates.storeName = storeName;
    if (avatar !== undefined) {
      if (typeof avatar !== 'string' || avatar.length > 4096 ||
          !(avatar.startsWith('https://') || avatar.startsWith('/api/upload/') || avatar.startsWith('/upload/'))) {
        return res.status(422).json({ error: 'Profile photo URL is invalid.' });
      }
      updates.avatar = avatar;
    }
    if (coverPhoto !== undefined) {
      if (typeof coverPhoto !== 'string' || coverPhoto.length > 4096 ||
          !(coverPhoto.startsWith('https://') || coverPhoto.startsWith('/api/upload/') || coverPhoto.startsWith('/upload/') || coverPhoto.startsWith('/cloud-'))) {
        return res.status(422).json({ error: 'Cover photo URL is invalid.' });
      }
      updates.coverPhoto = coverPhoto;
    }
    if (address !== undefined) {
      if (typeof address !== 'string' || address.trim().length > 2000) {
        return res.status(422).json({ error: 'Address must be 2,000 characters or fewer.' });
      }
      updates.address = address.trim();
    }
    if (dateOfBirth !== undefined) {
      const normalizedDob = typeof dateOfBirth === 'string'
        ? (formatIsoDateOnly(dateOfBirth) || dateOfBirth.trim())
        : dateOfBirth;
      if (!isValidSocialBirthDate(normalizedDob)) {
        return res.status(422).json({ error: 'Enter a valid date of birth that is not in the future.' });
      }
      updates.dateOfBirth = normalizedDob;
    }

    const updated = await MasterDB.updateUser(userId, updates);
    if (updated) {
      try {
        await SocialDB.updateProfile(userId, updates);
      } catch (error) {
        console.error('[Profile] Could not synchronize the social profile:', error.message);
      }
    }
    res.json({
      success: true,
      user: updated ? {
        id: updated.id,
        tiwiId: updated.tiwiId || updated.storeId,
        storeId: updated.tiwiId || updated.storeId,
        name: updated.name,
        storeName: updated.storeName,
        email: updated.email,
        avatar: updated.avatar,
        dateOfBirth: formatIsoDateOnly(updated.dateOfBirth),
        address: updated.address || '',
        role: updated.role,
        planId: updated.planId,
        planName: updated.planName,
        subdomain: updated.subdomain
      } : null
    });
  } catch (err) {
    console.error('[Profile] Could not update account profile:', err.message);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

router.get('/oneprofile/summary', async (req, res) => {
  try {
    const token = getRequestSessionToken(req);
    const sessionData = token ? await MasterDB.getSession(token, req) : null;
    const userId = sessionData?.user?.id || req.activeUser?.id;
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    await queryPg(
      `INSERT INTO system_oneprofile_profiles (user_id)
       VALUES ($1) ON CONFLICT (user_id) DO NOTHING`,
      [userId]
    );
    const [profile, websites, domains, notifications, counts] = await Promise.all([
      queryPg(
        `SELECT headline, bio, public_slug, profile_visibility, created_at, updated_at
         FROM system_oneprofile_profiles WHERE user_id = $1`,
        [userId]
      ),
      queryPg(
        `SELECT id, domain, title, template_id, status, view_count, created_at, updated_at
         FROM system_oneprofile_websites WHERE user_id = $1 ORDER BY updated_at DESC`,
        [userId]
      ),
      queryPg(
        `SELECT id, subdomain, domain, status, created_at, updated_at
         FROM system_free_subdomains WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      ),
      queryPg(
        `SELECT id, notification_type, title, body, read_at, created_at
         FROM system_oneprofile_notifications WHERE user_id = $1
         ORDER BY created_at DESC LIMIT 20`,
        [userId]
      ),
      queryPg(
        `SELECT
           (SELECT COUNT(*)::int FROM system_oneprofile_websites WHERE user_id = $1) AS websites,
           (SELECT COUNT(*)::int FROM system_free_subdomains WHERE user_id = $1 AND status = 'active') AS domains,
           (SELECT COALESCE(SUM(view_count), 0)::bigint FROM system_oneprofile_websites WHERE user_id = $1) AS views,
           (SELECT COUNT(*)::int FROM system_oneprofile_notifications WHERE user_id = $1 AND read_at IS NULL) AS unread_notifications`,
        [userId]
      )
    ]);
    res.json({
      success: true,
      profile: profile.rows[0] || null,
      websites: websites.rows,
      domains: domains.rows,
      notifications: notifications.rows,
      metrics: counts.rows[0]
    });
  } catch (error) {
    console.error('OneProfile summary error:', error);
    res.status(500).json({ error: 'Failed to fetch OneProfile data' });
  }
});

router.put('/oneprofile/profile', async (req, res) => {
  try {
    const token = getRequestSessionToken(req);
    const sessionData = token ? await MasterDB.getSession(token, req) : null;
    const userId = sessionData?.user?.id || req.activeUser?.id;
    if (!userId) return res.status(401).json({ error: 'Authentication required' });

    const headline = typeof req.body?.headline === 'string' ? req.body.headline.trim() : '';
    const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim() : '';
    const visibility = req.body?.profileVisibility === 'public' ? 'public' : 'private';
    if (headline.length > 255 || bio.length > 5000) {
      return res.status(422).json({ error: 'Profile text exceeds the allowed length' });
    }

    const result = await queryPg(
      `INSERT INTO system_oneprofile_profiles (user_id, headline, bio, profile_visibility)
       VALUES ($1, NULLIF($2, ''), NULLIF($3, ''), $4)
       ON CONFLICT (user_id) DO UPDATE SET
         headline = EXCLUDED.headline,
         bio = EXCLUDED.bio,
         profile_visibility = EXCLUDED.profile_visibility,
         updated_at = CURRENT_TIMESTAMP
       RETURNING headline, bio, public_slug, profile_visibility, created_at, updated_at`,
      [userId, headline, bio, visibility]
    );
    res.json({ success: true, profile: result.rows[0] });
  } catch (error) {
    console.error('OneProfile profile update error:', error);
    res.status(500).json({ error: 'Failed to update OneProfile profile' });
  }
});

// Exit active admin impersonation and restore verified administrator session
router.post('/auth/impersonation/exit', async (req, res) => {
  try {
    const result = await exitAdminImpersonation({
      req,
      res,
      setSessionCookie
    });
    res.setHeader('Cache-Control', 'no-store');
    return res.json(result);
  } catch (err) {
    const statusCode = Number(err?.statusCode) || 500;
    if (statusCode >= 500) {
      console.error('[Impersonation Exit Error]', err);
    }
    return res.status(statusCode).json({
      error: statusCode >= 500 ? 'Failed to restore administrator session.' : err.message,
      ...(err?.code ? { code: err.code } : {})
    });
  }
});

// Logout
router.post('/auth/logout', async (req, res) => {
  try {
    const candidates = getCandidateSessionTokens(req);
    clearSessionCookie(res, req);
    await revokeImpersonationOnLogout({ req, res, sessionTokens: candidates }).catch(() => {});

    for (const tok of candidates) {
      await MasterDB.deleteSession(tok).catch(() => {});
    }

    res.json({ success: true, message: 'Logged out successfully' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to logout' });
  }
});

export default router;
