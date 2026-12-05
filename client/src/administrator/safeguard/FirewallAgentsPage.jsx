import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Unlock
} from 'lucide-react';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Tabs,
  TabsList,
  TabsTrigger
} from '../../components/ui/shadcnPrimitives.jsx';
import {
  SafeGuardCopyButton,
  SafeGuardEmptyState,
  SafeGuardInlineConfirm,
  SafeGuardSwitch
} from './SafeGuardCharts.jsx';
import {
  DEFENSE_AGENTS_META,
  createSafeGuardRule,
  fetchSafeGuardFirewall,
  formatCount,
  formatDateTime,
  testSafeGuardDomain,
  unquarantineSafeGuardIp,
  updateSafeGuardFirewallAgent
} from './safeGuardApi.js';

const SUB_PROTECTION_LABELS = {
  blockMalwarePhishing: 'Malware & Phishing Threat Intel',
  firewallDgaDetection: 'DGA Entropy Anomaly Detection',
  firewallTunnelDetection: 'DNS Tunneling Length & Subdomain Guard',
  firewallAmplificationGuard: 'Anti-Amplification (ANY/AXFR Block)',
  firewallAutoQuarantine: 'Auto-Quarantine Abusive IPs',
  blockAdsTrackers: 'Web Ads & Analytics Trackers',
  blockAppAdSdks: 'Mobile In-App Ad SDK Blocker',
  blockSocialMetaAds: 'Meta, TikTok & Google Ad Trackers',
  antiVpnEnabled: 'Anti-VPN & Proxy Endpoint Shield',
  antiDohBypassEnabled: 'Anti-DoH Rival Resolver Shield',
  blockCanaryDomains: 'Block Browser/OS DNS Canary Probes',
  blockAdultNsfw: 'Adult & Explicit NSFW Blocker',
  blockGambling: 'Gambling & Sportsbook Blocker',
  safeSearchEnabled: 'Force SafeSearch DNS Rewrites',
  youtubeRestrictedMode: 'Force YouTube Restricted Mode',
  emergencyKillSwitch: 'Emergency Internet Kill-Switch'
};

function decisionBadgeVariant(decision) {
  const d = String(decision || '').toLowerCase();
  if (d === 'blocked' || d === 'block' || d === 'quarantined') return 'destructive';
  if (d === 'rewritten' || d === 'rewrite') return 'info';
  return 'brand';
}

