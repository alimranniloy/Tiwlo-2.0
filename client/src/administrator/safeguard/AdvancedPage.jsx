import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Cpu,
  Database,
  Plus,
  RefreshCw,
  Save,
  Server,
  Trash2,
  Zap
} from 'lucide-react';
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
import { SafeGuardSwitch } from './SafeGuardCharts.jsx';
import {
  clearSafeGuardCache,
  executeSafeGuardGraphql,
  fetchSafeGuardAdvanced,
  formatCount,
  formatDateTime,
  saveSafeGuardAdvanced
} from './safeGuardApi.js';

const PRESET_RESOLVERS = [
  { value: '1.1.1.1', label: 'Cloudflare Primary (1.1.1.1)' },
  { value: '1.0.0.1', label: 'Cloudflare Secondary (1.0.0.1)' },
  { value: '9.9.9.9', label: 'Quad9 Security (9.9.9.9)' },
  { value: '8.8.8.8', label: 'Google Public DNS (8.8.8.8)' },
  { value: 'https://dns.google/dns-query', label: 'Google DoH (HTTPS)' },
  { value: 'https://cloudflare-dns.com/dns-query', label: 'Cloudflare DoH (HTTPS)' },
  { value: 'https://dns.quad9.net/dns-query', label: 'Quad9 DoH (HTTPS)' }
];

const TIMEZONE_LIST = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Dubai',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles'
];

