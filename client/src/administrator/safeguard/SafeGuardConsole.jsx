import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  FileSearch,
  Globe,
  Laptop,
  Package,
  ShieldAlert,
  ShieldCheck,
  Sliders
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CardContent
} from '../../components/ui/shadcnPrimitives.jsx';
import AdvancedPage from './AdvancedPage.jsx';
import ClientsSetupPage from './ClientsSetupPage.jsx';
import FirewallAgentsPage from './FirewallAgentsPage.jsx';
import LogsPage from './LogsPage.jsx';
import OverviewPage from './OverviewPage.jsx';
import PackagesPage from './PackagesPage.jsx';
import SchedulesPage from './SchedulesPage.jsx';
import WebsiteRulesPage from './WebsiteRulesPage.jsx';
import {
  DEFAULT_SAFE_HOST,
  SAFEGUARD_SUBVIEWS,
  resolveSafeGuardSubView
} from './safeGuardApi.js';

const SUBVIEW_ICONS = {
  overview: Activity,
  packages: Package,
  websites: Globe,
  schedules: CalendarClock,
  firewall: ShieldAlert,
  clients: Laptop,
  logs: FileSearch,
  advanced: Sliders
};

export default function SafeGuardConsole({
  activeSubView,
  onNavigate,
  onBackToDashboard,
  showToast,
  currentUser
}) {
  const [localSubView, setLocalSubView] = useState(activeSubView || 'safeguard');
  const [lockdownActive, setLockdownActive] = useState(false);

  const effectiveView = activeSubView || localSubView;
  const activeKey = resolveSafeGuardSubView(effectiveView);

  const handleNavigate = (targetView) => {
    setLocalSubView(targetView);
    if (typeof onNavigate === 'function') {
      onNavigate(targetView);
    }
  };

  const renderActivePage = () => {
    const commonProps = {
      onNavigate: handleNavigate,
      showToast,
      currentUser,
      onLockdownStatusChange: setLockdownActive
    };

    switch (activeKey) {
      case 'packages':
        return <PackagesPage {...commonProps} />;
      case 'websites':
        return <WebsiteRulesPage {...commonProps} />;
      case 'schedules':
        return <SchedulesPage {...commonProps} />;
      case 'firewall':
        return <FirewallAgentsPage {...commonProps} />;
      case 'clients':
        return <ClientsSetupPage {...commonProps} />;
      case 'logs':
        return <LogsPage {...commonProps} />;
      case 'advanced':
        return <AdvancedPage {...commonProps} />;
      case 'overview':
      default:
        return <OverviewPage {...commonProps} />;
    }
  };

  return (
    <div className="space-y-5">
      {/* Dedicated SafeGuard Header & Sub-Navigation */}
      <Card>
        <CardContent className="pt-4 sm:pt-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1ED760]/15 text-emerald-700 dark:text-[#1ED760] border border-[#1ED760]/30">
                <ShieldCheck className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-bold tracking-tight text-neutral-950 dark:text-white">
                    Tiwlo SafeGuard DNS &amp; Threat Shield
                  </h1>
                  <Badge variant="brand" className="font-mono">
                    {DEFAULT_SAFE_HOST}
                  </Badge>
                  {lockdownActive && (
                    <button
                      type="button"
                      onClick={() => handleNavigate('safeguard/schedules')}
                      className="cursor-pointer"
                    >
                      <Badge variant="destructive">
                        <AlertTriangle className="h-3 w-3" />
                        Lockdown Active
                      </Badge>
                    </button>
                  )}
                </div>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                  Encrypted DoH/DoT resolver, 4 autonomous defense agents, HaGeZi/AdGuard/@ghostery/adblocker filtering, and Anti-VPN enforcement.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="outline"
                onClick={() => handleNavigate('safeguard/clients')}
              >
                <Laptop className="h-3.5 w-3.5" />
                Connect Device
              </Button>
              {typeof onBackToDashboard === 'function' && (
                <Button size="sm" variant="outline" onClick={onBackToDashboard}>
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Admin Overview
                </Button>
              )}
            </div>
          </div>

          {/* 8-Page Pill Sub-Navigation Bar */}
          <nav
            aria-label="SafeGuard Sub-Navigation"
            className="flex flex-wrap items-center gap-1.5 rounded-xl bg-neutral-100/80 p-1.5 border border-neutral-200/80 dark:bg-neutral-900 dark:border-neutral-800"
          >
            {SAFEGUARD_SUBVIEWS.map((item) => {
              const Icon = SUBVIEW_ICONS[item.key] || Activity;
              const isActive = activeKey === item.key;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs transition-all cursor-pointer ${
                    isActive
                      ? 'bg-[#1ED760] text-black font-semibold shadow-xs'
                      : 'text-neutral-600 hover:bg-white/80 hover:text-neutral-950 font-medium dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </CardContent>
      </Card>

      {/* Active Dedicated Sub-Page */}
      <div>{renderActivePage()}</div>
    </div>
  );
}