export default function FirewallAgentsPage({ showToast }) {
  const [firewallData, setFirewallData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyKey, setBusyKey] = useState('');

  // Live Domain Evaluation Tool state
  const [testDomain, setTestDomain] = useState('');
  const [testQtype, setTestQtype] = useState('A');
  const [testClientIp, setTestClientIp] = useState('');
  const [testClientKey, setTestClientKey] = useState('');
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState(null);
  const [ruleOverrideBusy, setRuleOverrideBusy] = useState(false);

  // Script tab state
  const [scriptTab, setScriptTab] = useState('mikrotik');

  const [reloadTick, setReloadTick] = useState(0);

  const loadFirewall = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchSafeGuardFirewall();
      setFirewallData(res);
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load SafeGuard firewall & defense agents.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchSafeGuardFirewall()
      .then((res) => {
        if (!active) return;
        setFirewallData(res);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Unable to load SafeGuard firewall & defense agents.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  const settings = useMemo(() => firewallData?.settings || {}, [firewallData]);
  const quarantinedIps = useMemo(() => {
    const raw = firewallData?.quarantinedIps ?? firewallData?.quarantine ?? [];
    return Array.isArray(raw) ? raw : [];
  }, [firewallData]);

  const scripts = useMemo(() => {
    const raw = firewallData?.scripts || firewallData?.firewallScripts || {};
    return {
      mikrotik: raw.mikrotik || '',
      openwrt: raw.openwrt || '',
      iptables: raw.iptables || raw.linux || ''
    };
  }, [firewallData]);

  const agentCards = useMemo(() => {
    const backendAgents = Array.isArray(firewallData?.agents) ? firewallData.agents : [];
    return DEFENSE_AGENTS_META.map((meta) => {
      const found = backendAgents.find(
        (a) =>
          a.id === meta.id ||
          a.name === meta.id ||
          meta.aliases.includes(a.id) ||
          meta.aliases.includes(a.name)
      );
      const subItems = Array.isArray(found?.subProtections)
        ? found.subProtections
        : meta.settingKeys.map((key) => ({
            key,
            label: SUB_PROTECTION_LABELS[key] || key,
            enabled: Boolean(settings[key])
          }));

      const anyEnabled = subItems.some((s) => s.enabled);
      const enabled = found?.enabled !== undefined ? Boolean(found.enabled) : anyEnabled;

      return {
        ...meta,
        title: found?.title || meta.name,
        description: found?.role || found?.description || meta.description,
        enabled,
        blockedCount: Number(found?.blockedCount ?? found?.blocked ?? found?.hits ?? 0) || 0,
        subProtections: subItems
      };
    });
  }, [firewallData, settings]);

  const handleToggleAgent = async (agent, nextEnabled) => {
    setBusyKey(agent.id);
    setError('');
    try {
      await updateSafeGuardFirewallAgent(agent.id, {
        enabled: nextEnabled
      });
      showToast?.(`${agent.shortName} agent ${nextEnabled ? 'activated' : 'paused'}.`, 'success');
      await loadFirewall();
    } catch (err) {
      setError(err?.message || `Failed to update ${agent.shortName} agent.`);
      showToast?.(err?.message || 'Agent update failed.', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleToggleSubProtection = async (agent, subKey, nextEnabled) => {
    setBusyKey(`${agent.id}:${subKey}`);
    setError('');
    try {
      await updateSafeGuardFirewallAgent(agent.id, {
        [subKey]: nextEnabled
      });
      showToast?.(
        `${SUB_PROTECTION_LABELS[subKey] || subKey} ${nextEnabled ? 'enabled' : 'disabled'}.`,
        'success'
      );
      await loadFirewall();
    } catch (err) {
      setError(err?.message || 'Could not update defense setting.');
      showToast?.(err?.message || 'Setting update failed.', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleTestDomain = async (e) => {
    e.preventDefault();
    const domain = testDomain.trim();
    if (!domain) return;
    setTesting(true);
    setError('');
    try {
      const res = await testSafeGuardDomain({
        domain,
        qtype: testQtype,
        clientIp: testClientIp,
        clientKey: testClientKey
      });
      setTestResult(res?.result || res);
    } catch (err) {
      setError(err?.message || 'Live domain evaluation failed.');
      showToast?.(err?.message || 'Domain evaluation failed.', 'error');
    } finally {
      setTesting(false);
    }
  };

  const handleQuickRuleFromTest = async (action) => {
    const domain = testResult?.domain || testDomain.trim();
    if (!domain) return;
    setRuleOverrideBusy(true);
    setError('');
    try {
      await createSafeGuardRule({
        domain,
        action,
        matchType: 'exact',
        category: 'custom',
        note: 'Added from Live Domain Evaluation Tool',
        enabled: true
      });
      showToast?.(`Created ${action.toUpperCase()} rule for ${domain}.`, 'success');
      const retest = await testSafeGuardDomain({
        domain,
        qtype: testQtype,
        clientIp: testClientIp,
        clientKey: testClientKey
      });
      setTestResult(retest?.result || retest);
    } catch (err) {
      setError(err?.message || 'Failed to add domain rule override.');
    } finally {
      setRuleOverrideBusy(false);
    }
  };

  const handleUnquarantine = async (ip) => {
    setBusyKey(`unq:${ip}`);
    setError('');
    try {
      await unquarantineSafeGuardIp(ip);
      showToast?.(`Removed ${ip} from SafeGuard quarantine.`, 'success');
      await loadFirewall();
    } catch (err) {
      setError(err?.message || `Failed to unquarantine ${ip}.`);
    } finally {
      setBusyKey('');
    }
  };

  const renderAgentIcon = (id) => {
    if (id === 'SentinelThreatAgent') return ShieldAlert;
    if (id === 'AdShieldAgent') return Ban;
    if (id === 'ZeroBypassVpnAgent') return Lock;
    return ShieldCheck;
  };

  const activeScriptContent = scripts[scriptTab] || '';

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle>Firewall &amp; 4 Autonomous SafeGuard Defense Agents</CardTitle>
              <CardDescription className="mt-1">
                Configure agent sub-protections, run live DNS evaluation diagnostics, manage quarantined IPs, and copy router enforcement scripts.
              </CardDescription>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={loading}
              onClick={() => {
                setLoading(true);
                setReloadTick((t) => t + 1);
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </div>
        </CardHeader>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </Alert>
      )}

      {/* 1. The 4 Defense Agents with Toggleable Sub-Protections */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {agentCards.map((agent) => {
          const Icon = renderAgentIcon(agent.id);
          const agentBusy = busyKey === agent.id;
          return (
            <Card key={agent.id}>
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1ED760]/15 text-emerald-700 dark:text-[#1ED760]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <CardTitle>{agent.title}</CardTitle>
                        <Badge variant={agent.enabled ? 'brand' : 'secondary'}>
                          {agent.enabled ? 'Active' : 'Paused'}
                        </Badge>
                      </div>
                      <CardDescription className="mt-1">{agent.description}</CardDescription>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <SafeGuardSwitch
                      checked={agent.enabled}
                      disabled={agentBusy}
                      label={`Toggle ${agent.title}`}
                      onChange={(val) => handleToggleAgent(agent, val)}
                    />
                    <span className="text-[11px] tabular-nums text-neutral-500 dark:text-neutral-400">
                      {formatCount(agent.blockedCount)} hits
                    </span>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-2">
                {agent.subProtections.map((sub) => {
                  const subBusy = busyKey === `${agent.id}:${sub.key}`;
                  return (
                    <div
                      key={sub.key}
                      className="flex items-center justify-between gap-3 rounded-lg border border-neutral-200/70 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/40 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                          {sub.label || SUB_PROTECTION_LABELS[sub.key] || sub.key}
                        </p>
                        <p className="text-[10px] font-mono text-neutral-400 dark:text-neutral-500">
                          {sub.key}
                        </p>
                      </div>
                      <SafeGuardSwitch
                        checked={Boolean(sub.enabled)}
                        disabled={subBusy || agentBusy}
                        label={`Toggle ${sub.key}`}
                        onChange={(val) => handleToggleSubProtection(agent, sub.key, val)}
                      />
                    </div>
                  );
                })}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* 2. Real Live Domain Evaluation Tool */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Live Domain Evaluation Tool</CardTitle>
          <CardDescription className="mt-1">
            Runs a real non-logged query through SafeGuard&apos;s 4 defense agents, active custom rules, schedules, and blocklist packages.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <form onSubmit={handleTestDomain} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300 lg:col-span-2">
              Domain to Evaluate
              <input
                required
                value={testDomain}
                onChange={(e) => setTestDomain(e.target.value)}
                placeholder="e.g. doubleclick.net, dns.google, tiwlo.com"
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Record Type
              <select
                value={testQtype}
                onChange={(e) => setTestQtype(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                {['A', 'AAAA', 'CNAME', 'HTTPS', 'TXT', 'ANY'].map((qt) => (
                  <option key={qt} value={qt}>
                    {qt}
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Client IP / Key (Optional)
              <input
                value={testClientIp || testClientKey}
                onChange={(e) => {
                  const val = e.target.value;
                  if (/^\d+\./.test(val) || val.includes(':')) {
                    setTestClientIp(val);
                    setTestClientKey('');
                  } else {
                    setTestClientKey(val);
                    setTestClientIp('');
                  }
                }}
                placeholder="192.168.1.10 or clientKey"
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>

            <Button type="submit" disabled={testing} className="h-9">
              <Play className="h-3.5 w-3.5" />
              {testing ? 'Evaluating…' : 'Evaluate Domain'}
            </Button>
          </form>

          {testResult && (
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={decisionBadgeVariant(testResult.decision)} className="uppercase">
                    {testResult.decision || 'evaluated'}
                  </Badge>
                  <span className="font-mono text-sm font-bold text-neutral-950 dark:text-white">
                    {testResult.domain || testDomain}
                  </span>
                  {testResult.rcode && (
                    <Badge variant="outline" className="font-mono">
                      RCODE: {testResult.rcode}
                    </Badge>
                  )}
                  {testResult.latencyMs != null && (
                    <Badge variant="secondary" className="tabular-nums">
                      {Number(testResult.latencyMs).toFixed(2)} ms
                    </Badge>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={ruleOverrideBusy}
                    onClick={() => handleQuickRuleFromTest('allow')}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#1ED760]" />
                    Allow Always
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={ruleOverrideBusy}
                    onClick={() => handleQuickRuleFromTest('block')}
                  >
                    <Ban className="h-3.5 w-3.5 text-rose-500" />
                    Block Always
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">
                    Defense Agent
                  </span>
                  <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                    {testResult.agentName || 'Upstream Clean Pass'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">
                    Reason / Category
                  </span>
                  <span className="font-mono text-neutral-800 dark:text-neutral-200">
                    {testResult.reason || '—'}{testResult.category ? ` (${testResult.category})` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">
                    Matched Feed / Rule
                  </span>
                  <span className="font-mono text-neutral-800 dark:text-neutral-200 break-all">
                    {testResult.packageId ||
                      (typeof testResult.matchedRule === 'object' && testResult.matchedRule !== null
                        ? testResult.matchedRule.domain || testResult.matchedRule.name || JSON.stringify(testResult.matchedRule)
                        : testResult.matchedRule) ||
                      'None'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">
                    Threat Score / Upstream
                  </span>
                  <span className="tabular-nums font-semibold text-neutral-900 dark:text-neutral-100">
                    {Number(testResult.threatScore || 0)} / 100
                    {testResult.upstreamUsed ? ` · ${testResult.upstreamUsed}` : ''}
                    {testResult.rewriteTarget ? ` → ${testResult.rewriteTarget}` : ''}
                  </span>
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 3. Quarantined IPs Table */}
      <Card className="overflow-hidden">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle>Auto-Quarantined Client IPs ({quarantinedIps.length})</CardTitle>
              <CardDescription className="mt-1">
                IPs temporarily isolated by SentinelThreatAgent due to flood bursts or cumulative threat scores.
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-xs">
            <thead className="border-y border-neutral-200/80 bg-neutral-50/70 text-[11px] font-semibold text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50 dark:text-neutral-400">
              <tr>
                <th className="px-4 py-3">IP Address</th>
                <th className="px-3 py-3">Reason</th>
                <th className="px-3 py-3">Agent</th>
                <th className="px-3 py-3">Threat Score</th>
                <th className="px-3 py-3">Hits Dropped</th>
                <th className="px-3 py-3">Expires At</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
              {quarantinedIps.map((q) => {
                const ip = q.ip_address ?? q.ipAddress ?? q.ip;
                const busy = busyKey === `unq:${ip}`;
                return (
                  <tr key={ip} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-900/40">
                    <td className="px-4 py-3 font-mono font-semibold text-neutral-950 dark:text-white">
                      {ip}
                    </td>
                    <td className="px-3 py-3 text-neutral-700 dark:text-neutral-300">
                      {q.reason || 'automated_threat_quarantine'}
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant="outline">{q.agent_name ?? q.agentName ?? 'SentinelThreatAgent'}</Badge>
                    </td>
                    <td className="px-3 py-3 tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                      {Number(q.threat_score ?? q.threatScore ?? 0)}
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      {formatCount(q.blocked_hits ?? q.blockedHits ?? 0)}
                    </td>
                    <td className="px-3 py-3 tabular-nums text-neutral-500 dark:text-neutral-400">
                      {formatDateTime(q.expires_at ?? q.expiresAt)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <SafeGuardInlineConfirm
                        label="Unquarantine"
                        confirmLabel="Release IP"
                        loading={busy}
                        onConfirm={() => handleUnquarantine(ip)}
                      />
                    </td>
                  </tr>
                );
              })}

              {!loading && quarantinedIps.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6">
                    <SafeGuardEmptyState
                      icon={Unlock}
                      title="No IPs currently quarantined"
                      description="SentinelThreatAgent has not isolated any abusive client IP addresses right now."
                      compact
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* 4. Copyable Anti-VPN & Force-DNS Firewall Scripts */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[#1ED760]" />
                Router Anti-VPN &amp; Force-DNS Firewall Scripts
              </CardTitle>
              <CardDescription className="mt-1">
                Intercept Port 53 LAN DNS, drop external DoT (853) &amp; rival DoH IPs, and block WireGuard/OpenVPN/IPSec/L2TP bypass ports.
              </CardDescription>
            </div>
            {activeScriptContent && (
              <SafeGuardCopyButton
                value={activeScriptContent}
                label="Copy Script"
                onCopied={() => showToast?.(`${scriptTab.toUpperCase()} script copied to clipboard.`, 'success')}
              />
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <Tabs value={scriptTab} onValueChange={setScriptTab}>
            <TabsList>
              <TabsTrigger value="mikrotik">MikroTik RouterOS</TabsTrigger>
              <TabsTrigger value="openwrt">OpenWrt (fw4 / nftables)</TabsTrigger>
              <TabsTrigger value="iptables">Linux (iptables / ip6tables)</TabsTrigger>
            </TabsList>
          </Tabs>

          {activeScriptContent ? (
            <pre className="max-h-96 overflow-auto rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-950 p-4 font-mono text-[11px] leading-relaxed text-emerald-300">
              {activeScriptContent}
            </pre>
          ) : (
            <SafeGuardEmptyState
              icon={Terminal}
              title={loading ? 'Generating router enforcement scripts…' : 'Firewall script unavailable'}
              description="Refresh SafeGuard firewall telemetry once the backend route is active to inspect generated MikroTik, OpenWrt, and Linux scripts."
              compact
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
