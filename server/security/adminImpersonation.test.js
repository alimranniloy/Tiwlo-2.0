import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import cookieParser from 'cookie-parser';
import {
  IMPERSONATION_COOKIE_NAME,
  createAdminImpersonationService
} from './adminImpersonation.js';

function createMockCookieResponse() {
  const cookies = new Map();
  const cleared = [];
  return {
    cookies,
    cleared,
    cookie(name, value, options) {
      cookies.set(name, { value, options });
    },
    clearCookie(name, options) {
      cookies.delete(name);
      cleared.push({ name, options });
    }
  };
}

function createHarness(options = {}) {
  let currentNow = 1_750_000_000_000;
  let seq = 0;

  const users = new Map([
    ['u_super', { id: 'u_super', email: 'tiwloltd@gmail.com', role: 'super_admin', name: 'Root Admin', tiwiId: 'tiwlo_super', addressVerified: true, isBanned: false }],
    ['u_admin', { id: 'u_admin', email: 'ops@tiwlo.com', role: 'admin', name: 'Ops Admin', tiwiId: 'tiwlo_ops', addressVerified: true, isBanned: false }],
    ['u_customer', { id: 'u_customer', email: 'customer@shop.com', role: 'owner', name: 'Shop Owner', tiwiId: 'tiwlo_cust1', addressVerified: true, isBanned: false }],
    ['u_banned_cust', { id: 'u_banned_cust', email: 'banned@shop.com', role: 'owner', name: 'Suspended Owner', tiwiId: 'tiwlo_cust2', addressVerified: false, isBanned: true, banReason: 'Risk hold' }]
  ]);

  const sessions = new Map([
    ['sess_super_1', { userId: 'u_super', user: users.get('u_super') }],
    ['sess_admin_1', { userId: 'u_admin', user: users.get('u_admin') }],
    ['sess_cust_direct', { userId: 'u_customer', user: users.get('u_customer') }]
  ]);

  const impersonationRows = new Map();
  const auditEvents = [];

  const masterDb = {
    async findUserByIdentifier(id) {
      for (const u of users.values()) {
        if (String(u.id) === String(id) || String(u.email).toLowerCase() === String(id).toLowerCase() || String(u.tiwiId) === String(id)) {
          return { ...u };
        }
      }
      return null;
    },
    async createSession(userId) {
      seq += 1;
      const token = `sess_imp_${seq}_${Math.random().toString(36).slice(2, 10)}`;
      const u = users.get(String(userId));
      sessions.set(token, { userId: String(userId), user: u });
      return { sessionToken: token };
    },
    async getSession(token) {
      const entry = sessions.get(String(token));
      if (!entry) return null;
      const liveUser = users.get(String(entry.userId));
      if (!liveUser) return null;
      return { user: { ...liveUser } };
    },
    async deleteSession(token) {
      sessions.delete(String(token));
    }
  };

  const queryPg = async (sql, params = []) => {
    const q = String(sql).trim();
    if (q.startsWith('CREATE TABLE IF NOT EXISTS admin_impersonation_sessions')) {
      return { rows: [] };
    }
    if (q.startsWith('INSERT INTO admin_impersonation_sessions')) {
      const [id, adminUserId, adminSessionHash, targetUserId, impersonatedSessionHash, ip, ua, expiresAt] = params;
      impersonationRows.set(id, {
        id,
        admin_user_id: adminUserId,
        admin_session_hash: adminSessionHash,
        target_user_id: targetUserId,
        impersonated_session_hash: impersonatedSessionHash,
        ip_address: ip,
        user_agent: ua,
        expires_at: expiresAt,
        revoked_at: null,
        revoked_reason: null
      });
      return { rows: [] };
    }
    if (q.startsWith('SELECT id, admin_user_id')) {
      const [id, hash] = params;
      const row = impersonationRows.get(id);
      if (row && row.impersonated_session_hash === hash) {
        return { rows: [row] };
      }
      return { rows: [] };
    }
    if (q.startsWith('UPDATE admin_impersonation_sessions')) {
      if (params.length === 2 && !Array.isArray(params[1])) {
        const [id, reason] = params;
        const row = impersonationRows.get(id);
        if (row && !row.revoked_at) {
          row.revoked_at = new Date(currentNow).toISOString();
          row.revoked_reason = reason;
        }
        return { rows: [] };
      }
      const [impId, tokenHashes] = params;
      const hashSet = new Set(Array.isArray(tokenHashes) ? tokenHashes : []);
      for (const row of impersonationRows.values()) {
        if (!row.revoked_at && ((impId && row.id === impId) || hashSet.has(row.impersonated_session_hash))) {
          row.revoked_at = new Date(currentNow).toISOString();
          row.revoked_reason = 'user_logout';
        }
      }
      return { rows: [] };
    }
    throw new Error(`Unexpected SQL in test harness: ${q}`);
  };

  const service = createAdminImpersonationService({
    secret: options.secret || '0123456789abcdef0123456789abcdef0123456789abcdef',
    queryPg,
    masterDb,
    recordSecurityEvent: async (evt) => {
      auditEvents.push(evt);
    },
    now: () => currentNow,
    ttlMs: options.ttlMs || 2 * 60 * 60 * 1000
  });

  return {
    service,
    users,
    sessions,
    impersonationRows,
    auditEvents,
    advanceTime(ms) {
      currentNow += ms;
    }
  };
}

