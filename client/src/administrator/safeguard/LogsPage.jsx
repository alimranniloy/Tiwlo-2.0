import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Ban,
  CheckCircle2,
  FileSearch,
  RefreshCw,
  Search
} from 'lucide-react';
import PaginationBar from '../../components/PaginationBar.jsx';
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
  SafeGuardInlineConfirm
} from './SafeGuardCharts.jsx';
import {
  clearSafeGuardLogs,
  createSafeGuardRule,
  fetchSafeGuardLogs,
  formatCount,
  formatDateTime
} from './safeGuardApi.js';

function getDecisionBadge(decision) {
  const d = String(decision || 'allowed').toLowerCase();
  if (d === 'blocked' || d === 'quarantined') {
    return { label: d === 'quarantined' ? 'Quarantined' : 'Blocked', variant: 'destructive' };
  }
  if (d === 'rewritten') {
    return { label: 'Rewritten', variant: 'info' };
  }
  if (d === 'cached') {
    return { label: 'Cached', variant: 'secondary' };
  }
  return { label: 'Allowed', variant: 'brand' };
}

export default function LogsPage({ showToast }) {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [search, setSearch] = useState('');
  const [decisionFilter, setDecisionFilter] = useState('all');
  const [protocolFilter, setProtocolFilter] = useState('all');
  const [agentFilter, setAgentFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [busyRowId, setBusyRowId] = useState('');
  const [error, setError] = useState('');
  const [reloadTick, setReloadTick] = useState(0);

  const loadLogs = useCallback(async ({ silent = false } = {}) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetchSafeGuardLogs({
        page,
        limit: pageSize,
        search,
        decision: decisionFilter,
        protocol: protocolFilter,
        agent: agentFilter
      });
      const list = Array.isArray(res?.items)
        ? res.items
        : Array.isArray(res?.logs)
          ? res.logs
          : [];
      setLogs(list);
      setTotal(Number(res?.total ?? list.length) || 0);
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load SafeGuard query logs.');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search, decisionFilter, protocolFilter, agentFilter]);

  useEffect(() => {
    let active = true;
    fetchSafeGuardLogs({
      page,
      limit: pageSize,
      search,
      decision: decisionFilter,
      protocol: protocolFilter,
      agent: agentFilter
    })
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res?.items)
          ? res.items
          : Array.isArray(res?.logs)
            ? res.logs
            : [];
        setLogs(list);
        setTotal(Number(res?.total ?? list.length) || 0);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Unable to load SafeGuard query logs.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, pageSize, search, decisionFilter, protocolFilter, agentFilter, reloadTick]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const timer = window.setInterval(() => {
      loadLogs({ silent: true });
    }, 10000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, loadLogs]);

  const handleClearLogs = async () => {
    setClearing(true);
    setError('');
    try {
      const res = await clearSafeGuardLogs();
      showToast?.(
        res?.deletedCount != null
          ? `Cleared ${formatCount(res.deletedCount)} query log entries.`
          : 'Cleared SafeGuard query logs.',
        'success'
      );
      setPage(1);
      await loadLogs();
    } catch (err) {
      setError(err?.message || 'Failed to clear query logs.');
      showToast?.(err?.message || 'Clear logs failed.', 'error');
    } finally {
      setClearing(false);
    }
  };

  const handleQuickRule = async (row, action) => {
    const domain = String(row.qname || row.domain || '').trim();
    if (!domain) return;
    setBusyRowId(`${row.id}:${action}`);
    setError('');
    try {
      await createSafeGuardRule({
        domain,
        action,
        matchType: 'exact',
        category: 'custom',
        note: `Added from query forensics (${row.protocol || 'DNS'})`,
        enabled: true
      });
      showToast?.(`Created ${action.toUpperCase()} rule for ${domain}.`, 'success');
    } catch (err) {
      setError(err?.message || `Could not ${action} ${domain}.`);
      showToast?.(err?.message || 'Rule creation failed.', 'error');
    } finally {
      setBusyRowId('');
    }
  };

  return (
    <div className="space-y-5">
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle>DNS Query &amp; Threat Forensics Logs ({formatCount(total)})</CardTitle>
              <CardDescription className="mt-1">
                Real-time resolver decisions across DoH, DoT (:853), UDP (:53), and TCP (:53) with 1-click Allow / Block overrides.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={autoRefresh ? 'default' : 'outline'}
                onClick={() => setAutoRefresh((v) => !v)}
              >
                <Activity className="h-3.5 w-3.5" />
                {autoRefresh ? 'Live 10s On' : 'Auto-Refresh Off'}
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
              <SafeGuardInlineConfirm
                label="Clear Logs"
                confirmLabel="Confirm Clear All"
                loading={clearing}
                disabled={total === 0}
                onConfirm={handleClearLogs}
              />
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search domain, IP, client, reason…"
                className="h-9 w-full rounded-xl border border-neutral-200/80 bg-white pl-8 pr-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </div>

            <select
              value={decisionFilter}
              onChange={(e) => {
                setDecisionFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by decision"
              className="h-9 rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
            >
              <option value="all">All Decisions</option>
              <option value="blocked">Blocked</option>
              <option value="quarantined">Quarantined</option>
              <option value="rewritten">Rewritten</option>
              <option value="allowed">Allowed</option>
              <option value="cached">Cached</option>
            </select>

            <select
              value={protocolFilter}
              onChange={(e) => {
                setProtocolFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by protocol"
              className="h-9 rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
            >
              <option value="all">All Protocols</option>
              <option value="DoH">DoH (HTTPS)</option>
              <option value="DoT">DoT (TLS :853)</option>
              <option value="udp">UDP (:53)</option>
              <option value="tcp">TCP (:53)</option>
            </select>

            <select
              value={agentFilter}
              onChange={(e) => {
                setAgentFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Filter by defense agent"
              className="h-9 rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
            >
              <option value="all">All Defense Agents</option>
              <option value="SentinelThreatAgent">SentinelThreatAgent</option>
              <option value="AdShieldAgent">AdShieldAgent</option>
              <option value="ZeroBypassVpnAgent">ZeroBypassVpnAgent</option>
              <option value="GuardianScheduleAgent">GuardianScheduleAgent</option>
            </select>
          </div>
        </CardContent>
      </Card>

      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </Alert>
      )}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] text-left text-xs">
            <thead className="border-b border-neutral-200/80 bg-neutral-50/70 text-[11px] font-semibold text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50 dark:text-neutral-400">
              <tr>
                <th className="px-4 py-3">Timestamp</th>
                <th className="px-3 py-3">Domain &amp; Record</th>
                <th className="px-3 py-3">Decision</th>
                <th className="px-3 py-3">Protocol</th>
                <th className="px-3 py-3">Client</th>
                <th className="px-3 py-3">Agent &amp; Reason</th>
                <th className="px-3 py-3">Latency</th>
                <th className="px-4 py-3 text-right">1-Click Rule</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
              {logs.map((row) => {
                const domain = row.qname || row.domain || '—';
                const badge = getDecisionBadge(row.decision);
                const allowBusy = busyRowId === `${row.id}:allow`;
                const blockBusy = busyRowId === `${row.id}:block`;

                return (
                  <tr key={row.id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-900/40">
                    <td className="px-4 py-3 whitespace-nowrap tabular-nums text-[11px] text-neutral-500 dark:text-neutral-400">
                      {formatDateTime(row.createdAt)}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-semibold text-neutral-950 dark:text-white break-all max-w-[260px]">
                          {domain}
                        </span>
                        <Badge variant="outline" className="font-mono text-[10px]">
                          {row.qtype || 'A'}
                        </Badge>
                      </div>
                      {row.packageId && (
                        <p className="text-[10px] font-mono text-neutral-400 dark:text-neutral-500 mt-0.5">
                          feed: {row.packageId}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant="secondary" className="font-mono uppercase text-[10px]">
                        {row.protocol || 'DNS'}
                      </Badge>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-neutral-900 dark:text-neutral-100">
                        {row.clientName || 'Unregistered Client'}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                        {row.clientIp || '—'}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-neutral-800 dark:text-neutral-200">
                        {row.agentName || 'Upstream Resolver'}
                      </div>
                      <div className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400 truncate max-w-[220px]">
                        {row.reason || row.upstreamUsed || '—'}
                      </div>
                    </td>
                    <td className="px-3 py-3 tabular-nums text-neutral-700 dark:text-neutral-300">
                      {Number(row.latencyMs || 0).toFixed(2)} ms
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={allowBusy || blockBusy || !row.qname}
                          onClick={() => handleQuickRule(row, 'allow')}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 text-[#1ED760]" />
                          Allow
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={allowBusy || blockBusy || !row.qname}
                          onClick={() => handleQuickRule(row, 'block')}
                        >
                          <Ban className="h-3.5 w-3.5 text-rose-500" />
                          Block
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && logs.length === 0 && (
                <tr>
                  <td colSpan={8} className="p-6">
                    <SafeGuardEmptyState
                      icon={FileSearch}
                      title="No DNS query logs recorded yet"
                      description="No DNS queries recorded yet — connect a device to safe.tiwlo.com to see live forensics logs."
                      compact
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <PaginationBar
          page={page}
          pageSize={pageSize}
          total={total}
          onPageChange={setPage}
          onPageSizeChange={(next) => {
            setPageSize(next);
            setPage(1);
          }}
          itemLabel="queries"
        />
      </Card>
    </div>
  );
}
