/**
 * Tiwlo SafeGuard — Typed GraphQL Schema & Admin-Only Resolvers
 *
 * Designed for direct composition into server/graphql/index.js:
 * - SAFEGUARD_GRAPHQL_SDL (all types and inputs)
 * - SAFEGUARD_QUERY_FIELDS_SDL (Query fields)
 * - SAFEGUARD_MUTATION_FIELDS_SDL (Mutation fields)
 * - SAFEGUARD_ADMIN_ONLY_FIELDS (Set of all SafeGuard Query/Mutation field names)
 * - createSafeGuardGraphqlResolvers(service)
 */

import { defaultSafeGuardService } from './safeGuardService.js';

export const SAFEGUARD_GRAPHQL_SDL = `
  type SafeGuardSettings {
    enabled: Boolean!
    protectionMode: String!
    resolverPort53Mode: String!
    blockResponseMode: String!
    safeSearchEnabled: Boolean!
    youtubeRestrictedMode: Boolean!
    antiVpnEnabled: Boolean!
    antiDohBypassEnabled: Boolean!
    blockCanaryDomains: Boolean!
    blockAdultNsfw: Boolean!
    blockMalwarePhishing: Boolean!
    blockAdsTrackers: Boolean!
    blockAppAdSdks: Boolean!
    blockSocialMetaAds: Boolean!
    blockGambling: Boolean!
    firewallDgaDetection: Boolean!
    firewallTunnelDetection: Boolean!
    firewallAmplificationGuard: Boolean!
    firewallAutoQuarantine: Boolean!
    emergencyKillSwitch: Boolean!
    upstreamResolvers: [String!]!
    cacheTtlSeconds: Int!
    autoSyncHours: Int!
    timezone: String!
  }

  type SafeGuardPolicyOverride {
    enabled: Boolean
    protectionMode: String
    safeSearchEnabled: Boolean
    youtubeRestrictedMode: Boolean
    antiVpnEnabled: Boolean
    antiDohBypassEnabled: Boolean
    blockCanaryDomains: Boolean
    blockAdultNsfw: Boolean
    blockMalwarePhishing: Boolean
    blockAdsTrackers: Boolean
    blockAppAdSdks: Boolean
    blockSocialMetaAds: Boolean
    blockGambling: Boolean
    emergencyKillSwitch: Boolean
  }

  type SafeGuardKpis {
    totalQueries: Int!
    blockedQueries: Int!
    allowedQueries: Int!
    threatBlocked: Int!
    adBlocked: Int!
    vpnBlocked: Int!
    scheduleBlocked: Int!
    cachedHits: Int!
    blockRatePct: Float!
    activeRuleCount: Int!
    enabledPackages: Int!
    activeSchedules: Int!
    quarantinedCount: Int!
  }

  type SafeGuardSeriesPoint {
    bucket: String!
    label: String!
    totalQueries: Int!
    blockedQueries: Int!
    allowedQueries: Int!
    threatBlocked: Int!
    adBlocked: Int!
    vpnBlocked: Int!
    scheduleBlocked: Int!
    cachedHits: Int!
  }

  type SafeGuardBreakdownItem {
    key: String!
    label: String!
    count: Int!
    percentage: Float!
  }

  type SafeGuardTopDomain {
    domain: String!
    qname: String!
    reason: String
    agentName: String
    packageId: String
    decision: String!
    count: Int!
    lastSeen: String
  }

  type SafeGuardTopClient {
    clientKey: String!
    clientId: String
    clientIp: String
    clientName: String!
    totalQueries: Int!
    blockedQueries: Int!
    lastSeen: String
  }

  type SafeGuardAgent {
    id: ID!
    name: String!
    title: String!
    role: String!
    capabilities: [String!]!
    settingKeys: [String!]!
    enabled: Boolean!
  }

  type SafeGuardEngineStats {
    started: Boolean!
    enabled: Boolean!
    protectionMode: String!
    blockResponseMode: String!
    cacheSize: Int!
    activeRulesCount: Int!
    activeSchedulesCount: Int!
    activeClientsCount: Int!
    quarantinedIpCount: Int!
    totalQueriesRuntime: Int!
    blockedQueriesRuntime: Int!
    cachedHitsRuntime: Int!
    rewrittenQueriesRuntime: Int!
    upstreamFailuresRuntime: Int!
    quarantinedDropsRuntime: Int!
    loadedPackages: Int!
    totalPackages: Int!
    activeBlocklistRuleCount: Int!
    ghosteryReady: Boolean!
    memoryMb: Float!
    lastLoadedAt: String
  }

  type SafeGuardPackage {
    id: ID!
    name: String!
    description: String!
    category: String!
    sourceUrl: String!
    sourceFormat: String!
    enabled: Boolean!
    autoUpdate: Boolean!
    ruleCount: Int!
    lastSyncedAt: String
    lastError: String
    etag: String
    updatedAt: String
  }

  type SafeGuardRule {
    id: ID!
    domain: String!
    matchType: String!
    action: String!
    rewriteTarget: String
    category: String!
    clientId: String
    note: String!
    enabled: Boolean!
    hitCount: Int!
    createdBy: String
    createdAt: String
    updatedAt: String
  }

  type SafeGuardRuleList {
    items: [SafeGuardRule!]!
    total: Int!
    page: Int!
    limit: Int!
    totalPages: Int!
  }

  type SafeGuardRuleMutationResult {
    rule: SafeGuardRule
    rules: [SafeGuardRule!]!
    importedCount: Int!
  }

  type SafeGuardSchedule {
    id: ID!
    name: String!
    enabled: Boolean!
    daysOfWeek: [Int!]!
    startTime: String!
    endTime: String!
    timezone: String!
    action: String!
    targetCategories: [String!]!
    clientId: String
    createdBy: String
    createdAt: String
    updatedAt: String
  }

  type SafeGuardClient {
    id: ID!
    name: String!
    clientKey: String!
    clientType: String!
    ipAddress: String
    cidrRange: String
    policyOverride: SafeGuardPolicyOverride
    policyOverrideJson: String
    pausedUntil: String
    queryCount: Int!
    blockedCount: Int!
    lastSeenAt: String
    enabled: Boolean!
    createdAt: String
  }

  type SafeGuardLog {
    id: ID!
    clientIp: String
    clientId: String
    clientName: String
    protocol: String!
    qname: String!
    qtype: String!
    decision: String!
    reason: String
    agentName: String
    packageId: String
    latencyMs: Float!
    upstreamUsed: String
    createdAt: String
  }

  type SafeGuardLogList {
    items: [SafeGuardLog!]!
    total: Int!
    page: Int!
    limit: Int!
    totalPages: Int!
  }

  type SafeGuardQuarantinedIp {
    ipAddress: String!
    reason: String
    agentName: String!
    threatScore: Int!
    blockedHits: Int!
    expiresAt: String
    createdAt: String
  }

  type SafeGuardFirewallScripts {
    mikrotik: String!
    openwrt: String!
    iptables: String!
  }

  type SafeGuardSetupInfo {
    safeHost: String!
    dohUrl: String!
    dotHost: String!
    dotPort: Int!
    ipv4: String
    ipv6: String
    mobileconfigUrl: String!
    port53Mode: String!
  }

  type SafeGuardFirewallView {
    quarantinedIps: [SafeGuardQuarantinedIp!]!
    agents: [SafeGuardAgent!]!
    scripts: SafeGuardFirewallScripts!
    settings: SafeGuardSettings!
    setup: SafeGuardSetupInfo!
    engineStats: SafeGuardEngineStats!
  }

  type SafeGuardDnsAnswer {
    name: String!
    type: String!
    ttl: Int!
    data: String!
  }

  type SafeGuardTestResult {
    domain: String!
    qtype: String!
    decision: String!
    reason: String!
    agentName: String
    packageId: String
    category: String
    rewriteTarget: String
    matchedRule: String
    threatScore: Int!
    latencyMs: Float!
    upstreamUsed: String
    rcode: String!
    cached: Boolean!
    answers: [SafeGuardDnsAnswer!]!
  }

  type SafeGuardOverview {
    range: String!
    kpis: SafeGuardKpis!
    hourlySeries: [SafeGuardSeriesPoint!]!
    categoryBreakdown: [SafeGuardBreakdownItem!]!
    protocolBreakdown: [SafeGuardBreakdownItem!]!
    agentBreakdown: [SafeGuardBreakdownItem!]!
    topBlockedDomains: [SafeGuardTopDomain!]!
    topClients: [SafeGuardTopClient!]!
    quarantinedIps: [SafeGuardQuarantinedIp!]!
    agents: [SafeGuardAgent!]!
    settings: SafeGuardSettings!
    setup: SafeGuardSetupInfo
    engineStats: SafeGuardEngineStats!
  }

  type SafeGuardSyncItemResult {
    ok: Boolean!
    packageId: String
    ruleCount: Int
    cached: Boolean
    notModified: Boolean
    error: String
  }

  type SafeGuardSyncResult {
    ok: Boolean!
    synced: Int
    failed: Int
    totalRules: Int
    package: SafeGuardPackage
    packages: [SafeGuardPackage!]
    results: [SafeGuardSyncItemResult!]
    syncResult: SafeGuardSyncItemResult
  }

  type SafeGuardActionResult {
    ok: Boolean!
    cleared: Boolean
    released: Boolean
    wasQuarantined: Boolean
    ipAddress: String
    deletedCount: Int
    clearedAt: String
  }

  input SafeGuardSettingsInput {
    enabled: Boolean
    protectionMode: String
    resolverPort53Mode: String
    blockResponseMode: String
    safeSearchEnabled: Boolean
    youtubeRestrictedMode: Boolean
    antiVpnEnabled: Boolean
    antiDohBypassEnabled: Boolean
    blockCanaryDomains: Boolean
    blockAdultNsfw: Boolean
    blockMalwarePhishing: Boolean
    blockAdsTrackers: Boolean
    blockAppAdSdks: Boolean
    blockSocialMetaAds: Boolean
    blockGambling: Boolean
    firewallDgaDetection: Boolean
    firewallTunnelDetection: Boolean
    firewallAmplificationGuard: Boolean
    firewallAutoQuarantine: Boolean
    emergencyKillSwitch: Boolean
    upstreamResolvers: [String!]
    cacheTtlSeconds: Int
    autoSyncHours: Int
    timezone: String
  }

  input SafeGuardRuleInput {
    id: ID
    domain: String
    domains: [String!]
    domainsText: String
    matchType: String
    action: String
    rewriteTarget: String
    category: String
    clientId: String
    note: String
    enabled: Boolean
  }

  input SafeGuardScheduleInput {
    id: ID
    name: String!
    enabled: Boolean
    daysOfWeek: [Int!]
    startTime: String!
    endTime: String!
    timezone: String
    action: String!
    targetCategories: [String!]
    clientId: String
  }

  input SafeGuardPolicyOverrideInput {
    enabled: Boolean
    protectionMode: String
    safeSearchEnabled: Boolean
    youtubeRestrictedMode: Boolean
    antiVpnEnabled: Boolean
    antiDohBypassEnabled: Boolean
    blockCanaryDomains: Boolean
    blockAdultNsfw: Boolean
    blockMalwarePhishing: Boolean
    blockAdsTrackers: Boolean
    blockAppAdSdks: Boolean
    blockSocialMetaAds: Boolean
    blockGambling: Boolean
    emergencyKillSwitch: Boolean
  }

  input SafeGuardClientInput {
    id: ID
    name: String!
    clientType: String
    ipAddress: String
    cidrRange: String
    policyOverride: SafeGuardPolicyOverrideInput
    policyOverrideJson: String
    pausedUntil: String
    enabled: Boolean
  }
`;

