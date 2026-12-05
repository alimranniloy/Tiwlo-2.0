import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Globe,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  X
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
  SafeGuardInlineConfirm,
  SafeGuardSwitch
} from './SafeGuardCharts.jsx';
import {
  WEBSITE_CATEGORY_DEFINITIONS,
  createSafeGuardRule,
  deleteSafeGuardRule,
  fetchSafeGuardWebsiteRules,
  formatCount,
  toggleSafeGuardCategory,
  updateSafeGuardRule
} from './safeGuardApi.js';

const INITIAL_RULE_FORM = {
  mode: 'single', // 'single' | 'bulk'
  domain: '',
  bulkText: '',
  action: 'block',
  matchType: 'exact',
  category: 'custom',
  rewriteTarget: '',
  note: '',
  enabled: true
};

const ACTION_BADGE_MAP = {
  block: { label: 'Block', variant: 'destructive' },
  allow: { label: 'Allow', variant: 'brand' },
  rewrite: { label: 'Rewrite', variant: 'info' }
};

export default function WebsiteRulesPage({ showToast }) {
  const [settings, setSettings] = useState({});
  const [categoryMap, setCategoryMap] = useState({});
  const [rules, setRules] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [search, setSearch] = useState('');
  const [actionFilter, setActionFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyCategory, setBusyCategory] = useState('');
  const [busyRuleId, setBusyRuleId] = useState('');
  const [error, setError] = useState('');

  const [form, setForm] = useState(INITIAL_RULE_FORM);
  const [editingRuleId, setEditingRuleId] = useState(null);
  const [editDraft, setEditDraft] = useState(null);

  const [reloadTick, setReloadTick] = useState(0);

  const loadRules = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchSafeGuardWebsiteRules({
        page,
        limit: pageSize,
        search,
        action: actionFilter,
        category: categoryFilter
      });
      const list = Array.isArray(res?.rules)
        ? res.rules
        : Array.isArray(res?.items)
          ? res.items
          : [];
      setRules(list);
      setTotal(Number(res?.total ?? list.length) || 0);
      setSettings(res?.settings || {});
      setCategoryMap(res?.categories || res?.categorySwitches || {});
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load website filtering rules.');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, search, actionFilter, categoryFilter]);

  useEffect(() => {
    let active = true;
    fetchSafeGuardWebsiteRules({
      page,
      limit: pageSize,
      search,
      action: actionFilter,
      category: categoryFilter
    })
      .then((res) => {
        if (!active) return;
        const list = Array.isArray(res?.rules)
          ? res.rules
          : Array.isArray(res?.items)
            ? res.items
            : [];
        setRules(list);
        setTotal(Number(res?.total ?? list.length) || 0);
        setSettings(res?.settings || {});
        setCategoryMap(res?.categories || res?.categorySwitches || {});
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Unable to load website filtering rules.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, pageSize, search, actionFilter, categoryFilter, reloadTick]);

  const readCategoryState = (def) => {
    if (Array.isArray(categoryMap)) {
      const item = categoryMap.find(
        (c) => c.key === def.key || c.id === def.key || def.aliases.includes(c.key) || def.aliases.includes(c.id)
      );
      if (item) return { enabled: Boolean(item.enabled), count: item.ruleCount ?? item.domainCount ?? null };
    } else if (categoryMap && typeof categoryMap === 'object') {
      if (typeof categoryMap[def.key] === 'boolean') return { enabled: categoryMap[def.key], count: null };
      if (categoryMap[def.key] && typeof categoryMap[def.key] === 'object') {
        return {
          enabled: Boolean(categoryMap[def.key].enabled),
          count: categoryMap[def.key].ruleCount ?? categoryMap[def.key].domainCount ?? null
        };
      }
      for (const alias of def.aliases) {
        if (typeof categoryMap[alias] === 'boolean') return { enabled: categoryMap[alias], count: null };
        if (categoryMap[alias] && typeof categoryMap[alias] === 'object') {
          return {
            enabled: Boolean(categoryMap[alias].enabled),
            count: categoryMap[alias].ruleCount ?? categoryMap[alias].domainCount ?? null
          };
        }
      }
    }
    if (typeof settings[def.key] === 'boolean') {
      return { enabled: settings[def.key], count: null };
    }
    return { enabled: false, count: null };
  };

  const handleToggleCategory = async (def, nextEnabled) => {
    setBusyCategory(def.key);
    setError('');
    try {
      await toggleSafeGuardCategory(def.key, nextEnabled);
      showToast?.(`${def.label} ${nextEnabled ? 'enabled' : 'disabled'}.`, 'success');
      await loadRules();
    } catch (err) {
      setError(err?.message || `Failed to update ${def.label}.`);
      showToast?.(err?.message || 'Category update failed.', 'error');
    } finally {
      setBusyCategory('');
    }
  };

  const handleCreateRule = async (e) => {
    e.preventDefault();
    setError('');

    const domainsList =
      form.mode === 'bulk'
        ? form.bulkText
            .split(/[\r\n,;]+/)
            .map((d) => d.trim())
            .filter(Boolean)
        : [form.domain.trim()].filter(Boolean);

    if (domainsList.length === 0) {
      setError('Enter at least one domain or pattern.');
      return;
    }

    if (form.action === 'rewrite' && !form.rewriteTarget.trim()) {
      setError('Rewrite action requires a target IP address or hostname.');
      return;
    }

    setSaving(true);
    try {
      const payload =
        domainsList.length === 1
          ? {
              domain: domainsList[0],
              action: form.action,
              matchType: form.matchType,
              category: form.category,
              rewriteTarget: form.action === 'rewrite' ? form.rewriteTarget.trim() : undefined,
              note: form.note.trim(),
              enabled: form.enabled
            }
          : {
              domains: domainsList,
              action: form.action,
              matchType: form.matchType,
              category: form.category,
              rewriteTarget: form.action === 'rewrite' ? form.rewriteTarget.trim() : undefined,
              note: form.note.trim(),
              enabled: form.enabled
            };

      await createSafeGuardRule(payload);
      showToast?.(
        domainsList.length > 1
          ? `${domainsList.length} domain rules saved.`
          : `Rule added for ${domainsList[0]}.`,
        'success'
      );
      setForm(INITIAL_RULE_FORM);
      setPage(1);
      await loadRules();
    } catch (err) {
      setError(err?.message || 'Failed to save domain rule.');
      showToast?.(err?.message || 'Rule creation failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const startInlineEdit = (rule) => {
    setEditingRuleId(rule.id);
    setEditDraft({
      domain: rule.domain || '',
      action: rule.action || 'block',
      matchType: rule.match_type ?? rule.matchType ?? 'exact',
      category: rule.category || 'custom',
      rewriteTarget: rule.rewrite_target ?? rule.rewriteTarget ?? '',
      note: rule.note ?? rule.comment ?? '',
      enabled: rule.enabled !== false
    });
  };

  const handleSaveInlineEdit = async (ruleId) => {
    if (!editDraft?.domain?.trim()) {
      setError('Domain pattern cannot be empty.');
      return;
    }
    setBusyRuleId(ruleId);
    setError('');
    try {
      await updateSafeGuardRule(ruleId, {
        domain: editDraft.domain.trim(),
        action: editDraft.action,
        matchType: editDraft.matchType,
        category: editDraft.category,
        rewriteTarget: editDraft.action === 'rewrite' ? editDraft.rewriteTarget.trim() : null,
        note: editDraft.note.trim(),
        enabled: editDraft.enabled
      });
      setEditingRuleId(null);
      setEditDraft(null);
      showToast?.('Website rule updated.', 'success');
      await loadRules();
    } catch (err) {
      setError(err?.message || 'Could not update rule.');
      showToast?.(err?.message || 'Rule update failed.', 'error');
    } finally {
      setBusyRuleId('');
    }
  };

  const handleToggleRuleEnabled = async (rule, nextEnabled) => {
    setBusyRuleId(rule.id);
    setError('');
    try {
      const action = rule.action || 'block';
      const rewriteTarget = rule.rewrite_target ?? rule.rewriteTarget ?? null;
      await updateSafeGuardRule(rule.id, {
        domain: rule.domain,
        matchType: rule.match_type ?? rule.matchType ?? 'exact',
        action,
        rewriteTarget: action === 'rewrite' ? rewriteTarget : null,
        category: rule.category || 'custom',
        clientId: rule.client_id ?? rule.clientId ?? null,
        note: rule.note ?? rule.comment ?? '',
        enabled: nextEnabled
      });
      showToast?.(`Rule for ${rule.domain} ${nextEnabled ? 'enabled' : 'paused'}.`, 'success');
      await loadRules();
    } catch (err) {
      setError(err?.message || 'Failed to toggle rule.');
    } finally {
      setBusyRuleId('');
    }
  };

  const handleDeleteRule = async (rule) => {
    setBusyRuleId(rule.id);
    setError('');
    try {
      await deleteSafeGuardRule(rule.id);
      showToast?.(`Deleted rule for ${rule.domain}.`, 'success');
      await loadRules();
    } catch (err) {
      setError(err?.message || 'Could not delete rule.');
    } finally {
      setBusyRuleId('');
    }
  };

  const categoryOptions = useMemo(
    () => [
      'custom',
      'ads_trackers',
      'app_ad_sdks',
      'social_meta_ads',
      'malware_threats',
      'vpn_bypass',
      'adult_nsfw',
      'gambling',
      'social'
    ],
    []
  );

  return (
    <div className="space-y-5">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </Alert>
      )}

      {/* 1. One-Click Category Switches */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <CardTitle>One-Click Website &amp; Content Category Switches</CardTitle>
              <CardDescription className="mt-1">
                Toggle global DNS blocking layers and SafeSearch enforcement immediately across all clients.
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
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {WEBSITE_CATEGORY_DEFINITIONS.map((def) => {
              const state = readCategoryState(def);
              const busy = busyCategory === def.key;
              return (
                <div
                  key={def.key}
                  className="flex items-start justify-between gap-3 rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 p-3.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-neutral-950 dark:text-white">
                        {def.label}
                      </span>
                      {state.count != null && (
                        <Badge variant="secondary" className="tabular-nums text-[10px]">
                          {formatCount(state.count)}
                        </Badge>
                      )}
                    </div>
                    <p className="text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
                      {def.description}
                    </p>
                  </div>
                  <SafeGuardSwitch
                    checked={state.enabled}
                    disabled={busy}
                    label={`Toggle ${def.label}`}
                    onChange={(val) => handleToggleCategory(def, val)}
                  />
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 2. Dedicated Inline Single / Bulk Domain Rule Builder */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <CardTitle>Add Custom Domain Rule (Block / Allow / Rewrite)</CardTitle>
              <CardDescription className="mt-1">
                Create single-domain overrides or bulk-paste domains inline — zero pop-ups.
              </CardDescription>
            </div>
            <div className="inline-flex items-center rounded-lg bg-neutral-100 dark:bg-neutral-900 p-0.5 border border-neutral-200/80 dark:border-neutral-800 self-start">
              {[
                { id: 'single', label: 'Single Domain' },
                { id: 'bulk', label: 'Bulk Paste' }
              ].map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setForm((prev) => ({ ...prev, mode: m.id }))}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    form.mode === m.id
                      ? 'bg-[#1ED760] text-black font-semibold'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleCreateRule} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {form.mode === 'single' ? (
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300 lg:col-span-2">
                  Domain or Pattern
                  <input
                    required
                    value={form.domain}
                    onChange={(e) => setForm((prev) => ({ ...prev, domain: e.target.value }))}
                    placeholder="ads.example.com or *.tracker.net"
                    className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                  />
                </label>
              ) : (
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300 sm:col-span-2 lg:col-span-2">
                  Domains (one per line or comma-separated)
                  <textarea
                    required
                    rows={3}
                    value={form.bulkText}
                    onChange={(e) => setForm((prev) => ({ ...prev, bulkText: e.target.value }))}
                    placeholder={'ads.example.com\n*.tracking.example\ndoubleclick.net'}
                    className="mt-1 w-full rounded-xl border border-neutral-200/80 bg-white p-2.5 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                  />
                </label>
              )}

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Action
                <select
                  value={form.action}
                  onChange={(e) => setForm((prev) => ({ ...prev, action: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                >
                  <option value="block">Block Domain</option>
                  <option value="allow">Allow (Whitelist)</option>
                  <option value="rewrite">DNS Rewrite / Redirect</option>
                </select>
              </label>

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Match Type
                <select
                  value={form.matchType}
                  onChange={(e) => setForm((prev) => ({ ...prev, matchType: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                >
                  <option value="exact">Exact Hostname</option>
                  <option value="wildcard">Wildcard (*.domain)</option>
                  <option value="regex">Regular Expression</option>
                </select>
              </label>

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Category
                <select
                  value={form.category}
                  onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                >
                  {categoryOptions.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </label>

              {form.action === 'rewrite' && (
                <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Rewrite Target (IP or Hostname)
                  <input
                    required
                    value={form.rewriteTarget}
                    onChange={(e) => setForm((prev) => ({ ...prev, rewriteTarget: e.target.value }))}
                    placeholder="forcesafesearch.google.com or 127.0.0.1"
                    className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 font-mono text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                  />
                </label>
              )}

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300 sm:col-span-2">
                Admin Note (Optional)
                <input
                  value={form.note}
                  onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
                  placeholder="Reason or ticket reference"
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                />
              </label>
            </div>

            <div className="flex items-center justify-between flex-wrap gap-3">
              <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                <SafeGuardSwitch
                  checked={form.enabled}
                  label="Enable rule immediately"
                  onChange={(val) => setForm((prev) => ({ ...prev, enabled: val }))}
                />
                <span>Enable rule immediately</span>
              </div>

              <Button type="submit" disabled={saving}>
                <Plus className="h-3.5 w-3.5" />
                {saving ? 'Saving Rule…' : form.mode === 'bulk' ? 'Import Bulk Rules' : 'Add Domain Rule'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 3. Filterable Rules Table with Inline Edit & Delete + Pagination */}
      <Card className="overflow-hidden">
        <CardHeader className="pb-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <CardTitle>Custom Website Rules ({formatCount(total)})</CardTitle>
              <CardDescription className="mt-1">
                Priority overrides evaluated before community blocklists. Allow rules supersede blocks.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-56">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Filter domain or note…"
                  className="h-9 w-full rounded-xl border border-neutral-200/80 bg-white pl-8 pr-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                />
              </div>

              <select
                value={actionFilter}
                onChange={(e) => {
                  setActionFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by rule action"
                className="h-9 rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                <option value="all">All Actions</option>
                <option value="block">Block</option>
                <option value="allow">Allow</option>
                <option value="rewrite">Rewrite</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                aria-label="Filter by rule category"
                className="h-9 rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              >
                <option value="all">All Categories</option>
                {categoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat.replace(/_/g, ' ')}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </CardHeader>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead className="border-y border-neutral-200/80 bg-neutral-50/70 text-[11px] font-semibold text-neutral-500 dark:border-neutral-800 dark:bg-neutral-900/50 dark:text-neutral-400">
              <tr>
                <th className="px-4 py-3">Domain / Pattern</th>
                <th className="px-3 py-3">Action</th>
                <th className="px-3 py-3">Match</th>
                <th className="px-3 py-3">Category</th>
                <th className="px-3 py-3">Hits</th>
                <th className="px-3 py-3">Enabled</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200/70 dark:divide-neutral-800/80">
              {rules.map((rule) => {
                const isEditing = editingRuleId === rule.id;
                const actionMeta = ACTION_BADGE_MAP[rule.action] || { label: rule.action, variant: 'secondary' };
                const matchType = rule.match_type ?? rule.matchType ?? 'exact';
                const rewriteTarget = rule.rewrite_target ?? rule.rewriteTarget;
                const hits = rule.hit_count ?? rule.hitCount ?? 0;
                const busy = busyRuleId === rule.id;

                if (isEditing && editDraft) {
                  return (
                    <tr key={rule.id} className="bg-neutral-50/80 dark:bg-neutral-900/60">
                      <td colSpan={7} className="p-4">
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 items-end">
                          <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300 lg:col-span-2">
                            Domain
                            <input
                              value={editDraft.domain}
                              onChange={(e) => setEditDraft((d) => ({ ...d, domain: e.target.value }))}
                              className="mt-1 h-8 w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-2.5 font-mono text-xs"
                            />
                          </label>
                          <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                            Action
                            <select
                              value={editDraft.action}
                              onChange={(e) => setEditDraft((d) => ({ ...d, action: e.target.value }))}
                              className="mt-1 h-8 w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-2 text-xs"
                            >
                              <option value="block">Block</option>
                              <option value="allow">Allow</option>
                              <option value="rewrite">Rewrite</option>
                            </select>
                          </label>
                          <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                            Match
                            <select
                              value={editDraft.matchType}
                              onChange={(e) => setEditDraft((d) => ({ ...d, matchType: e.target.value }))}
                              className="mt-1 h-8 w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-2 text-xs"
                            >
                              <option value="exact">Exact</option>
                              <option value="wildcard">Wildcard</option>
                              <option value="regex">Regex</option>
                            </select>
                          </label>
                          {editDraft.action === 'rewrite' ? (
                            <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                              Rewrite Target
                              <input
                                value={editDraft.rewriteTarget}
                                onChange={(e) => setEditDraft((d) => ({ ...d, rewriteTarget: e.target.value }))}
                                className="mt-1 h-8 w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-2.5 font-mono text-xs"
                              />
                            </label>
                          ) : (
                            <label className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                              Note
                              <input
                                value={editDraft.note}
                                onChange={(e) => setEditDraft((d) => ({ ...d, note: e.target.value }))}
                                className="mt-1 h-8 w-full rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-950 px-2.5 text-xs"
                              />
                            </label>
                          )}
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              disabled={busy}
                              onClick={() => handleSaveInlineEdit(rule.id)}
                            >
                              <Check className="h-3.5 w-3.5" />
                              Save
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => {
                                setEditingRuleId(null);
                                setEditDraft(null);
                              }}
                            >
                              <X className="h-3.5 w-3.5" />
                              Cancel
                            </Button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                }

                return (
                  <tr key={rule.id} className="hover:bg-neutral-50/60 dark:hover:bg-neutral-900/40">
                    <td className="px-4 py-3">
                      <div className="font-mono font-medium text-neutral-950 dark:text-white break-all">
                        {rule.domain}
                      </div>
                      {rewriteTarget && (
                        <div className="text-[11px] font-mono text-sky-600 dark:text-sky-400 mt-0.5">
                          → {rewriteTarget}
                        </div>
                      )}
                      {(rule.note || rule.comment) && (
                        <div className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                          {rule.note || rule.comment}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant={actionMeta.variant}>{actionMeta.label}</Badge>
                    </td>
                    <td className="px-3 py-3 font-mono text-neutral-600 dark:text-neutral-400">
                      {matchType}
                    </td>
                    <td className="px-3 py-3">
                      <Badge variant="outline">{String(rule.category || 'custom').replace(/_/g, ' ')}</Badge>
                    </td>
                    <td className="px-3 py-3 tabular-nums font-medium text-neutral-700 dark:text-neutral-300">
                      {formatCount(hits)}
                    </td>
                    <td className="px-3 py-3">
                      <SafeGuardSwitch
                        checked={rule.enabled !== false}
                        disabled={busy}
                        label={`Toggle rule ${rule.domain}`}
                        onChange={(val) => handleToggleRuleEnabled(rule, val)}
                      />
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => startInlineEdit(rule)}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Edit
                        </Button>
                        <SafeGuardInlineConfirm
                          label="Delete"
                          confirmLabel="Confirm"
                          loading={busy}
                          onConfirm={() => handleDeleteRule(rule)}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}

              {!loading && rules.length === 0 && (
                <tr>
                  <td colSpan={7} className="p-6">
                    <SafeGuardEmptyState
                      icon={Globe}
                      title="No custom domain rules configured yet"
                      description="Use the inline rule builder above to add single or bulk Allow, Block, or DNS Rewrite rules."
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
          itemLabel="rules"
        />
      </Card>
    </div>
  );
}
