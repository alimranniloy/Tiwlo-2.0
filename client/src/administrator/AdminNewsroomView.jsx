import { applicationFetch as fetch } from '../api/graphqlTransport.js';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  Database,
  ExternalLink,
  FileText,
  FolderOpen,
  Globe,
  HardDrive,
  MessageSquare,
  Network,
  Newspaper,
  RefreshCw,
  Save,
  UserCheck,
  Users,
} from 'lucide-react';
import { SERVER_IPV4, SERVER_IPV6 } from '../config/platformConfig';

function formatBytes(bytes = 0) {
  const num = Number(bytes || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(2)} MB`;
}

export default function AdminNewsroomView({
  onBackToDashboard,
  onNavigateTab,
  showToast,
}) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [stats, setStats] = useState({
    totalArticles: 0,
    publishedArticles: 0,
    draftArticles: 0,
    totalViews: 0,
    totalCategories: 0,
    approvedReporters: 0,
    pendingReporters: 0,
    totalComments: 0,
    totalSubscribers: 0,
  });
  const [uploadFolders, setUploadFolders] = useState([]);
  const [reporters, setReporters] = useState([]);
  const [approvingId, setApprovingId] = useState('');
  const [settings, setSettings] = useState({
    siteDomain: 'dailybulletin.site',
    siteName: 'Daily Bulletin',
    activeTheme: 'daily-bulletin',
    tagline: '',
    editionLabel: '',
    contactEmail: '',
    copyrightText: '',
    facebookPageUrl: '',
    breakingTickerEnabled: false,
    breakingBannerText: '',
  });
  const [dnsInfo, setDnsInfo] = useState({
    nameservers: ['dns1.tiwlo.com', 'dns2.tiwlo.com'],
    ipv4: SERVER_IPV4 || '45.127.246.164',
    ipv6: SERVER_IPV6 || '',
  });

  const loadSummary = useCallback(async () => {
    setLoading(true);
    try {
      const token = localStorage.getItem('stockpro_session');
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const [summaryRes, dnsRes, repRes] = await Promise.all([
        fetch('/api/news/admin/summary', { credentials: 'include', headers }),
        fetch('/api/domains/config/dns', { credentials: 'include', headers }).catch(() => null),
        fetch('/api/news/reporters', { credentials: 'include', headers }).catch(() => null),
      ]);
      const summaryData = await summaryRes.json().catch(() => ({}));
      if (!summaryRes.ok) {
        throw new Error(summaryData?.error || 'Could not load Newsroom PostgreSQL summary.');
      }
      if (summaryData.settings) setSettings((prev) => ({ ...prev, ...summaryData.settings }));
      if (summaryData.stats) setStats(summaryData.stats);
      if (Array.isArray(summaryData.uploadFolders)) setUploadFolders(summaryData.uploadFolders);

      if (repRes?.ok) {
        const repJson = await repRes.json().catch(() => ({}));
        if (Array.isArray(repJson.reporters)) setReporters(repJson.reporters);
      }

      if (dnsRes?.ok) {
        const d = await dnsRes.json().catch(() => ({}));
        setDnsInfo({
          nameservers: Array.isArray(d.nameservers) && d.nameservers.length ? d.nameservers : ['dns1.tiwlo.com', 'dns2.tiwlo.com'],
          ipv4: d.ipv4 || SERVER_IPV4 || '45.127.246.164',
          ipv6: d.ipv6 || SERVER_IPV6 || '',
        });
      }
    } catch (err) {
      showToast?.(err.message || 'Failed to load Newsroom configuration.', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const token = localStorage.getItem('stockpro_session');
      const res = await fetch('/api/news/site-settings', {
        method: 'PUT',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(settings),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || 'Could not save domain & newsroom configuration.');
      }
      if (data.settings) setSettings((prev) => ({ ...prev, ...data.settings }));
      showToast?.(
        `Newsroom saved in PostgreSQL ("news" DB). Domain: ${data.settings?.siteDomain || settings.siteDomain}`,
        'success',
      );
    } catch (err) {
      showToast?.(err.message || 'Failed to update Newsroom config.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const liveDomainUrl = `https://${settings.siteDomain || 'dailybulletin.site'}`;
  const pendingReporters = reporters.filter((r) => r.status === 'pending');

  const handleQuickApproveReporter = async (rep) => {
    setApprovingId(rep.id);
    try {
      const token = localStorage.getItem('stockpro_session');
      const res = await fetch(`/api/news/reporters/${encodeURIComponent(rep.id)}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ status: 'approved', verified: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.reporter) {
        throw new Error(data?.error || 'Could not approve correspondent.');
      }
      setReporters((prev) => prev.map((r) => (r.id === rep.id ? data.reporter : r)));
      setStats((prev) => ({
        ...prev,
        approvedReporters: Number(prev.approvedReporters || 0) + 1,
        pendingReporters: Math.max(0, Number(prev.pendingReporters || 0) - 1),
      }));
      showToast?.(`${rep.name} (${data.reporter.pressId}) approved & Press ID issued.`, 'success');
    } catch (err) {
      showToast?.(err.message || 'Approval failed.', 'error');
    } finally {
      setApprovingId('');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {onBackToDashboard && (
            <button
              type="button"
              onClick={onBackToDashboard}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
              aria-label="Back to overview"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-emerald-600 dark:text-[#1ED760]">
              <Database className="w-3.5 h-3.5" />
              <span>Isolated PostgreSQL DB: news · Unified Tiwlo /api/graphql</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900 dark:text-white mt-0.5">
              Newsroom & Custom Domain Console
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={loadSummary}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <a
            href={liveDomainUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 px-3.5 py-2 text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:border-[#1ED760]"
          >
            <Globe className="w-3.5 h-3.5 text-emerald-600 dark:text-[#1ED760]" />
            <span>{settings.siteDomain || 'dailybulletin.site'}</span>
            <ExternalLink className="w-3 h-3 opacity-70" />
          </a>

          <button
            type="button"
            onClick={() => {
              if (onNavigateTab) {
                onNavigateTab('newsroom-desk');
              } else {
                window.open('/newsroom?desk=1', '_blank', 'noopener,noreferrer');
              }
            }}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1ED760] px-4 py-2 text-xs font-bold text-[#121212] hover:bg-[#19c054] cursor-pointer"
          >
            <Newspaper className="w-3.5 h-3.5" />
            <span>Open Full Newsroom Desk</span>
          </button>
        </div>
      </div>

      {/* Live Metrics */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[
          {
            label: 'Published Stories',
            value: stats.publishedArticles,
            sub: `${stats.draftArticles} drafts · ${stats.totalViews.toLocaleString()} reads`,
            icon: FileText,
          },
          {
            label: 'Categories',
            value: stats.totalCategories,
            sub: 'PostgreSQL news_categories',
            icon: FolderOpen,
          },
          {
            label: 'Verified Reporters',
            value: stats.approvedReporters,
            sub: `${stats.pendingReporters} pending applications`,
            icon: BadgeCheck,
          },
          {
            label: 'Comments & Subscribers',
            value: `${stats.totalComments} / ${stats.totalSubscribers}`,
            sub: 'Reader engagement metrics',
            icon: Users,
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-4"
            >
              <div className="flex items-center justify-between text-xs text-neutral-500 dark:text-neutral-400">
                <span>{card.label}</span>
                <Icon className="w-4 h-4 text-emerald-600 dark:text-[#1ED760]" />
              </div>
              <div className="mt-2 text-2xl font-bold text-neutral-900 dark:text-white tabular-nums">
                {card.value}
              </div>
              <div className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">
                {card.sub}
              </div>
            </div>
          );
        })}
      </div>

      {/* Pending Correspondent & Press ID Verification Queue */}
      <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 dark:border-neutral-800 pb-3">
          <div>
            <h2 className="text-sm font-bold text-neutral-900 dark:text-white flex items-center gap-2">
              <BadgeCheck className="w-4 h-4 text-emerald-600 dark:text-[#1ED760]" />
              <span>Pending Correspondent &amp; Press ID Applications ({pendingReporters.length})</span>
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">
              Submitted KYC &amp; journalist accreditation applications awaiting review.
            </p>
          </div>
          <a
            href={`${liveDomainUrl}/desk/reporters`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-200 dark:border-neutral-700 px-3 py-1.5 text-xs font-semibold text-neutral-800 dark:text-neutral-100 hover:border-[#1ED760]"
          >
            <span>Inspect All in Desk</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {pendingReporters.length === 0 ? (
          <p className="text-xs text-neutral-500 dark:text-neutral-400">
            No pending correspondent applications right now. ({reporters.length} total reporters on file.)
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {pendingReporters.map((rep) => (
              <div
                key={rep.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300/60 dark:border-amber-700/50 bg-amber-50/40 dark:bg-amber-950/20 p-3.5"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-sm text-neutral-900 dark:text-white truncate">{rep.name}</span>
                    <span className="rounded bg-amber-100 dark:bg-amber-900/60 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-800 dark:text-amber-300">
                      {rep.pressId}
                    </span>
                  </div>
                  <div className="text-xs text-neutral-600 dark:text-neutral-300 truncate mt-0.5">
                    {rep.role} · {rep.beat} · {rep.email}
                  </div>
                  {rep.identityDocNumber && (
                    <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 mt-0.5">
                      {rep.identityDocType || 'ID'}: {rep.identityDocNumber}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <a
                    href={`${liveDomainUrl}/desk/reporters`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-lg border border-neutral-300 dark:border-neutral-700 px-2.5 py-1.5 text-xs font-semibold text-neutral-700 dark:text-neutral-200 hover:border-[#1ED760]"
                  >
                    View KYC
                  </a>
                  <button
                    type="button"
                    disabled={approvingId === rep.id}
                    onClick={() => handleQuickApproveReporter(rep)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1ED760] px-3 py-1.5 text-xs font-bold text-[#121212] hover:bg-[#19c054] cursor-pointer disabled:opacity-60"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>{approvingId === rep.id ? 'Approving…' : 'Approve'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Domain & Theme Binding Form */}
        <form
          onSubmit={handleSave}
          className="lg:col-span-7 space-y-5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-6"
        >
          <div className="border-b border-neutral-200 dark:border-neutral-800 pb-3">
            <h2 className="text-base font-bold text-neutral-900 dark:text-white">
              Active News Website Domain & Theme Binding
            </h2>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              Stored in PostgreSQL database <code className="font-mono">news</code>. Updating the domain automatically switches live HTTP routing and Caddy auto-SSL to the new host.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Bound Website Domain
              </label>
              <input
                type="text"
                value={settings.siteDomain}
                onChange={(e) => setSettings({ ...settings, siteDomain: e.target.value })}
                placeholder="dailybulletin.site"
                className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3.5 py-2.5 font-mono text-sm text-neutral-900 dark:text-white focus:border-[#1ED760] focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Publication Name
              </label>
              <input
                type="text"
                value={settings.siteName}
                onChange={(e) => setSettings({ ...settings, siteName: e.target.value })}
                placeholder="Daily Bulletin"
                className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3.5 py-2.5 text-sm text-neutral-900 dark:text-white focus:border-[#1ED760] focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                News Theme Layout
              </label>
              <select
                value={settings.activeTheme || 'daily-bulletin'}
                onChange={(e) => setSettings({ ...settings, activeTheme: e.target.value })}
                className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3.5 py-2.5 text-sm text-neutral-900 dark:text-white focus:border-[#1ED760] focus:outline-none"
              >
                <option value="daily-bulletin">Daily Bulletin Broadsheet (Classic Editorial)</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Editorial Contact Email
              </label>
              <input
                type="email"
                value={settings.contactEmail}
                onChange={(e) => setSettings({ ...settings, contactEmail: e.target.value })}
                className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3.5 py-2.5 text-sm text-neutral-900 dark:text-white focus:border-[#1ED760] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Publication Tagline
              </label>
              <input
                type="text"
                value={settings.tagline}
                onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
                className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3.5 py-2.5 text-sm text-neutral-900 dark:text-white focus:border-[#1ED760] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                Urgent Breaking Banner Text (optional)
              </label>
              <input
                type="text"
                value={settings.breakingBannerText}
                onChange={(e) => setSettings({ ...settings, breakingBannerText: e.target.value })}
                placeholder="Leave empty to hide breaking alert strip"
                className="w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-3.5 py-2.5 text-sm text-neutral-900 dark:text-white focus:border-[#1ED760] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <div className="inline-flex items-center gap-2 text-xs text-emerald-700 dark:text-[#1ED760]">
              <CheckCircle2 className="w-4 h-4" />
              <span>Unified Tiwlo Admin & OAuth active on {settings.siteDomain}</span>
            </div>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1ED760] px-5 py-2.5 text-xs font-bold text-[#121212] hover:bg-[#19c054] cursor-pointer disabled:opacity-60"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving to PostgreSQL…' : 'Save News Domain & Config'}</span>
            </button>
          </div>
        </form>

        {/* DNS + Upload Folder Breakdown */}
        <div className="lg:col-span-5 space-y-6">
          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3">
            <div className="flex items-center gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-2.5">
              <Network className="w-4 h-4 text-emerald-600 dark:text-[#1ED760]" />
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Domain DNS Routing ({settings.siteDomain})
              </h2>
            </div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Point <strong>{settings.siteDomain}</strong> (and <code className="font-mono">www</code>) to Tiwlo origin or nameservers for automatic TLS & GraphQL delivery:
            </p>
            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between rounded-lg bg-neutral-50 dark:bg-neutral-900 px-3 py-2">
                <span className="font-semibold text-neutral-600 dark:text-neutral-400">A Record (@ &amp; www)</span>
                <code className="font-mono font-bold text-neutral-900 dark:text-white">{dnsInfo.ipv4}</code>
              </div>
              {dnsInfo.ipv6 && (
                <div className="flex items-center justify-between rounded-lg bg-neutral-50 dark:bg-neutral-900 px-3 py-2">
                  <span className="font-semibold text-neutral-600 dark:text-neutral-400">AAAA Record</span>
                  <code className="font-mono font-bold text-neutral-900 dark:text-white">{dnsInfo.ipv6}</code>
                </div>
              )}
              <div className="flex items-center justify-between rounded-lg bg-neutral-50 dark:bg-neutral-900 px-3 py-2">
                <span className="font-semibold text-neutral-600 dark:text-neutral-400">Nameservers</span>
                <code className="font-mono font-semibold text-neutral-900 dark:text-white">
                  {dnsInfo.nameservers.join(' · ')}
                </code>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 p-5 space-y-3">
            <div className="flex items-center gap-2 border-b border-neutral-200 dark:border-neutral-800 pb-2.5">
              <HardDrive className="w-4 h-4 text-emerald-600 dark:text-[#1ED760]" />
              <h2 className="text-sm font-bold text-neutral-900 dark:text-white">
                Separated Storage: news/upload/*
              </h2>
            </div>
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800 text-xs">
              {(uploadFolders.length > 0
                ? uploadFolders
                : ['avatars', 'photos', 'files', 'media', 'posts'].map((f) => ({ folder: f, fileCount: 0, totalBytes: 0 }))
              ).map((item) => (
                <div key={item.folder} className="flex items-center justify-between py-2">
                  <div>
                    <code className="font-mono font-semibold text-neutral-900 dark:text-white">
                      news/upload/{item.folder}/
                    </code>
                    <span className="ml-2 text-[11px] text-neutral-500">
                      {item.folder === 'avatars' && 'Profile Photos'}
                      {item.folder === 'photos' && 'Editorial Photos'}
                      {item.folder === 'files' && 'Private Verification Docs'}
                      {item.folder === 'media' && 'Media & Social Cards'}
                      {item.folder === 'posts' && 'Per-Post Section Assets'}
                    </span>
                  </div>
                  <span className="font-mono text-neutral-600 dark:text-neutral-300 tabular-nums">
                    {item.fileCount} files · {formatBytes(item.totalBytes)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