test('admin impersonation full lifecycle restores admin session and hides metadata from direct user sessions', async () => {
  const h = createHarness();
  const resStart = createMockCookieResponse();
  const adminUser = h.users.get('u_admin');

  const startResult = await h.service.startImpersonation({
    adminUser,
    adminSessionToken: 'sess_admin_1',
    targetUserId: 'u_customer',
    req: { headers: { host: 'tiwlo.com' }, ip: '203.0.113.10' },
    res: resStart
  });

  assert.ok(startResult.sessionToken.startsWith('sess_imp_'));
  assert.equal(startResult.user.id, 'u_customer');
  assert.equal(startResult.impersonation.active, true);
  assert.equal(startResult.impersonation.adminEmail, 'ops@tiwlo.com');
  assert.equal(h.auditEvents[0].eventType, 'admin.impersonation_started');

  const impCookie = resStart.cookies.get(IMPERSONATION_COOKIE_NAME);
  assert.ok(impCookie, 'Expected httpOnly impersonation cookie to be set');
  assert.equal(impCookie.options.httpOnly, true);
  assert.equal(impCookie.options.sameSite, 'lax');
  assert.equal(impCookie.options.domain, '.tiwlo.com');
  assert.equal(resStart.cookies.get('tiwlo_host_session').value, startResult.sessionToken);

  // Active impersonation resolves ONLY with matching session token + cookie
  const activeCheck = await h.service.resolveImpersonation({
    req: {
      headers: { host: 'dashboard.tiwlo.com' },
      cookies: {
        tiwlo_host_session: startResult.sessionToken,
        [IMPERSONATION_COOKIE_NAME]: impCookie.value
      }
    },
    activeUserId: 'u_customer',
    activeSessionToken: startResult.sessionToken
  });
  assert.equal(activeCheck?.publicInfo?.active, true);
  assert.equal(activeCheck?.publicInfo?.adminUserId, 'u_admin');

  // Direct customer login (even if attacker stole or guessed cookie or runs regular session) NEVER sees impersonation
  const directUserNoCookie = await h.service.resolveImpersonation({
    req: {
      headers: { host: 'tiwlo.com' },
      cookies: { tiwlo_host_session: 'sess_cust_direct' }
    },
    activeUserId: 'u_customer',
    activeSessionToken: 'sess_cust_direct'
  });
  assert.equal(directUserNoCookie, null);

  const directUserMismatchedSession = await h.service.resolveImpersonation({
    req: {
      headers: { host: 'tiwlo.com' },
      cookies: {
        tiwlo_host_session: 'sess_cust_direct',
        [IMPERSONATION_COOKIE_NAME]: impCookie.value
      }
    },
    activeUserId: 'u_customer',
    activeSessionToken: 'sess_cust_direct'
  });
  assert.equal(directUserMismatchedSession, null);

  // Exit back to Admin across subdomain (e.g. tmail.tiwlo.com)
  const resExit = createMockCookieResponse();
  const exitResult = await h.service.exitImpersonation({
    req: {
      headers: { host: 'tmail.tiwlo.com', 'sec-fetch-site': 'same-site' },
      cookies: {
        tiwlo_host_session: startResult.sessionToken,
        [IMPERSONATION_COOKIE_NAME]: impCookie.value
      }
    },
    res: resExit
  });

  assert.equal(exitResult.success, true);
  assert.equal(exitResult.sessionToken, 'sess_admin_1');
  assert.equal(exitResult.user.id, 'u_admin');
  assert.equal(exitResult.redirectPath, '/administrator/customers');
  assert.equal(resExit.cookies.get('tiwlo_host_session').value, 'sess_admin_1');
  assert.equal(resExit.cookies.has(IMPERSONATION_COOKIE_NAME), false);
  assert.equal(h.sessions.has(startResult.sessionToken), false);
  assert.equal(h.auditEvents[1].eventType, 'admin.impersonation_ended');

  // Replay attempt after exit must be rejected
  const resReplay = createMockCookieResponse();
  await assert.rejects(
    () =>
      h.service.exitImpersonation({
        req: {
          headers: { host: 'tiwlo.com' },
          cookies: {
            tiwlo_host_session: startResult.sessionToken,
            [IMPERSONATION_COOKIE_NAME]: impCookie.value
          }
        },
        res: resReplay
      }),
    (err) => err.statusCode === 403
  );
});

