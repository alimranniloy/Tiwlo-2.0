import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Ban,
  CalendarClock,
  CheckCircle2,
  FileSearch,
  Globe,
  Laptop,
  Lock,
  Package,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Zap
} from 'lucide-react';
import AnalyticsDonutChart from '../AnalyticsDonutChart.jsx';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '../../components/ui/shadcnPrimitives.jsx';
import {
  SafeGuardHorizontalBarList,
  SafeGuardTrafficChart
} from './SafeGuardCharts.jsx';
import {
  DEFENSE_AGENTS_META,
  fetchSafeGuardOverview,
  formatCount,
  formatPercent,
  getConnectionDefaults
} from './safeGuardApi.js';

const CATEGORY_COLORS = {
  ads_trackers: '#1ED760',
  ads: '#1ED760',
  app_ad_sdks: '#10B981',
  social_meta_ads: '#06B6D4',
  malware_threats: '#F43F5E',
  malware: '#F43F5E',
  dga: '#E11D48',
  tunneling: '#FB7185',
  vpn_bypass: '#F59E0B',
  doh_bypass: '#D97706',
  adult_nsfw: '#EC4899',
  gambling: '#8B5CF6',
  schedule: '#38BDF8',
  custom: '#64748B'
};

const PROTOCOL_COLORS = {
  DoH: '#1ED760',
  DoT: '#0EA5E9',
  UDP: '#8B5CF6',
  TCP: '#F59E0B'
};

const QUICK_NAV_CARDS = [
  {
    view: 'safeguard/packages',
    title: 'Packages & Filter Feeds',
    desc: 'HaGeZi PRO++, AdGuard DNS, OISD, StevenBlack, Threat Intel, @ghostery/adblocker',
    icon: Package
  },
  {
    view: 'safeguard/websites',
    title: 'Website Rules & Categories',
    desc: '1-click content switches, bulk allow/block/rewrite domain rules & SafeSearch',
    icon: Globe
  },
  {
    view: 'safeguard/schedules',
    title: 'Schedules & Lockdown',
    desc: 'Emergency Internet kill-switch & Asia/Dhaka bedtime/study schedules',
    icon: CalendarClock
  },
  {
    view: 'safeguard/firewall',
    title: 'Firewall & 4 Defense Agents',
    desc: 'Live domain evaluator, quarantined IPs & MikroTik/OpenWrt/Linux scripts',
    icon: ShieldAlert
  },
  {
    view: 'safeguard/clients',
    title: 'Device Setup & Clients',
    desc: 'DoH/DoT QR code, .mobileconfig profile & per-device private endpoints',
    icon: Laptop
  },
  {
    view: 'safeguard/logs',
    title: 'Query & Threat Forensics',
    desc: 'Search live DNS logs, filter by decision/agent & 1-click allow/block',
    icon: FileSearch
  },
  {
    view: 'safeguard/advanced',
    title: 'Advanced Engine & Cache',
    desc: 'Upstream resolvers, 0.0.0.0/NXDOMAIN mode, Port 53 access & LRU cache',
    icon: Sliders
  }
];

function readAgentIcon(agentId) {
  if (agentId === 'SentinelThreatAgent') return ShieldAlert;
  if (agentId === 'AdShieldAgent') return Ban;
  if (agentId === 'ZeroBypassVpnAgent') return Lock;
  return ShieldCheck;
}