export default function AdvancedPage({ showToast }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [testingGraphql, setTestingGraphql] = useState(false);
  const [error, setError] = useState('');

  const [engineStats, setEngineStats] = useState(null);
  const [setupInfo, setSetupInfo] = useState(null);
  const [graphqlDiag, setGraphqlDiag] = useState(null);

  const [form, setForm] = useState({
    enabled: true,
    protectionMode: 'strict',
    resolverPort53Mode: 'open_shielded',
    blockResponseMode: 'zero_ip',
    upstreamResolvers: ['1.1.1.1', '9.9.9.9', '8.8.8.8'],
    cacheTtlSeconds: 300,
    autoSyncHours: 12,
    timezone: 'Asia/Dhaka'
  });
  const [customUpstream, setCustomUpstream] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const loadAdvanced = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchSafeGuardAdvanced();
      const s = res?.settings || {};
      setForm({
        enabled: s.enabled !== false,
        protectionMode: s.protectionMode || 'strict',
        resolverPort53Mode: s.resolverPort53Mode || 'open_shielded',
        blockResponseMode: s.blockResponseMode || 'zero_ip',
        upstreamResolvers:
          Array.isArray(s.upstreamResolvers) && s.upstreamResolvers.length > 0
            ? s.upstreamResolvers
            : ['1.1.1.1', '9.9.9.9', '8.8.8.8'],
        cacheTtlSeconds: Number(s.cacheTtlSeconds ?? 300),
        autoSyncHours: Number(s.autoSyncHours ?? 12),
        timezone: s.timezone || 'Asia/Dhaka'
      });
      setEngineStats(res?.engineStats || null);
      setSetupInfo(res?.setup || null);
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load SafeGuard advanced engine settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchSafeGuardAdvanced()
      .then((res) => {
        if (!active) return;
        const s = res?.settings || {};
        setForm({
          enabled: s.enabled !== false,
          protectionMode: s.protectionMode || 'strict',
          resolverPort53Mode: s.resolverPort53Mode || 'open_shielded',
          blockResponseMode: s.blockResponseMode || 'zero_ip',
          upstreamResolvers:
            Array.isArray(s.upstreamResolvers) && s.upstreamResolvers.length > 0
              ? s.upstreamResolvers
              : ['1.1.1.1', '9.9.9.9', '8.8.8.8'],
          cacheTtlSeconds: Number(s.cacheTtlSeconds ?? 300),
          autoSyncHours: Number(s.autoSyncHours ?? 12),
          timezone: s.timezone || 'Asia/Dhaka'
        });
        setEngineStats(res?.engineStats || null);
        setSetupInfo(res?.setup || null);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Unable to load SafeGuard advanced engine settings.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  const togglePresetResolver = (val) => {
    setForm((prev) => {
      const exists = prev.upstreamResolvers.includes(val);
      if (exists && prev.upstreamResolvers.length === 1) {
        return prev;
      }
      const next = exists
        ? prev.upstreamResolvers.filter((r) => r !== val)
        : [...prev.upstreamResolvers, val].slice(0, 6);
      return { ...prev, upstreamResolvers: next };
    });
  };

  const handleAddCustomUpstream = () => {
    const val = customUpstream.trim();
    if (!val) return;
    if (form.upstreamResolvers.includes(val)) {
      setCustomUpstream('');
      return;
    }
    if (form.upstreamResolvers.length >= 6) {
      setError('Maximum 6 upstream resolvers allowed.');
      return;
    }
    setForm((prev) => ({
      ...prev,
      upstreamResolvers: [...prev.upstreamResolvers, val]
    }));
    setCustomUpstream('');
  };

  const handleRemoveResolver = (val) => {
    setForm((prev) => {
      if (prev.upstreamResolvers.length <= 1) return prev;
      return {
        ...prev,
        upstreamResolvers: prev.upstreamResolvers.filter((r) => r !== val)
      };
    });
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await saveSafeGuardAdvanced({
        enabled: Boolean(form.enabled),
        protectionMode: form.protectionMode,
        resolverPort53Mode: form.resolverPort53Mode,
        blockResponseMode: form.blockResponseMode,
        upstreamResolvers: form.upstreamResolvers,
        cacheTtlSeconds: Number.parseInt(form.cacheTtlSeconds, 10) || 0,
        autoSyncHours: Math.max(1, Number.parseInt(form.autoSyncHours, 10) || 12),
        timezone: form.timezone
      });
      showToast?.('SafeGuard advanced engine settings saved.', 'success');
      await loadAdvanced();
    } catch (err) {
      setError(err?.message || 'Failed to save SafeGuard settings.');
      showToast?.(err?.message || 'Save failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleClearCache = async () => {
    setClearingCache(true);
    setError('');
    try {
      await clearSafeGuardCache();
      showToast?.('SafeGuard LRU DNS answer cache flushed.', 'success');
      await loadAdvanced();
    } catch (err) {
      setError(err?.message || 'Could not clear SafeGuard DNS cache.');
      showToast?.(err?.message || 'Cache clear failed.', 'error');
    } finally {
      setClearingCache(false);
    }
  };

  const handleTestGraphqlBridge = async () => {
    setTestingGraphql(true);
    setGraphqlDiag(null);
    const start = performance.now();
    try {
      const data = await executeSafeGuardGraphql(
        '{ safeGuardSetup { safeHost dohUrl dotHost dotPort port53Mode } }'
      );
      const ms = Math.round(performance.now() - start);
      setGraphqlDiag({
        ok: true,
        latencyMs: ms,
        setup: data?.safeGuardSetup || null
      });
      showToast?.(`GraphQL SafeGuard schema verified (${ms} ms).`, 'success');
    } catch (err) {
      setGraphqlDiag({
        ok: false,
        error: err?.message || 'GraphQL endpoint did not return SafeGuard fields.'
      });
    } finally {
      setTestingGraphql(false);
    }
  };

  const totalRuntimeQueries = Number(engineStats?.totalQueriesRuntime ?? 0);
  const cachedRuntimeHits = Number(engineStats?.cachedHitsRuntime ?? 0);
  const runtimeCacheHitPct = totalRuntimeQueries > 0
    ? ((cachedRuntimeHits / totalRuntimeQueries) * 100).toFixed(1)
    : '0.0';

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle>Advanced Resolver Engine, Cache &amp; Diagnostics</CardTitle>
              <CardDescription className="mt-1">
                Configure upstream resolvers, Port 53 access policy, sinkhole response mode, LRU cache TTL, and inspect live GraphQL / Node.js health.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" disabled={clearingCache} onClick={handleClearCache}>
                <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                {clearingCache ? 'Flushing Cache…' : 'Clear LRU Cache'}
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
        </CardHeader>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </Alert>
      )}

      {/* 1. Settings Form */}
      <form onSubmit={handleSaveSettings} className="space-y-5">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <CardTitle>Resolver Policy &amp; Response Modes</CardTitle>
                <CardDescription className="mt-1">
                  Control master SafeGuard protection, Port 53 recursive access, and blocked answer format.
                </CardDescription>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <SafeGuardSwitch
                  checked={form.enabled}
                  label="Master SafeGuard Shield"
                  onChange={(val) => setForm((p) => ({ ...p, enabled: val }))}
                />
                <span className="font-semibold text-neutral-900 dark:text-neutral-100">
                  {form.enabled ? 'Shield Enabled' : 'Shield Disabled'}
                </span>
              </div>
            </div>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Protection Mode
              <select
                value={form.protectionMode}
                onChange={(e) => setForm((p) => ({ ...p, protectionMode: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                <option value="strict">Strict (Full Ads, Threats, Anti-Bypass &amp; SafeSearch)</option>
                <option value="balanced">Balanced (Core Protection)</option>
                <option value="audit">Audit / Low Intervention</option>
              </select>
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Block Response Mode
              <select
                value={form.blockResponseMode}
                onChange={(e) => setForm((p) => ({ ...p, blockResponseMode: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                <option value="zero_ip">Null IP Sinkhole (0.0.0.0 / ::)</option>
                <option value="nxdomain">NXDOMAIN (Non-Existent Domain)</option>
              </select>
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Port 53 Resolver Access Mode
              <select
                value={form.resolverPort53Mode}
                onChange={(e) => setForm((p) => ({ ...p, resolverPort53Mode: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                <option value="open_shielded">Open Shielded (Rate-Limited + Anti-Amplification)</option>
                <option value="registered_clients_only">Registered Clients Only (Allowlist Mode)</option>
              </select>
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              LRU Cache Max TTL (Seconds, 0–86400)
              <input
                type="number"
                min={0}
                max={86400}
                value={form.cacheTtlSeconds}
                onChange={(e) => setForm((p) => ({ ...p, cacheTtlSeconds: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs tabular-nums text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Feed Auto-Sync Interval (Hours, 1–168)
              <input
                type="number"
                min={1}
                max={168}
                value={form.autoSyncHours}
                onChange={(e) => setForm((p) => ({ ...p, autoSyncHours: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs tabular-nums text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Default Engine Timezone
              <select
                value={form.timezone}
                onChange={(e) => setForm((p) => ({ ...p, timezone: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                {TIMEZONE_LIST.map((tz) => (
                  <option key={tz} value={tz}>
                    {tz}
                  </option>
                ))}
              </select>
            </label>
          </CardContent>
        </Card>

        {/* Upstream DNS Resolvers */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle>Upstream Recursive DNS Resolvers (1–6 Active)</CardTitle>
            <CardDescription className="mt-1">
              Clean queries that pass all 4 Defense Agents forward in order to these UDP IP or HTTPS DoH upstreams.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {PRESET_RESOLVERS.map((preset) => {
                const selected = form.upstreamResolvers.includes(preset.value);
                return (
                  <button
                    key={preset.value}
                    type="button"
                    onClick={() => togglePresetResolver(preset.value)}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-left text-xs transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#1ED760] bg-[#1ED760]/10 text-neutral-950 dark:text-white'
                        : 'border-neutral-200/80 bg-neutral-50/50 text-neutral-600 hover:bg-neutral-100/70 dark:border-neutral-800 dark:bg-neutral-900/40 dark:text-neutral-400'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{preset.label}</p>
                      <p className="font-mono text-[11px] opacity-75 truncate">{preset.value}</p>
                    </div>
                    {selected && <CheckCircle2 className="h-4 w-4 shrink-0 text-[#1ED760]" />}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {form.upstreamResolvers.map((resolver) => (
                <Badge key={resolver} variant="secondary" className="font-mono gap-1.5 py-1 px-2.5">
                  <span>{resolver}</span>
                  {form.upstreamResolvers.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveResolver(resolver)}
                      className="text-neutral-400 hover:text-rose-500 cursor-pointer"
                      aria-label={`Remove ${resolver}`}
                    >
                      ×
                    </button>
                  )}
                </Badge>
              ))}
            </div>

            <div className="flex flex-col sm:flex-row gap-2 max-w-lg">
              <input
                value={customUpstream}
                onChange={(e) => setCustomUpstream(e.target.value)}
                placeholder="Add custom IPv4/IPv6 or https://.../dns-query"
                className="h-9 flex-1 rounded-xl border border-neutral-200/80 bg-white px-3 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
              <Button type="button" variant="outline" onClick={handleAddCustomUpstream}>
                <Plus className="h-3.5 w-3.5" />
                Add Resolver
              </Button>
            </div>

            <div className="flex justify-end pt-2 border-t border-neutral-200/80 dark:border-neutral-800">
              <Button type="submit" disabled={saving}>
                <Save className="h-3.5 w-3.5" />
                {saving ? 'Saving Settings…' : 'Save Advanced Settings'}
              </Button>
            </div>
          </CardContent>
        </Card>
      </form>

      {/* 2. Engine, LRU Cache, GraphQL & Node.js Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2">
              <Database className="h-4 w-4 text-[#1ED760]" />
              Live Engine &amp; LRU Cache Telemetry
            </CardTitle>
            <CardDescription className="mt-1">
              In-process runtime telemetry reported by SafeGuardEngine &amp; @ghostery/adblocker.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">Engine Status</span>
              <Badge variant={engineStats?.started ? 'brand' : 'secondary'} className="mt-1">
                {engineStats?.started ? 'Running' : 'Idle'}
              </Badge>
            </div>
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">LRU Cache Entries</span>
              <span className="mt-1 block text-base font-bold tabular-nums text-neutral-950 dark:text-white">
                {formatCount(engineStats?.cacheSize ?? 0)}
              </span>
            </div>
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">Runtime Cache Hit</span>
              <span className="mt-1 block text-base font-bold tabular-nums text-neutral-950 dark:text-white">
                {runtimeCacheHitPct}%
              </span>
            </div>
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">Compiled Blocklist Rules</span>
              <span className="mt-1 block text-base font-bold tabular-nums text-neutral-950 dark:text-white">
                {formatCount(engineStats?.activeBlocklistRuleCount ?? 0)}
              </span>
            </div>
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">Loaded Feeds</span>
              <span className="mt-1 block text-base font-bold tabular-nums text-neutral-950 dark:text-white">
                {formatCount(engineStats?.loadedPackages ?? 0)} / {formatCount(engineStats?.totalPackages ?? 0)}
              </span>
            </div>
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">Blocklist Memory</span>
              <span className="mt-1 block text-base font-bold tabular-nums text-neutral-950 dark:text-white">
                {Number(engineStats?.memoryMb ?? 0).toFixed(1)} MB
              </span>
            </div>
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3 col-span-2 sm:col-span-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">
                  @ghostery/adblocker Network Engine
                </span>
                <span className="text-xs font-medium text-neutral-800 dark:text-neutral-200">
                  Last compiled: {formatDateTime(engineStats?.lastLoadedAt)}
                </span>
              </div>
              <Badge variant={engineStats?.ghosteryReady ? 'brand' : 'warning'}>
                {engineStats?.ghosteryReady ? 'Ghostery Ready' : 'Initializing'}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Server className="h-4 w-4 text-[#1ED760]" />
                  GraphQL &amp; Endpoint Health Diagnostics
                </CardTitle>
                <CardDescription className="mt-1">
                  Verify typed <code className="font-mono">/graphql</code> SafeGuard resolvers &amp; <code className="font-mono">/api/graphql</code> bridge.
                </CardDescription>
              </div>
              <Button size="sm" variant="outline" disabled={testingGraphql} onClick={handleTestGraphqlBridge}>
                <Zap className="h-3.5 w-3.5 text-[#1ED760]" />
                {testingGraphql ? 'Testing…' : 'Test GraphQL'}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">SafeGuard DoT Host</span>
                <code className="font-mono font-semibold text-neutral-900 dark:text-white break-all">
                  {setupInfo?.dotHost || 'safe.tiwlo.com'}:{setupInfo?.dotPort || 853}
                </code>
              </div>
              <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 p-3">
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400 block">Runtime Counters</span>
                <span className="tabular-nums font-semibold text-neutral-900 dark:text-white">
                  {formatCount(totalRuntimeQueries)} reqs · {formatCount(engineStats?.upstreamFailuresRuntime ?? 0)} err
                </span>
              </div>
            </div>

            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold flex items-center gap-1.5 text-neutral-800 dark:text-neutral-200">
                  <Cpu className="h-3.5 w-3.5 text-[#1ED760]" />
                  Core Node.js SafeGuard Modules
                </span>
                <Badge variant="brand">4 Active</Badge>
              </div>
              <p className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                @ghostery/adblocker · tldts · dns-packet · lru-cache · dns2 · qrcode
              </p>
            </div>

            {graphqlDiag && (
              <Alert variant={graphqlDiag.ok ? 'success' : 'destructive'}>
                <Activity className="h-4 w-4 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  {graphqlDiag.ok ? (
                    <>
                      <p className="font-semibold">
                        /graphql SafeGuard query succeeded in {graphqlDiag.latencyMs} ms
                      </p>
                      <p className="font-mono text-[11px] mt-0.5 break-all">
                        DoH: {graphqlDiag.setup?.dohUrl || '—'} · Port 53: {graphqlDiag.setup?.port53Mode || '—'}
                      </p>
                    </>
                  ) : (
                    <p>{graphqlDiag.error}</p>
                  )}
                </div>
              </Alert>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