test('impersonation enforces hierarchy, blocks tampered cookies, and invalidates if admin loses access', async () => {
  const h = createHarness();

  // Regular admin cannot impersonate super_admin
  await assert.rejects(
    () =>
      h.service.startImpersonation({
        adminUser: h.users.get('u_admin'),
        adminSessionToken: 'sess_admin_1',
        targetUserId: 'u_super',
        req: { headers: { host: 'tiwlo.com' } },
        res: createMockCookieResponse()
      }),
    (err) => err.statusCode === 403
  );

  // Super admin cannot impersonate super_admin or self
  await assert.rejects(
    () =>
      h.service.startImpersonation({
        adminUser: h.users.get('u_super'),
        adminSessionToken: 'sess_super_1',
        targetUserId: 'u_super',
        req: { headers: { host: 'tiwlo.com' } },
        res: createMockCookieResponse()
      }),
    (err) => err.statusCode === 400
  );

  // Non-admin user cannot impersonate
  await assert.rejects(
    () =>
      h.service.startImpersonation({
        adminUser: h.users.get('u_customer'),
        adminSessionToken: 'sess_cust_direct',
        targetUserId: 'u_banned_cust',
        req: { headers: { host: 'tiwlo.com' } },
        res: createMockCookieResponse()
      }),
    (err) => err.statusCode === 401
  );

  // Start valid session
  const resStart = createMockCookieResponse();
  const startResult = await h.service.startImpersonation({
    adminUser: h.users.get('u_admin'),
    adminSessionToken: 'sess_admin_1',
    targetUserId: 'u_customer',
    req: { headers: { host: 'tiwlo.com' } },
    res: resStart
  });
  const cookieVal = resStart.cookies.get(IMPERSONATION_COOKIE_NAME).value;

  // Tampered cookie is rejected
  const parts = cookieVal.split('.');
  const tampered = `${parts[0]}.${parts[1]}.${parts[2]}.AAAA${parts[3].slice(4)}`;
  assert.equal(
    await h.service.resolveImpersonation({
      req: {
        headers: { host: 'tiwlo.com' },
        cookies: { tiwlo_host_session: startResult.sessionToken, [IMPERSONATION_COOKIE_NAME]: tampered }
      },
      activeUserId: 'u_customer',
      activeSessionToken: startResult.sessionToken
    }),
    null
  );

  // Cross-site request blocked on exit
  await assert.rejects(
    () =>
      h.service.exitImpersonation({
        req: {
          headers: { host: 'tiwlo.com', 'sec-fetch-site': 'cross-site' },
          cookies: { tiwlo_host_session: startResult.sessionToken, [IMPERSONATION_COOKIE_NAME]: cookieVal }
        },
        res: createMockCookieResponse()
      }),
    (err) => err.statusCode === 403 && err.code === 'CROSS_SITE_BLOCKED'
  );

  // If original admin is demoted or banned or logged out, exit & resolve fail permanently
  h.users.get('u_admin').role = 'owner';
  assert.equal(
    await h.service.resolveImpersonation({
      req: {
        headers: { host: 'tiwlo.com' },
        cookies: { tiwlo_host_session: startResult.sessionToken, [IMPERSONATION_COOKIE_NAME]: cookieVal }
      },
      activeUserId: 'u_customer',
      activeSessionToken: startResult.sessionToken
    }),
    null
  );

  // Restore admin role to test expiry & logout revocation separately
  h.users.get('u_admin').role = 'admin';
  const resStart2 = createMockCookieResponse();
  const start2 = await h.service.startImpersonation({
    adminUser: h.users.get('u_admin'),
    adminSessionToken: 'sess_admin_1',
    targetUserId: 'u_banned_cust',
    req: { headers: { host: 'tiwlo.com' } },
    res: resStart2
  });
  const cookieVal2 = resStart2.cookies.get(IMPERSONATION_COOKIE_NAME).value;

  const resLogout = createMockCookieResponse();
  await h.service.revokeOnLogout({
    req: {
      headers: { host: 'tiwlo.com' },
      cookies: { [IMPERSONATION_COOKIE_NAME]: cookieVal2 }
    },
    res: resLogout,
    sessionTokens: [start2.sessionToken]
  });

  await assert.rejects(
    () =>
      h.service.exitImpersonation({
        req: {
          headers: { host: 'tiwlo.com' },
          cookies: { tiwlo_host_session: start2.sessionToken, [IMPERSONATION_COOKIE_NAME]: cookieVal2 }
        },
        res: createMockCookieResponse()
      }),
    (err) => err.statusCode === 403
  );
});