export const SAFEGUARD_QUERY_FIELDS_SDL = `
    safeGuardOverview(range: String): SafeGuardOverview!
    safeGuardPackages: [SafeGuardPackage!]!
    safeGuardRules(action: String, search: String, category: String, page: Int, limit: Int): SafeGuardRuleList!
    safeGuardSchedules: [SafeGuardSchedule!]!
    safeGuardClients: [SafeGuardClient!]!
    safeGuardLogs(search: String, decision: String, protocol: String, agent: String, page: Int, limit: Int): SafeGuardLogList!
    safeGuardFirewall: SafeGuardFirewallView!
    safeGuardSettings: SafeGuardSettings!
    safeGuardSetup: SafeGuardSetupInfo!
`;

export const SAFEGUARD_MUTATION_FIELDS_SDL = `
    toggleSafeGuardPackage(id: ID!, enabled: Boolean, autoUpdate: Boolean): SafeGuardPackage!
    syncSafeGuardPackage(id: ID!): SafeGuardSyncResult!
    syncAllSafeGuardPackages: SafeGuardSyncResult!
    saveSafeGuardRule(input: SafeGuardRuleInput!): SafeGuardRuleMutationResult!
    deleteSafeGuardRule(id: ID!): Boolean!
    saveSafeGuardSchedule(input: SafeGuardScheduleInput!): SafeGuardSchedule!
    deleteSafeGuardSchedule(id: ID!): Boolean!
    saveSafeGuardClient(input: SafeGuardClientInput!): SafeGuardClient!
    deleteSafeGuardClient(id: ID!): Boolean!
    clearSafeGuardLogs: SafeGuardActionResult!
    unquarantineSafeGuardIp(ipAddress: String!): SafeGuardActionResult!
    testSafeGuardDomain(domain: String!, qtype: String, clientIp: String, clientKey: String): SafeGuardTestResult!
    updateSafeGuardSettings(input: SafeGuardSettingsInput!): SafeGuardSettings!
    clearSafeGuardCache: SafeGuardActionResult!
`;

