/**
 * Tiwlo SafeGuard — Administrator REST API Router
 *
 * Mounted under /api/admin/safeguard with requireAdmin and
 * requirePermission('manage_dns_domains'), plus requireRecentReauth on
 * destructive / policy-altering mutations.
 */

import express from 'express';
import { buildAppleMobileConfigXml } from './safeGuardDohMiddleware.js';
import { defaultSafeGuardService } from './safeGuardService.js';

function createFallbackRequireAdmin() {
  return async function fallbackRequireAdmin(req, res, next) {
    try {
      const [{ MasterDB }, { isSuperAdminAccount }, { getCandidateSessionTokens }] = await Promise.all([
        import('../db/multiTenant.js'),
        import('../administrator/identityRiskGraph.js'),
        import('../security/sessionMetadata.js')
      ]);

      const candidates = getCandidateSessionTokens(req);
      if (candidates.length === 0) {
        return res.status(401).json({ error: 'Unauthorized. Admin credentials required.' });
      }

      let sessionData = null;
      for (const token of candidates) {
        const resolved = await MasterDB.getSession(token, req);
        if (resolved?.user) {
          sessionData = resolved;
          break;
        }
      }
      if (!sessionData?.user) {
        return res.status(401).json({ error: 'Session expired or invalid.' });
      }
      const user = sessionData.user;
      if (user.isBanned || (!isSuperAdminAccount(user) && user.role !== 'admin' && user.role !== 'super_admin')) {
        return res.status(403).json({ error: 'Forbidden. Admin privileges required.' });
      }
      req.adminUser = user;
      return next();
    } catch (err) {
      console.error('[SafeGuard Admin Auth Error]', err?.message || err);
      return res.status(500).json({ error: 'Authentication check failed.' });
    }
  };
}

function createFallbackRequireRecentReauth() {
  return async function fallbackRequireRecentReauth(req, res, next) {
    try {
      const { requireRecentReauth } = await import('../security/recentReauth.js');
      return requireRecentReauth(req, res, next);
    } catch (err) {
      console.error('[SafeGuard Reauth Error]', err?.message || err);
      return res.status(503).json({ error: 'Could not verify this change. Please try again.' });
    }
  };
}

function handleRouteError(res, err, fallbackMessage) {
  const status = Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 500
    ? err.statusCode
    : 500;
  if (status >= 500) {
    console.error('[SafeGuard Admin Route Error]', err?.message || err);
  }
  return res.status(status).json({
    error: status >= 500 ? fallbackMessage : (err?.message || fallbackMessage),
    ...(err?.code && status < 500 ? { code: err.code } : {})
  });
}

function extractSettingsPayload(body) {
  if (
    body &&
    typeof body === 'object' &&
    !Array.isArray(body) &&
    Object.keys(body).length === 1 &&
    body.settings &&
    typeof body.settings === 'object' &&
    !Array.isArray(body.settings)
  ) {
    return body.settings;
  }
  return body || {};
}