test('expired impersonation cookie is rejected after TTL passes', async () => {
  const h = createHarness({ ttlMs: 60_000 });
  const resStart = createMockCookieResponse();
  const startResult = await h.service.startImpersonation({
    adminUser: h.users.get('u_admin'),
    adminSessionToken: 'sess_admin_1',
    targetUserId: 'u_customer',
    req: { headers: { host: 'localhost:5000' } },
    res: resStart
  });
  const cookieVal = resStart.cookies.get(IMPERSONATION_COOKIE_NAME).value;

  h.advanceTime(61_000);
  const resolved = await h.service.resolveImpersonation({
    req: {
      headers: { host: 'localhost:5000' },
      cookies: { tiwlo_host_session: startResult.sessionToken, [IMPERSONATION_COOKIE_NAME]: cookieVal }
    },
    activeUserId: 'u_customer',
    activeSessionToken: startResult.sessionToken
  });
  assert.equal(resolved, null);
});

test('Express HTTP routes enforce impersonation isolation across Set-Cookie round-trips', async () => {
  const h = createHarness();
  const app = express();
  app.use(express.json());
  app.use(cookieParser());

  app.post('/api/admin/users/:id/impersonate', async (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const tok = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : req.cookies?.tiwlo_host_session;
    const sess = tok ? await h.sessions.get(tok) : null;
    const actor = sess ? h.users.get(sess.userId) : null;
    if (!actor || (actor.role !== 'admin' && actor.role !== 'super_admin')) {
      return res.status(403).json({ error: 'Admin required' });
    }
    const result = await h.service.startImpersonation({
      adminUser: actor,
      adminSessionToken: tok,
      targetUserId: req.params.id,
      req,
      res
    });
    return res.json({ success: true, ...result });
  });

  app.get('/api/auth/sync-session', async (req, res) => {
    const tok = req.cookies?.tiwlo_host_session || String(req.headers.authorization || '').replace(/^Bearer\s+/, '');
    const sess = tok ? h.sessions.get(tok) : null;
    if (!sess) return res.json({ authenticated: false, user: null });
    const freshUser = h.users.get(sess.userId);
    const imp = await h.service.resolveImpersonation({
      req,
      activeUserId: freshUser.id,
      activeSessionToken: tok
    });
    return res.json({
      authenticated: true,
      sessionToken: tok,
      ...(imp?.publicInfo ? { impersonation: imp.publicInfo } : {}),
      user: {
        id: freshUser.id,
        email: freshUser.email,
        role: freshUser.role,
        ...(imp?.publicInfo ? { impersonation: imp.publicInfo } : {})
      }
    });
  });

  app.post('/api/auth/impersonation/exit', async (req, res) => {
    try {
      const result = await h.service.exitImpersonation({ req, res });
      return res.json(result);
    } catch (err) {
      return res.status(err.statusCode || 500).json({ error: err.message });
    }
  });

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // 1. Direct customer login has no impersonation metadata and gets 403 on exit & impersonate
    const custSyncRes = await fetch(`${baseUrl}/api/auth/sync-session`, {
      headers: { cookie: 'tiwlo_host_session=sess_cust_direct' }
    });
    const custSyncJson = await custSyncRes.json();
    assert.equal(custSyncJson.authenticated, true);
    assert.equal(custSyncJson.impersonation, undefined);
    assert.equal(custSyncJson.user.impersonation, undefined);

    const custExitRes = await fetch(`${baseUrl}/api/auth/impersonation/exit`, {
      method: 'POST',
      headers: { cookie: 'tiwlo_host_session=sess_cust_direct' }
    });
    assert.equal(custExitRes.status, 403);

    const custStartRes = await fetch(`${baseUrl}/api/admin/users/u_banned_cust/impersonate`, {
      method: 'POST',
      headers: { cookie: 'tiwlo_host_session=sess_cust_direct' }
    });
    assert.equal(custStartRes.status, 403);

    // 2. Admin clicks Login as User -> extracts Set-Cookie pair cleanly
    const impStartRes = await fetch(`${baseUrl}/api/admin/users/u_customer/impersonate`, {
      method: 'POST',
      headers: { authorization: 'Bearer sess_admin_1' }
    });
    assert.equal(impStartRes.status, 200);
    const setCookies = impStartRes.headers.getSetCookie();
    const hostPair = setCookies
      .filter((c) => c.startsWith('tiwlo_host_session=') && !c.startsWith('tiwlo_host_session=;'))
      .at(-1)
      ?.split(';')[0];
    const impPair = setCookies
      .filter((c) => c.startsWith(`${IMPERSONATION_COOKIE_NAME}=`) && !c.startsWith(`${IMPERSONATION_COOKIE_NAME}=;`))
      .at(-1)
      ?.split(';')[0];
    assert.ok(hostPair && impPair);
    assert.ok(
      setCookies.some(
        (c) =>
          c.includes(`${IMPERSONATION_COOKIE_NAME}=`) &&
          !c.includes(`${IMPERSONATION_COOKIE_NAME}=;`) &&
          /HttpOnly/i.test(c)
      )
    );

    // 3. Admin browsing with both cookies sees impersonation active
    const impSyncRes = await fetch(`${baseUrl}/api/auth/sync-session`, {
      headers: { cookie: `${hostPair}; ${impPair}` }
    });
    const impSyncJson = await impSyncRes.json();
    assert.equal(impSyncJson.authenticated, true);
    assert.equal(impSyncJson.user.id, 'u_customer');
    assert.equal(impSyncJson.impersonation?.active, true);
    assert.equal(impSyncJson.user.impersonation?.active, true);

    // 4. Customer with same user's direct session cannot use /impersonation/exit even with imp cookie
    const hijackedSync = await fetch(`${baseUrl}/api/auth/sync-session`, {
      headers: { cookie: `tiwlo_host_session=sess_cust_direct; ${impPair}` }
    });
    const hijackedJson = await hijackedSync.json();
    assert.equal(hijackedJson.impersonation, undefined);

    // 5. Admin clicks Back to Admin -> restores admin cookie and clears impersonation cookie
    const exitRes = await fetch(`${baseUrl}/api/auth/impersonation/exit`, {
      method: 'POST',
      headers: { cookie: `${hostPair}; ${impPair}` }
    });
    assert.equal(exitRes.status, 200);
    const exitJson = await exitRes.json();
    assert.equal(exitJson.success, true);
    assert.equal(exitJson.user.id, 'u_admin');
    assert.equal(exitJson.sessionToken, 'sess_admin_1');
    const exitSetCookies = exitRes.headers.getSetCookie();
    assert.ok(exitSetCookies.some((c) => c.startsWith('tiwlo_host_session=sess_admin_1')));
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
