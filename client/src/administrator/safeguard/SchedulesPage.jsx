import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CalendarClock,
  Check,
  Clock,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  ShieldOff,
  X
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
  SafeGuardInlineConfirm,
  SafeGuardSwitch
} from './SafeGuardCharts.jsx';
import {
  createSafeGuardSchedule,
  deleteSafeGuardSchedule,
  fetchSafeGuardClients,
  fetchSafeGuardSchedules,
  toggleSafeGuardLockdown,
  updateSafeGuardSchedule
} from './safeGuardApi.js';

const WEEKDAYS = [
  { id: 0, label: 'Sun' },
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' },
  { id: 6, label: 'Sat' }
];

const SCHEDULE_ACTIONS = [
  { value: 'block_all_internet', label: 'Block All Internet (Full Pause)' },
  { value: 'block_social', label: 'Block Social & Short-Video Apps' },
  { value: 'block_adult_nsfw', label: 'Strict Bedtime (Adult + NSFW)' },
  { value: 'block_gambling', label: 'Block Gambling & Betting' },
  { value: 'block_ads', label: 'Block Ads & Tracking Networks' }
];

const TIMEZONE_OPTIONS = [
  'Asia/Dhaka',
  'UTC',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Dubai',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles'
];

const INITIAL_SCHEDULE_FORM = {
  name: '',
  action: 'block_all_internet',
  daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
  startTime: '23:00',
  endTime: '06:00',
  timezone: 'Asia/Dhaka',
  clientId: '',
  enabled: true
};