export function createSafeGuardAdminRouter({
  requireAdmin = createFallbackRequireAdmin(),
  requirePermission = () => (_req, _res, next) => next(),
  requireRecentReauth = createFallbackRequireRecentReauth(),
  service = null
} = {}) {
  const resolvedService = service || new Proxy({}, {
    get(_target, prop) {
      const target = defaultSafeGuardService;
      const value = target[prop];
      return typeof value === 'function' ? value.bind(target) : value;
    }
  });
  const router = express.Router();
  const requireDnsDomainPermission = requirePermission('manage_dns_domains');

  router.use(requireAdmin, requireDnsDomainPermission, (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Overview
  router.get('/overview', async (req, res) => {
    try {
      const overview = await resolvedService.getSafeGuardOverview({ range: req.query?.range });
      return res.json({ success: true, ...overview });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard overview.');
    }
  });

  // Blocklist Packages
  router.get('/packages', async (_req, res) => {
    try {
      const packages = await resolvedService.listSafeGuardPackages();
      return res.json({ success: true, packages });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard packages.');
    }
  });

  router.post('/packages/sync-all', requireRecentReauth, async (_req, res) => {
    try {
      const result = await resolvedService.syncAllSafeGuardPackages();
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to sync SafeGuard packages.');
    }
  });

  router.post('/packages/:id/toggle', async (req, res) => {
    try {
      const pkg = await resolvedService.toggleSafeGuardPackage(req.params.id, req.body || {});
      return res.json({ success: true, package: pkg });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update SafeGuard package.');
    }
  });

  router.put('/packages/:id', async (req, res) => {
    try {
      const pkg = await resolvedService.toggleSafeGuardPackage(req.params.id, req.body || {});
      return res.json({ success: true, package: pkg });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update SafeGuard package.');
    }
  });

  router.post('/packages/:id/sync', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.syncSafeGuardPackage(req.params.id);
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to sync SafeGuard package.');
    }
  });

  // Websites & Custom Rules
  router.get('/websites', async (req, res) => {
    try {
      const [ruleList, settings, packages] = await Promise.all([
        resolvedService.listSafeGuardRules(req.query || {}),
        resolvedService.getSafeGuardSettings(),
        resolvedService.listSafeGuardPackages()
      ]);
      const categories = typeof resolvedService.buildCategoryToggleSummary === 'function'
        ? resolvedService.buildCategoryToggleSummary(settings, packages)
        : settings;
      return res.json({
        success: true,
        ...ruleList,
        rules: ruleList.items,
        categories,
        settings
      });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load website filtering rules.');
    }
  });

  router.put('/websites/categories', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.updateWebsiteCategoryToggle(req.body || {});
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update website category.');
    }
  });

  router.post('/websites/rules', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.saveSafeGuardRule({
        ...req.body,
        actorId: req.adminUser?.id || null
      });
      return res.status(201).json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to save SafeGuard rule.');
    }
  });

  router.put('/websites/rules/:id', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.saveSafeGuardRule({
        ...req.body,
        id: req.params.id,
        actorId: req.adminUser?.id || null
      });
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update SafeGuard rule.');
    }
  });

  router.delete('/websites/rules/:id', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.deleteSafeGuardRule(req.params.id);
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to delete SafeGuard rule.');
    }
  });

  router.get('/rules', async (req, res) => {
    try {
      const result = await resolvedService.listSafeGuardRules(req.query || {});
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard rules.');
    }
  });

  router.post('/rules', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.saveSafeGuardRule({
        ...req.body,
        actorId: req.adminUser?.id || null
      });
      return res.status(201).json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to save SafeGuard rule.');
    }
  });

  router.put('/rules/:id', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.saveSafeGuardRule({
        ...req.body,
        id: req.params.id,
        actorId: req.adminUser?.id || null
      });
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update SafeGuard rule.');
    }
  });

  router.delete('/rules/:id', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.deleteSafeGuardRule(req.params.id);
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to delete SafeGuard rule.');
    }
  });

  // Schedules & Lockdown
  router.get('/schedules', async (_req, res) => {
    try {
      const [schedules, settings] = await Promise.all([
        resolvedService.listSafeGuardSchedules(),
        resolvedService.getSafeGuardSettings()
      ]);
      const lockdownActive = Boolean(settings?.emergencyKillSwitch);
      return res.json({
        success: true,
        schedules,
        emergencyKillSwitch: lockdownActive,
        lockdown: {
          active: lockdownActive,
          enabled: lockdownActive,
          emergencyKillSwitch: lockdownActive
        }
      });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard schedules.');
    }
  });

  router.post('/schedules/lockdown', requireRecentReauth, async (req, res) => {
    try {
      const body = req.body || {};
      const nextState = body.emergencyKillSwitch ?? body.active ?? body.enabled;
      if (typeof nextState !== 'boolean') {
        return res.status(400).json({ error: 'Provide a boolean active/enabled/emergencyKillSwitch state.' });
      }
      const settings = await resolvedService.updateSafeGuardSettings({ emergencyKillSwitch: nextState });
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 240) : null;
      return res.json({
        success: true,
        emergencyKillSwitch: settings.emergencyKillSwitch,
        lockdown: {
          active: settings.emergencyKillSwitch,
          enabled: settings.emergencyKillSwitch,
          emergencyKillSwitch: settings.emergencyKillSwitch,
          reason
        },
        settings
      });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to toggle SafeGuard lockdown.');
    }
  });

  router.post('/schedules', requireRecentReauth, async (req, res) => {
    try {
      const schedule = await resolvedService.saveSafeGuardSchedule({
        ...req.body,
        actorId: req.adminUser?.id || null
      });
      return res.status(201).json({ success: true, schedule });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to create SafeGuard schedule.');
    }
  });

  router.put('/schedules/:id', requireRecentReauth, async (req, res) => {
    try {
      const schedule = await resolvedService.saveSafeGuardSchedule({
        ...req.body,
        id: req.params.id,
        actorId: req.adminUser?.id || null
      });
      return res.json({ success: true, schedule });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update SafeGuard schedule.');
    }
  });

  router.delete('/schedules/:id', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.deleteSafeGuardSchedule(req.params.id);
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to delete SafeGuard schedule.');
    }
  });

  // Clients & Apple MobileConfig
  router.get('/clients/mobileconfig', async (req, res) => {
    try {
      const clientId = req.query?.clientId ? String(req.query.clientId).trim() : null;
      let clientKey = req.query?.clientKey ? String(req.query.clientKey).trim() : null;

      if (clientId) {
        const clients = await resolvedService.listSafeGuardClients();
        const match = clients.find((c) => c.id === clientId || c.clientKey === clientId);
        if (!match) {
          return res.status(404).json({ error: 'SafeGuard client not found.' });
        }
        clientKey = match.clientKey;
      }

      if (clientKey && !/^[a-zA-Z0-9_-]{1,64}$/.test(clientKey)) {
        return res.status(400).json({ error: 'Invalid clientKey parameter.' });
      }

      const setup = await resolvedService.getSafeGuardSetupInfo();
      const protocol = req.query?.protocol || req.query?.mode || 'doh';
      const xml = buildAppleMobileConfigXml({
        safeHost: setup.safeHost,
        clientKey,
        protocol
      });

      res.setHeader('Content-Type', 'application/x-apple-aspen-config; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="tiwlo-safeguard.mobileconfig"');
      return res.status(200).send(xml);
    } catch (err) {
      return handleRouteError(res, err, 'Failed to generate Apple mobileconfig profile.');
    }
  });

  router.get('/clients', async (_req, res) => {
    try {
      const [clients, setup] = await Promise.all([
        resolvedService.listSafeGuardClients(),
        resolvedService.getSafeGuardSetupInfo()
      ]);
      return res.json({ success: true, clients, setup, connection: setup, endpoints: setup });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard clients.');
    }
  });

  router.post('/clients', requireRecentReauth, async (req, res) => {
    try {
      const client = await resolvedService.saveSafeGuardClient(req.body || {});
      return res.status(201).json({ success: true, client });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to create SafeGuard client.');
    }
  });

  router.put('/clients/:id', requireRecentReauth, async (req, res) => {
    try {
      const client = await resolvedService.saveSafeGuardClient({
        ...req.body,
        id: req.params.id
      });
      return res.json({ success: true, client });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update SafeGuard client.');
    }
  });

  router.delete('/clients/:id', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.deleteSafeGuardClient(req.params.id);
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to delete SafeGuard client.');
    }
  });

  // Query Logs
  router.get('/logs', async (req, res) => {
    try {
      const result = await resolvedService.listSafeGuardLogs(req.query || {});
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard query logs.');
    }
  });

  router.delete('/logs', requireRecentReauth, async (_req, res) => {
    try {
      const result = await resolvedService.clearSafeGuardLogs();
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to clear SafeGuard query logs.');
    }
  });

  // Firewall, Agents, Quarantine & Domain Diagnostics
  router.get('/firewall', async (_req, res) => {
    try {
      const view = await resolvedService.getSafeGuardFirewallView();
      return res.json({ success: true, ...view });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard firewall view.');
    }
  });

  router.put('/firewall/agents/:agentId', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.updateAgentSetting(req.params.agentId, req.body || {});
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to update SafeGuard agent configuration.');
    }
  });

  router.post('/firewall/unquarantine', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.unquarantineIp(req.body?.ipAddress || req.body?.ip);
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to release quarantined IP.');
    }
  });

  router.delete('/firewall/quarantine/:ipAddress', requireRecentReauth, async (req, res) => {
    try {
      const result = await resolvedService.unquarantineIp(decodeURIComponent(req.params.ipAddress || ''));
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to release quarantined IP.');
    }
  });

  router.post('/firewall/test-domain', async (req, res) => {
    try {
      const result = await resolvedService.testSafeGuardDomain(req.body || {});
      return res.json({ success: true, result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to run SafeGuard domain diagnostic.');
    }
  });

  // Settings, Advanced & Cache
  router.get('/settings', async (_req, res) => {
    try {
      const [settings, setup] = await Promise.all([
        resolvedService.getSafeGuardSettings(),
        resolvedService.getSafeGuardSetupInfo()
      ]);
      return res.json({ success: true, settings, setup });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard settings.');
    }
  });

  router.put('/settings', requireRecentReauth, async (req, res) => {
    try {
      const settings = await resolvedService.updateSafeGuardSettings(extractSettingsPayload(req.body));
      return res.json({ success: true, settings });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to save SafeGuard settings.');
    }
  });

  router.get('/advanced', async (_req, res) => {
    try {
      const [settings, setup, firewallView] = await Promise.all([
        resolvedService.getSafeGuardSettings(),
        resolvedService.getSafeGuardSetupInfo(),
        resolvedService.getSafeGuardFirewallView()
      ]);
      return res.json({
        success: true,
        settings,
        setup,
        engineStats: firewallView.engineStats
      });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard advanced settings.');
    }
  });

  router.put('/advanced', requireRecentReauth, async (req, res) => {
    try {
      const settings = await resolvedService.updateSafeGuardSettings(extractSettingsPayload(req.body));
      const setup = await resolvedService.getSafeGuardSetupInfo();
      return res.json({ success: true, settings, setup });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to save SafeGuard advanced settings.');
    }
  });

  router.post('/cache/clear', requireRecentReauth, async (_req, res) => {
    try {
      const result = await resolvedService.clearSafeGuardCache();
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to clear SafeGuard DNS cache.');
    }
  });

  router.post('/advanced/clear-cache', requireRecentReauth, async (_req, res) => {
    try {
      const result = await resolvedService.clearSafeGuardCache();
      return res.json({ success: true, ...result });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to clear SafeGuard DNS cache.');
    }
  });

  router.get('/setup', async (_req, res) => {
    try {
      const setup = await resolvedService.getSafeGuardSetupInfo();
      return res.json({ success: true, setup });
    } catch (err) {
      return handleRouteError(res, err, 'Failed to load SafeGuard setup details.');
    }
  });

  return router;
}

export default createSafeGuardAdminRouter;
