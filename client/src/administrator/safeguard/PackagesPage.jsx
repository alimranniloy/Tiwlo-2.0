import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  ExternalLink,
  Package,
  RefreshCw,
  Search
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
import {
  SafeGuardEmptyState,
  SafeGuardSwitch
} from './SafeGuardCharts.jsx';
import {
  fetchSafeGuardAdvanced,
  fetchSafeGuardPackages,
  formatCount,
  formatDateTime,
  formatRelativeTime,
  syncAllSafeGuardPackages,
  syncSafeGuardPackage,
  toggleSafeGuardPackage
} from './safeGuardApi.js';

const CATEGORY_TABS = [
  { id: 'all', label: 'All Feeds' },
  { id: 'ads_trackers', label: 'Ads & Trackers' },
  { id: 'malware_threats', label: 'Threat Intel' },
  { id: 'vpn_bypass', label: 'Anti-VPN / DoH' },
  { id: 'adult_nsfw', label: 'Adult & NSFW' },
  { id: 'gambling', label: 'Gambling' },
  { id: 'social', label: 'Social Apps' }
];

export default function PackagesPage({ showToast }) {
  const [packages, setPackages] = useState([]);
  const [nodePackages, setNodePackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncingAll, setSyncingAll] = useState(false);
  const [busyIds, setBusyIds] = useState({});
  const [expandedId, setExpandedId] = useState(null);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');

  const [reloadTick, setReloadTick] = useState(0);

  const loadPackagesSnapshot = useCallback(async () => {
    const [res, advRes] = await Promise.all([
      fetchSafeGuardPackages(),
      fetchSafeGuardAdvanced().catch(() => null)
    ]);
    const feeds = Array.isArray(res?.packages)
      ? res.packages
      : Array.isArray(res?.feeds)
        ? res.feeds
        : Array.isArray(res?.blocklists)
          ? res.blocklists
          : [];
    const explicitRuntimePkgs = Array.isArray(res?.nodePackages)
      ? res.nodePackages
      : Array.isArray(res?.installedPackages)
        ? res.installedPackages
        : Array.isArray(res?.runtimePackages)
          ? res.runtimePackages
          : null;
    const eng = res?.engineStats || advRes?.engineStats || null;
    const derivedRuntimePkgs = explicitRuntimePkgs || (eng ? [
      {
        name: '@ghostery/adblocker',
        installed: Boolean(eng.ghosteryReady),
        version: eng.ghosteryReady ? 'ready' : 'pending',
        description: `${formatCount(eng.activeBlocklistRuleCount)} compiled rules · ${Number(eng.memoryMb || 0).toFixed(1)} MB`
      },
      {
        name: 'tldts',
        installed: true,
        version: 'active',
        description: 'Public Suffix & domain hierarchy parser'
      },
      {
        name: 'dns-packet',
        installed: true,
        version: 'active',
        description: 'RFC 1035 / 8484 wire-format DNS codec'
      },
      {
        name: 'lru-cache',
        installed: true,
        version: `${formatCount(eng.cacheSize)} cached`,
        description: 'TTL-aware zero-GC answer cache'
      }
    ] : []);
    return { feeds, derivedRuntimePkgs };
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const { feeds, derivedRuntimePkgs } = await loadPackagesSnapshot();
      setPackages(feeds);
      setNodePackages(derivedRuntimePkgs);
      setError('');
    } catch (err) {
      setError(err?.message || 'Could not load SafeGuard filter packages.');
    } finally {
      setLoading(false);
    }
  }, [loadPackagesSnapshot]);

  useEffect(() => {
    let active = true;
    loadPackagesSnapshot()
      .then(({ feeds, derivedRuntimePkgs }) => {
        if (!active) return;
        setPackages(feeds);
        setNodePackages(derivedRuntimePkgs);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Could not load SafeGuard filter packages.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadPackagesSnapshot, reloadTick]);

  const setItemBusy = (id, busy) => {
    setBusyIds((prev) => ({ ...prev, [id]: busy }));
  };

  const handleToggle = async (pkg, nextEnabled) => {
    setItemBusy(pkg.id, true);
    setError('');
    try {
      await toggleSafeGuardPackage(pkg.id, nextEnabled);
      showToast?.(`${pkg.name} ${nextEnabled ? 'enabled' : 'disabled'}.`, 'success');
      await loadData();
    } catch (err) {
      setError(err?.message || `Could not update ${pkg.name}.`);
      showToast?.(err?.message || 'Package update failed.', 'error');
    } finally {
      setItemBusy(pkg.id, false);
    }
  };

  const handleSyncOne = async (pkg) => {
    setItemBusy(pkg.id, true);
    setError('');
    try {
      const res = await syncSafeGuardPackage(pkg.id);
      const syncedCount = res?.ruleCount ?? res?.rule_count ?? res?.package?.ruleCount;
      showToast?.(
        syncedCount != null
          ? `${pkg.name} synced (${formatCount(syncedCount)} rules).`
          : `${pkg.name} synced.`,
        'success'
      );
      await loadData();
    } catch (err) {
      setError(err?.message || `Failed to sync ${pkg.name}.`);
      showToast?.(err?.message || 'Feed sync failed.', 'error');
    } finally {
      setItemBusy(pkg.id, false);
    }
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    setError('');
    try {
      await syncAllSafeGuardPackages();
      showToast?.('All enabled SafeGuard feeds synced.', 'success');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Failed to sync all SafeGuard feeds.');
      showToast?.(err?.message || 'Bulk feed sync failed.', 'error');
    } finally {
      setSyncingAll(false);
    }
  };

  const filteredFeeds = useMemo(() => {
    const q = search.trim().toLowerCase();
    return packages.filter((pkg) => {
      if (categoryFilter !== 'all' && String(pkg.category || '').toLowerCase() !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return [pkg.id, pkg.name, pkg.description, pkg.category, pkg.sourceUrl, pkg.source_url]
        .some((v) => String(v || '').toLowerCase().includes(q));
    });
  }, [packages, categoryFilter, search]);

  const totalEnabledRules = useMemo(
    () =>
      packages
        .filter((p) => p.enabled !== false)
        .reduce((sum, p) => sum + (Number(p.ruleCount ?? p.rule_count ?? p.domainsCount ?? 0) || 0), 0),
    [packages]
  );

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle>DNS Filter Packages &amp; Community Threat Feeds</CardTitle>
              <CardDescription className="mt-1">
                Manage auto-installed Node.js DNS filtering engines and real-time HaGeZi, AdGuard, OISD, and StevenBlack blocklists.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="brand" className="tabular-nums">
                {formatCount(totalEnabledRules)} Active Rules
              </Badge>
              <Button
                size="sm"
                variant="outline"
                disabled={loading || syncingAll}
                onClick={() => {
                  setLoading(true);
                  setReloadTick((t) => t + 1);
                }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
                Refresh
              </Button>
              <Button
                size="sm"
                variant="default"
                disabled={syncingAll || loading}
                onClick={handleSyncAll}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
                {syncingAll ? 'Syncing All…' : 'Sync All Feeds'}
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

      {/* Node.js Core DNS & Filter Runtime Packages */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-[#1ED760]" />
                Node.js Filtering &amp; Packet Runtime Packages
              </CardTitle>
              <CardDescription className="mt-1">
                Verified server dependencies powering wireformat DoH/DoT parsing, @ghostery/adblocker matching, and LRU caching.
              </CardDescription>
            </div>
            <Badge variant="secondary" className="tabular-nums">
              {nodePackages.length} Runtime Modules
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          {nodePackages.length === 0 ? (
            <SafeGuardEmptyState
              icon={Cpu}
              title={loading ? 'Inspecting installed Node.js packages…' : 'No runtime package inventory reported'}
              description="Backend SafeGuard diagnostics will display resolved versions for @ghostery/adblocker, tldts, dns-packet, and lru-cache once reported."
              compact
            />
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {nodePackages.map((pkg, idx) => {
                const installed = pkg.installed !== false && pkg.available !== false;
                return (
                  <div
                    key={pkg.name || idx}
                    className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-neutral-950 dark:text-white truncate">
                        {pkg.name}
                      </span>
                      <Badge variant={installed ? 'brand' : 'destructive'}>
                        {installed ? (
                          <>
                            <CheckCircle2 className="h-3 w-3" />
                            v{pkg.version || 'active'}
                          </>
                        ) : (
                          'Missing'
                        )}
                      </Badge>
                    </div>
                    {pkg.description && (
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        {pkg.description}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Filter & Search Bar */}
      <Card>
        <CardContent className="pt-4 sm:pt-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {CATEGORY_TABS.map((tab) => {
                const active = categoryFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategoryFilter(tab.id)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#1ED760] text-black font-semibold'
                        : 'bg-neutral-100 text-neutral-600 hover:text-neutral-950 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:text-white'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            <div className="relative w-full lg:w-72">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search HaGeZi, AdGuard, OISD..."
                className="h-9 w-full rounded-xl border border-neutral-200/80 bg-white pl-8 pr-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </div>
          </div>

          {filteredFeeds.length === 0 ? (
            <SafeGuardEmptyState
              icon={Package}
              title={loading ? 'Loading SafeGuard blocklist feeds…' : 'No matching filter feeds found'}
              description="Try clearing your search or category filter, or refresh from the SafeGuard engine."
            />
          ) : (
            <div className="space-y-3">
              {filteredFeeds.map((pkg) => {
                const enabled = pkg.enabled !== false;
                const ruleCount = Number(pkg.ruleCount ?? pkg.rule_count ?? pkg.domainsCount ?? 0) || 0;
                const lastSynced = pkg.lastSyncedAt ?? pkg.last_synced_at;
                const lastError = pkg.lastError ?? pkg.last_error;
                const sourceUrl = pkg.sourceUrl ?? pkg.source_url ?? '';
                const sourceFormat = pkg.sourceFormat ?? pkg.source_format ?? 'domains';
                const busy = Boolean(busyIds[pkg.id]) || syncingAll;
                const expanded = expandedId === pkg.id;

                return (
                  <div
                    key={pkg.id}
                    className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4 transition-colors"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-neutral-950 dark:text-white">
                            {pkg.name}
                          </span>
                          <Badge variant={enabled ? 'brand' : 'secondary'}>
                            {enabled ? 'Enabled' : 'Disabled'}
                          </Badge>
                          <Badge variant="outline" className="uppercase text-[10px]">
                            {String(pkg.category || 'general').replace(/_/g, ' ')}
                          </Badge>
                          <Badge variant="secondary" className="font-mono text-[10px]">
                            {sourceFormat}
                          </Badge>
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">
                          {pkg.description}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 shrink-0">
                        <div className="text-right tabular-nums">
                          <p className="text-xs font-bold text-neutral-950 dark:text-white">
                            {formatCount(ruleCount)} rules
                          </p>
                          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                            Synced: {lastSynced ? formatRelativeTime(lastSynced) : 'Pending'}
                          </p>
                        </div>

                        <SafeGuardSwitch
                          checked={enabled}
                          disabled={busy}
                          label={`Toggle ${pkg.name}`}
                          onChange={(val) => handleToggle(pkg, val)}
                        />

                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => handleSyncOne(pkg)}
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                          Sync Now
                        </Button>

                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setExpandedId(expanded ? null : pkg.id)}
                        >
                          {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          Details
                        </Button>
                      </div>
                    </div>

                    {lastError && (
                      <Alert variant="destructive" className="mt-3">
                        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <span className="font-semibold">Last feed sync error: </span>
                          <span className="break-all">{lastError}</span>
                        </div>
                      </Alert>
                    )}

                    {expanded && (
                      <div className="mt-3 pt-3 border-t border-neutral-200/80 dark:border-neutral-800 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div>
                          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 block">
                            Package ID
                          </span>
                          <code className="font-mono text-neutral-900 dark:text-neutral-100">{pkg.id}</code>
                        </div>
                        <div>
                          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 block">
                            Last Sync Timestamp
                          </span>
                          <span className="tabular-nums text-neutral-800 dark:text-neutral-200">
                            {formatDateTime(lastSynced)}
                          </span>
                        </div>
                        <div>
                          <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400 block">
                            Feed Source
                          </span>
                          {sourceUrl ? (
                            <a
                              href={sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-700 dark:text-[#1ED760] hover:underline break-all"
                            >
                              {sourceUrl}
                              <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="text-neutral-600 dark:text-neutral-300">
                              Built-in local engine (@ghostery/adblocker + curated lists)
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