export default function SchedulesPage({ showToast, onLockdownStatusChange }) {
  const [schedules, setSchedules] = useState([]);
  const [clients, setClients] = useState([]);
  const [lockdownActive, setLockdownActive] = useState(false);
  const [lockdownReason, setLockdownReason] = useState('');
  const [lockdownConfirmArmed, setLockdownConfirmArmed] = useState(false);

  const [form, setForm] = useState(INITIAL_SCHEDULE_FORM);
  const [editingId, setEditingId] = useState(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lockdownBusy, setLockdownBusy] = useState(false);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  const [reloadTick, setReloadTick] = useState(0);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [schedRes, clientsRes] = await Promise.all([
        fetchSafeGuardSchedules(),
        fetchSafeGuardClients().catch(() => ({ clients: [] }))
      ]);

      const list = Array.isArray(schedRes?.schedules)
        ? schedRes.schedules
        : Array.isArray(schedRes?.items)
          ? schedRes.items
          : [];
      setSchedules(list);

      const clientList = Array.isArray(clientsRes?.clients)
        ? clientsRes.clients
        : Array.isArray(schedRes?.clients)
          ? schedRes.clients
          : [];
      setClients(clientList);

      const isLocked = Boolean(
        schedRes?.emergencyKillSwitch ??
          schedRes?.lockdownActive ??
          schedRes?.emergencyLockdown?.active ??
          schedRes?.settings?.emergencyKillSwitch
      );
      setLockdownActive(isLocked);
      onLockdownStatusChange?.(isLocked);
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load SafeGuard schedules.');
    } finally {
      setLoading(false);
    }
  }, [onLockdownStatusChange]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchSafeGuardSchedules(),
      fetchSafeGuardClients().catch(() => ({ clients: [] }))
    ])
      .then(([schedRes, clientsRes]) => {
        if (!active) return;
        const list = Array.isArray(schedRes?.schedules)
          ? schedRes.schedules
          : Array.isArray(schedRes?.items)
            ? schedRes.items
            : [];
        setSchedules(list);

        const clientList = Array.isArray(clientsRes?.clients)
          ? clientsRes.clients
          : Array.isArray(schedRes?.clients)
            ? schedRes.clients
            : [];
        setClients(clientList);

        const isLocked = Boolean(
          schedRes?.emergencyKillSwitch ??
            schedRes?.lockdownActive ??
            schedRes?.emergencyLockdown?.active ??
            schedRes?.settings?.emergencyKillSwitch
        );
        setLockdownActive(isLocked);
        onLockdownStatusChange?.(isLocked);
        setError('');
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || 'Unable to load SafeGuard schedules.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [onLockdownStatusChange, reloadTick]);

  const handleToggleLockdown = async (nextActive) => {
    setLockdownBusy(true);
    setError('');
    try {
      await toggleSafeGuardLockdown(nextActive, lockdownReason);
      setLockdownActive(nextActive);
      setLockdownConfirmArmed(false);
      onLockdownStatusChange?.(nextActive);
      showToast?.(
        nextActive
          ? 'Emergency Internet Lockdown activated across SafeGuard.'
          : 'Emergency Internet Lockdown lifted.',
        nextActive ? 'warning' : 'success'
      );
      await loadData();
    } catch (err) {
      setError(err?.message || 'Failed to update Emergency Internet Lockdown.');
      showToast?.(err?.message || 'Lockdown update failed.', 'error');
    } finally {
      setLockdownBusy(false);
    }
  };

  const toggleDay = (dayId) => {
    setForm((prev) => {
      const exists = prev.daysOfWeek.includes(dayId);
      const next = exists
        ? prev.daysOfWeek.filter((d) => d !== dayId)
        : [...prev.daysOfWeek, dayId].sort((a, b) => a - b);
      return { ...prev, daysOfWeek: next };
    });
  };

  const handleSubmitSchedule = async (e) => {
    e.preventDefault();
    setError('');

    if (!form.name.trim()) {
      setError('Schedule name is required.');
      return;
    }
    if (form.daysOfWeek.length === 0) {
      setError('Select at least one day of the week.');
      return;
    }

    const targetCategories =
      form.action === 'block_social'
        ? ['social']
        : form.action === 'block_gambling'
          ? ['gambling']
          : form.action === 'block_adult_nsfw'
            ? ['adult_nsfw']
            : form.action === 'block_ads'
              ? ['ads_trackers', 'app_ad_sdks', 'social_meta_ads']
              : [];

    const payload = {
      name: form.name.trim(),
      action: form.action,
      daysOfWeek: form.daysOfWeek,
      days_of_week: form.daysOfWeek,
      startTime: form.startTime,
      start_time: form.startTime,
      endTime: form.endTime,
      end_time: form.endTime,
      timezone: form.timezone,
      clientId: form.clientId || null,
      client_id: form.clientId || null,
      targetCategories,
      target_categories: targetCategories,
      enabled: form.enabled
    };

    setSaving(true);
    try {
      if (editingId) {
        await updateSafeGuardSchedule(editingId, payload);
        showToast?.(`Updated schedule "${form.name.trim()}".`, 'success');
      } else {
        await createSafeGuardSchedule(payload);
        showToast?.(`Created schedule "${form.name.trim()}".`, 'success');
      }
      setEditingId(null);
      setForm(INITIAL_SCHEDULE_FORM);
      await loadData();
    } catch (err) {
      setError(err?.message || 'Failed to save schedule.');
      showToast?.(err?.message || 'Schedule save failed.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (sched) => {
    const daysRaw = sched.daysOfWeek ?? sched.days_of_week ?? [0, 1, 2, 3, 4, 5, 6];
    setEditingId(sched.id);
    setForm({
      name: sched.name || '',
      action: sched.action || 'block_all_internet',
      daysOfWeek: Array.isArray(daysRaw) ? daysRaw.map((d) => Number(d)) : [0, 1, 2, 3, 4, 5, 6],
      startTime: sched.startTime ?? sched.start_time ?? '23:00',
      endTime: sched.endTime ?? sched.end_time ?? '06:00',
      timezone: sched.timezone || 'Asia/Dhaka',
      clientId: sched.clientId ?? sched.client_id ?? '',
      enabled: sched.enabled !== false
    });
  };

  const handleToggleScheduleEnabled = async (sched, nextEnabled) => {
    setBusyId(sched.id);
    setError('');
    try {
      const days = sched.daysOfWeek ?? sched.days_of_week ?? [0, 1, 2, 3, 4, 5, 6];
      const targets = sched.targetCategories ?? sched.target_categories ?? [];
      await updateSafeGuardSchedule(sched.id, {
        name: sched.name,
        daysOfWeek: Array.isArray(days) ? days.map((d) => Number(d)) : [0, 1, 2, 3, 4, 5, 6],
        startTime: sched.startTime ?? sched.start_time ?? '23:00',
        endTime: sched.endTime ?? sched.end_time ?? '06:00',
        timezone: sched.timezone || 'Asia/Dhaka',
        action: sched.action || 'block_all_internet',
        targetCategories: Array.isArray(targets) ? targets : [],
        clientId: sched.clientId ?? sched.client_id ?? null,
        enabled: nextEnabled
      });
      showToast?.(`Schedule "${sched.name}" ${nextEnabled ? 'enabled' : 'paused'}.`, 'success');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Failed to toggle schedule.');
    } finally {
      setBusyId('');
    }
  };

  const handleDeleteSchedule = async (sched) => {
    setBusyId(sched.id);
    setError('');
    try {
      await deleteSafeGuardSchedule(sched.id);
      if (editingId === sched.id) {
        setEditingId(null);
        setForm(INITIAL_SCHEDULE_FORM);
      }
      showToast?.(`Removed schedule "${sched.name}".`, 'success');
      await loadData();
    } catch (err) {
      setError(err?.message || 'Could not remove schedule.');
    } finally {
      setBusyId('');
    }
  };

  const clientLabelById = (cid) => {
    if (!cid) return 'All Connected Devices';
    const found = clients.find((c) => c.id === cid);
    return found ? `${found.name} (${found.clientKey || found.ipAddress || found.id})` : cid;
  };

  return (
    <div className="space-y-5">
      {error && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </Alert>
      )}

      {/* 1. Emergency Internet Lockdown Card */}
      <Card className={lockdownActive ? 'border-rose-500/50 dark:border-rose-500/50' : ''}>
        <CardHeader>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <span
                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  lockdownActive
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-neutral-100 dark:bg-neutral-900 text-neutral-700 dark:text-neutral-300'
                }`}
              >
                {lockdownActive ? <ShieldOff className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
              </span>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle>Emergency Internet Lockdown (Kill-Switch)</CardTitle>
                  <Badge variant={lockdownActive ? 'destructive' : 'secondary'}>
                    {lockdownActive ? 'ACTIVE · ALL TRAFFIC BLOCKED' : 'Standby'}
                  </Badge>
                </div>
                <CardDescription className="mt-1">
                  Immediately drops all non-control-plane DNS resolution across connected clients while keeping tiwlo.com &amp; safe.tiwlo.com reachable.
                </CardDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {lockdownActive ? (
                <Button
                  variant="default"
                  disabled={lockdownBusy}
                  onClick={() => handleToggleLockdown(false)}
                >
                  {lockdownBusy ? 'Restoring…' : 'Lift Lockdown Now'}
                </Button>
              ) : lockdownConfirmArmed ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="destructive"
                    disabled={lockdownBusy}
                    onClick={() => handleToggleLockdown(true)}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {lockdownBusy ? 'Activating…' : 'Confirm Emergency Lockdown'}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={lockdownBusy}
                    onClick={() => setLockdownConfirmArmed(false)}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  variant="destructive"
                  disabled={lockdownBusy}
                  onClick={() => setLockdownConfirmArmed(true)}
                >
                  <ShieldOff className="h-3.5 w-3.5" />
                  Activate Lockdown
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <div className="max-w-lg">
            <label className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
              Lockdown Reason / Audit Note (Optional)
              <input
                value={lockdownReason}
                onChange={(e) => setLockdownReason(e.target.value)}
                placeholder="e.g. Bedtime enforcement, network containment, or maintenance"
                className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
              />
            </label>
          </div>
        </CardContent>
      </Card>

      {/* 2. Dedicated Inline Time-Schedule Builder */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>
                {editingId ? 'Edit DNS Time Schedule' : 'Create Internet Schedule'}
              </CardTitle>
              <CardDescription className="mt-1">
                Configure timezone-aware schedules (supports overnight windows like 23:00 → 06:00).
              </CardDescription>
            </div>
            {editingId && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditingId(null);
                  setForm(INITIAL_SCHEDULE_FORM);
                }}
              >
                <X className="h-3.5 w-3.5" />
                Cancel Edit
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmitSchedule} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300 lg:col-span-2">
                Schedule Name
                <input
                  required
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Kids School Night Bedtime"
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                />
              </label>

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Enforcement Action
                <select
                  value={form.action}
                  onChange={(e) => setForm((p) => ({ ...p, action: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                >
                  {SCHEDULE_ACTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Client Scope
                <select
                  value={form.clientId}
                  onChange={(e) => setForm((p) => ({ ...p, clientId: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                >
                  <option value="">All Protected Devices</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.clientKey || c.ipAddress || c.clientType})
                    </option>
                  ))}
                </select>
              </label>

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                Start Time
                <input
                  required
                  type="time"
                  value={form.startTime}
                  onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs tabular-nums text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                />
              </label>

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                End Time
                <input
                  required
                  type="time"
                  value={form.endTime}
                  onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs tabular-nums text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                />
              </label>

              <label className="text-xs font-medium text-neutral-700 dark:text-neutral-300 lg:col-span-2">
                Timezone
                <select
                  value={form.timezone}
                  onChange={(e) => setForm((p) => ({ ...p, timezone: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-xl border border-neutral-200/80 bg-white px-3 text-xs text-neutral-900 outline-none focus:border-[#1ED760] dark:border-neutral-800 dark:bg-neutral-900 dark:text-white"
                >
                  {TIMEZONE_OPTIONS.map((tz) => (
                    <option key={tz} value={tz}>
                      {tz}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
                  Days of Week
                </span>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, daysOfWeek: [0, 1, 2, 3, 4, 5, 6] }))}
                    className="rounded-md border border-neutral-200 dark:border-neutral-800 px-2 py-0.5 text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
                  >
                    Every Day
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, daysOfWeek: [0, 1, 2, 3, 4] }))}
                    className="rounded-md border border-neutral-200 dark:border-neutral-800 px-2 py-0.5 text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
                  >
                    BD Weekdays (Sun–Thu)
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((p) => ({ ...p, daysOfWeek: [5, 6] }))}
                    className="rounded-md border border-neutral-200 dark:border-neutral-800 px-2 py-0.5 text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white cursor-pointer"
                  >
                    Fri–Sat
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {WEEKDAYS.map((day) => {
                  const selected = form.daysOfWeek.includes(day.id);
                  return (
                    <button
                      key={day.id}
                      type="button"
                      onClick={() => toggleDay(day.id)}
                      className={`h-8 min-w-[48px] rounded-lg border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#1ED760] bg-[#1ED760] text-black'
                          : 'border-neutral-200/80 bg-white text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
                <SafeGuardSwitch
                  checked={form.enabled}
                  label="Enable schedule"
                  onChange={(val) => setForm((p) => ({ ...p, enabled: val }))}
                />
                <span>Schedule enabled</span>
              </div>

              <Button type="submit" disabled={saving}>
                {editingId ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {saving ? 'Saving…' : editingId ? 'Save Schedule Changes' : 'Create Schedule'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 3. Active Schedules Cards */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <CardTitle>Active &amp; Configured Schedules ({schedules.length})</CardTitle>
              <CardDescription className="mt-1">
                GuardianScheduleAgent evaluates these rules against every incoming DNS packet.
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
          {schedules.length === 0 ? (
            <SafeGuardEmptyState
              icon={CalendarClock}
              title={loading ? 'Loading schedules…' : 'No internet schedules configured yet'}
              description="Create a bedtime, study-hours, or social-app schedule above to enforce time-windowed DNS policies."
              compact
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {schedules.map((sched) => {
                const days = Array.isArray(sched.daysOfWeek ?? sched.days_of_week)
                  ? (sched.daysOfWeek ?? sched.days_of_week).map((d) => Number(d))
                  : [];
                const start = sched.startTime ?? sched.start_time ?? '00:00';
                const end = sched.endTime ?? sched.end_time ?? '00:00';
                const actionDef = SCHEDULE_ACTIONS.find((a) => a.value === sched.action);
                const enabled = sched.enabled !== false;
                const activeNow = Boolean(sched.currentlyActive ?? sched.activeNow);
                const busy = busyId === sched.id;

                return (
                  <div
                    key={sched.id}
                    className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/50 dark:bg-neutral-900/40 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-neutral-950 dark:text-white truncate">
                            {sched.name}
                          </span>
                          {activeNow && <Badge variant="warning">Enforcing Now</Badge>}
                          <Badge variant={enabled ? 'brand' : 'secondary'}>
                            {enabled ? 'Enabled' : 'Paused'}
                          </Badge>
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                          {actionDef?.label || sched.action}
                        </p>
                      </div>

                      <SafeGuardSwitch
                        checked={enabled}
                        disabled={busy}
                        label={`Toggle schedule ${sched.name}`}
                        onChange={(val) => handleToggleScheduleEnabled(sched, val)}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300 tabular-nums">
                      <span className="inline-flex items-center gap-1 font-semibold">
                        <Clock className="h-3.5 w-3.5 text-[#1ED760]" />
                        {start} – {end}
                      </span>
                      <Badge variant="outline">{sched.timezone || 'Asia/Dhaka'}</Badge>
                      <Badge variant="secondary">
                        {clientLabelById(sched.clientId ?? sched.client_id)}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {WEEKDAYS.map((w) => (
                        <span
                          key={w.id}
                          className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                            days.includes(w.id)
                              ? 'bg-[#1ED760]/18 text-emerald-800 dark:text-[#1ED760]'
                              : 'bg-neutral-100 text-neutral-400 dark:bg-neutral-800 dark:text-neutral-500'
                          }`}
                        >
                          {w.label}
                        </span>
                      ))}
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-200/70 dark:border-neutral-800">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => startEdit(sched)}>
                        <Pencil className="h-3.5 w-3.5" />
                        Edit
                      </Button>
                      <SafeGuardInlineConfirm
                        label="Remove"
                        confirmLabel="Confirm Remove"
                        loading={busy}
                        onConfirm={() => handleDeleteSchedule(sched)}
                      />
                    </div>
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
