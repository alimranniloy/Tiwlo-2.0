import React, { useMemo, useState } from 'react';
import { Check, Copy, Shield, Trash2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '../../components/ui/shadcnPrimitives.jsx';

function buildSmoothPath(points) {
  if (!points || points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const cpX = (p0.x + p1.x) / 2;
    d += ` C ${cpX} ${p0.y}, ${cpX} ${p1.y}, ${p1.x} ${p1.y}`;
  }
  return d;
}

function formatCompactCount(val) {
  const num = Number(val || 0);
  if (num === 0) return '0';
  return new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1
  }).format(num);
}

/**
 * Interactive SVG dual-series Area + Bar chart for Allowed vs Blocked DNS traffic.
 */
export function SafeGuardTrafficChart({
  series = [],
  range = '24h',
  onRangeChange,
  loading = false,
  emptyMessage = 'No DNS queries recorded yet — connect a device to safe.tiwlo.com to see live traffic.'
}) {
  const [chartMode, setChartMode] = useState('area'); // 'area' | 'bar'
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const normalized = useMemo(() => {
    const raw = Array.isArray(series) ? series : [];
    const items = raw.map((pt, idx) => {
      const totalRaw = Number(pt.total ?? pt.totalQueries ?? pt.total_queries ?? 0) || 0;
      const blocked = Math.max(0, Number(pt.blocked ?? pt.blockedQueries ?? pt.blocked_queries ?? 0) || 0);
      const allowedExplicit = pt.allowed ?? pt.allowedQueries ?? pt.allowed_queries;
      const allowed = Math.max(
        0,
        allowedExplicit !== undefined && allowedExplicit !== null
          ? Number(allowedExplicit) || 0
          : Math.max(0, totalRaw - blocked)
      );
      const total = Math.max(totalRaw, allowed + blocked);
      return {
        idx,
        label: pt.label || pt.bucket || pt.hour || pt.date || `#${idx + 1}`,
        total,
        allowed,
        blocked,
        blockPct: total > 0 ? Math.round((blocked / total) * 1000) / 10 : 0
      };
    });

    const highest = Math.max(
      1,
      ...items.flatMap((d) => (chartMode === 'bar' ? [d.total, d.allowed, d.blocked] : [d.allowed, d.blocked]))
    );
    const totalSum = items.reduce((sum, d) => sum + d.total, 0);

    const chartLeft = 52;
    const chartRight = 576;
    const chartTop = 24;
    const chartBottom = 200;
    const width = chartRight - chartLeft;
    const height = chartBottom - chartTop;
    const step = items.length > 0 ? width / items.length : width;

    const plotted = items.map((item, idx) => {
      const x =
        items.length === 1
          ? chartLeft + width / 2
          : chartMode === 'bar'
            ? chartLeft + idx * step + step / 2
            : chartLeft + (idx * width) / Math.max(1, items.length - 1);
      const toY = (val) => chartBottom - Math.min(1, Math.max(0, val / highest)) * height;
      return {
        ...item,
        x,
        barSlotWidth: step,
        yAllowed: toY(item.allowed),
        yBlocked: toY(item.blocked),
        yTotal: toY(item.total)
      };
    });

    return { plotted, highest, totalSum, chartBottom, chartTop, chartLeft, chartRight };
  }, [series, chartMode]);

  const allowedPts = normalized.plotted.map((p) => ({ x: p.x, y: p.yAllowed }));
  const blockedPts = normalized.plotted.map((p) => ({ x: p.x, y: p.yBlocked }));
  const allowedLine = buildSmoothPath(allowedPts);
  const blockedLine = buildSmoothPath(blockedPts);
  const allowedArea =
    allowedPts.length > 1
      ? `${allowedLine} L ${allowedPts[allowedPts.length - 1].x} ${normalized.chartBottom} L ${allowedPts[0].x} ${normalized.chartBottom} Z`
      : '';
  const blockedArea =
    blockedPts.length > 1
      ? `${blockedLine} L ${blockedPts[blockedPts.length - 1].x} ${normalized.chartBottom} L ${blockedPts[0].x} ${normalized.chartBottom} Z`
      : '';

  const activePoint = hoveredIdx != null ? normalized.plotted[hoveredIdx] || null : null;
  const hasTraffic = normalized.plotted.length > 0 && normalized.totalSum > 0;

  return (
    <Card className="flex flex-col justify-between h-full">
      <CardHeader className="pb-3">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle>DNS Query &amp; Threat Interception Timeline</CardTitle>
            <CardDescription className="mt-1">
              Live Allowed vs Blocked DNS queries across DoH, DoT (:853), and UDP/TCP (:53)
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <div className="inline-flex items-center p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
              {[
                { id: 'area', label: 'Area' },
                { id: 'bar', label: 'Bars' }
              ].map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => {
                    setHoveredIdx(null);
                    setChartMode(mode.id);
                  }}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                    chartMode === mode.id
                      ? 'bg-white dark:bg-neutral-950 text-neutral-950 dark:text-white shadow-xs'
                      : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>

            {typeof onRangeChange === 'function' && (
              <div className="inline-flex items-center p-0.5 rounded-lg bg-neutral-100 dark:bg-neutral-900 border border-neutral-200/80 dark:border-neutral-800">
                {[
                  { id: '24h', label: '24 Hours' },
                  { id: '7d', label: '7 Days' }
                ].map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setHoveredIdx(null);
                      onRangeChange(opt.id);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                      range === opt.id
                        ? 'bg-[#1ED760] text-black font-semibold shadow-xs'
                        : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent>
        <div className="flex flex-wrap items-center gap-4 mb-3 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#1ED760]" />
            <span className="text-neutral-600 dark:text-neutral-300 font-medium">Allowed Queries</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500" />
            <span className="text-neutral-600 dark:text-neutral-300 font-medium">Blocked &amp; Threats</span>
          </div>
        </div>

        {!hasTraffic ? (
          <div className="h-[220px] rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 flex flex-col items-center justify-center px-6 text-center">
            <Shield className="h-7 w-7 text-neutral-400 dark:text-neutral-500 mb-2" />
            <p className="text-xs font-medium text-neutral-700 dark:text-neutral-300">
              {loading ? 'Loading live DNS query telemetry…' : 'No DNS traffic in selected window'}
            </p>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 mt-1 max-w-md">
              {emptyMessage}
            </p>
          </div>
        ) : (
          <div className="relative w-full h-[220px]">
            <svg viewBox="0 0 600 228" className="w-full h-full overflow-visible" preserveAspectRatio="none">
              <defs>
                <linearGradient id="sgAllowedAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#1ED760" stopOpacity="0.24" />
                  <stop offset="100%" stopColor="#1ED760" stopOpacity="0.01" />
                </linearGradient>
                <linearGradient id="sgBlockedAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#F43F5E" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#F43F5E" stopOpacity="0.01" />
                </linearGradient>
              </defs>

              {[
                { y: 24, val: normalized.highest },
                { y: 68, val: normalized.highest * 0.75 },
                { y: 112, val: normalized.highest * 0.5 },
                { y: 156, val: normalized.highest * 0.25 },
                { y: 200, val: 0 }
              ].map((grid, idx) => (
                <g key={idx}>
                  <line
                    x1="48"
                    y1={grid.y}
                    x2="580"
                    y2={grid.y}
                    stroke="currentColor"
                    className="text-neutral-200/80 dark:text-neutral-800"
                    strokeDasharray={idx === 4 ? 'none' : '3 3'}
                    strokeWidth="1"
                  />
                  <text
                    x="42"
                    y={grid.y + 4}
                    textAnchor="end"
                    className="fill-neutral-400 dark:fill-neutral-500 text-[10px] font-medium tabular-nums"
                  >
                    {formatCompactCount(grid.val)}
                  </text>
                </g>
              ))}

              {chartMode === 'area' && (
                <>
                  {allowedPts.length > 1 && <path d={allowedArea} fill="url(#sgAllowedAreaGrad)" />}
                  {blockedPts.length > 1 && <path d={blockedArea} fill="url(#sgBlockedAreaGrad)" />}
                  {allowedPts.length > 1 && (
                    <path
                      d={allowedLine}
                      fill="none"
                      stroke="#1ED760"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                  {blockedPts.length > 1 && (
                    <path
                      d={blockedLine}
                      fill="none"
                      stroke="#F43F5E"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}
                </>
              )}

              {normalized.plotted.map((pt, idx) => {
                const isHovered = hoveredIdx === idx;
                const showXLabel =
                  normalized.plotted.length <= 8 ||
                  idx === 0 ||
                  idx === normalized.plotted.length - 1 ||
                  idx % Math.ceil(normalized.plotted.length / 6) === 0;
                const slotWidth = Math.max(8, Math.min(28, pt.barSlotWidth * 0.72));
                const singleBarW = Math.max(3, Math.floor((slotWidth - 2) / 2));

                return (
                  <g
                    key={`${pt.label}-${idx}`}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredIdx(idx)}
                    onMouseLeave={() => setHoveredIdx(null)}
                    onClick={() => setHoveredIdx(isHovered ? null : idx)}
                  >
                    {isHovered && (
                      <line
                        x1={pt.x}
                        y1="20"
                        x2={pt.x}
                        y2="200"
                        stroke="currentColor"
                        className="text-neutral-300 dark:text-neutral-700"
                        strokeWidth="1"
                      />
                    )}

                    <rect
                      x={pt.x - Math.max(10, pt.barSlotWidth / 2)}
                      y="18"
                      width={Math.max(20, pt.barSlotWidth)}
                      height="190"
                      fill="transparent"
                    />

                    {chartMode === 'bar' ? (
                      <>
                        <rect
                          x={pt.x - singleBarW - 1}
                          y={pt.yAllowed}
                          width={singleBarW}
                          height={Math.max(0, 200 - pt.yAllowed)}
                          rx="2"
                          fill="#1ED760"
                          opacity={hoveredIdx == null || isHovered ? 0.92 : 0.45}
                        />
                        <rect
                          x={pt.x + 1}
                          y={pt.yBlocked}
                          width={singleBarW}
                          height={Math.max(0, 200 - pt.yBlocked)}
                          rx="2"
                          fill="#F43F5E"
                          opacity={hoveredIdx == null || isHovered ? 0.95 : 0.45}
                        />
                      </>
                    ) : (
                      <>
                        <circle
                          cx={pt.x}
                          cy={pt.yAllowed}
                          r={isHovered ? 5 : 3}
                          fill="#1ED760"
                          stroke="#ffffff"
                          strokeWidth="1.5"
                        />
                        <circle
                          cx={pt.x}
                          cy={pt.yBlocked}
                          r={isHovered ? 5 : 3}
                          fill="#F43F5E"
                          stroke="#ffffff"
                          strokeWidth="1.5"
                        />
                      </>
                    )}

                    {showXLabel && (
                      <text
                        x={pt.x}
                        y="218"
                        textAnchor="middle"
                        className="fill-neutral-400 dark:fill-neutral-500 text-[10px] font-medium"
                      >
                        {pt.label}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {activePoint && (
              <div
                className="absolute pointer-events-none z-20 -translate-x-1/2 -translate-y-full"
                style={{
                  left: `${Math.min(82, Math.max(18, (activePoint.x / 600) * 100))}%`,
                  top: `${Math.max(18, (Math.min(activePoint.yAllowed, activePoint.yBlocked) / 228) * 100)}%`
                }}
              >
                <div className="bg-neutral-950 text-white border border-neutral-800 px-3 py-2 rounded-lg shadow-lg text-xs whitespace-nowrap space-y-1">
                  <p className="text-[11px] font-semibold text-neutral-300 border-b border-neutral-800 pb-1">
                    {activePoint.label} · {activePoint.total.toLocaleString()} queries
                  </p>
                  <div className="flex items-center justify-between gap-4 tabular-nums">
                    <span className="flex items-center gap-1.5 text-neutral-300">
                      <span className="w-2 h-2 rounded-full bg-[#1ED760]" /> Allowed
                    </span>
                    <span className="font-semibold text-white">{activePoint.allowed.toLocaleString()}</span>
                  </div>
                  <div className="flex items-center justify-between gap-4 tabular-nums">
                    <span className="flex items-center gap-1.5 text-neutral-300">
                      <span className="w-2 h-2 rounded-full bg-rose-500" /> Blocked
                    </span>
                    <span className="font-semibold text-rose-300">
                      {activePoint.blocked.toLocaleString()} ({activePoint.blockPct}%)
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Horizontal percentage bar list for Top Blocked Domains and Top Clients.
 */
export function SafeGuardHorizontalBarList({
  title,
  subtitle,
  items = [],
  accent = 'rose',
  emptyTitle = 'No data recorded yet',
  emptyDescription = 'Connect a device to safe.tiwlo.com to populate this breakdown.',
  onItemClick,
  headerRight = null
}) {
  const normalized = useMemo(() => {
    const raw = Array.isArray(items) ? items : [];
    const maxVal = Math.max(
      1,
      ...raw.map((item) => Number(item.count ?? item.totalQueries ?? item.blocked ?? item.queries ?? item.value ?? 0) || 0)
    );
    const totalVal = raw.reduce(
      (sum, item) => sum + Math.max(0, Number(item.count ?? item.totalQueries ?? item.blocked ?? item.queries ?? item.value ?? 0) || 0),
      0
    );
    return raw.map((item, idx) => {
      const value = Math.max(0, Number(item.count ?? item.totalQueries ?? item.blocked ?? item.queries ?? item.value ?? 0) || 0);
      const label = item.label || item.domain || item.name || item.clientName || item.clientIp || item.ip || `#${idx + 1}`;
      const blockedMeta = item.blockedQueries != null ? `${Number(item.blockedQueries).toLocaleString()} blocked` : '';
      const sublabel = item.sublabel || item.reason || item.category || item.agentName || blockedMeta || item.clientIp || item.ip || '';
      const pct = totalVal > 0 ? Math.round((value / totalVal) * 1000) / 10 : 0;
      const barWidthPct = Math.max(4, Math.round((value / maxVal) * 100));
      return { ...item, key: item.id || `${label}-${idx}`, label, sublabel, value, pct, barWidthPct };
    });
  }, [items]);

  const barClass =
    accent === 'emerald'
      ? 'bg-[#1ED760]'
      : accent === 'sky'
        ? 'bg-sky-500'
        : accent === 'amber'
          ? 'bg-amber-500'
          : 'bg-rose-500';

  return (
    <Card className="flex flex-col justify-between h-full">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <CardTitle>{title}</CardTitle>
            {subtitle && <CardDescription className="mt-1">{subtitle}</CardDescription>}
          </div>
          {headerRight}
        </div>
      </CardHeader>
      <CardContent>
        {normalized.length === 0 ? (
          <SafeGuardEmptyState title={emptyTitle} description={emptyDescription} compact />
        ) : (
          <div className="space-y-3">
            {normalized.map((row) => (
              <div
                key={row.key}
                onClick={onItemClick ? () => onItemClick(row) : undefined}
                className={`space-y-1.5 rounded-lg p-1.5 -mx-1.5 transition-colors ${
                  onItemClick ? 'cursor-pointer hover:bg-neutral-50 dark:hover:bg-neutral-900/70' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100 truncate">
                      {row.label}
                    </span>
                    {row.sublabel && (
                      <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                        {row.sublabel}
                      </Badge>
                    )}
                  </div>
                  <div className="shrink-0 tabular-nums text-right">
                    <span className="font-semibold text-neutral-950 dark:text-white">
                      {row.value.toLocaleString()}
                    </span>
                    <span className="ml-1.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                      ({row.pct}%)
                    </span>
                  </div>
                </div>
                <div className="h-1.5 w-full rounded-full bg-neutral-100 dark:bg-neutral-800 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${barClass}`}
                    style={{ width: `${row.barWidthPct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function SafeGuardSwitch({ checked, onChange, disabled = false, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange?.(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? 'border-[#1ED760] bg-[#1ED760]'
          : 'border-neutral-300 bg-neutral-200 dark:border-neutral-700 dark:bg-neutral-800'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

export function SafeGuardEmptyState({
  icon: Icon = Shield,
  title = 'No data available',
  description = '',
  action = null,
  compact = false
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center rounded-xl border border-dashed border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/40 text-center ${
        compact ? 'px-4 py-6' : 'px-6 py-10'
      }`}
    >
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-neutral-100 dark:bg-neutral-800 text-neutral-500 dark:text-neutral-400 mb-2.5">
        <Icon className="h-5 w-5" />
      </div>
      <p className="text-xs font-semibold text-neutral-800 dark:text-neutral-200">{title}</p>
      {description && (
        <p className="mt-1 max-w-md text-[11px] leading-relaxed text-neutral-500 dark:text-neutral-400">
          {description}
        </p>
      )}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

/**
 * Two-step inline confirmation button without any modal or window.confirm.
 */
export function SafeGuardInlineConfirm({
  label = 'Delete',
  confirmLabel = 'Confirm',
  disabled = false,
  loading = false,
  variant = 'outline',
  onConfirm
}) {
  const [armed, setArmed] = useState(false);

  if (armed) {
    return (
      <div className="inline-flex items-center gap-1">
        <Button
          size="sm"
          variant="destructive"
          disabled={disabled || loading}
          onClick={async () => {
            try {
              await onConfirm?.();
            } finally {
              setArmed(false);
            }
          }}
        >
          {loading ? 'Working…' : confirmLabel}
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => setArmed(false)}
        >
          Cancel
        </Button>
      </div>
    );
  }

  return (
    <Button
      size="sm"
      variant={variant}
      disabled={disabled || loading}
      onClick={() => setArmed(true)}
      className="text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
    >
      <Trash2 className="h-3.5 w-3.5" />
      {label}
    </Button>
  );
}

export function SafeGuardCopyButton({ value, label = 'Copy', size = 'sm', onCopied }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(String(value));
      setCopied(true);
      onCopied?.();
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback hidden textarea copy if clipboard API is restricted
      try {
        const el = document.createElement('textarea');
        el.value = String(value);
        el.setAttribute('readonly', '');
        el.style.position = 'absolute';
        el.style.left = '-9999px';
        document.body.appendChild(el);
        el.select();
        document.execCommand('copy');
        el.remove();
        setCopied(true);
        onCopied?.();
        window.setTimeout(() => setCopied(false), 1800);
      } catch {
        // ignore copy failures
      }
    }
  };

  return (
    <Button type="button" size={size} variant="outline" onClick={handleCopy}>
      {copied ? <Check className="h-3.5 w-3.5 text-[#1ED760]" /> : <Copy className="h-3.5 w-3.5" />}
      <span>{copied ? 'Copied' : label}</span>
    </Button>
  );
}