export default function OverviewPage({ onNavigate, onLockdownStatusChange }) {
  const [range, setRange] = useState('24h');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(false);

  const [reloadTick, setReloadTick] = useState(0);

  const loadOverview = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchSafeGuardOverview(range);
      setData(res);
      setError('');
      const lockdown = Boolean(
        res?.settings?.emergencyKillSwitch ??
          res?.emergencyKillSwitch ??
          res?.lockdownActive ??
          res?.summary?.emergencyKillSwitch
      );
      onLockdownStatusChange?.(lockdown);
    } catch (err) {
      setError(err?.message || 'Unable to load SafeGuard live telemetry.');
    } finally {
      setLoading(false);
    }
  }, [range, onLockdownStatusChange]);

  useEffect(() => {
    let active = true;
    const fetchInitial = async () => {
      try {
        const res = await fetchSafeGuardOverview(range);
        if (!active) return;
        setData(res);
        setError('');
        const lockdown = Boolean(
          res?.settings?.emergencyKillSwitch ??
            res?.emergencyKillSwitch ??
            res?.lockdownActive ??
            res?.summary?.emergencyKillSwitch
        );
        onLockdownStatusChange?.(lockdown);
      } catch (err) {
        if (!active) return;
        setError(err?.message || 'Unable to load SafeGuard live telemetry.');
      } finally {
        if (active) setLoading(false);
      }
    };
    fetchInitial();
    return () => {
      active = false;
    };
  }, [range, reloadTick, onLockdownStatusChange]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const id = window.setInterval(() => {
      loadOverview({ silent: true });
    }, 15000);
    return () => window.clearInterval(id);
  }, [autoRefresh, loadOverview]);

  const summary = data?.kpis || data?.summary || data?.metrics || data?.stats || data || {};
  const engineStats = data?.engineStats || {};
  const settings = useMemo(() => data?.settings || {}, [data]);
  const conn = useMemo(() => getConnectionDefaults(data?.endpoints || data?.connection || data?.setup), [data]);

  const totalQueries = Number(summary.totalQueries ?? summary.queriesTotal ?? summary.total ?? 0) || 0;
  const blockedQueries = Number(summary.blockedQueries ?? summary.blockedTotal ?? summary.blocked ?? 0) || 0;
  const allowedQueries = Number(
    summary.allowedQueries ?? Math.max(0, totalQueries - blockedQueries)
  ) || 0;
  const threatsBlocked = Number(
    summary.threatBlocked ?? summary.threatsBlocked ?? summary.malwareBlocked ?? 0
  ) || 0;
  const adsBlocked = Number(summary.adBlocked ?? summary.adsBlocked ?? 0) || 0;
  const vpnBlocked = Number(summary.vpnBlocked ?? summary.antiBypassBlocked ?? 0) || 0;
  const cachedHits = Number(summary.cachedHits ?? 0) || 0;
  const activeClients = Number(
    summary.activeClients ?? engineStats.activeClientsCount ?? summary.clientsCount ?? 0
  ) || 0;
  const activeRules = Number(
    summary.activeRuleCount ?? summary.activeRulesCount ?? engineStats.activeRulesCount ?? summary.rulesCount ?? 0
  ) || 0;
  const activeSchedules = Number(
    summary.activeSchedules ?? summary.activeSchedulesCount ?? engineStats.activeSchedulesCount ?? summary.schedulesCount ?? 0
  ) || 0;
  const cacheHitRate = totalQueries > 0
    ? (cachedHits / totalQueries) * 100
    : Number(summary.cacheHitRate ?? summary.cacheHitPct ?? 0) || 0;
  const avgLatencyMs = Number(summary.avgLatencyMs ?? summary.latencyMs ?? 0) || 0;
  const lockdownActive = Boolean(
    settings.emergencyKillSwitch ?? summary.emergencyKillSwitch ?? data?.lockdownActive
  );

  const timeline = useMemo(() => {
    const raw = data?.hourlySeries || data?.timeline || data?.chartSeries || data?.series || data?.hourlyStats;
    return Array.isArray(raw) ? raw : [];
  }, [data]);

  const categorySegments = useMemo(() => {
    const raw = data?.categoryBreakdown || data?.threatBreakdown || [];
    if (Array.isArray(raw)) {
      return raw.map((item, idx) => {
        const key = item.key || item.category || `cat-${idx}`;
        return {
          key,
          label: item.label || String(key).replace(/_/g, ' '),
          value: Number(item.value ?? item.count ?? item.blocked ?? 0) || 0,
          color: item.color || CATEGORY_COLORS[key]
        };
      });
    }
    if (raw && typeof raw === 'object') {
      return Object.entries(raw).map(([key, value]) => ({
        key,
        label: key.replace(/_/g, ' '),
        value: Number(value) || 0,
        color: CATEGORY_COLORS[key]
      }));
    }
    return [];
  }, [data]);

  const protocolSegments = useMemo(() => {
    const raw = data?.protocolBreakdown || data?.protocols || [];
    if (Array.isArray(raw)) {
      return raw.map((item, idx) => {
        const proto = item.protocol || item.label || item.key || `proto-${idx}`;
        return {
          key: proto,
          label: item.label || proto,
          value: Number(item.value ?? item.count ?? item.total ?? 0) || 0,
          color: item.color || PROTOCOL_COLORS[proto]
        };
      });
    }
    if (raw && typeof raw === 'object') {
      return Object.entries(raw).map(([key, value]) => ({
        key,
        label: key,
        value: Number(value) || 0,
        color: PROTOCOL_COLORS[key]
      }));
    }
    return [];
  }, [data]);

  const agentCards = useMemo(() => {
    const backendAgents = Array.isArray(data?.agents) ? data.agents : [];
    const breakdown = Array.isArray(data?.agentBreakdown) ? data.agentBreakdown : [];
    return DEFENSE_AGENTS_META.map((meta) => {
      const found = backendAgents.find(
        (a) =>
          a.id === meta.id ||
          a.name === meta.id ||
          meta.aliases.includes(a.id) ||
          meta.aliases.includes(a.name)
      );
      const breakdownRow = breakdown.find(
        (b) => b.key === meta.id || meta.aliases.includes(b.key)
      );
      const anySettingEnabled = meta.settingKeys.some((key) => settings[key] !== false);
      const enabled = found?.enabled !== undefined ? Boolean(found.enabled) : anySettingEnabled;
      const blockedCount = Number(
        found?.blockedCount ?? found?.blocked ?? found?.hits ?? breakdownRow?.count ?? 0
      ) || 0;
      return {
        ...meta,
        title: found?.title || meta.name,
        description: found?.role || found?.description || meta.description,
        enabled,
        blockedCount,
        statusLabel: found?.status || (enabled ? 'Active' : 'Paused')
      };
    });
  }, [data, settings]);

  const topBlockedDomains = Array.isArray(data?.topBlockedDomains) ? data.topBlockedDomains : [];
  const topClients = Array.isArray(data?.topClients) ? data.topClients : [];

  return (
    <div className="space-y-5">
      {/* Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
          <Badge variant={settings.enabled === false ? 'warning' : 'brand'}>
            <ShieldCheck className="h-3.5 w-3.5" />
            {settings.enabled === false ? 'Shield Paused' : `Protection: ${settings.protectionMode || 'strict'}`}
          </Badge>
          <Badge variant="outline" className="font-mono">
            {conn.dotHost} · {conn.ipv4}
          </Badge>
          {avgLatencyMs > 0 && (
            <Badge variant="secondary" className="tabular-nums">
              <Zap className="h-3 w-3 text-[#1ED760]" />
              {avgLatencyMs.toFixed(1)} ms avg DNS
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={autoRefresh ? 'default' : 'outline'}
            onClick={() => setAutoRefresh((v) => !v)}
          >
            <Activity className="h-3.5 w-3.5" />
            {autoRefresh ? 'Live 15s On' : 'Auto-Refresh Off'}
          </Button>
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
      </div>

      {lockdownActive && (
        <Alert variant="destructive" className="items-center justify-between">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold">Emergency Internet Lockdown is ACTIVE</p>
              <p className="text-[11px] opacity-90 mt-0.5">
                GuardianScheduleAgent is blocking all non-control-plane DNS queries across protected devices.
              </p>
            </div>
          </div>
          <Button size="sm" variant="destructive" onClick={() => onNavigate?.('safeguard/schedules')}>
            Manage Lockdown
          </Button>
        </Alert>
      )}

      {error && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </Alert>
      )}

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Total DNS Queries ({range})</CardDescription>
              <div className="h-8 w-8 rounded-lg bg-[#1ED760]/15 text-emerald-700 dark:text-[#1ED760] flex items-center justify-center">
                <Activity className="h-4 w-4" />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tracking-tight tabular-nums text-neutral-950 dark:text-white">
              {formatCount(totalQueries)}
            </p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 tabular-nums">
              {formatCount(allowedQueries)} allowed · {cacheHitRate.toFixed(1)}% LRU cache hit
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Blocked Requests</CardDescription>
              <div className="h-8 w-8 rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center">
                <Ban className="h-4 w-4" />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex items-baseline gap-2">
              <p className="text-2xl font-bold tracking-tight tabular-nums text-neutral-950 dark:text-white">
                {formatCount(blockedQueries)}
              </p>
              <Badge variant={blockedQueries > 0 ? 'destructive' : 'secondary'} className="tabular-nums">
                {formatPercent(blockedQueries, totalQueries)}
              </Badge>
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 tabular-nums">
              Ads &amp; SDKs: {formatCount(adsBlocked)} · Anti-VPN: {formatCount(vpnBlocked)}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Threats &amp; Malware Blocked</CardDescription>
              <div className="h-8 w-8 rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400 flex items-center justify-center">
                <ShieldAlert className="h-4 w-4" />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tracking-tight tabular-nums text-neutral-950 dark:text-white">
              {formatCount(threatsBlocked)}
            </p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1">
              DGA entropy, tunneling, phishing &amp; C2 IOCs
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardDescription>Protected Clients &amp; Policy</CardDescription>
              <div className="h-8 w-8 rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400 flex items-center justify-center">
                <Laptop className="h-4 w-4" />
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold tracking-tight tabular-nums text-neutral-950 dark:text-white">
              {formatCount(activeClients)}
            </p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 tabular-nums">
              {formatCount(activeRules)} custom rules · {formatCount(activeSchedules)} active schedules
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Interactive Timeline + Two Donuts */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-6">
          <SafeGuardTrafficChart
            series={timeline}
            range={range}
            onRangeChange={setRange}
            loading={loading}
          />
        </div>
        <div className="lg:col-span-3">
          <AnalyticsDonutChart
            title="Threat & Category Mix"
            subtitle="Intercepted domains by filter layer"
            segments={categorySegments}
            centerLabel="Blocked"
            emptyLabel="No blocked categories recorded yet"
            headerRight={
              <Button size="sm" variant="ghost" onClick={() => onNavigate?.('safeguard/websites')}>
                Rules
              </Button>
            }
          />
        </div>
        <div className="lg:col-span-3">
          <AnalyticsDonutChart
            title="DNS Transport Protocols"
            subtitle="DoH, DoT (:853), UDP & TCP"
            segments={protocolSegments}
            centerLabel="Queries"
            emptyLabel="No DNS queries recorded yet"
            headerRight={
              <Button size="sm" variant="ghost" onClick={() => onNavigate?.('safeguard/clients')}>
                Setup
              </Button>
            }
          />
        </div>
      </div>

      {/* 4 Defense Agents Live Status Cards */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-950 dark:text-white">
              4 Autonomous SafeGuard Defense Agents
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Real-time resolver protection layers evaluated in strict priority order.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => onNavigate?.('safeguard/firewall')}>
            Open Firewall &amp; Agents
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {agentCards.map((agent) => {
            const Icon = readAgentIcon(agent.id);
            return (
              <Card
                key={agent.id}
                onClick={() => onNavigate?.('safeguard/firewall')}
                className="cursor-pointer transition-colors hover:border-[#1ED760]"
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-100 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200">
                        <Icon className="h-4 w-4" />
                      </span>
                      <CardTitle className="truncate">{agent.shortName}</CardTitle>
                    </div>
                    <Badge variant={agent.enabled ? 'brand' : 'secondary'}>
                      {agent.enabled ? (
                        <CheckCircle2 className="h-3 w-3" />
                      ) : (
                        <Shield className="h-3 w-3" />
                      )}
                      {agent.enabled ? 'Active' : 'Paused'}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2.5">
                  <p className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                    {agent.title}
                  </p>
                  <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400 line-clamp-3">
                    {agent.description}
                  </p>
                  <div className="flex items-center justify-between pt-2 border-t border-neutral-200/70 dark:border-neutral-800 text-xs">
                    <span className="text-neutral-500 dark:text-neutral-400">Intercepted</span>
                    <span className="font-bold tabular-nums text-neutral-950 dark:text-white">
                      {formatCount(agent.blockedCount)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </div>

      {/* Top Blocked Domains & Top Clients */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SafeGuardHorizontalBarList
          title="Top Blocked Domains"
          subtitle="Most frequently intercepted hostnames"
          items={topBlockedDomains}
          accent="rose"
          emptyTitle="No blocked domains recorded yet"
          emptyDescription="No DNS queries recorded yet — connect a device to safe.tiwlo.com to see live traffic."
          onItemClick={() => onNavigate?.('safeguard/logs')}
          headerRight={
            <Button size="sm" variant="ghost" onClick={() => onNavigate?.('safeguard/logs')}>
              Query Logs →
            </Button>
          }
        />
        <SafeGuardHorizontalBarList
          title="Top Protected Clients"
          subtitle="Most active routers and devices querying SafeGuard"
          items={topClients}
          accent="emerald"
          emptyTitle="No client DNS traffic yet"
          emptyDescription="Register a router or configure Private DNS on Android/iOS to monitor client telemetry."
          onItemClick={() => onNavigate?.('safeguard/clients')}
          headerRight={
            <Button size="sm" variant="ghost" onClick={() => onNavigate?.('safeguard/clients')}>
              Clients →
            </Button>
          }
        />
      </div>

      {/* Quick Navigation Strip to Dedicated Pages */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>SafeGuard Control Modules</CardTitle>
          <CardDescription>
            Dedicated configuration and forensics views — every action opens in its own full page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {QUICK_NAV_CARDS.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.view}
                  type="button"
                  onClick={() => onNavigate?.(card.view)}
                  className="text-left rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/40 p-3.5 hover:border-[#1ED760] hover:bg-white dark:hover:bg-neutral-900 transition-colors cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white dark:bg-neutral-950 border border-neutral-200/80 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 group-hover:text-[#1ED760]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-neutral-400 group-hover:text-[#1ED760] transition-colors" />
                  </div>
                  <p className="mt-2.5 text-xs font-semibold text-neutral-950 dark:text-white">
                    {card.title}
                  </p>
                  <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400 line-clamp-2">
                    {card.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