export const SAFEGUARD_ADMIN_ONLY_FIELDS = Object.freeze(new Set([
  'safeGuardOverview',
  'safeGuardPackages',
  'safeGuardRules',
  'safeGuardSchedules',
  'safeGuardClients',
  'safeGuardLogs',
  'safeGuardFirewall',
  'safeGuardSettings',
  'safeGuardSetup',
  'toggleSafeGuardPackage',
  'syncSafeGuardPackage',
  'syncAllSafeGuardPackages',
  'saveSafeGuardRule',
  'deleteSafeGuardRule',
  'saveSafeGuardSchedule',
  'deleteSafeGuardSchedule',
  'saveSafeGuardClient',
  'deleteSafeGuardClient',
  'clearSafeGuardLogs',
  'unquarantineSafeGuardIp',
  'testSafeGuardDomain',
  'updateSafeGuardSettings',
  'clearSafeGuardCache'
]));

function assertSafeGuardAdmin(context) {
  const user = context?.activeUser;
  if (!user || user.isBanned) {
    throw new Error('Authentication required');
  }
  if (!['admin', 'super_admin'].includes(user.role)) {
    throw new Error('Administrator access required');
  }
  return user;
}

function formatGraphqlClient(client) {
  if (!client) return null;
  const override = client.policyOverride && typeof client.policyOverride === 'object'
    ? client.policyOverride
    : {};
  return {
    ...client,
    policyOverride: override,
    policyOverrideJson: JSON.stringify(override)
  };
}

