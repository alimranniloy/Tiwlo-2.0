import React, { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Download,
  Laptop,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  Router,
  Smartphone
} from 'lucide-react';
import {
  Alert,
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
  SafeGuardInlineConfirm
} from './SafeGuardCharts.jsx';
import {
  deleteSafeGuardClient,
  downloadSafeGuardMobileConfig,
  fetchSafeGuardClients,
  formatCount,
  formatRelativeTime,
  getConnectionDefaults,
  getFutureIsoTimestamp,
  registerSafeGuardClient,
  updateSafeGuardClient
} from './safeGuardApi.js';

const INITIAL_CLIENT_FORM = {
  name: '',
  clientType: 'router',
  ipAddress: '',
  cidrRange: '',
  protectionMode: 'strict'
};

export default function ClientsSetupPage({ showToast }) {
  const [data, setData] = useState(null);
  const [clients, setClients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [downloadingConfig, setDownloadingConfig] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState(INITIAL_CLIENT_FORM);
  const [selectedClientKey, setSelectedClientKey] = useState('');
  const [mobileConfigProtocol, setMobileConfigProtocol] = useState('doh');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [guideTab, setGuideTab] = useState('android');
  const [reloadTick, setReloadTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchSafeGuardClients();
      setData(res);
      const list = Array.isArray(res?.clients)
        ? res.clients
        : Array.isArray(res?.items)
          ? res.items
          : [];
      setClients(list);
      setNowMs(Date.now());
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load SafeGuard clients & setup endpoints.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    fetchSafeGuardClients()
      .then((res) => {
        if (!active) return;
        setData(res);
        const list = Array.isArray(res?.clients)
          ? res.clients
          : Array.isArray(res?.items)
            ? res.items
            : [];
        setClients(list);
        setNowMs(Date.now());
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Unable to load SafeGuard clients & setup endpoints.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reloadTick]);

  const conn = useMemo(
    () => getConnectionDefaults(data?.connection || data?.endpoints || data),
    [data]
  );

  const selectedClient = useMemo(
    () => clients.find((c) => (c.clientKey || c.client_key) === selectedClientKey) || null,
    [clients, selectedClientKey]
  );

  const activeDohEndpoint = selectedClient
    ? `${conn.dohUrl}/${encodeURIComponent(selectedClient.clientKey || selectedClient.client_key)}`
    : conn.dohUrl;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(activeDohEndpoint, {
      width: 200,
      margin: 1,
      color: { dark: '#0a0a0a', light: '#ffffff' }
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [activeDohEndpoint]);

  const handleDownloadMobileConfig = async (client = null) => {
    setDownloadingConfig(true);
    setError('');
    try {
      const clientKey = client ? client.clientKey || client.client_key : selectedClientKey || null;
      const clientName = client ? client.name : selectedClient?.name || 'global';
      const res = await downloadSafeGuardMobileConfig({
        clientKey,
        clientName,
        protocol: mobileConfigProtocol
      });
      showToast?.(`Downloaded ${res.filename}.`, 'success');
    } catch (err) {
      setError(err?.message || 'Failed to download Apple .mobileconfig profile.');
      showToast?.(err?.message || 'Download failed.', 'error');
    } finally {
      setDownloadingConfig(false);
    }
  };

  const handleRegisterClient = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setError('Device or router name is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await registerSafeGuardClient({
        name: form.name.trim(),
        clientType: form.clientType,
        ipAddress: form.ipAddress.trim() || null,
        cidrRange: form.cidrRange.trim() || null,
        policyOverride: { protectionMode: form.protectionMode }
      });
      const created = res?.client || res;
      const newKey = created?.clientKey || created?.client_key;
      if (newKey) setSelectedClientKey(newKey);
      setForm(INITIAL_CLIENT_FORM);
      showToast?.(`Registered SafeGuard client "${form.name.trim()}".`, 'success');
      await loadClients();
    } catch (err) {
      setError(err?.message || 'Could not register SafeGuard client.');
      showToast?.(err?.message || 'Client registration failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const isClientPaused = (client) => {
    const pausedUntil = client.pausedUntil ?? client.paused_until;
    if (client.paused === true) return true;
    if (!pausedUntil) return false;
    const ms = new Date(pausedUntil).getTime();
    return Number.isFinite(ms) && ms > nowMs;
  };

  const handleTogglePause = async (client) => {
    const currentlyPaused = isClientPaused(client);
    setBusyId(client.id);
    setError('');
    try {
      await updateSafeGuardClient(client.id, {
        name: client.name,
        clientType: client.clientType ?? client.client_type ?? 'router',
        ipAddress: client.ipAddress ?? client.ip_address ?? null,
        cidrRange: client.cidrRange ?? client.cidr_range ?? null,
        policyOverride: client.policyOverride ?? client.policy_override ?? {},
        pausedUntil: !currentlyPaused ? getFutureIsoTimestamp(24) : null,
        enabled: client.enabled !== false
      });
      showToast?.(
        !currentlyPaused
          ? `Paused internet for ${client.name}.`
          : `Resumed internet for ${client.name}.`,
        'success'
      );
      await loadClients();
    } catch (err) {
      setError(err?.message || `Failed to update pause status for ${client.name}.`);
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteClient = async (client) => {
    setBusyId(client.id);
    setError('');
    try {
      await deleteSafeGuardClient(client.id);
      if ((client.clientKey || client.client_key) === selectedClientKey) {
        setSelectedClientKey('');
      }
      showToast?.(`Removed client ${client.name}.`, 'success');
      await loadClients();
    } catch (err) {
      setError(err?.message || `Failed to remove ${client.name}.`);
    } finally {
      setBusyId('');
    }
  };

  return (
    <div className="space-y-5">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </Alert>
      )}

      {/* 1. Primary Endpoints + QR Code + Apple .mobileconfig */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-8">
          <CardHeader className="pb-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <CardTitle>Tiwlo SafeGuard Encrypted DNS Endpoints</CardTitle>
                <CardDescription className="mt-1">
                  Point any router, phone, or OS to <span className="font-mono">{conn.dotHost}</span> for instant network defense.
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
          <CardContent className="space-y-3">
            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                  Private DNS (DNS-over-TLS · Port {conn.dotPort})
                </span>
                <code className="font-mono text-sm font-bold text-neutral-950 dark:text-white break-all">
                  {conn.dotHost}
                </code>
              </div>
              <SafeGuardCopyButton
                value={conn.dotHost}
                label="Copy Hostname"
                onCopied={() => showToast?.('DoT hostname copied.', 'success')}
              />
            </div>

            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                  DNS-over-HTTPS (DoH · RFC 8484{selectedClient ? ` · Scoped to ${selectedClient.name}` : ''})
                </span>
                <code className="font-mono text-xs sm:text-sm font-bold text-neutral-950 dark:text-white break-all">
                  {activeDohEndpoint}
                </code>
              </div>
              <SafeGuardCopyButton
                value={activeDohEndpoint}
                label="Copy DoH URL"
                onCopied={() => showToast?.('DoH endpoint URL copied.', 'success')}
              />
            </div>

            <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div className="min-w-0">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 block">
                  Standard DNS IPv4{conn.ipv6 ? ' & IPv6' : ''} (Port {conn.dnsPort})
                </span>
                <code className="font-mono text-sm font-bold text-neutral-950 dark:text-white break-all">
                  {conn.ipv4}{conn.ipv6 ? `  ·  ${conn.ipv6}` : ''}
                </code>
              </div>
              <SafeGuardCopyButton
                value={conn.ipv4}
                label="Copy IPv4"
                onCopied={() => showToast?.('Standard DNS IPv4 copied.', 'success')}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <select
                value={mobileConfigProtocol}
                onChange={(e) => setMobileConfigProtocol(e.target.value)}
                aria-label="Apple profile DNS protocol"
                className="h-9 rounded-xl border border-neutral-200/80 bg-white px-3 text-xs font-medium text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                <option value="doh">Apple Profile: DoH (HTTPS)</option>
                <option value="dot">Apple Profile: DoT (TLS :853)</option>
              </select>
              <Button
                disabled={downloadingConfig}
                onClick={() => handleDownloadMobileConfig(selectedClient)}
              >
                <Download className="h-3.5 w-3.5" />
                {downloadingConfig ? 'Preparing…' : 'Download .mobileconfig Profile'}
              </Button>
              {selectedClient && (
                <Button size="sm" variant="ghost" onClick={() => setSelectedClientKey('')}>
                  Reset to Global Profile
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-4 flex flex-col justify-between">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2">
              <QrCode className="h-4 w-4 text-[#1ED760]" />
              Quick Mobile DoH QR Code
            </CardTitle>
            <CardDescription>
              {selectedClient
                ? `Dedicated QR for "${selectedClient.name}"`
                : 'Scan on iOS/Android to copy the SafeGuard DoH URL.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center justify-center py-4 space-y-3">
            {qrDataUrl ? (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white p-3 shadow-xs">
                <img
                  src={qrDataUrl}
                  alt={`QR Code for ${activeDohEndpoint}`}
                  className="h-40 w-40 object-contain"
                />
              </div>
            ) : (
              <div className="h-44 w-44 rounded-xl border border-dashed border-neutral-300 dark:border-neutral-700 flex items-center justify-center text-xs text-neutral-500">
                Generating QR…
              </div>
            )}
            <p className="text-[11px] font-mono text-center text-neutral-500 dark:text-neutral-400 break-all px-2">
              {activeDohEndpoint}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* 2. Step-by-Step Device & Router Setup Guides */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Step-by-Step Setup Guides</CardTitle>
          <CardDescription className="mt-1">
            Follow the platform guide below to route encrypted DNS through Tiwlo SafeGuard.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Tabs value={guideTab} onValueChange={setGuideTab}>
            <TabsList>
              <TabsTrigger value="android">Android (Private DNS)</TabsTrigger>
              <TabsTrigger value="ios">iPhone / iPad / macOS</TabsTrigger>
              <TabsTrigger value="router">Router (MikroTik / OpenWrt / Wi-Fi)</TabsTrigger>
              <TabsTrigger value="windows">Windows 11 / Linux / Browser</TabsTrigger>
            </TabsList>
          </Tabs>

          {guideTab === 'android' && (
            <ol className="list-decimal list-inside space-y-2 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
              <li>Open <strong>Settings → Network &amp; internet → Private DNS</strong> (on Samsung: Connections → More connection settings → Private DNS).</li>
              <li>Select <strong>Private DNS provider hostname</strong>.</li>
              <li>Enter <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 font-mono font-semibold">{conn.dotHost}</code> and tap <strong>Save</strong>.</li>
              <li>All Wi-Fi &amp; mobile data DNS queries now encrypt over TLS Port {conn.dotPort} through SafeGuard.</li>
            </ol>
          )}

          {guideTab === 'ios' && (
            <ol className="list-decimal list-inside space-y-2 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
              <li>Click <strong>Download .mobileconfig Profile</strong> above (use Safari on iOS/iPadOS).</li>
              <li>Open <strong>Settings → Profile Downloaded → Install</strong> and confirm with your device passcode.</li>
              <li>Verify under <strong>Settings → General → VPN &amp; Device Management → DNS</strong> that <em>Tiwlo SafeGuard Encrypted DNS</em> is active.</li>
            </ol>
          )}

          {guideTab === 'router' && (
            <ol className="list-decimal list-inside space-y-2 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
              <li>Register your router below to get a dedicated static IP/CIDR match or client DoH endpoint.</li>
              <li>In your router&apos;s WAN / DHCP DNS settings, set Primary DNS to <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 font-mono font-semibold">{conn.ipv4}</code>{conn.ipv6 ? ` (IPv6: ${conn.ipv6})` : ''}.</li>
              <li>For MikroTik, OpenWrt, or Linux gateways, copy the Anti-VPN &amp; Force-DNS firewall script from <strong>Firewall &amp; Agents</strong> so LAN clients cannot bypass SafeGuard.</li>
            </ol>
          )}

          {guideTab === 'windows' && (
            <ol className="list-decimal list-inside space-y-2 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
              <li>On <strong>Windows 11</strong>: Open <strong>Settings → Network &amp; internet → DNS server assignment → Edit (Manual)</strong>.</li>
              <li>Set Preferred DNS IPv4 to <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 font-mono font-semibold">{conn.ipv4}</code> and DNS over HTTPS to <strong>On (manual template)</strong>: <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 font-mono font-semibold">{activeDohEndpoint}</code>.</li>
              <li>For Chrome/Edge/Brave/Firefox: Enable <strong>Use Secure DNS</strong> with custom URL <code className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-900 font-mono font-semibold">{activeDohEndpoint}</code>.</li>
            </ol>
          )}
        </CardContent>
      </Card>

      {/* 3. Dedicated Inline Register Router / Mobile Client Form */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>Register Router or Device Client</CardTitle>
          <CardDescription className="mt-1">
            Generate a unique client DoH key (<span className="font-mono">/dns-query/&lt;clientKey&gt;</span>) or bind a static IP / CIDR subnet for per-device telemetry &amp; pause controls.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleRegisterClient} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Device / Router Name
              <input
                required
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                placeholder="Home MikroTik or Kids iPad"
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Device Type
              <select
                value={form.clientType}
                onChange={(e) => setForm((p) => ({ ...p, clientType: e.target.value }))}
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                <option value="router">Router / Gateway</option>
                <option value="device">Mobile / Desktop Device</option>
                <option value="network">LAN / Office Network</option>
                <option value="user">Family Member / User</option>
                <option value="server">Server / VPS Host</option>
                <option value="profile">Custom Filter Profile</option>
              </select>
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              Static IP (Optional)
              <input
                value={form.ipAddress}
                onChange={(e) => setForm((p) => ({ ...p, ipAddress: e.target.value }))}
                placeholder="203.0.113.25"
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>

            <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              CIDR Subnet (Optional)
              <input
                value={form.cidrRange}
                onChange={(e) => setForm((p) => ({ ...p, cidrRange: e.target.value }))}
                placeholder="192.168.88.0/24"
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>

            <Button type="submit" disabled={saving} className="h-9">
              <Plus className="h-3.5 w-3.5" />
              {saving ? 'Registering…' : 'Register Client'}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* 4. Registered Clients Table */}
      <Card className="overflow-hidden">
        <CardHeader className="pb-3">
          <CardTitle>Registered Clients &amp; Dedicated DoH Endpoints ({clients.length})</CardTitle>
          <CardDescription className="mt-1">
            Pause internet per client, download device-scoped .mobileconfig profiles, or load a client&apos;s QR code.
          </CardDescription>
        </CardHeader>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-xs">
            <thead className="border-y border-neutral-200/80 bg-neutral-50/70 text-[11px] font-semibold text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50 dark:text-neutral-400">
              <tr>
                <th className="px-4 py-3">Client Device</th>
                <th className="px-3 py-3">IP / CIDR</th>
                <th className="px-3 py-3">Dedicated DoH Endpoint</th>
                <th className="px-3 py-3">Queries / Blocked</th>
                <th className="px-3 py-3">Last Seen</th>
                <th className="px-3 py-3">Internet Access</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
              {clients.map((client) => {
                const cKey = client.clientKey || client.client_key || '';
                const clientDoh = cKey ? `${conn.dohUrl}/${encodeURIComponent(cKey)}` : conn.dohUrl;
                const paused = isClientPaused(client);
                const busy = busyId === client.id;
                const typeStr = String(client.clientType || client.client_type || 'router').toLowerCase();
                const DeviceIcon = typeStr === 'router' ? Router : typeStr === 'device' ? Smartphone : Laptop;

                return (
                  <tr key={client.id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-900/40">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-neutral-100 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300">
                          <DeviceIcon className="h-4 w-4" />
                        </span>
                        <div>
                          <p className="font-semibold text-neutral-950 dark:text-white">{client.name}</p>
                          <p className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                            {typeStr} · key: {cKey || '—'}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono text-neutral-700 dark:text-neutral-300">
                      {client.ipAddress || client.ip_address || client.cidrRange || client.cidr_range || 'Any IP (DoH Key)'}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-1.5">
                        <code className="max-w-[240px] truncate rounded bg-neutral-100 dark:bg-neutral-900 px-2 py-0.5 font-mono text-[11px] text-neutral-800 dark:text-neutral-200">
                          {clientDoh}
                        </code>
                        <SafeGuardCopyButton
                          value={clientDoh}
                          label="Copy"
                          onCopied={() => showToast?.(`Copied DoH URL for ${client.name}.`, 'success')}
                        />
                        {cKey && (
                          <Button
                            size="sm"
                            variant={selectedClientKey === cKey ? 'default' : 'ghost'}
                            onClick={() => setSelectedClientKey(cKey)}
                          >
                            <QrCode className="h-3.5 w-3.5" />
                            QR
                          </Button>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      <span className="font-semibold text-neutral-950 dark:text-white">
                        {formatCount(client.queryCount ?? client.query_count ?? 0)}
                      </span>
                      <span className="mx-1 text-neutral-400">/</span>
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {formatCount(client.blockedCount ?? client.blocked_count ?? 0)}
                      </span>
                    </td>
                    <td className="px-3 py-3 tabular-nums text-neutral-500 dark:text-neutral-400">
                      {formatRelativeTime(client.lastSeenAt ?? client.last_seen_at)}
                    </td>
                    <td className="px-3 py-3">
                      <Button
                        size="sm"
                        variant={paused ? 'destructive' : 'outline'}
                        disabled={busy}
                        onClick={() => handleTogglePause(client)}
                      >
                        {paused ? <PlayCircle className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
                        {paused ? 'Paused · Resume' : 'Pause Internet'}
                      </Button>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={downloadingConfig}
                          onClick={() => handleDownloadMobileConfig(client)}
                        >
                          <Download className="h-3.5 w-3.5" />
                          Profile
                        </Button>
                        <SafeGuardInlineConfirm
                          label="Delete"
                          confirmLabel="Confirm"
                          loading={busy}
                          onConfirm={() => handleDeleteClient(client)}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && clients.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6">
                    <SafeGuardEmptyState
                      icon={Laptop}
                      title="No SafeGuard clients registered yet"
                      description="Register a router or mobile device above to generate a dedicated DoH endpoint (/dns-query/<clientKey>) and per-client pause control."
                      compact
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