export function createSafeGuardGraphqlResolvers(service = null) {
  const getService = () => service || defaultSafeGuardService;
  return {
    async safeGuardOverview(args = {}, context) {
      assertSafeGuardAdmin(context);
      return await getService().getSafeGuardOverview({ range: args.range });
    },

    async safeGuardPackages(_args, context) {
      assertSafeGuardAdmin(context);
      return await getService().listSafeGuardPackages();
    },

    async safeGuardRules(args = {}, context) {
      assertSafeGuardAdmin(context);
      return await getService().listSafeGuardRules({
        action: args.action,
        search: args.search,
        category: args.category,
        page: args.page,
        limit: args.limit
      });
    },

    async safeGuardSchedules(_args, context) {
      assertSafeGuardAdmin(context);
      return await getService().listSafeGuardSchedules();
    },

    async safeGuardClients(_args, context) {
      assertSafeGuardAdmin(context);
      const clients = await getService().listSafeGuardClients();
      return clients.map(formatGraphqlClient);
    },

    async safeGuardLogs(args = {}, context) {
      assertSafeGuardAdmin(context);
      return await getService().listSafeGuardLogs({
        search: args.search,
        decision: args.decision,
        protocol: args.protocol,
        agent: args.agent,
        page: args.page,
        limit: args.limit
      });
    },

    async safeGuardFirewall(_args, context) {
      assertSafeGuardAdmin(context);
      return await getService().getSafeGuardFirewallView();
    },

    async safeGuardSettings(_args, context) {
      assertSafeGuardAdmin(context);
      return await getService().getSafeGuardSettings();
    },

    async safeGuardSetup(_args, context) {
      assertSafeGuardAdmin(context);
      return await getService().getSafeGuardSetupInfo();
    },

    async toggleSafeGuardPackage(args = {}, context) {
      assertSafeGuardAdmin(context);
      return await getService().toggleSafeGuardPackage(args.id, {
        enabled: args.enabled,
        autoUpdate: args.autoUpdate
      });
    },

    async syncSafeGuardPackage(args = {}, context) {
      assertSafeGuardAdmin(context);
      return await getService().syncSafeGuardPackage(args.id);
    },

    async syncAllSafeGuardPackages(_args, context) {
      assertSafeGuardAdmin(context);
      return await getService().syncAllSafeGuardPackages();
    },

    async saveSafeGuardRule(args = {}, context) {
      const user = assertSafeGuardAdmin(context);
      const input = args.input || {};
      return await getService().saveSafeGuardRule({
        ...input,
        domains: input.domains ?? input.domainsText,
        actorId: user.id
      });
    },

    async deleteSafeGuardRule(args = {}, context) {
      assertSafeGuardAdmin(context);
      const res = await getService().deleteSafeGuardRule(args.id);
      return Boolean(res?.deleted);
    },

    async saveSafeGuardSchedule(args = {}, context) {
      const user = assertSafeGuardAdmin(context);
      return await getService().saveSafeGuardSchedule({
        ...args.input,
        actorId: user.id
      });
    },

    async deleteSafeGuardSchedule(args = {}, context) {
      assertSafeGuardAdmin(context);
      const res = await getService().deleteSafeGuardSchedule(args.id);
      return Boolean(res?.deleted);
    },

    async saveSafeGuardClient(args = {}, context) {
      assertSafeGuardAdmin(context);
      const input = args.input || {};
      const client = await getService().saveSafeGuardClient({
        ...input,
        policyOverride: input.policyOverride ?? input.policyOverrideJson ?? {}
      });
      return formatGraphqlClient(client);
    },

    async deleteSafeGuardClient(args = {}, context) {
      assertSafeGuardAdmin(context);
      const res = await getService().deleteSafeGuardClient(args.id);
      return Boolean(res?.deleted);
    },

    async clearSafeGuardLogs(_args, context) {
      assertSafeGuardAdmin(context);
      const res = await getService().clearSafeGuardLogs();
      return { ok: true, cleared: Boolean(res?.cleared), deletedCount: res?.deletedCount ?? 0 };
    },

    async unquarantineSafeGuardIp(args = {}, context) {
      assertSafeGuardAdmin(context);
      const res = await getService().unquarantineIp(args.ipAddress);
      return {
        ok: true,
        released: Boolean(res?.released),
        wasQuarantined: Boolean(res?.wasQuarantined),
        ipAddress: res?.ipAddress || args.ipAddress
      };
    },

    async testSafeGuardDomain(args = {}, context) {
      assertSafeGuardAdmin(context);
      return await getService().testSafeGuardDomain({
        domain: args.domain,
        qtype: args.qtype,
        clientIp: args.clientIp,
        clientKey: args.clientKey
      });
    },

    async updateSafeGuardSettings(args = {}, context) {
      assertSafeGuardAdmin(context);
      return await getService().updateSafeGuardSettings(args.input || {});
    },

    async clearSafeGuardCache(_args, context) {
      assertSafeGuardAdmin(context);
      const res = await getService().clearSafeGuardCache();
      return { ok: true, cleared: Boolean(res?.cleared), clearedAt: res?.clearedAt || null };
    }
  };
}
