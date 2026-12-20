import { applicationFetch as fetch } from './api/graphqlTransport.js';
import React, { useState, useEffect, Suspense, lazy } from 'react';
import Sidebar from './components/Sidebar';
import Header from './components/Header';
import ToastNotification from './components/ToastNotification';
import SecurityChallengeGate from './components/SecurityChallengeGate';
import LoginLocationCapture from './components/LoginLocationCapture';
import FreeStoreAttribution from './components/FreeStoreAttribution';
import LandingPage from './landing/LandingPage';
import LoginView from './views/LoginView';
import CreateAccountView from './views/CreateAccountView';
import { ArrowLeft, RefreshCw, ShieldAlert } from 'lucide-react';
import TiwloPageLoader, { TiwloTopSyncBar } from './components/TiwloUniqueLoader';
import { isAuthSubdomain, isDashboardSubdomain, isMailSubdomain, isTPanelSubdomain, isNewsSiteHost, getConfiguredNewsDomain, getAuthUrl, getMainAppUrl, getMailUrl, getDashboardUrl, getUidsDashboardUrl, getTPanelUrl } from './utils/navigation';
import {
  getPlatformUrl,
  PLATFORM_DOMAIN,
  FREE_SUBDOMAIN_DOMAIN,
  PICK_DASHBOARD_URL,
  isStorefrontSubdomainHost
} from './config/platformConfig';
import { updateSeoMetadata } from './utils/seo';
import { isVerificationRouteAllowed } from './verification/access';
import { initVisitorTracker, trackPageView, stopVisitorTracker } from './utils/visitorTracker';
import {
  requestExitImpersonationSession,
  stripImpersonationFromUser
} from './utils/impersonationSession';

// Dedicated Dashboards (Code-Split via React.lazy)
const CloudDashboard = lazy(() => import('./dashboards/cloud/CloudDashboard'));
const EcommerceDashboard = lazy(() => import('./dashboards/ecommerce/EcommerceDashboard'));

// Dedicated Page Views (Code-Split via React.lazy)
const ProductsView = lazy(() => import('./views/ProductsView'));
const CategoriesView = lazy(() => import('./views/CategoriesView'));
const InventoryView = lazy(() => import('./views/InventoryView'));
const PurchasesView = lazy(() => import('./views/PurchasesView'));
const SalesView = lazy(() => import('./views/SalesView'));
const StoreReviewsView = lazy(() => import('./views/StoreReviewsView'));
const CustomersView = lazy(() => import('./views/CustomersView'));
const SuppliersView = lazy(() => import('./views/SuppliersView'));
const StaffManagementView = lazy(() => import('./views/StaffManagementView'));
const HRManagementView = lazy(() => import('./views/HRManagementView'));
const ReportsView = lazy(() => import('./views/ReportsView'));
const AnalyticsView = lazy(() => import('./views/AnalyticsView'));
const SystemView = lazy(() => import('./views/SystemView'));
const AddProductView = lazy(() => import('./views/AddProductView'));
const POSView = lazy(() => import('./views/POSView'));
const StoreSettingsView = lazy(() => import('./views/StoreSettingsView'));
const StoreDomainSettingsView = lazy(() => import('./views/StoreDomainSettingsView'));
const SubscriptionOverviewView = lazy(() => import('./views/SubscriptionOverviewView'));
const PricingPlansView = lazy(() => import('./views/PricingPlansView'));
const HelpSupportView = lazy(() => import('./views/HelpSupportView'));
const MobileHelpSupportView = lazy(() => import('./views/MobileHelpSupportView'));
const AccountDisabledView = lazy(() => import('./views/AccountDisabledView'));
const SecurityCheckupView = lazy(() => import('./views/SecurityCheckupView'));
const AddressVerificationView = lazy(() => import('./views/AddressVerificationView'));
const UserProfileSettingsView = lazy(() => import('./views/UserProfileSettingsView'));
const UserTwoFactorView = lazy(() => import('./views/UserTwoFactorView'));
const UserSessionsView = lazy(() => import('./views/UserSessionsView'));
const UserTeamManagementView = lazy(() => import('./views/UserTeamManagementView'));
const LegalPolicyView = lazy(() => import('./views/LegalPolicyView'));
const DeleteAccountView = lazy(() => import('./views/DeleteAccountView'));
const NotFoundView = lazy(() => import('./views/NotFoundView'));
const UnavailablePage = lazy(() => import('./components/UnavailablePage'));
const StoreSuspendedPage = lazy(() => import('./components/StoreSuspendedPage'));
const AdminDashboard = lazy(() => import('./administrator').then(m => ({ default: m.AdminDashboard })));

// TiwloMart / TiwiMart eCommerce Multi-Vendor Theme
const TiwiMart = lazy(() => import('./themes/TiwiMart/TiwiMart'));

// Tiwi Social Media Web Experience (/tiwi)
const TiwiSocialWeb = lazy(() => import('./social-web'));

// Tiwi Outlook Email Experience (/email, /mail)
const TiwiOutlookEmail = lazy(() => import('./email-web'));

// Tiwlo Discord Bot & Community Manager (/discord)
const DiscordBotManager = lazy(() => import('./discord-web'));

// uids.app Subdomain Landing Page (/subdomain, /uidis, /uids)
const SubdomainLanding = lazy(() => import('./subdomain'));
const UidsAuthorizationView = lazy(() => import('./subdomain/UidsAuthorizationView'));

// Tiwlo Studio Music Level & Distribution Landing Page (/studio)
const TiwloStudioLanding = lazy(() => import('./studio/landing-page'));

// UIDis.app / OneProfile Identity & Website Dashboard (/oneprofile, /one-profile)
const OneProfileDashboard = lazy(() => import('./oneprofile'));

// Cross-device Identity Verification Flow (/verification)
const VerificationFlow = lazy(() => import('./verification'));
const IdentityRequiredView = lazy(() => import('./verification/IdentityRequiredView'));

// Integrated News Portal (dailybulletin.site / configured custom domain / /newsroom)
const NewsPortalApp = lazy(() => import('./news/NewsPortalApp'));

// Live Support AI Widget
const LiveSupportWidget = lazy(() => import('./support/ai/LiveSupportWidget'));

// Code-Split Modals
const AddProductModal = lazy(() => import('./components/modals/AddProductModal'));
const EditProductModal = lazy(() => import('./components/modals/EditProductModal'));
const DeleteConfirmModal = lazy(() => import('./components/modals/DeleteConfirmModal'));
const NewSaleModal = lazy(() => import('./components/modals/NewSaleModal'));
const NewPurchaseModal = lazy(() => import('./components/modals/NewPurchaseModal'));
const ScanBarcodeModal = lazy(() => import('./components/modals/ScanBarcodeModal'));
const ImportCsvModal = lazy(() => import('./components/modals/ImportCsvModal'));
const GenerateReportModal = lazy(() => import('./components/modals/GenerateReportModal'));
const PrintBarcodeModal = lazy(() => import('./components/modals/PrintBarcodeModal'));

const API_BASE = '/api';

const getSavedSelectedStore = () => {
  try {
    return JSON.parse(sessionStorage.getItem('tiwlo.selectedStore') || 'null');
  } catch (e) {
    return null;
  }
};

// Return paths must remain on the first-party app and must not route back to auth.
const getSafeRedirectTarget = (value) => {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  try {
    const platformUrl = new URL(getPlatformUrl());
    const dashboardUrl = new URL(getDashboardUrl());
    const identityDashboardUrl = new URL(`https://${FREE_SUBDOMAIN_DOMAIN}`);
    const target = new URL(value, platformUrl);
    const isRelative = value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\');
    const pickDashboardUrl = new URL(PICK_DASHBOARD_URL);
    const isConfiguredDashboard = target.origin === dashboardUrl.origin ||
      target.origin === identityDashboardUrl.origin ||
      target.origin === pickDashboardUrl.origin;
    const isAllowedOrigin = target.origin === platformUrl.origin || isConfiguredDashboard;
    if (!isRelative && !isConfiguredDashboard) {
      return null;
    }
    if (!isAllowedOrigin || /^\/(login|signin|create-account|register|signup)(\/|$)/i.test(target.pathname)) {
      return null;
    }
    return isConfiguredDashboard
      ? target.toString()
      : `${target.pathname}${target.search}${target.hash}`;
  } catch (e) {
    return null;
  }
};

const getSafeReturnToTarget = (value) => {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  if (value === 'pick://auth/callback' || value === 'tiwlo://auth/callback') {
    return value;
  }
  try {
    const target = new URL(value);
    const platformUrl = new URL(getPlatformUrl());
    const dashboardUrl = new URL(getDashboardUrl());
    const identityDashboardUrl = new URL(`https://${FREE_SUBDOMAIN_DOMAIN}`);
    const mainAppUrl = new URL(getMainAppUrl());
    const uidsDashboardUrl = new URL(getUidsDashboardUrl());
    const mailUrl = new URL(getMailUrl());
    const tpanelUrl = new URL(getTPanelUrl());
    const pickDashboardUrl = new URL(PICK_DASHBOARD_URL);
    const configuredNewsHost = getConfiguredNewsDomain();
    const isAllowedOrigin = [
      platformUrl.origin,
      dashboardUrl.origin,
      identityDashboardUrl.origin,
      mainAppUrl.origin,
      uidsDashboardUrl.origin,
      mailUrl.origin,
      tpanelUrl.origin,
      pickDashboardUrl.origin,
      `https://${configuredNewsHost}`,
      `https://www.${configuredNewsHost}`,
      'https://dailybulletin.site',
      'https://www.dailybulletin.site'
    ].includes(target.origin);
    const isLocalTarget = target.protocol === 'http:' &&
      (target.hostname === 'localhost' || target.hostname.endsWith('.localhost'));
    if ((target.protocol !== 'https:' && !isLocalTarget) || !isAllowedOrigin ||
        /^\/(login|signin|create-account|register|signup)(\/|$)/i.test(target.pathname)) {
      return null;
    }
    return target.toString();
  } catch (e) {
    return null;
  }
};

const isUidsAuthorizationTarget = (value) => {
  try {
    const target = new URL(value);
    return target.origin === new URL(getUidsDashboardUrl()).origin &&
      target.pathname === '/authorize';
  } catch {
    return false;
  }
};

const getSafeRedirectPath = (value) => {
  const target = getSafeRedirectTarget(value);
  if (!target || target.startsWith('http')) return null;
  return target;
};

export default function App() {
  // Clean Standard URL Routing Support: /login, /create-store/*, /dashboard, /products, /store, etc. (NO HASH #)
  const getTabFromUrl = () => {
    try {
      const hostname = window.location.hostname;
      const pathname = window.location.pathname.replace(/^\/+|\/+$/g, '');
      const searchParams = new URLSearchParams(window.location.search);
      const restoreToken = searchParams.get('token');
      const isOneProfilePath = pathname === 'oneprofile' || pathname.startsWith('oneprofile/') ||
        pathname === 'one-profile' || pathname.startsWith('one-profile/');
      const isUidsAuthorizationPath = pathname === 'authorize' && isDashboardSubdomain();
      const isTpanelPath = pathname === 'tpanel' || pathname.startsWith('tpanel/');
      const isUidsLandingRoot = hostname.toLowerCase() === FREE_SUBDOMAIN_DOMAIN &&
        !pathname && !searchParams.has('web_sso_return_to');

      // Remove legacy session-token handoffs from the URL without trusting them.
      if (searchParams.has('auth_token')) {
        searchParams.delete('auth_token');
        const cleanQuery = searchParams.toString();
        const cleanUrl = window.location.pathname + (cleanQuery ? `?${cleanQuery}` : '');
        window.history.replaceState(null, '', cleanUrl);
      }

      if (
        isNewsSiteHost(hostname) ||
        pathname === 'newsroom' ||
        pathname.startsWith('newsroom/') ||
        pathname === 'dailybulletin'
      ) {
        return 'newsroom';
      }

      if (isOneProfilePath && !isDashboardSubdomain()) {
        window.location.replace(`${getDashboardUrl(window.location.pathname)}${window.location.search}${window.location.hash}`);
        return 'oneprofile';
      }

      if (isUidsLandingRoot) return 'subdomain';
      if (isUidsAuthorizationPath) return 'uids-authorize';

      if (isDashboardSubdomain() && (!pathname || pathname === 'dashboard')) {
        window.history.replaceState(null, '', `/oneprofile${window.location.search}${window.location.hash}`);
        return 'oneprofile';
      }

      if (isMailSubdomain() &&
          ['login', 'signin', 'create-account', 'register', 'signup'].includes(pathname)) {
        const isRegistration = ['create-account', 'register', 'signup'].includes(pathname);
        const authPath = isRegistration ? '/create-account' : '/login';
        const authQuery = new URLSearchParams(window.location.search);
        authQuery.delete('mail_return');
        authQuery.set('return_to', getMailUrl(
          window.location.pathname + window.location.search + window.location.hash
        ));
        window.location.replace(getAuthUrl(`${authPath}?${authQuery.toString()}`));
        return isRegistration ? 'create-account' : 'login';
      }

      // TPanel & File Manager Lockdown Detection (Subdomain, Path, or Query)
      const isTpanelRoute = !isAuthSubdomain() && (
        isTPanelSubdomain() ||
        isTpanelPath ||
        pathname === 'file-manager' ||
        pathname.startsWith('file-manager/') ||
        searchParams.get('panel') === 'tpanel' ||
        searchParams.get('tab') === 'tpanel' ||
        searchParams.get('view') === 'tpanel' ||
        searchParams.get('tab') === 'file-manager' ||
        searchParams.get('view') === 'file-manager'
      );

      if (isTpanelRoute) {
        return 'tpanel';
      }

      if (pathname === 'verification' || pathname.startsWith('verification/')) {
        if (isVerificationRouteAllowed(
          pathname,
          window.location.hash,
          window.history.state
        )) {
          return 'verification';
        }
        window.history.replaceState(null, '', '/identity');
        return 'identity';
      }
      if (pathname === 'identity') {
        return 'identity';
      }
      if (pathname === 'address-verification') {
        return 'address-verification';
      }
      if (pathname === 'identity-required') {
        return 'identity-required';
      }

      // Check if user is navigating on the configured authentication subdomain.
      if (isAuthSubdomain()) {
        const isExplicitLogout = searchParams.get('logout') === '1';
        if (isExplicitLogout) {
          try {
            localStorage.removeItem('stockpro_session');
            localStorage.removeItem('stockpro_user');
            sessionStorage.clear();
            sessionStorage.setItem('tiwlo_explicit_logout', '1');
          } catch (e) {}
          return 'login';
        }

        if (isDashboardSubdomain()) {
          const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
          if (!hasSession) {
            const returnTo = getDashboardUrl('/oneprofile');
            window.location.replace(getAuthUrl(`/login?return_to=${encodeURIComponent(returnTo)}`));
            return 'login';
          }
        }

        if (pathname === 'create-account' || pathname === 'register' || pathname === 'signup' || pathname === 'create-store' || pathname.startsWith('create-store/') ||
          searchParams.get('view') === 'register' || searchParams.get('view') === 'create-account' || searchParams.get('view') === 'signup' || searchParams.get('view') === 'create-store') {
          return 'create-account';
        }
        return 'login';
      }

      const isLegacyMailPath = pathname === 'email' || pathname.startsWith('email/') ||
        pathname === 'mail' || pathname.startsWith('mail/');
      if (isLegacyMailPath) {
        const mailPath = pathname.replace(/^(email|mail)(?=\/|$)/, '');
        window.location.replace(`${getMailUrl(mailPath)}${window.location.search}${window.location.hash}`);
        return 'email';
      }
      if (isMailSubdomain()) return 'email';
      if (isStorefrontSubdomainHost(hostname)) return 'store';

      // Store Route Detection on the main platform.
      const isStoreRoute = pathname === 'store' || pathname.startsWith('store/');
      if (isStoreRoute) {
        return 'store';
      }

      // Check if user is in post-restoration Security Checkup flow
      const checkupPending = sessionStorage.getItem('tiwlo_security_checkup_pending') || localStorage.getItem('tiwlo_security_checkup_pending');
      if (pathname === 'security-checkup' || (checkupPending && pathname !== 'login')) {
        if (restoreToken) {
          sessionStorage.setItem('tiwlo_pending_checkup_token', restoreToken);
        }
        return 'security-checkup';
      }

      // Handle account restore token from email links
      if (pathname === 'account-restore') {
        const token = restoreToken;
        if (token) {
          sessionStorage.setItem('tiwlo_pending_restore_token', token);
        }
        const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
        const bannedSaved = sessionStorage.getItem('tiwlo_banned_info') || localStorage.getItem('tiwlo_banned_info');
        if (bannedSaved) {
          window.history.replaceState(null, '', '/account-disabled');
          return 'account-disabled';
        }
        // If not logged in, must log in first to verify identity
        if (!hasSession) {
          window.location.replace(getAuthUrl(`/login?restore_token=${encodeURIComponent(token || '')}`));
          return 'login';
        }
      }

      // If user account is marked as disabled, persistently hold on account-disabled page until sign-out
      const bannedSaved = sessionStorage.getItem('tiwlo_banned_info') || localStorage.getItem('tiwlo_banned_info');
      if (bannedSaved) {
        window.history.replaceState(null, '', '/account-disabled');
        return 'account-disabled';
      }

      // If unauthenticated user attempts to visit /account-disabled directly without logging in:
      // Redirect to login
      if (pathname === 'account-disabled' || pathname === 'disabled') {
        if (!bannedSaved) {
          window.location.replace(getAuthUrl('/login'));
          return 'login';
        }
        return 'account-disabled';
      }

      // Main domain routes:
      if (pathname) {
        if (pathname === 'administrator' || pathname === 'admin' || pathname.startsWith('administrator/') || pathname.startsWith('admin/')) {
          const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
          if (!hasSession) return 'administrator';
          try {
            const u = JSON.parse(localStorage.getItem('stockpro_user'));
            const isAdminActor = u?.role === 'admin' || u?.role === 'super_admin' || u?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com';
            if (isAdminActor) {
              return 'administrator';
            }
          } catch (e) {}
          // Unauthorized user attempting to access /admin -> strictly redirect to /
          window.history.replaceState(null, '', '/');
          return 'dashboard';
        }
        if (pathname === 'landing' || pathname === 'home') return 'landing';

        if (pathname === 'login' || pathname === 'signin') {
          if (isAuthSubdomain()) return 'login';
          const authParams = new URLSearchParams();
          for (const key of [
            'logout',
            'return_to',
            'sso_login',
            'mail_return',
            'restore_token',
            'expired',
            'social_flow',
            'pick_account',
            'pick_delivery',
            'pick_code_challenge',
            'pick_state'
          ]) {
            if (searchParams.has(key)) authParams.set(key, searchParams.get(key));
          }
          if (isDashboardSubdomain() && !authParams.has('return_to')) {
            authParams.set('return_to', `${window.location.origin}/oneprofile`);
          } else if (!authParams.has('return_to')) {
            const redirectPath = getSafeRedirectPath(searchParams.get('redirect'));
            if (redirectPath) authParams.set('redirect', redirectPath);
          }
          const query = authParams.toString();
          window.location.replace(getAuthUrl(`/login${query ? `?${query}` : ''}`));
          return 'login';
        }

        if (pathname === 'create-account' || pathname === 'register' || pathname === 'signup' || pathname === 'create-store' || pathname.startsWith('create-store/')) {
          if (isAuthSubdomain()) return 'create-account';
          const registrationParams = new URLSearchParams();
          for (const key of [
            'redirect',
            'return_to',
            'sso_login',
            'mail_return',
            'pick_account',
            'pick_delivery',
            'pick_code_challenge',
            'pick_state'
          ]) {
            if (searchParams.has(key)) registrationParams.set(key, searchParams.get(key));
          }
          if (isDashboardSubdomain()) {
            if (!registrationParams.has('return_to')) {
              registrationParams.set('return_to', `${window.location.origin}/oneprofile`);
            }
            registrationParams.set('sso_login', '1');
          }
          const registrationQuery = registrationParams.toString();
          window.location.replace(getAuthUrl(`/create-account${registrationQuery ? `?${registrationQuery}` : ''}`));
          return 'create-account';
        }

        if (pathname === 'ecommerce' || pathname === 'store-dashboard' || pathname === 'ecommerce-dashboard') return 'ecommerce-dashboard';
        if (pathname === 'cloud') return 'cloud';
        if (pathname === 'dashboard') return 'dashboard';
        if (pathname === 'cloud/services' || pathname === 'workspace-hub') return 'cloud/services';
        if (pathname === 'cloud/online-store' || pathname === 'my-online-store') return 'cloud/online-store';
        if (pathname === 'cloud/create-store') return 'cloud/create-store';
        if (pathname === 'cloud/marketplace' || pathname.startsWith('cloud/marketplace/')) return pathname;
        if (pathname === 'cloud/create-droplet' || pathname === 'create-droplet') return 'cloud/create-droplet';
        if (pathname === 'cloud/droplets' || pathname.startsWith('cloud/droplets/') || pathname === 'my-droplets') {
          return pathname === 'my-droplets' ? 'cloud/droplets' : pathname;
        }
        if (pathname === 'cloud/images' || pathname === 'images') return 'cloud/images';
        if (pathname === 'cloud/snapshots' || pathname === 'snapshots') return 'cloud/snapshots';
        if (pathname === 'cloud/backups' || pathname === 'backups') return 'cloud/backups';
        if (pathname === 'cloud/volumes' || pathname === 'volumes') return 'cloud/volumes';
        if (pathname === 'cloud/kubernetes' || pathname === 'kubernetes') return 'cloud/kubernetes';
        if (pathname === 'cloud/identity') return 'cloud/identity';
        if (pathname === 'cloud/whatsapp' || pathname.startsWith('cloud/whatsapp/')) return 'cloud/whatsapp';
        if (pathname === 'cloud/help' || pathname.startsWith('cloud/help/')) return pathname;
        if (pathname === 'cloud/domains') return 'cloud/domains';
        if (pathname === 'cloud/workspace' || pathname.startsWith('cloud/workspace/')) {
          return pathname.slice('cloud/'.length);
        }
        if (pathname === 'cloud/profile-settings' || pathname.startsWith('cloud/profile-settings/')) {
          return pathname.slice('cloud/'.length);
        }
        if (pathname === 'cloud/active-sessions') return 'active-sessions';
        if (pathname === 'cloud/two-factor-auth') return 'two-factor-auth';
        if (pathname === 'cloud/team-management') return 'team-management';
        if (pathname === 'domains') return 'domains';
        if (pathname === 'store') return 'store';
        if (pathname === 'pos') return 'pos';
        if (pathname === 'subscription' || pathname === 'storage') return 'subscription';
        if (pathname === 'pricing' || pathname === 'upgrade' || pathname === 'plans') return 'pricing';
        if (pathname === 'products') return 'products';
        if (pathname === 'categories') return 'categories';
        if (pathname === 'inventory') return 'inventory';
        if (pathname === 'purchases') return 'purchases';
        if (pathname === 'sales') return 'sales';
        if (pathname === 'courier' || pathname === 'couriers') return 'courier';
        if (pathname === 'customers') return 'customers';
        if (pathname === 'suppliers') return 'suppliers';
        if (pathname === 'staff' || pathname === 'staff-management') return 'staff-management';
        if (pathname === 'hr' || pathname === 'hr-management') return 'hr-management';
        if (pathname === 'reports') return 'reports';
        if (pathname === 'analytics') return 'analytics';
        if (pathname === 'settings') return 'settings';
        if (pathname === 'domain-settings' || pathname === 'store-domains') return 'domain-settings';
        if (pathname === 'store-settings') return 'store-settings';
        if (pathname === 'store-identity') return 'store-identity';
        if (pathname === 'store-banners') return 'store-banners';
        if (pathname === 'store-pages' || pathname === 'store-settings/pages') return 'store-pages';
        if (pathname === 'store-reviews' || pathname === 'reviews') return 'store-reviews';
        if (pathname === 'payments' || pathname === 'payment-shipping' || pathname === 'payments-shipping') return 'payments';
        if (pathname === 'shipping' || pathname === 'shipping-settings') return 'shipping';
        if (pathname === 'promotions' || pathname === 'promo-codes' || pathname === 'marketing/promotions') return 'promotions';
        if (pathname === 'help-support/mobile' || pathname === 'mobile-help-support' || pathname === 'support/mobile') return 'mobile-help-support';
        if (pathname === 'help' || pathname === 'support' || pathname === 'help-support') return 'help-support';
        if (pathname.startsWith('help-support/')) return pathname;
        if (pathname.startsWith('support/')) return `help-support/${pathname.replace(/^support\//, '')}`;
        if (pathname === 'tickets' || pathname === 'support-tickets') return 'help-support/tickets';
        if (pathname === 'create-ticket') return 'help-support/create-ticket';
        if (pathname === 'inbox' || pathname === 'support-inbox') return 'help-support/inbox';
        if (pathname === 'help-center') return 'help-support/help-center';
        if (pathname === 'guides') return 'help-support/guides';
        if (pathname === 'add-product') return 'add-product';
        if (pathname === 'workspace' || pathname.startsWith('workspace/')) return pathname;
        if (pathname === 'marketplace' || pathname.startsWith('marketplace/')) return pathname;
        if (pathname === 'whatsapp-automation' || pathname.startsWith('whatsapp-automation/')) return 'whatsapp-automation';
        if (pathname === 'tiwi' || pathname.startsWith('tiwi/') || pathname === 'social' || pathname.startsWith('social/')) return 'tiwi';
        if (pathname === 'email' || pathname.startsWith('email/') || pathname === 'mail' || pathname.startsWith('mail/')) return 'email';
        if (pathname === 'discord' || pathname.startsWith('discord/')) {
          const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
          if (!hasSession) {
            const redirectParam = encodeURIComponent('/' + pathname + (window.location.search || ''));
            window.location.replace(getAuthUrl(`/login?redirect=${redirectParam}`));
            return 'login';
          }
          return 'discord';
        }

        if (pathname === 'billing' || pathname.startsWith('billing/') || pathname === 'cloud/billing' || pathname.startsWith('cloud/billing/')) {
          return 'billing';
        }

        if (pathname === 'studio' || pathname.startsWith('studio/')) {
          return 'studio';
        }

        if (pathname === 'subdomain' || pathname.startsWith('subdomain/') || pathname === 'subdomains' || pathname === 'uidis' || pathname === 'uidis.app' || pathname.startsWith('uidis/') || pathname === 'uids' || pathname === 'uids.app' || pathname.startsWith('uids/')) {
          return 'subdomain';
        }

        if (pathname === 'oneprofile' || pathname.startsWith('oneprofile/') || pathname === 'one-profile' || pathname.startsWith('one-profile/') || pathname === 'uids/dashboard') {
          return 'oneprofile';
        }

        if (pathname === 'privacy-policy' || pathname === 'privacy') return 'privacy-policy';
        if (pathname === 'terms' || pathname === 'terms-of-service') return 'terms';
        if (pathname === 'cookie-policy' || pathname === 'cookies') return 'cookie-policy';
        if (pathname === 'security-policy' || pathname === 'security') return 'security-policy';
        if (pathname === 'delete-account' || pathname === 'account-deletion') return 'delete-account';

        if (pathname === 'profile-settings' || pathname.startsWith('profile-settings/')) {
          return pathname;
        }
        if (pathname === 'user-settings' || pathname === 'account-settings') {
          return 'profile-settings';
        }
        if (pathname.startsWith('user-settings/')) {
          return `profile-settings/${pathname.slice('user-settings/'.length)}`;
        }
        if (pathname.startsWith('account-settings/')) {
          return `profile-settings/${pathname.slice('account-settings/'.length)}`;
        }
        if (pathname === 'two-factor-auth') return 'two-factor-auth';
        if (pathname === 'active-sessions' || pathname === 'sessions') return 'active-sessions';
        if (pathname === 'team-management') return 'team-management';

        // Unrecognized route -> 404
        return 'not-found';
      }

      if (searchParams.get('mode') === 'mobile_app' || searchParams.get('source') === 'tiwi_mobile_app' || searchParams.get('sso_token')) {
        return 'mobile-help-support';
      }
      if (searchParams.get('tab') === 'billing' || searchParams.get('view') === 'billing') {
        return 'billing';
      }
      if (searchParams.get('tab') === 'tiwi' || searchParams.get('view') === 'tiwi' || searchParams.get('view') === 'social') {
        return 'tiwi';
      }
      if (searchParams.get('tab') === 'studio' || searchParams.get('view') === 'studio') {
        return 'studio';
      }
      if (searchParams.get('tab') === 'verification' || searchParams.get('view') === 'verification') {
        window.history.replaceState(null, '', '/identity');
        return 'identity';
      }
      if (searchParams.get('tab') === 'subdomain' || searchParams.get('view') === 'subdomain' || searchParams.get('view') === 'uidis') {
        return 'subdomain';
      }
      if (searchParams.get('view') === 'landing') return 'landing';
      if (searchParams.get('view') === 'login') {
        window.location.replace(getAuthUrl('/login'));
        return 'login';
      }
      if (searchParams.get('view') === 'register' || searchParams.get('view') === 'create-account' || searchParams.get('view') === 'signup' || searchParams.get('view') === 'create-store') {
        window.location.replace(getAuthUrl('/create-account'));
        return 'create-account';
      }
      if (searchParams.get('view') === 'store' || searchParams.get('theme') === 'TiwiMart') {
        return 'store';
      }
      const tabParam = searchParams.get('tab');
      if (tabParam) {
        if (tabParam === 'user-settings' || tabParam === 'account-settings') return 'profile-settings';
        if (tabParam.startsWith('user-settings/')) return `profile-settings/${tabParam.slice('user-settings/'.length)}`;
        if (tabParam.startsWith('account-settings/')) return `profile-settings/${tabParam.slice('account-settings/'.length)}`;
        return tabParam;
      }

      if (!pathname && isStorefrontSubdomainHost(hostname)) {
        return 'store';
      }
    } catch (e) {}

    // Check if real active session exists in storage when visiting root '/'
    const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
    if (hasSession) {
      try {
        const u = JSON.parse(localStorage.getItem('stockpro_user'));
        if (u?.role === 'admin' || u?.role === 'super_admin' || u?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com') {
          window.history.replaceState(null, '', '/administrator');
          return 'administrator';
        }
      } catch (e) {}
      return 'dashboard';
    }
    return 'landing';
  };

  const [activeTab, setActiveTab] = useState(getTabFromUrl);
  useEffect(() => {
    updateSeoMetadata();
  }, [activeTab]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const pathLower = String(window.location.pathname || '/').toLowerCase();
    const isStorefront =
      isStorefrontSubdomainHost() ||
      activeTab === 'store' ||
      activeTab === 'newsroom' ||
      isNewsSiteHost() ||
      pathLower === '/store' ||
      pathLower.startsWith('/store/') ||
      pathLower === '/s' ||
      pathLower.startsWith('/s/');
    const isAdminRoute =
      activeTab === 'administrator' ||
      activeTab === 'admin' ||
      pathLower === '/admin' ||
      pathLower.startsWith('/admin/') ||
      pathLower === '/administrator' ||
      pathLower.startsWith('/administrator/');

    if (isStorefront || isAdminRoute) {
      stopVisitorTracker();
      return undefined;
    }

    initVisitorTracker();
    trackPageView({
      path: `${window.location.pathname}${window.location.search}`,
      title: document.title || activeTab,
    });
    return undefined;
  }, [activeTab]);
  const [ssoInitData, setSsoInitData] = useState(null);
  const [bannedAccountInfo, setBannedAccountInfo] = useState(() => {
    try {
      const saved = sessionStorage.getItem('tiwlo_banned_info') || localStorage.getItem('tiwlo_banned_info');
      return saved ? JSON.parse(saved) : null;
    } catch (e) {
      return null;
    }
  });

  const [dashboardLoading, setDashboardLoading] = useState(() => {
    try {
      const pathname = window.location.pathname.replace(/^\/+|\/+$/g, '');
      const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
      return pathname === 'dashboard' || (pathname === '' && hasSession);
    } catch (e) {
      return false;
    }
  });

  // Instant clean URL tab navigation without any '#' hash
  const handleTabChange = (rawTabId) => {
    const tabId = rawTabId === 'user-settings' || rawTabId === 'account-settings'
      ? 'profile-settings'
      : (typeof rawTabId === 'string' && rawTabId.startsWith('user-settings/')
        ? `profile-settings/${rawTabId.slice('user-settings/'.length)}`
        : (typeof rawTabId === 'string' && rawTabId.startsWith('account-settings/')
          ? `profile-settings/${rawTabId.slice('account-settings/'.length)}`
          : rawTabId));
    if (tabId === 'address-verification') {
      const addressUrl = new URL(getAddressVerificationUrl(currentUser));
      if (addressUrl.origin !== window.location.origin) {
        redirectAfterAuthentication(addressUrl.toString());
        return;
      }
      setActiveTab('address-verification');
      window.history.pushState(null, '', `${addressUrl.pathname}${addressUrl.search}`);
      return;
    }
    if (tabId === 'verification') {
      const returnTo = getSafeReturnToTarget(new URLSearchParams(window.location.search).get('return_to'));
      const verificationQuery = returnTo ? `?return_to=${encodeURIComponent(returnTo)}` : '';
      setActiveTab('verification');
      window.history.pushState(
        { identityVerificationStarted: true },
        '',
        `/verification${verificationQuery}`
      );
      return;
    }
    if (tabId === 'dashboard' && window.location.hostname.toLowerCase() === FREE_SUBDOMAIN_DOMAIN) {
      window.location.replace(`${window.location.origin}/oneprofile`);
      return;
    }
    if (
      (tabId === 'oneprofile' || tabId === 'one-profile' ||
        (typeof tabId === 'string' && (tabId.startsWith('oneprofile/') || tabId.startsWith('one-profile/')))) &&
      window.location.hostname.toLowerCase() === FREE_SUBDOMAIN_DOMAIN
    ) {
      window.location.replace(`${window.location.origin}/oneprofile`);
      return;
    }
    if (tabId === 'login' || tabId === 'signin') {
      if (!isAuthSubdomain()) {
        const path = window.location.pathname;
        const publicPaths = new Set(['/', '/landing', '/home', '/login', '/signin']);
        const isDashboardOrigin = isDashboardSubdomain();
        const isMailOrigin = isMailSubdomain();
        const returnTo = isDashboardOrigin
          ? `${window.location.origin}/oneprofile`
          : `${getMainAppUrl(path)}${window.location.search}`;
        const redirect = isDashboardOrigin
          ? `?return_to=${encodeURIComponent(`${window.location.origin}/oneprofile`)}`
          : (isMailOrigin
            ? `?return_to=${encodeURIComponent(getMailUrl(window.location.pathname + window.location.search + window.location.hash))}`
            : `?redirect=${encodeURIComponent(publicPaths.has(path) && window.location.hostname.toLowerCase() !== FREE_SUBDOMAIN_DOMAIN ? '' : returnTo)}`);
        window.location.replace(getAuthUrl(`/login${redirect}`));
        return;
      }
      setActiveTab('login');
      const authParams = new URLSearchParams(window.location.search);
      const loginQuery = [
        'redirect',
        'return_to',
        'sso_login',
        'mail_return',
        'restore_token',
        'expired',
        'pick_account',
        'pick_delivery',
        'pick_code_challenge',
        'pick_state'
      ]
        .filter((key) => authParams.has(key))
        .map((key) => [key, authParams.get(key)]);
      const loginSearch = new URLSearchParams(loginQuery).toString();
      window.history.pushState(null, '', `/login${loginSearch ? `?${loginSearch}` : ''}`);
      return;
    }
    if (tabId === 'create-account' || tabId === 'register' || tabId === 'signup' || tabId === 'create-store' || (typeof tabId === 'string' && tabId.startsWith('create-store/'))) {
      if (!isAuthSubdomain()) {
        const isDashboardOrigin = isDashboardSubdomain();
        const isMailOrigin = isMailSubdomain();
        const returnTo = isDashboardOrigin ? `${window.location.origin}/oneprofile` : null;
        const query = isDashboardOrigin
          ? `?return_to=${encodeURIComponent(`${window.location.origin}/oneprofile`)}&sso_login=1`
          : (isMailOrigin
            ? `?return_to=${encodeURIComponent(getMailUrl(window.location.pathname + window.location.search + window.location.hash))}`
            : (returnTo ? `?redirect=${encodeURIComponent(returnTo)}` : ''));
        window.location.replace(getAuthUrl(`/create-account${query}`));
        return;
      }
      setActiveTab('create-account');
      const authParams = new URLSearchParams(window.location.search);
      const signupQuery = [
        'redirect',
        'return_to',
        'sso_login',
        'mail_return',
        'pick_account',
        'pick_delivery',
        'pick_code_challenge',
        'pick_state'
      ]
        .filter((key) => authParams.has(key))
        .map((key) => [key, authParams.get(key)]);
      const signupSearch = new URLSearchParams(signupQuery).toString();
      window.history.pushState(null, '', `/create-account${signupSearch ? `?${signupSearch}` : ''}`);
      return;
    }

    if (tabId === 'tiwi' || (typeof tabId === 'string' && tabId.startsWith('tiwi'))) {
      setActiveTab('tiwi');
      if (!window.location.pathname.startsWith('/tiwi')) {
        window.history.pushState(null, '', '/tiwi');
      }
      return;
    }

    if (tabId === 'email' || (typeof tabId === 'string' && tabId.startsWith('email')) || tabId === 'mail') {
      if (!isMailSubdomain()) {
        window.location.assign(getMailUrl());
        return;
      }
      setActiveTab('email');
      return;
    }

    if (
      tabId === 'tpanel' ||
      tabId === 'file-manager' ||
      (typeof tabId === 'string' && (tabId.startsWith('tpanel/') || tabId.startsWith('file-manager/')))
    ) {
      setActiveTab('tpanel');
      const panelPath = `/${tabId.replace(/^\/+/, '')}`;
      if (window.location.pathname !== panelPath) {
        window.history.pushState(null, '', panelPath);
      }
      return;
    }

    if (tabId === 'cloud' || (typeof tabId === 'string' && tabId.startsWith('cloud/'))) {
      setActiveTab(tabId);
      const targetCloudPath = `/${tabId}`;
      if (window.location.pathname !== targetCloudPath) {
        window.history.pushState(null, '', targetCloudPath);
      }
      return;
    }

    if (tabId === 'whatsapp-automation' || (typeof tabId === 'string' && tabId.startsWith('whatsapp-automation/'))) {
      const hasSession = !!currentUser || (!!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user'));
      if (!hasSession) {
        window.location.replace(getAuthUrl('/login?redirect=%2Fwhatsapp-automation'));
        return;
      }
      setActiveTab('whatsapp-automation');
      if (!window.location.pathname.startsWith('/whatsapp-automation')) {
        window.history.pushState(null, '', '/whatsapp-automation');
      }
      return;
    }

    if (tabId === 'discord' || (typeof tabId === 'string' && tabId.startsWith('discord'))) {
      const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
      if (!hasSession) {
        window.location.replace(getAuthUrl('/login?redirect=%2Fdiscord'));
        return;
      }
      setActiveTab('discord');
      if (!window.location.pathname.startsWith('/discord')) {
        window.history.pushState(null, '', '/discord');
      }
      return;
    }

    if (tabId === 'subdomain' || (typeof tabId === 'string' && (tabId.startsWith('subdomain') || tabId.startsWith('uidis')))) {
      setActiveTab('subdomain');
      if (!window.location.pathname.startsWith('/subdomain') && !window.location.pathname.startsWith('/uidis')) {
        window.history.pushState(null, '', '/subdomain');
      }
      return;
    }

    if (tabId === 'billing' || (typeof tabId === 'string' && (tabId.startsWith('billing') || tabId.startsWith('cloud/billing')))) {
      setActiveTab('billing');
      const targetBillingPath = (tabId.startsWith('billing/') || tabId.startsWith('cloud/billing/'))
        ? `/${tabId}`
        : '/billing';
      if (window.location.pathname !== targetBillingPath) {
        window.history.pushState(null, '', targetBillingPath);
      }
      return;
    }

    if (tabId === 'studio' || (typeof tabId === 'string' && tabId.startsWith('studio'))) {
      setActiveTab('studio');
      if (!window.location.pathname.startsWith('/studio')) {
        window.history.pushState(null, '', '/studio');
      }
      return;
    }

    if (tabId === 'oneprofile' || (typeof tabId === 'string' && (tabId.startsWith('oneprofile') || tabId.startsWith('one-profile')))) {
      if (!isDashboardSubdomain()) {
        const dashboardPath = tabId === 'oneprofile' ? '/oneprofile' : `/${tabId.replace(/^\/+/, '')}`;
        window.location.replace(getDashboardUrl(dashboardPath));
        return;
      }
      setActiveTab('oneprofile');
      if (!window.location.pathname.startsWith('/oneprofile')) {
        window.history.pushState(null, '', '/oneprofile');
      }
      return;
    }

    if ((tabId === 'dashboard' || tabId === 'workspace') && activeTab !== 'dashboard' && activeTab !== 'workspace') {
      setDashboardLoading(true);
    }
    setActiveTab(tabId === 'dashboard' ? 'workspace' : tabId);
    try {
      const targetPath = tabId === 'landing'
        ? '/'
        : (tabId === 'dashboard' || tabId === 'workspace'
          ? '/workspace'
          : (tabId === 'administrator'
            ? '/administrator'
            : (tabId === 'account-disabled'
              ? '/account-disabled'
              : (tabId === 'security-checkup'
                ? '/security-checkup'
                : (tabId === 'not-found' ? window.location.pathname : `/${tabId}`)))));
      if (window.location.pathname !== targetPath) {
        window.history.pushState(null, '', targetPath);
      }
    } catch (e) {}
  };

  // Sync state on browser back/forward buttons
  useEffect(() => {
    const handleUrlChange = () => {
      const current = getTabFromUrl();
      setActiveTab(current);
    };
    window.addEventListener('popstate', handleUrlChange);
    return () => {
      window.removeEventListener('popstate', handleUrlChange);
    };
  }, []);

  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [publicStoreSettings, setPublicStoreSettings] = useState(null);
  const [publicStorefrontLoading, setPublicStorefrontLoading] = useState(
    () => activeTab === 'store' && isStorefrontSubdomainHost()
  );
  const [publicStorefrontError, setPublicStorefrontError] = useState('');
  const [publicStorefrontSuspended, setPublicStorefrontSuspended] = useState(null);
  const [publicStorePlanId, setPublicStorePlanId] = useState(null);
  const [subcategories, setSubcategories] = useState([]);
  const [customers, setCustomers] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [stats, setStats] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [activities, setActivities] = useState([]);
  const [loading, setLoading] = useState(false);
  const [dataLoadError, setDataLoadError] = useState('');
  const [manualReload, setManualReload] = useState(false);

  useEffect(() => {
    if (activeTab !== 'store' || !isStorefrontSubdomainHost()) return undefined;

    let cancelled = false;
    fetch(`${API_BASE}/public/storefront`)
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (response.status === 402 || data?.storeSuspended) {
          return { suspendedPayload: data };
        }
        if (!response.ok) throw new Error(data.error || `Storefront request failed with HTTP ${response.status}`);
        if (!Array.isArray(data.products) || !Array.isArray(data.categories) ||
            !data.settings || typeof data.settings !== 'object') {
          throw new Error('The storefront returned an invalid response.');
        }
        return data;
      })
      .then(data => {
        if (cancelled) return;
        if (data?.suspendedPayload) {
          setPublicStorefrontSuspended(data.suspendedPayload);
          setPublicStorefrontError('');
          return;
        }
        setPublicStorefrontSuspended(null);
        setProducts(data.products);
        setCategories(data.categories);
        setPublicStoreSettings(data.settings);
        setPublicStorePlanId(data?.store?.planId || data?.settings?.planId || null);
      })
      .catch(error => {
        if (!cancelled) setPublicStorefrontError(error.message || 'Could not load this storefront.');
      })
      .finally(() => {
        if (!cancelled) setPublicStorefrontLoading(false);
      });

    return () => { cancelled = true; };
  }, [activeTab]);

  // Manual Reload Handler with smooth minimum duration
  const handleReloadData = async () => {
    setManualReload(true);
    try {
      const loaded = await loadData();
      showToast(
        loaded ? 'Inventory & POS data reloaded.' : 'Some data could not be refreshed.',
        loaded ? 'success' : 'error'
      );
    } catch (e) {
      showToast('Error refreshing data', 'error');
    } finally {
      setTimeout(() => setManualReload(false), 600);
    }
  };

  // Filters & Search
  const [globalSearch, setGlobalSearch] = useState('');
  const [tableSearch, setTableSearch] = useState('');
  const [tableCategory, setTableCategory] = useState('All Categories');

  // Modals state
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState(null);

  const [isSaleModalOpen, setIsSaleModalOpen] = useState(false);
  const [isPurchaseModalOpen, setIsPurchaseModalOpen] = useState(false);
  const [isBarcodeModalOpen, setIsBarcodeModalOpen] = useState(false);
  const [selectedBarcodeSku, setSelectedBarcodeSku] = useState(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isPrintBarcodeModalOpen, setIsPrintBarcodeModalOpen] = useState(false);
  const [selectedPrintBarcodeProduct, setSelectedPrintBarcodeProduct] = useState(null);

  // Toast Notification state
  const [toast, setToast] = useState(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const showToast = (message, type = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  // Real Multi-Store Authentication & Session State
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const saved = localStorage.getItem('stockpro_user');
      return saved ? stripImpersonationFromUser(JSON.parse(saved)) : null;
    } catch (e) {
      return null;
    }
  });
  const [verifiedImpersonation, setVerifiedImpersonation] = useState(null);
  const [selectedStore, setSelectedStore] = useState(getSavedSelectedStore);
  const [storeSelectionReady, setStoreSelectionReady] = useState(() => !getSavedSelectedStore()?.tiwiId);

  // Cross-subdomain auth shares a cookie scoped to the configured platform domain.
  const [authChecking, setAuthChecking] = useState(() => {
    if (isStorefrontSubdomainHost()) return false;
    const searchParams = new URLSearchParams(window.location.search);
    const isUidsLandingRoot = window.location.hostname.toLowerCase() === FREE_SUBDOMAIN_DOMAIN &&
      window.location.pathname.replace(/^\/+|\/+$/g, '') === '' &&
      !searchParams.has('web_sso_return_to');
    return searchParams.get('logout') !== '1' && !isUidsLandingRoot;
  });

  // Initial Cross-Subdomain Handshake & Cookie Session Auto-Discovery
  useEffect(() => {
    let isMounted = true;

    if (isStorefrontSubdomainHost()) {
      setAuthChecking(false);
      return () => {
        isMounted = false;
      };
    }

    const isAuthHost = isAuthSubdomain();
    const searchParams = new URLSearchParams(window.location.search);
    const isUidsLandingRoot = window.location.hostname.toLowerCase() === FREE_SUBDOMAIN_DOMAIN &&
      window.location.pathname.replace(/^\/+|\/+$/g, '') === '' &&
      !searchParams.has('web_sso_return_to');

    if (isAuthHost && (searchParams.get('logout') === '1' || sessionStorage.getItem('tiwlo_explicit_logout') === '1')) {
      setAuthChecking(false);
      return () => {
        isMounted = false;
      };
    }
    if (
      isAuthHost &&
      (
        (searchParams.get('pick_account') === '1' &&
          searchParams.get('return_to') === 'pick://auth/callback') ||
        (searchParams.get('pick_delivery') === '1' &&
          searchParams.get('return_to') === 'pickdelivery://auth/callback')
      )
    ) {
      setAuthChecking(false);
      return () => {
        isMounted = false;
      };
    }

    const checkInitialSession = async () => {
      if (window.location.search.includes('logout=1')) {
        if (isMounted) setAuthChecking(false);
        return;
      }
      const initialPath = window.location.pathname.replace(/^\/+|\/+$/g, '');
      const returnTo = searchParams.get('return_to');
      const ssoLoginMode = searchParams.get('sso_login') === '1';
      const webSsoReturnTo = searchParams.get('web_sso_return_to');
      const isPlatformHost = window.location.hostname.toLowerCase() ===
        new URL(getMainAppUrl()).hostname.toLowerCase();
      if ((isDashboardSubdomain() || isPlatformHost) && webSsoReturnTo) {
        const safeReturnTo = getSafeReturnToTarget(webSsoReturnTo);
        if (!safeReturnTo) {
          window.location.replace(getAuthUrl('/login'));
          return;
        }
        const dashboardSessionToken = localStorage.getItem('stockpro_session');
        const redirectToDashboardBridge = () => {
          const dashboardBridge = new URL(getDashboardUrl('/oneprofile'));
          dashboardBridge.searchParams.set('web_sso_return_to', safeReturnTo);
          dashboardBridge.searchParams.set('web_sso_fallback', 'uids');
          window.location.replace(dashboardBridge.toString());
        };
        try {
          const headers = { 'Content-Type': 'application/json' };
          if (dashboardSessionToken) headers.Authorization = `Bearer ${dashboardSessionToken}`;
          const response = await fetch(`${API_BASE}/auth/sso/web-start`, {
            method: 'POST',
            credentials: 'include',
            headers,
            body: JSON.stringify({ return_to: safeReturnTo })
          });
          const result = await response.json().catch(() => ({}));
          if (!response.ok || typeof result.handoffUrl !== 'string' || typeof result.handoffCode !== 'string' || typeof result.sessionToken !== 'string') {
            if (isPlatformHost && response.status === 401) {
              redirectToDashboardBridge();
              return;
            }
            throw new Error(result.error || 'Could not continue to Tiwlo Mail.');
          }
          submitWebSsoHandoff(result.handoffUrl, result.handoffCode, result.sessionToken);
          return;
        } catch (error) {
          console.error('Dashboard web SSO handoff failed:', error);
          window.location.replace(
            `${getAuthUrl('/login')}?return_to=${encodeURIComponent(safeReturnTo)}&sso_login=1`
          );
          return;
        }
      }
      if (isAuthHost && returnTo && !ssoLoginMode && searchParams.get('social_flow') !== '1') {
        const bridgeUrl = `${getMainAppUrl('/api/auth/sso/web-start')}?return_to=${encodeURIComponent(returnTo)}`;
        window.location.replace(bridgeUrl);
        return;
      }
      const token = localStorage.getItem('stockpro_session');
      try {
        const res = await fetch(`${API_BASE}/auth/sync-session`, {
          credentials: 'include',
          headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });

        if (!res.ok) {
          console.error(`Session verification unavailable (HTTP ${res.status}).`);
          if (isMounted) setAuthChecking(false);
          return;
        }

        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.user) {
            if (isMounted) {
              if (data.sessionToken) {
                localStorage.setItem('stockpro_session', data.sessionToken);
              }
              const sanitizedUser = stripImpersonationFromUser(data.user);
              localStorage.setItem('stockpro_user', JSON.stringify(sanitizedUser));
              setVerifiedImpersonation(data.impersonation?.active ? data.impersonation : null);
              setCurrentUser(sanitizedUser);
              setAuthChecking(false);

              const isUidsAuthorizationRoute = isDashboardSubdomain() && initialPath === 'authorize';
              const safeReturnTo = getSafeReturnToTarget(returnTo);
              if (data.user.addressVerified !== true) {
                const addressUrl = new URL(getAddressVerificationUrl(data.user));
                if (isAuthHost || addressUrl.origin !== window.location.origin) {
                  redirectAfterAuthentication(addressUrl.toString());
                } else {
                  setActiveTab('address-verification');
                  window.history.replaceState(null, '', `${addressUrl.pathname}${addressUrl.search}`);
                }
                return;
              }
              if (data.user.identityVerificationRequired && !data.user.identityVerified && !isUidsAuthorizationRoute) {
                if (isAuthHost) {
                  if (isUidsAuthorizationTarget(safeReturnTo)) {
                    redirectAfterAuthentication(safeReturnTo);
                  } else {
                    const identityUrl = new URL(getMainAppUrl('/identity-required'));
                    if (safeReturnTo) identityUrl.searchParams.set('return_to', safeReturnTo);
                    redirectAfterAuthentication(identityUrl.toString());
                  }
                  return;
                }
                setActiveTab('identity-required');
                const identityQuery = safeReturnTo ? `?return_to=${encodeURIComponent(safeReturnTo)}` : '';
                window.history.replaceState(null, '', `/identity-required${identityQuery}`);
                return;
              }

              if (isAuthHost) {
                if (searchParams.get('mail_return') === '1') {
                  redirectAfterAuthentication(getMailUrl());
                  return;
                }
                const safeRedirect = getSafeRedirectPath(searchParams.get('redirect'));
                const isAdminActor = data.user.role === 'admin' || data.user.role === 'super_admin' || data.user.email?.toLowerCase().trim() === 'tiwloltd@gmail.com';
                const target = safeRedirect && !searchParams.has('dashboard')
                  ? safeRedirect
                  : (isAdminActor ? '/administrator' : null);
                redirectAfterAuthentication(
                  safeReturnTo || (target ? getMainAppUrl(target) : getMainAppUrl('/workspace'))
                );
                return;
              }

              if (isDashboardSubdomain() && !isUidsLandingRoot) {
                const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
                if (!path || path === 'dashboard' || path === 'workspace' || path === 'login') {
                  setActiveTab('oneprofile');
                  window.history.replaceState(null, '', '/oneprofile');
                  return;
                }
              }

              const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
              const currentParams = new URLSearchParams(window.location.search);
              const isTpanelRoute = isTPanelSubdomain() ||
                path === 'tpanel' || path.startsWith('tpanel/') ||
                path === 'file-manager' || path.startsWith('file-manager/') ||
                currentParams.get('panel') === 'tpanel' ||
                currentParams.get('tab') === 'tpanel' ||
                currentParams.get('view') === 'tpanel' ||
                currentParams.get('tab') === 'file-manager' ||
                currentParams.get('view') === 'file-manager';
              if (isTpanelRoute) {
                setActiveTab('tpanel');
                return;
              }
              if (isMailSubdomain()) {
                setActiveTab('email');
                return;
              }
              if (
                isNewsSiteHost() ||
                path === 'newsroom' ||
                path.startsWith('newsroom/') ||
                path === 'dailybulletin'
              ) {
                setActiveTab('newsroom');
                return;
              }
              if (isStorefrontSubdomainHost()) {
                setActiveTab('store');
                return;
              }
              const isAdminActor = data.user.role === 'admin' || data.user.role === 'super_admin' || data.user.email?.toLowerCase().trim() === 'tiwloltd@gmail.com';
              if (!isUidsLandingRoot && (path === '' || path === 'login' || path === 'landing')) {
                setActiveTab(isAdminActor ? 'administrator' : 'workspace');
                window.history.replaceState(null, '', isAdminActor ? '/administrator' : '/workspace');
              } else if (path === 'dashboard' || path === 'workspace') {
                setActiveTab('workspace');
                if (path === 'dashboard') {
                  window.history.replaceState(null, '', `/workspace${window.location.search}${window.location.hash}`);
                }
              } else if ((path === 'administrator' || path === 'admin' || path.startsWith('administrator/') || path.startsWith('admin/')) && !isAdminActor) {
                setActiveTab('workspace');
                window.history.replaceState(null, '', '/workspace');
              }
              return;
            }
          }
          if (data.isBanned && !isAuthHost && isMounted) {
            const banData = {
              email: data.email,
              name: data.name,
              avatar: data.avatar,
              storeName: data.storeName,
              tiwiId: data.tiwiId,
              banReason: data.banReason || 'Your account was disabled due to a violation of platform policies.'
            };
            localStorage.setItem('tiwlo_banned_info', JSON.stringify(banData));
            sessionStorage.setItem('tiwlo_banned_info', JSON.stringify(banData));
            localStorage.removeItem('stockpro_session');
            localStorage.removeItem('stockpro_user');
            setVerifiedImpersonation(data.impersonation?.active ? data.impersonation : null);
            setBannedAccountInfo(banData);
            setCurrentUser(null);
            setAuthChecking(false);
            setActiveTab('account-disabled');
            window.history.replaceState(null, '', '/account-disabled');
            return;
          }
        }
      } catch (err) {
        console.error('Session verification error:', err);
        if (isMounted) setAuthChecking(false);
        return;
      }

      if (isMounted) {
        localStorage.removeItem('stockpro_session');
        localStorage.removeItem('stockpro_user');
        setVerifiedImpersonation(null);
        setCurrentUser(null);
        setAuthChecking(false);
        if (isAuthHost) return;

        const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
        const currentParams = new URLSearchParams(window.location.search);
        const isTpanelRoute = window.location.hostname.toLowerCase().startsWith('tpanel.') ||
          path === 'tpanel' || path.startsWith('tpanel/') ||
          path === 'file-manager' || path.startsWith('file-manager/') ||
          currentParams.get('panel') === 'tpanel' ||
          currentParams.get('tab') === 'tpanel' ||
          currentParams.get('view') === 'tpanel' ||
          currentParams.get('tab') === 'file-manager' ||
          currentParams.get('view') === 'file-manager';
        if (isTpanelRoute) {
          setActiveTab('tpanel');
          return;
        }
        const isPublicPath = isNewsSiteHost() ||
          isStorefrontSubdomainHost() ||
          path === 'newsroom' || path.startsWith('newsroom/') || path === 'dailybulletin' ||
          (!isMailSubdomain() && path === '') || path === 'landing' || path === 'home' ||
          path === 'verification' || path.startsWith('verification/') ||
          path === 'store' || path.startsWith('store/') ||
          path === 'create-account' || path === 'register' || path === 'signup' ||
          path === 'create-store' || path.startsWith('create-store/') ||
          path === 'subdomain' || path.startsWith('subdomain/') || path === 'subdomains' ||
          path === 'uidis' || path === 'uidis.app' || path.startsWith('uidis/') ||
          path === 'uids' || path === 'uids.app' || path.startsWith('uids/') ||
          path === 'one-profile' || path.startsWith('one-profile/');

        if (!isPublicPath || (isDashboardSubdomain() && !isUidsLandingRoot)) {
          if (isMailSubdomain()) {
            const returnTo = getMailUrl(window.location.pathname + window.location.search + window.location.hash);
            const bridgeUrl = `${getMainAppUrl('/api/auth/sso/web-start')}?return_to=${encodeURIComponent(returnTo)}`;
            window.location.replace(bridgeUrl);
          } else {
            const requestedPath = window.location.pathname + window.location.search;
            const redirectQuery = isDashboardSubdomain()
              ? `return_to=${encodeURIComponent(window.location.origin + requestedPath)}`
              : `redirect=${encodeURIComponent(requestedPath)}`;
            window.location.replace(getAuthUrl(`/login${redirectQuery ? `?${redirectQuery}` : ''}`));
          }
        }
      }
    };

    checkInitialSession();

    return () => {
      isMounted = false;
    };
  }, []);

  // Real-Time 2-Way Sync between Mobile App, Backend, and Web Dashboard
  useEffect(() => {
    const syncLiveUser = async () => {
      try {
        if (isAuthSubdomain()) return;
        const token = localStorage.getItem('stockpro_session');
        const currentSaved = localStorage.getItem('stockpro_user');

        // If no active session token and no user, do not poll or auto-authenticate
        if (!token && !currentSaved) {
          return;
        }

        const res = await fetch(`${API_BASE}/auth/sync-session`, {
          credentials: 'include',
          headers: token ? { 'Authorization': `Bearer ${token}` } : {}
        });
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.user) {
            setCurrentUser(prev => {
              if (
                !prev ||
                prev.storeName !== data.user.storeName ||
                prev.name !== data.user.name ||
                prev.avatar !== data.user.avatar ||
                prev.coverPhoto !== data.user.coverPhoto ||
                prev.credits !== data.user.credits ||
                prev.addressVerified !== data.user.addressVerified ||
                prev.identityVerified !== data.user.identityVerified ||
                prev.identityVerificationRequired !== data.user.identityVerificationRequired ||
                prev.role !== data.user.role ||
                prev.authMethod !== data.user.authMethod
              ) {
                localStorage.setItem('stockpro_user', JSON.stringify(data.user));
                return data.user;
              }
              return prev;
            });
          } else {
            if (data?.isBanned) {
              const banData = {
                email: data.email,
                name: data.name,
                banReason: data.banReason || 'Your account was disabled due to a violation of platform policies.',
                bannedAt: data.bannedAt || new Date().toISOString()
              };
              localStorage.setItem('tiwlo_banned_info', JSON.stringify(banData));
              sessionStorage.setItem('tiwlo_banned_info', JSON.stringify(banData));
              localStorage.removeItem('stockpro_user');
              localStorage.removeItem('stockpro_session');
              setBannedAccountInfo(banData);
              setCurrentUser(null);
              window.history.replaceState(null, '', '/account-disabled');
              setActiveTab('account-disabled');
              return;
            }
            // Invalid or expired token: clear storage and logout
            localStorage.removeItem('stockpro_user');
            localStorage.removeItem('stockpro_session');
            setCurrentUser(null);
            const isUidsLandingRoot = window.location.hostname.toLowerCase() === FREE_SUBDOMAIN_DOMAIN &&
              window.location.pathname.replace(/^\/+|\/+$/g, '') === '' &&
              !new URLSearchParams(window.location.search).has('web_sso_return_to');
            if (!isUidsLandingRoot) {
              const returnTo = window.location.pathname + window.location.search;
              window.location.replace(getAuthUrl(`/login?expired=1&redirect=${encodeURIComponent(returnTo)}`));
            }
          }
        }
      } catch (err) {
        // Silently continue
      }
    };

    // Run only if token exists
    if (localStorage.getItem('stockpro_session')) {
      syncLiveUser();
    }

    // Re-sync instantly whenever the window or tab is focused
    window.addEventListener('focus', syncLiveUser);

    // Gentle background heartbeat (every 60s) only if active session exists
    const pollInterval = setInterval(() => {
      if (localStorage.getItem('stockpro_session')) {
        syncLiveUser();
      }
    }, 60000);

    return () => {
      window.removeEventListener('focus', syncLiveUser);
      clearInterval(pollInterval);
    };
  }, []);

  async function startWebSsoHandoff(returnTo) {
    try {
      const token = localStorage.getItem('stockpro_session');
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch(`${API_BASE}/auth/sso/web-start`, {
        method: 'POST',
        credentials: 'include',
        headers,
        body: JSON.stringify({ return_to: returnTo })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || typeof result.handoffUrl !== 'string' || typeof result.handoffCode !== 'string' || typeof result.sessionToken !== 'string') {
        throw new Error(result.error || 'Could not complete dashboard sign-in.');
      }
      submitWebSsoHandoff(result.handoffUrl, result.handoffCode, result.sessionToken);
    } catch (error) {
      console.error('Web SSO handoff failed:', error);
      // The MFA endpoint has already created the session. Keep the user out of
      // the completed OTP form and let the primary app restore that session
      // from the shared first-party cookie.
      window.location.replace(returnTo || getMainAppUrl('/workspace'));
    }
  }

  function submitWebSsoHandoff(action, code, sessionToken) {
    const form = document.createElement('form');
    form.method = 'POST';
    form.action = action;
    form.hidden = true;
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = 'handoffCode';
    input.value = code;
    form.appendChild(input);
    const sessionInput = document.createElement('input');
    sessionInput.type = 'hidden';
    sessionInput.name = 'sessionToken';
    sessionInput.value = sessionToken;
    form.appendChild(sessionInput);
    document.body.appendChild(form);
    form.submit();
  }

  function redirectAfterAuthentication(target) {
    let destination;
    try {
      destination = new URL(target);
    } catch {
      window.location.replace(target);
      return;
    }

    if (destination.origin === window.location.origin) {
      window.location.replace(destination.toString());
      return;
    }

    const configuredNewsHost = getConfiguredNewsDomain();
    const webSsoOrigins = [
      getMainAppUrl(),
      getDashboardUrl(),
      `https://${FREE_SUBDOMAIN_DOMAIN}`,
      getMailUrl(),
      getTPanelUrl(),
      PICK_DASHBOARD_URL,
      `https://${configuredNewsHost}`,
      `https://www.${configuredNewsHost}`,
      'https://dailybulletin.site',
      'https://www.dailybulletin.site'
    ].map(url => new URL(url).origin);
    if (destination.protocol === 'https:' && webSsoOrigins.includes(destination.origin)) {
      void startWebSsoHandoff(destination.toString());
      return;
    }
    window.location.replace(destination.toString());
  }

  function getAddressVerificationUrl(user) {
    const searchParams = new URLSearchParams(window.location.search);
    let returnTarget = getSafeReturnToTarget(searchParams.get('return_to'));
    if (!returnTarget) {
      const safeRedirect = searchParams.has('dashboard')
        ? null
        : getSafeRedirectTarget(searchParams.get('redirect'));
      returnTarget = safeRedirect
        ? (safeRedirect.startsWith('http') ? safeRedirect : getMainAppUrl(safeRedirect))
        : null;
    }
    if (!returnTarget && searchParams.get('mail_return') === '1') {
      returnTarget = getMailUrl();
    }

    if (!returnTarget) {
      const currentPath = window.location.pathname.replace(/^\/+|\/+$/g, '');
      const isAuthPath = !currentPath ||
        /^(login|signin|create-account|register|signup|address-verification|landing|home)$/.test(currentPath);
      if (!isAuthPath) {
        const currentTarget = isDashboardSubdomain() || isMailSubdomain() || isTPanelSubdomain()
          ? `${window.location.origin}${window.location.pathname}${window.location.search}${window.location.hash}`
          : `${window.location.pathname}${window.location.search}${window.location.hash}`;
        returnTarget = getSafeReturnToTarget(
          currentTarget
        );
      }
    }

    if (!returnTarget || new URL(returnTarget, getPlatformUrl()).pathname === '/address-verification') {
      const isAdminActor = user?.role === 'admin' || user?.role === 'super_admin' ||
        user?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com';
      returnTarget = getMainAppUrl(isAdminActor ? '/administrator' : '/workspace');
    }

    const url = new URL(getMainAppUrl('/address-verification'));
    url.searchParams.set('return_to', returnTarget);
    return url.toString();
  }

  const claimGuestSupportSession = () => {
    try {
      fetch(`${API_BASE}/support/guest/claim`, {
        method: 'POST',
        credentials: 'include',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      }).catch(() => {});
    } catch (e) {}
  };

  const handleLoginSuccess = (user) => {
    setCurrentUser(user);
    claimGuestSupportSession();
    if (user?.addressVerified !== true) {
      const addressUrl = new URL(getAddressVerificationUrl(user));
      if (isAuthSubdomain() || addressUrl.origin !== window.location.origin) {
        redirectAfterAuthentication(addressUrl.toString());
      } else {
        setActiveTab('address-verification');
        window.history.replaceState(null, '', `${addressUrl.pathname}${addressUrl.search}`);
      }
      return;
    }
    if (user?.identityVerificationRequired && !user?.identityVerified) {
      const safeReturnTo = getSafeReturnToTarget(new URLSearchParams(window.location.search).get('return_to'));
      if (isAuthSubdomain() && isUidsAuthorizationTarget(safeReturnTo)) {
        redirectAfterAuthentication(safeReturnTo);
      } else if (isAuthSubdomain() || safeReturnTo) {
        const identityUrl = new URL(getMainAppUrl('/identity-required'));
        if (safeReturnTo) identityUrl.searchParams.set('return_to', safeReturnTo);
        redirectAfterAuthentication(identityUrl.toString());
      } else {
        setDashboardLoading(false);
        handleTabChange('identity-required');
      }
      return;
    }
    if (isAuthSubdomain()) {
      sessionStorage.removeItem('tiwlo_explicit_logout');
      const searchParams = new URLSearchParams(window.location.search);
      const safeReturnTo = getSafeReturnToTarget(searchParams.get('return_to'));
      const redirectUrl = searchParams.has('dashboard') ? null : searchParams.get('redirect');
      if (searchParams.get('mail_return') === '1') {
        window.location.replace(getMailUrl());
        return;
      }

      if (safeReturnTo) {
        redirectAfterAuthentication(safeReturnTo);
        return;
      }

      let targetPath = '/workspace';
      if (redirectUrl) {
        targetPath = redirectUrl;
      } else if (user?.role === 'admin' || user?.role === 'super_admin' || user?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com') {
        targetPath = '/administrator';
      }

      const safeTarget = getSafeRedirectTarget(targetPath);
      const destination = safeTarget
        ? (safeTarget.startsWith('http') ? safeTarget : getMainAppUrl(safeTarget))
        : getMainAppUrl('/workspace');
      redirectAfterAuthentication(destination);
      return;
    }
    if (user?.role === 'admin' || user?.role === 'super_admin' || user?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com') {
      handleTabChange('administrator');
    } else {
      handleTabChange('workspace');
      setDashboardLoading(false);
    }
  };

  const handleRegisterSuccess = (user) => {
    setCurrentUser(user);
    claimGuestSupportSession();
    if (user?.addressVerified !== true) {
      const addressUrl = new URL(getAddressVerificationUrl(user));
      if (isAuthSubdomain() || addressUrl.origin !== window.location.origin) {
        redirectAfterAuthentication(addressUrl.toString());
      } else {
        setActiveTab('address-verification');
        window.history.replaceState(null, '', `${addressUrl.pathname}${addressUrl.search}`);
      }
      return;
    }
    if (isAuthSubdomain()) {
      sessionStorage.removeItem('tiwlo_explicit_logout');
      if (new URLSearchParams(window.location.search).get('mail_return') === '1') {
        window.location.replace(getMailUrl());
        return;
      }
      const isAdminActor = user?.role === 'admin' || user?.role === 'super_admin' || user?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com';
      const registerParams = new URLSearchParams(window.location.search);
      const safeReturnTo = getSafeReturnToTarget(registerParams.get('return_to'));
      const requestedRedirect = registerParams.has('dashboard')
        ? null
        : getSafeRedirectTarget(registerParams.get('redirect'));
      const target = safeReturnTo || requestedRedirect || (isAdminActor ? '/administrator' : '/workspace');
      const destination = target.startsWith('http') ? target : getMainAppUrl(target);
      redirectAfterAuthentication(destination);
      return;
    }
    setDashboardLoading(true);
    handleTabChange('workspace');
  };

  const handleLogout = async () => {
    try {
      await fetch(`${API_BASE}/stores/active`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tiwiId: '' })
      });
    } catch (err) {
      console.error('Could not clear active store before logout:', err);
    }
    try {
      const token = localStorage.getItem('stockpro_session');
      const response = await fetch(`${API_BASE}/auth/logout`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        credentials: 'include',
      });
      if (!response.ok) {
        throw new Error(`Logout failed with HTTP ${response.status}`);
      }
    } catch (err) {
      console.error('Logout request failed:', err);
    }
    localStorage.removeItem('stockpro_session');
    localStorage.removeItem('stockpro_user');
    sessionStorage.clear();
    setSelectedStore(null);
    setSubscription(null);
    setStoreSelectionReady(true);
    setVerifiedImpersonation(null);
    setCurrentUser(null);
    showToast('Signed out successfully');
    setDashboardLoading(false);
    setAuthChecking(false);
    setActiveTab('login');
    window.location.replace(getAuthUrl('/login?logout=1'));
  };

  const handleExitImpersonation = async () => {
    try {
      await requestExitImpersonationSession({
        apiBase: API_BASE,
        showToast,
        onInvalidated: () => setVerifiedImpersonation(null)
      });
    } catch {
      // Error toast displayed inside requestExitImpersonationSession
    }
  };

  // Handler for 'Visit Site' button below System Settings in Sidebar
  const handleVisitSite = () => {
    // Open store in a new session/tab with clean URL: /store
    const storeUrl = `${window.location.origin}/store`;
    window.open(storeUrl, '_blank');
  };

  // Tabs that require store inventory and analytics data
  const DATA_TABS = new Set([
    'dashboard', 'ecommerce-dashboard', 'products', 'categories',
    'inventory', 'purchases', 'sales', 'customers', 'suppliers',
    'reports', 'analytics', 'pos', 'store', 'domain-settings'
  ]);

  // Fetch all initial data with smooth 1.5s natural transition (Zero freeze or lagging)
  const loadData = async (enforceMinDuration = false) => {
    const minTimer = enforceMinDuration ? new Promise((r) => setTimeout(r, 1500)) : Promise.resolve();
    const fetchJson = async (path) => {
      const response = await fetch(`${API_BASE}${path}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `Request failed with HTTP ${response.status}`);
      return data;
    };
    try {
      setLoading(true);
      setDataLoadError('');
      const [
        resProd,
        resStats,
        resAct,
        resCat,
        resSub,
        resCust,
        resSup,
        resSubscription
      ] = await Promise.allSettled([
        fetchJson('/products'),
        fetchJson('/stats'),
        fetchJson('/activities'),
        fetchJson('/categories'),
        fetchJson('/subcategories'),
        fetchJson('/customers'),
        fetchJson('/suppliers'),
        fetchJson('/subscription'),
      ]);

      const failures = [];
      const acceptArray = (result, label, setter) => {
        if (result.status === 'fulfilled' && Array.isArray(result.value)) {
          setter(result.value);
        } else {
          failures.push(`${label}: ${result.status === 'rejected' ? result.reason.message : 'Invalid response'}`);
        }
      };

      acceptArray(resProd, 'Products', setProducts);
      if (resStats.status === 'fulfilled' && resStats.value && typeof resStats.value === 'object' && !Array.isArray(resStats.value)) {
        setStats(resStats.value);
      } else {
        failures.push(`Dashboard statistics: ${resStats.status === 'rejected' ? resStats.reason.message : 'Invalid response'}`);
      }
      acceptArray(resAct, 'Activity', setActivities);
      acceptArray(resCat, 'Categories', setCategories);
      acceptArray(resSub, 'Subcategories', setSubcategories);
      acceptArray(resCust, 'Customers', setCustomers);
      acceptArray(resSup, 'Suppliers', setSuppliers);
      if (resSubscription.status === 'fulfilled' && resSubscription.value && typeof resSubscription.value === 'object' && !Array.isArray(resSubscription.value)) {
        setSubscription(resSubscription.value);
      }

      if (failures.length > 0) {
        setDataLoadError(failures.join('; '));
        return false;
      }
      return true;
    } catch (err) {
      console.error('Error fetching system data:', err);
      setDataLoadError(err.message || 'Could not load dashboard data.');
      return false;
    } finally {
      await minTimer;
      setDashboardLoading(false);
      setLoading(false);
    }
  };

  const handleStoreConsoleLaunch = async (store) => {
    if (!store?.tiwiId) {
      showToast('Select a store before opening its console.', 'error');
      return;
    }

    setStoreSelectionReady(false);
    try {
      const response = await fetch(`${API_BASE}/stores/active`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tiwiId: store.tiwiId })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success || !result.store) {
        throw new Error(result.error || 'Could not switch to the selected store.');
      }
      setSubscription(null);
      setSelectedStore(result.store);
      sessionStorage.setItem('tiwlo.selectedStore', JSON.stringify(result.store));
      setDashboardLoading(true);
      handleTabChange('ecommerce-dashboard');
    } catch (error) {
      if (selectedStore?.tiwiId) {
        sessionStorage.setItem('tiwlo.selectedStore', JSON.stringify(selectedStore));
      } else {
        sessionStorage.removeItem('tiwlo.selectedStore');
      }
      showToast(error.message || 'Could not switch to the selected store.', 'error');
    } finally {
      setStoreSelectionReady(true);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const savedStore = getSavedSelectedStore();
    if (!currentUser || !savedStore?.tiwiId) {
      setSelectedStore(savedStore);
      setStoreSelectionReady(true);
      return () => { cancelled = true; };
    }

    setStoreSelectionReady(false);
    (async () => {
      try {
        const response = await fetch(`${API_BASE}/stores/active`, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tiwiId: savedStore.tiwiId })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success || !result.store) {
          throw new Error(result.error || 'Saved store is unavailable.');
        }
        if (!cancelled) {
          setSubscription(null);
      setSelectedStore(result.store);
          sessionStorage.setItem('tiwlo.selectedStore', JSON.stringify(result.store));
        }
      } catch {
        if (!cancelled) {
          sessionStorage.removeItem('tiwlo.selectedStore');
          setSelectedStore(null);
        }
      } finally {
        if (!cancelled) setStoreSelectionReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id]);

  // Only load data if active tab requires store data AND user has an authenticated session
  useEffect(() => {
    const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
    if (isStorefrontSubdomainHost() && activeTab === 'store') {
      setDashboardLoading(false);
    } else if (hasSession && storeSelectionReady && DATA_TABS.has(activeTab)) {
      loadData(dashboardLoading);
    } else if (!hasSession || !DATA_TABS.has(activeTab)) {
      setDashboardLoading(false);
    }
  }, [activeTab, storeSelectionReady, selectedStore?.tiwiId]);

  // CRUD: Add Product
  const handleAddProduct = async (newProductData) => {
    try {
      const res = await fetch(`${API_BASE}/products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProductData),
      });
      if (res.ok) {
        const created = await res.json();
        const { initialPurchase, ...product } = created;
        setProducts((prev) => [product, ...prev]);
        showToast(`Product "${product.name}" added to inventory successfully!`);
        if (initialPurchase) {
          showToast(`Opening stock invoice ${initialPurchase.poNumber} recorded. Supplier due: ${initialPurchase.dueAmount.toFixed(2)}.`);
        }
        loadData();
        return product;
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to add product', 'error');
        return null;
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
      return null;
    }
  };

  // CRUD: Update Product
  const handleUpdateProduct = async (id, updatedData) => {
    try {
      const res = await fetch(`${API_BASE}/products/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedData),
      });
      if (res.ok) {
        const updated = await res.json();
        setProducts((prev) => prev.map((p) => (p.id === id ? updated : p)));
        showToast(`Product "${updated.name}" updated successfully!`);
        loadData();
      } else {
        showToast('Failed to update product', 'error');
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  // CRUD: Delete Product
  const handleDeleteProduct = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/products/${id}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setProducts((prev) => prev.filter((p) => p.id !== id));
        showToast(`Product deleted successfully!`, 'success');
        loadData();
      } else {
        showToast('Failed to delete product', 'error');
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  // Quick stock adjustment
  const handleQuickStockChange = async (id, delta) => {
    const prod = products.find((p) => p.id === id);
    if (!prod) return;
    const newStock = Math.max(0, (prod.stock || 0) + delta);
    await handleUpdateProduct(id, { stock: newStock });
  };

  // ================= CATEGORIES CRUD =================
  const handleAddCategory = async (catData) => {
    try {
      const res = await fetch(`${API_BASE}/categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(catData),
      });
      if (res.ok) {
        showToast(`Category "${catData.name}" created!`);
        loadData();
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to create category', 'error');
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  const handleUpdateCategory = async (id, catData) => {
    try {
      const res = await fetch(`${API_BASE}/categories/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(catData),
      });
      if (res.ok) {
        showToast(`Category updated successfully!`);
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  const handleDeleteCategory = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/categories/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast('Category deleted');
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  // ================= SUBCATEGORIES CRUD =================
  const handleAddSubcategory = async (subData) => {
    try {
      const res = await fetch(`${API_BASE}/subcategories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subData),
      });
      if (res.ok) {
        showToast(`Subcategory "${subData.name}" created!`);
        loadData();
      } else {
        showToast('Failed to create subcategory', 'error');
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  const handleUpdateSubcategory = async (id, subData) => {
    try {
      const res = await fetch(`${API_BASE}/subcategories/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subData),
      });
      if (res.ok) {
        showToast('Subcategory updated');
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  const handleDeleteSubcategory = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/subcategories/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast('Subcategory deleted');
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  // ================= CUSTOMERS CRUD =================
  const handleAddCustomer = async (custData) => {
    try {
      const res = await fetch(`${API_BASE}/customers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(custData),
      });
      if (res.ok) {
        const created = await res.json();
        showToast(`Customer "${custData.name}" registered!`);
        loadData();
        return created;
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  const handleUpdateCustomer = async (id, custData) => {
    try {
      const res = await fetch(`${API_BASE}/customers/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(custData),
      });
      if (res.ok) {
        showToast('Customer updated');
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  const handleDeleteCustomer = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/customers/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast('Customer removed');
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  // ================= SUPPLIERS CRUD =================
  const handleAddSupplier = async (supData) => {
    try {
      const res = await fetch(`${API_BASE}/suppliers`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(supData),
      });
      if (res.ok) {
        const supplier = await res.json();
        showToast(`Supplier "${supplier.companyName}" added!`);
        loadData();
        return supplier;
      }
      const error = await res.json().catch(() => ({}));
      showToast(error.error || 'Failed to add supplier', 'error');
      return null;
    } catch (err) {
      showToast('Error connecting to server', 'error');
      return null;
    }
  };

  const handleUpdateSupplier = async (id, supData) => {
    try {
      const res = await fetch(`${API_BASE}/suppliers/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(supData),
      });
      if (res.ok) {
        showToast('Supplier updated');
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  const handleDeleteSupplier = async (id) => {
    try {
      const res = await fetch(`${API_BASE}/suppliers/${id}`, { method: 'DELETE' });
      if (res.ok) {
        showToast('Supplier removed');
        loadData();
      }
    } catch (err) {
      showToast('Error connecting to server', 'error');
    }
  };

  // Record Sale
  const handleRecordSale = async (saleData) => {
    try {
      const res = await fetch(`${API_BASE}/sales`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(saleData),
      });
      if (res.ok) {
        const createdSale = await res.json();
        showToast(`Sale recorded successfully! Invoice: ${createdSale.invoiceNumber || ''} ($${createdSale.totalAmount})`);
        loadData();
        return createdSale;
      } else {
        const err = await res.json().catch(() => ({}));
        showToast(err.error || 'Failed to record sale', 'error');
        return null;
      }
    } catch (err) {
      showToast('Error recording sale', 'error');
      return null;
    }
  };

  // Record Purchase / Restock
  const handleRecordPurchase = async (purchaseData) => {
    try {
      const res = await fetch(`${API_BASE}/purchases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(purchaseData),
      });
      if (res.ok) {
        showToast(`Purchase order logged! +${purchaseData.quantity} units restocked.`);
        loadData();
      }
    } catch (err) {
      showToast('Error recording purchase order', 'error');
    }
  };

  // Delete activity item
  const handleDeleteActivity = async (id) => {
    try {
      await fetch(`${API_BASE}/activities/${id}`, { method: 'DELETE' });
      setActivities((prev) => prev.filter((a) => a.id !== id));
      showToast('Activity record removed');
    } catch (err) {
      console.error(err);
    }
  };

  // Batch CSV Import
  const handleImportBatch = async (batch) => {
    for (const item of batch) {
      await handleAddProduct(item);
    }
    showToast(`Successfully imported ${batch.length} products from CSV!`);
  };

  // Filtered products for Dashboard table
  const filteredProducts = products.filter((p) => {
    const matchesSearch =
      (tableSearch || globalSearch) === '' ||
      (p.name || '').toLowerCase().includes((tableSearch || globalSearch).toLowerCase()) ||
      (p.sku || '').toLowerCase().includes((tableSearch || globalSearch).toLowerCase()) ||
      (p.category || '').toLowerCase().includes((tableSearch || globalSearch).toLowerCase());

    const matchesCategory =
      tableCategory === 'All Categories' ||
      (p.category || '').toLowerCase() === tableCategory.toLowerCase();

    return matchesSearch && matchesCategory;
  });

  const activeStorefrontPlanId = isStorefrontSubdomainHost()
    ? publicStorePlanId
    : (subscription?.planId || selectedStore?.planId || publicStorePlanId);
  const isFreeStorefront = !activeStorefrontPlanId || String(activeStorefrontPlanId).toLowerCase() === 'free';

  return (
    <div className="tiwi-v3-app min-h-screen bg-[#f8f8f8] dark:bg-[#0f0f0f] font-sans antialiased text-neutral-800 dark:text-neutral-100">
      {/* Top Laser Progress Beam for Unique Reload Indication */}
      {activeTab !== 'mobile-help-support' && activeTab !== 'help-support/mobile' && (
        <TiwloTopSyncBar active={loading || manualReload} />
      )}

      {/* Unique Glassmorphic Loader for entering Dashboard (3.5 to 5s smooth sync) */}
      {dashboardLoading && (activeTab === 'dashboard' || activeTab === 'workspace' || activeTab === 'ecommerce-dashboard') && (
        <TiwloPageLoader />
      )}

      {/* Toast Notification Banner */}
      <ToastNotification message={toast?.message} type={toast?.type} />
      {!authChecking && currentUser?.addressVerified === true && localStorage.getItem('stockpro_session') && (
        <LoginLocationCapture
          key={localStorage.getItem('stockpro_session')}
          sessionToken={localStorage.getItem('stockpro_session')}
        />
      )}

      {/* DEDICATED AUTHENTICATION, LANDING & ONBOARDING VIEWS */}
      <Suspense fallback={<TiwloTopSyncBar active={true} />}>
        {authChecking && (activeTab === 'administrator' || activeTab === 'admin' || activeTab.startsWith('administrator/') || activeTab.startsWith('admin/')) ? (
          <TiwloPageLoader />
        ) : !authChecking && currentUser &&
          (currentUser.addressVerified !== true || activeTab === 'address-verification') ? (
          <AddressVerificationView
            onSignOut={handleLogout}
            impersonation={verifiedImpersonation}
            onExitImpersonation={handleExitImpersonation}
            onVerified={() => {
              const verifiedUser = { ...currentUser, addressVerified: true };
              setCurrentUser(verifiedUser);
              localStorage.setItem('stockpro_user', JSON.stringify(verifiedUser));
              const returnTo = getSafeReturnToTarget(
                new URLSearchParams(window.location.search).get('return_to')
              );
              if (returnTo) {
                redirectAfterAuthentication(returnTo);
                return;
              }
              const isAdminActor = verifiedUser?.role === 'admin' || verifiedUser?.role === 'super_admin' ||
                verifiedUser?.email?.toLowerCase().trim() === 'tiwloltd@gmail.com';
              redirectAfterAuthentication(
                getMainAppUrl(isAdminActor ? '/administrator' : '/workspace')
              );
            }}
          />
        ) : !authChecking && currentUser?.identityVerificationRequired === true &&
          currentUser?.identityVerified !== true && activeTab !== 'verification' &&
          !String(activeTab).startsWith('verification/') && activeTab !== 'uids-authorize' ? (
          <IdentityRequiredView
            user={currentUser}
            onStartVerification={() => handleTabChange('verification')}
            onSignOut={handleLogout}
            impersonation={verifiedImpersonation}
            onExitImpersonation={handleExitImpersonation}
          />
        ) : activeTab === 'not-found' ? (
          <NotFoundView
            onNavigate={(target) => {
              if (target === 'landing') {
                window.location.href = getMainAppUrl('/');
              } else if (target === 'dashboard') {
                window.location.href = getMainAppUrl('/dashboard');
              } else if (target === 'login') {
                window.location.href = getAuthUrl('/login');
              } else {
                handleTabChange(target);
              }
            }}
          />
        ) : activeTab === 'landing' ? (
        <LandingPage
          onNavigate={handleTabChange}
          currentUser={currentUser}
        />
      ) : activeTab === 'account-disabled' ? (
        <AccountDisabledView
          bannedInfo={bannedAccountInfo}
          impersonation={verifiedImpersonation}
          onExitImpersonation={handleExitImpersonation}
          onSignOut={async () => {
            sessionStorage.removeItem('tiwlo_banned_info');
            localStorage.removeItem('tiwlo_banned_info');
            setBannedAccountInfo(null);
            await handleLogout();
          }}
          onAccountRestored={(restoredUser) => {
            sessionStorage.removeItem('tiwlo_banned_info');
            localStorage.removeItem('tiwlo_banned_info');
            setBannedAccountInfo(null);
            const checkupData = {
              email: restoredUser?.user?.email || restoredUser?.email || bannedAccountInfo?.email,
              name: restoredUser?.user?.name || restoredUser?.name,
              storeName: restoredUser?.user?.storeName || restoredUser?.storeName || bannedAccountInfo?.storeName,
              tiwiId: restoredUser?.user?.tiwiId || restoredUser?.tiwiId || bannedAccountInfo?.tiwiId,
              avatar: restoredUser?.user?.avatar || restoredUser?.avatar || bannedAccountInfo?.avatar,
              twoFactorEnabled: restoredUser?.user?.twoFactorEnabled ?? restoredUser?.twoFactorEnabled,
              checkupToken: restoredUser?.checkupToken,
              restoredAt: new Date().toISOString()
            };
            sessionStorage.setItem('tiwlo_security_checkup_pending', JSON.stringify(checkupData));
            localStorage.setItem('tiwlo_security_checkup_pending', JSON.stringify(checkupData));
            if (restoredUser?.checkupToken) {
              sessionStorage.setItem('tiwlo_pending_checkup_token', restoredUser.checkupToken);
            }
            showToast?.('Account access restored! Please complete your security checkup.');
            window.history.pushState(null, '', '/security-checkup');
            handleTabChange('security-checkup');
          }}
          onContactSupport={() => handleTabChange('help-support')}
        />
      ) : activeTab === 'security-checkup' ? (
        <SecurityCheckupView
          user={currentUser || (() => {
            try {
              const pending = sessionStorage.getItem('tiwlo_security_checkup_pending') || localStorage.getItem('tiwlo_security_checkup_pending');
              return pending ? JSON.parse(pending) : null;
            } catch (e) {
              return null;
            }
          })()}
          onComplete={() => {
            sessionStorage.removeItem('tiwlo_security_checkup_pending');
            localStorage.removeItem('tiwlo_security_checkup_pending');
            sessionStorage.removeItem('tiwlo_pending_restore_token');
            sessionStorage.removeItem('tiwlo_pending_checkup_token');
            showToast?.('Security checkup completed! Welcome back.');
            const hasSession = !!localStorage.getItem('stockpro_session') && !!localStorage.getItem('stockpro_user');
            if (hasSession) {
              window.history.pushState(null, '', '/');
              handleTabChange('dashboard');
            } else {
              window.history.pushState(null, '', '/login');
              handleTabChange('login');
            }
          }}
        />
      ) : (!authChecking && currentUser && (activeTab === 'administrator' || activeTab === 'admin' || activeTab.startsWith('administrator/') || activeTab.startsWith('admin/'))) ? (
        <AdminDashboard
          currentUser={currentUser}
          onLogout={handleLogout}
          onRequireAddressVerification={() => handleTabChange('address-verification')}
          showToast={showToast}
        />
      ) : activeTab === 'tpanel' ? (
        <div className="min-h-screen bg-[#fafafa] dark:bg-neutral-950 flex items-center justify-center px-4 py-12 font-sans">
          <div className="w-full max-w-md rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-neutral-900 p-7 text-center shadow-sm space-y-5">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400">
              <ShieldAlert className="h-6 w-6" aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <h1 className="text-lg font-bold tracking-tight text-neutral-950 dark:text-white">
                TPanel Control Panel &amp; File Manager are currently disabled / unavailable.
              </h1>
              <p className="text-xs leading-relaxed text-neutral-500 dark:text-neutral-400">
                Access to TPanel and the web File Manager has been locked. Manage your VPS instances, Browser SSH console, and cloud networking directly from Tiwlo Cloud.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (isTPanelSubdomain()) {
                  window.location.assign(getMainAppUrl('/cloud'));
                } else {
                  handleTabChange('cloud');
                }
              }}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1ED760] hover:bg-[#19c354] px-5 py-2.5 text-xs font-bold text-black transition cursor-pointer"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back to Cloud</span>
            </button>
          </div>
        </div>
      ) : authChecking ? (
        <TiwloPageLoader />
      ) : activeTab === 'uids-authorize' ? (
        <UidsAuthorizationView
          user={currentUser}
          loading={false}
          onAuthorize={() => {
            const requestedTarget = getSafeReturnToTarget(
              new URLSearchParams(window.location.search).get('next')
            );
            const destination = requestedTarget || getUidsDashboardUrl('/oneprofile');
            if (currentUser?.identityVerificationRequired && !currentUser?.identityVerified) {
              const identityUrl = new URL(getMainAppUrl('/identity-required'));
              identityUrl.searchParams.set('return_to', destination);
              redirectAfterAuthentication(identityUrl.toString());
              return;
            }
            redirectAfterAuthentication(destination);
          }}
          onSignIn={() => {
            const currentUrl = getUidsDashboardUrl(`${window.location.pathname}${window.location.search}`);
            const params = new URLSearchParams({ return_to: currentUrl, sso_login: '1' });
            window.location.assign(getAuthUrl(`/login?${params}`));
          }}
          onCancel={() => window.location.assign(getUidsDashboardUrl('/'))}
        />
      ) : (activeTab === 'privacy-policy' || activeTab === 'terms' || activeTab === 'cookie-policy' || activeTab === 'security-policy') ? (
        <LegalPolicyView
          initialSection={activeTab}
          onBack={() => handleTabChange(currentUser ? 'workspace' : 'landing')}
          onNavigate={handleTabChange}
        />
      ) : activeTab === 'delete-account' ? (
        <DeleteAccountView
          currentUser={currentUser}
          onBack={() => handleTabChange(currentUser ? 'profile-settings/security' : 'landing')}
          onNavigate={handleTabChange}
          onAccountDeleted={() => {
            setCurrentUser(null);
            handleTabChange('landing');
          }}
        />
      ) : (!currentUser && activeTab !== 'newsroom' && activeTab !== 'store' && activeTab !== 'verification' && activeTab !== 'create-account' && !activeTab.startsWith('create-store') && activeTab !== 'mobile-help-support' && activeTab !== 'help-support/mobile' && activeTab !== 'help-support' && !(typeof activeTab === 'string' && activeTab.startsWith('help-support/')) && activeTab !== 'tpanel' && activeTab !== 'landing' && activeTab !== 'subdomain' && !(typeof activeTab === 'string' && (activeTab.startsWith('subdomain') || activeTab.startsWith('uidis')))) ? (
        <LoginView
          onLoginSuccess={handleLoginSuccess}
          onAccountDisabled={(info) => {
            setBannedAccountInfo(info);
            handleTabChange('account-disabled');
          }}
          onNavigateToRegister={(ssoData) => {
            setSsoInitData(ssoData || null);
            handleTabChange('create-account');
          }}
          showToast={showToast}
        />
      ) : activeTab === 'login' ? (
        <LoginView
          onLoginSuccess={handleLoginSuccess}
          onAccountDisabled={(info) => {
            setBannedAccountInfo(info);
            handleTabChange('account-disabled');
          }}
          onNavigateToRegister={(ssoData) => {
            setSsoInitData(ssoData || null);
            handleTabChange('create-account');
          }}
          showToast={showToast}
        />
      ) : (activeTab === 'create-account' || activeTab === 'create-store' || activeTab.startsWith('create-store/')) ? (
        <CreateAccountView
          initialSsoData={ssoInitData}
          onNavigateToLogin={() => {
            setSsoInitData(null);
            handleTabChange('login');
          }}
          onRegisterSuccess={handleRegisterSuccess}
          showToast={showToast}
        />
      ) : activeTab === 'newsroom' ? (
        <NewsPortalApp
          tiwloUser={currentUser}
          onTiwloUserChange={(u) => {
            if (!u) {
              setCurrentUser(null);
            } else {
              setCurrentUser(stripImpersonationFromUser(u));
            }
          }}
          onBackToTiwlo={isNewsSiteHost() ? null : () => handleTabChange(currentUser ? (currentUser.role === 'admin' || currentUser.role === 'super_admin' ? 'administrator' : 'workspace') : 'landing')}
        />
      ) : activeTab === 'store' ? (
        isStorefrontSubdomainHost() && publicStorefrontLoading ? (
          <UnavailablePage
            loading
            label={typeof window !== 'undefined' ? window.location.hostname : ''}
            actionHref={getMainAppUrl('/')}
          />
        ) : isStorefrontSubdomainHost() && publicStorefrontSuspended ? (
          <StoreSuspendedPage
            suspendedInfo={publicStorefrontSuspended}
            billingHref={getMainAppUrl('/billing')}
          />
        ) : isStorefrontSubdomainHost() && publicStorefrontError ? (
          <UnavailablePage
            label={typeof window !== 'undefined' ? window.location.hostname : ''}
            title="This space hasn’t been claimed yet"
            description="Nothing is live on this address right now — it isn’t connected to an active Tiwlo storefront or service."
            actionHref={getMainAppUrl('/')}
          />
        ) : (
          <>
            <TiwiMart
              products={products}
              categories={categories}
              suppliers={suppliers}
              storeSettings={publicStoreSettings}
              onOpenAdmin={() => {
                setActiveTab('dashboard');
                try {
                  window.history.pushState({}, '', window.location.pathname);
                } catch (e) {}
              }}
              showToast={showToast}
            />
            <FreeStoreAttribution isFreeStore={isFreeStorefront} />
          </>
        )
      ) : (activeTab === 'tiwi' || (typeof activeTab === 'string' && activeTab.startsWith('tiwi'))) ? (
        <TiwiSocialWeb
          currentUser={currentUser}
          onNavigateHome={() => handleTabChange('dashboard')}
        />
      ) : (activeTab === 'email' || (typeof activeTab === 'string' && activeTab.startsWith('email')) || activeTab === 'mail') ? (
        <TiwiOutlookEmail
          currentUser={currentUser}
          onSignOut={handleLogout}
          impersonation={verifiedImpersonation}
          onExitImpersonation={handleExitImpersonation}
          onNavigateHome={() => {
            if (isMailSubdomain()) {
              window.location.assign(getMainAppUrl('/'));
            } else {
              handleTabChange('dashboard');
            }
          }}
        />
      ) : (activeTab === 'discord' || (typeof activeTab === 'string' && activeTab.startsWith('discord'))) ? (
        <DiscordBotManager
          currentUser={currentUser}
          onNavigateHome={() => handleTabChange('dashboard')}
          onNavigateTab={handleTabChange}
          showToast={showToast}
        />
      ) : (activeTab === 'studio' || (typeof activeTab === 'string' && activeTab.startsWith('studio'))) ? (
        <TiwloStudioLanding
          onNavigateAuth={(mode) => {
            if (mode === 'signup') handleTabChange('create-account');
            else handleTabChange('login');
          }}
          onNavigateTab={handleTabChange}
        />
      ) : (activeTab === 'subdomain' || (typeof activeTab === 'string' && (activeTab.startsWith('subdomain') || activeTab.startsWith('uidis') || activeTab.startsWith('uids')))) ? (
        <SubdomainLanding
          currentUser={currentUser}
          onNavigateAuth={(mode, returnPath = null) => {
            if (currentUser) {
              const targetPath = returnPath || '/oneprofile';
              window.location.assign(getUidsDashboardUrl(targetPath));
              return;
            }
            const authPath = mode === 'signup' ? '/create-account' : '/login';
            const returnTo = getUidsDashboardUrl(returnPath || '/oneprofile');
            const params = new URLSearchParams({ return_to: returnTo });
            if (mode === 'signup') params.set('sso_login', '1');
            window.location.replace(getAuthUrl(`${authPath}?${params}`));
          }}
          onNavigateTab={handleTabChange}
        />
      ) : (activeTab === 'oneprofile' || (typeof activeTab === 'string' && (activeTab.startsWith('oneprofile') || activeTab.startsWith('one-profile')))) ? (
        <OneProfileDashboard
          currentUser={currentUser}
          setCurrentUser={setCurrentUser}
          onNavigateTab={handleTabChange}
          impersonation={verifiedImpersonation}
          onExitImpersonation={handleExitImpersonation}
          showToast={showToast}
        />
      ) : (activeTab === 'verification' || (typeof activeTab === 'string' && activeTab.startsWith('verification'))) ? (
        <Suspense fallback={<TiwloPageLoader text="Loading Identity Verification..." />}>
          <VerificationFlow
            onComplete={() => {
              if (!currentUser?.id) return;
              const verifiedUser = {
                ...currentUser,
                identityVerified: true,
                identityVerificationRequired: false
              };
              setCurrentUser(verifiedUser);
              localStorage.setItem('stockpro_user', JSON.stringify(verifiedUser));
              const returnTo = getSafeReturnToTarget(
                new URLSearchParams(window.location.search).get('return_to')
              );
              if (returnTo) {
                redirectAfterAuthentication(returnTo);
                return;
              }
              handleTabChange('workspace');
            }}
            onCancel={() => handleTabChange(
              currentUser?.identityVerificationRequired ? 'identity-required' : 'workspace'
            )}
          />
        </Suspense>
      ) : activeTab === 'pos' ? (
        <POSView
          onBack={() => handleTabChange('workspace')}
          onUpgrade={() => handleTabChange('pricing')}
          subscription={subscription}
          onSubscriptionChange={setSubscription}
          products={products}
          categories={categories}
          customers={customers}
          suppliers={suppliers}
          onAddCustomer={handleAddCustomer}
          onRecordSale={handleRecordSale}
          onRefreshData={handleReloadData}
        />
      ) : (activeTab === 'mobile-help-support' || activeTab === 'help-support/mobile') ? (
        <MobileHelpSupportView
          currentUser={currentUser}
          setCurrentUser={setCurrentUser}
          showToast={showToast}
          onBackToApp={() => handleTabChange('workspace')}
        />
      ) : (!currentUser && (activeTab === 'help-support' || (typeof activeTab === 'string' && activeTab.startsWith('help-support/')))) ? (
        <div className="min-h-screen bg-[#fafafa] dark:bg-neutral-950 text-neutral-900 dark:text-neutral-100">
          <header className="sticky top-0 z-30 border-b border-neutral-200/80 dark:border-neutral-800 bg-white/95 dark:bg-neutral-950/95 backdrop-blur-md">
            <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
              <button
                type="button"
                onClick={() => handleTabChange('landing')}
                className="flex items-center gap-2 text-sm font-bold tracking-tight text-neutral-950 dark:text-white cursor-pointer"
              >
                <span className="h-2.5 w-2.5 rounded-full bg-[#1ED760]" />
                <span>Tiwlo Support</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleTabChange('login')}
                  className="rounded-lg border border-neutral-200/80 dark:border-neutral-800 bg-white dark:bg-neutral-950 px-3 py-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:bg-[#fafafa] dark:hover:bg-neutral-900 cursor-pointer"
                >
                  Sign in
                </button>
              </div>
            </div>
          </header>
          <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
            <HelpSupportView
              currentUser={currentUser}
              initialSubRoute={activeTab.startsWith('help-support/') ? activeTab.replace('help-support/', '') : 'home'}
              showToast={showToast}
              onBackToDashboard={() => handleTabChange('landing')}
            />
          </main>
        </div>
      ) : (
        activeTab === 'dashboard' ||
        activeTab === 'cloud' ||
        activeTab.startsWith('cloud/') ||
        activeTab === 'my-droplets' ||
        activeTab === 'identity' ||
        activeTab === 'billing' ||
        activeTab.startsWith('billing') ||
        activeTab === 'domains' ||
        activeTab === 'workspace' ||
        activeTab.startsWith('workspace') ||
        activeTab === 'marketplace' ||
        activeTab.startsWith('marketplace') ||
        activeTab === 'whatsapp-automation' ||
        activeTab.startsWith('whatsapp-automation') ||
        activeTab === 'profile-settings' ||
        activeTab.startsWith('profile-settings/') ||
        activeTab === 'two-factor-auth' ||
        activeTab === 'active-sessions' ||
        activeTab === 'team-management'
      ) ? (
        <CloudDashboard
          currentUser={currentUser}
          initialNav={(() => {
            if (activeTab === 'cloud' || activeTab === 'dashboard' || activeTab === 'workspace') return 'dashboard';
            if (activeTab === 'cloud/services' || activeTab === 'workspace/hub' || activeTab === 'workspace-hub') return 'workspace-hub';
            if (activeTab === 'cloud/online-store') return 'my-online-store';
            if (activeTab === 'cloud/create-store') return 'create-store';
            if (activeTab === 'cloud/marketplace') return 'marketplace';
            if (activeTab.startsWith('cloud/marketplace/')) return activeTab.slice('cloud/'.length);
            if (activeTab === 'cloud/create-droplet') return 'create-droplet';
            if (activeTab === 'cloud/droplets' || activeTab.startsWith('cloud/droplets/') || activeTab === 'my-droplets') return activeTab;
            if (activeTab === 'cloud/images') return 'images';
            if (activeTab === 'cloud/snapshots') return 'snapshots';
            if (activeTab === 'cloud/backups') return 'backups';
            if (activeTab === 'cloud/volumes') return 'volumes';
            if (activeTab === 'cloud/kubernetes') return 'kubernetes';
            if (activeTab === 'cloud/identity' || activeTab === 'identity') return 'identity';
            if (activeTab === 'cloud/whatsapp' || activeTab.startsWith('cloud/whatsapp/') || activeTab.startsWith('whatsapp-automation')) return 'whatsapp-automation';
            if (activeTab === 'cloud/help') return 'help-support';
            if (activeTab.startsWith('cloud/help/')) return `help-support/${activeTab.slice('cloud/help/'.length)}`;
            if (activeTab === 'cloud/domains' || activeTab === 'domains') return 'domains';
            if (activeTab === 'billing' || activeTab.startsWith('billing')) return 'billing';
            if (
              activeTab.startsWith('workspace/') ||
              activeTab.startsWith('marketplace') ||
              activeTab === 'profile-settings' ||
              activeTab.startsWith('profile-settings/') ||
              activeTab === 'two-factor-auth' ||
              activeTab === 'active-sessions' ||
              activeTab === 'team-management'
            ) {
              return activeTab;
            }
            return 'dashboard';
          })()}
          onLogout={handleLogout}
          impersonation={verifiedImpersonation}
          onExitImpersonation={handleExitImpersonation}
          onOpenStoreDashboard={handleStoreConsoleLaunch}
          onNavigateTab={handleTabChange}
          showToast={showToast}
        />
      ) : (
        <div className="tiwi-v3-app tiwi-v3-store flex min-h-screen bg-[#f4f4f4] text-[#282828] transition-colors">
          {/* Left Sidebar */}
          <Sidebar
            activeTab={activeTab}
            setActiveTab={handleTabChange}
            onVisitSite={handleVisitSite}
            onBackToCloud={() => handleTabChange('dashboard')}
            currentStore={selectedStore || currentUser}
            subscription={subscription}
            mobileOpen={mobileMenuOpen}
            setMobileOpen={setMobileMenuOpen}
          />

          {/* Main Content Area */}
          <div className="flex-1 flex flex-col min-w-0">
            {/* Top Header with Dynamic Store Profile & Sign Out */}
            <Header
              searchQuery={globalSearch}
              setSearchQuery={setGlobalSearch}
              onUpgrade={() => handleTabChange('pricing')}
              currentUser={currentUser}
              onLogout={handleLogout}
              impersonation={verifiedImpersonation}
              onExitImpersonation={handleExitImpersonation}
              onToggleMobileMenu={() => setMobileMenuOpen(true)}
              onNewProduct={() => handleTabChange('add-product')}
              onNavigateTab={handleTabChange}
            />

            {/* Scrollable Body */}
            <main className="tiwi-v3-content tiwi-v3-store-content flex-1 px-4 py-6 sm:px-7 lg:px-9 sm:py-8 overflow-y-auto min-w-0">
              {/* TAB: ECOMMERCE DASHBOARD */}
              {activeTab === 'ecommerce-dashboard' && (
                <EcommerceDashboard
                  stats={stats}
                  dataLoadError={dataLoadError}
                  onReloadData={handleReloadData}
                  currentUser={currentUser}
                  tiwiId={selectedStore?.tiwiId}
                  subscription={subscription}
                  showToast={showToast}
                  filteredProducts={filteredProducts}
                  tableSearch={tableSearch}
                  setTableSearch={setTableSearch}
                  tableCategory={tableCategory}
                  setTableCategory={setTableCategory}
                  activities={activities}
                  onNavigateTab={handleTabChange}
                  onEditProduct={(p) => {
                    setSelectedProduct(p);
                    setIsEditModalOpen(true);
                  }}
                  onDeleteProduct={(p) => {
                    setSelectedProduct(p);
                    setIsDeleteModalOpen(true);
                  }}
                  onQuickStockChange={handleQuickStockChange}
                  onOpenPrintBarcode={(p) => {
                    setSelectedPrintBarcodeProduct(p);
                    setIsPrintBarcodeModalOpen(true);
                  }}
                  onAddProduct={() => handleTabChange('add-product')}
                  onNewPurchase={() => handleTabChange('purchases')}
                  onNewSale={() => handleTabChange('pos')}
                  onScanBarcode={() => handleTabChange('pos')}
                  onImportCsv={() => handleTabChange('inventory')}
                  onGenerateReport={() => handleTabChange('reports')}
                  onDeleteActivity={handleDeleteActivity}
                  products={products}
                  categories={categories}
                  inventoryLoading={loading}
                  onVisitSite={handleVisitSite}
                />
              )}

          {/* TAB: PRODUCTS */}
          {activeTab === 'products' && (
            <ProductsView
              products={products}
              categories={categories}
              subcategories={subcategories}
              onAddProduct={() => setActiveTab('add-product')}
              onEditProduct={(p) => {
                setSelectedProduct(p);
                setIsEditModalOpen(true);
              }}
              onDeleteProduct={(p) => {
                setSelectedProduct(p);
                setIsDeleteModalOpen(true);
              }}
              onQuickStockChange={handleQuickStockChange}
              onOpenBarcodeModal={(sku) => {
                setSelectedBarcodeSku(sku);
                setIsBarcodeModalOpen(true);
              }}
              onOpenPrintBarcode={(p) => {
                setSelectedPrintBarcodeProduct(p);
                setIsPrintBarcodeModalOpen(true);
              }}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: ADD PRODUCT (Dedicated Full-Page Multi-Step Part-by-Part Experience) */}
          {activeTab === 'add-product' && (
            <AddProductView
              onBack={() => setActiveTab('products')}
              onSaveProduct={handleAddProduct}
              onAddCategory={handleAddCategory}
              onAddSubcategory={handleAddSubcategory}
              categories={categories}
              subcategories={subcategories}
              suppliers={suppliers}
              onAddSupplier={handleAddSupplier}
              onOpenPrintBarcode={(p) => {
                setSelectedPrintBarcodeProduct(p);
                setIsPrintBarcodeModalOpen(true);
              }}
            />
          )}

          {/* TAB: CATEGORIES & SUBCATEGORIES */}
          {activeTab === 'categories' && (
            <CategoriesView
              categories={categories}
              subcategories={subcategories}
              products={products}
              onAddCategory={handleAddCategory}
              onUpdateCategory={handleUpdateCategory}
              onDeleteCategory={handleDeleteCategory}
              onAddSubcategory={handleAddSubcategory}
              onUpdateSubcategory={handleUpdateSubcategory}
              onDeleteSubcategory={handleDeleteSubcategory}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: INVENTORY */}
          {activeTab === 'inventory' && (
            <InventoryView
              products={products}
              onQuickStockChange={handleQuickStockChange}
              showToast={showToast}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: PURCHASES */}
          {activeTab === 'purchases' && (
            <PurchasesView
              products={products}
              suppliers={suppliers}
              onAddSupplier={handleAddSupplier}
              showToast={showToast}
              onRefreshData={loadData}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: SALES */}
          {(activeTab === 'sales' || activeTab === 'courier') && (
            <SalesView
              key={activeTab}
              courierMode={activeTab === 'courier'}
              products={products}
              customers={customers}
              showToast={showToast}
              onRefreshData={loadData}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {activeTab === 'store-reviews' && (
            <StoreReviewsView showToast={showToast} />
          )}

          {/* TAB: CUSTOMERS */}
          {activeTab === 'customers' && (
            <CustomersView
              customers={customers}
              onAddCustomer={handleAddCustomer}
              onUpdateCustomer={handleUpdateCustomer}
              onDeleteCustomer={handleDeleteCustomer}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: SUPPLIERS */}
          {activeTab === 'suppliers' && (
            <SuppliersView
              suppliers={suppliers}
              categories={categories}
              onAddSupplier={handleAddSupplier}
              onUpdateSupplier={handleUpdateSupplier}
              onDeleteSupplier={handleDeleteSupplier}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {activeTab === 'staff-management' && (
            <StaffManagementView showToast={showToast} />
          )}

          {activeTab === 'hr-management' && (
            <HRManagementView showToast={showToast} />
          )}

          {/* TAB: REPORTS */}
          {activeTab === 'reports' && (
            <ReportsView
              products={products}
              categories={categories}
              stats={stats}
              showToast={showToast}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: ANALYTICS */}
          {activeTab === 'analytics' && (
            <AnalyticsView
              products={products}
              stats={stats}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: SYSTEM & SETTINGS */}
          {activeTab === 'settings' && (
            <SystemView
              showToast={showToast}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: DOMAIN SETTINGS */}
          {activeTab === 'domain-settings' && (
            <StoreDomainSettingsView
              currentStore={selectedStore || currentUser}
              subscription={subscription}
              onNavigateToPricing={() => handleTabChange('pricing')}
              showToast={showToast}
            />
          )}

          {/* TAB: STORE & THEME SETTINGS */}
          {(['store-settings', 'store-identity', 'store-banners', 'store-pages', 'payments', 'shipping', 'promotions'].includes(activeTab)) && (
            <StoreSettingsView
              key={activeTab}
              initialTab={activeTab === 'store-settings'
                ? 'theme'
                : activeTab === 'store-identity'
                  ? 'identity'
                  : activeTab === 'store-banners'
                    ? 'banners'
                    : activeTab === 'store-pages'
                      ? 'pages'
                    : activeTab}
              onNavigateToPaymentShipping={() => handleTabChange('payments')}
              onNavigateToPayments={() => handleTabChange('payments')}
              onNavigateToShipping={() => handleTabChange('shipping')}
              onNavigateToPromotions={() => handleTabChange('promotions')}
              onNavigateToStoreSettings={() => handleTabChange('store-settings')}
              showToast={showToast}
              onBackToDashboard={() => setActiveTab('dashboard')}
            />
          )}

          {/* TAB: SUBSCRIPTION & STORAGE OVERVIEW (Cloud Storage Overview) */}
          {activeTab === 'subscription' && (
            <SubscriptionOverviewView
              onBackToDashboard={() => handleTabChange('dashboard')}
              onNavigateToPricing={() => handleTabChange('pricing')}
              showToast={showToast}
            />
          )}

          {/* TAB: SUBSCRIPTION PRICING PLANS */}
          {(activeTab === 'pricing' || activeTab === 'upgrade') && (
            <PricingPlansView
              currentUser={currentUser}
              onBackToOverview={() => handleTabChange('subscription')}
              onOpenBilling={() => handleTabChange('billing')}
              showToast={showToast}
              onRefreshData={loadData}
            />
          )}

          {/* TAB: HELP & SUPPORT (Tiwlo Help & Support Center) */}
          {(activeTab === 'help-support' || activeTab.startsWith('help-support')) && (
            <HelpSupportView
              currentUser={currentUser}
              initialSubRoute={activeTab.startsWith('help-support/') ? activeTab.replace('help-support/', '') : 'home'}
              showToast={showToast}
              onBackToDashboard={() => handleTabChange('dashboard')}
            />
          )}

          {/* TAB: USER PROFILE & ACCOUNT SETTINGS */}
          {(activeTab === 'profile-settings' || activeTab.startsWith('profile-settings/')) && (
            <UserProfileSettingsView
              currentUser={currentUser}
              initialSection={activeTab.startsWith('profile-settings/') ? activeTab.replace('profile-settings/', '') : 'profile'}
              onUserUpdated={(updated) => setCurrentUser((prev) => (prev ? { ...prev, ...updated } : updated))}
              onBack={() => handleTabChange('ecommerce-dashboard')}
              onOpenTwoFactor={() => handleTabChange('two-factor-auth')}
              onOpenSessions={() => handleTabChange('active-sessions')}
              onOpenTeamManagement={() => handleTabChange('team-management')}
              showToast={showToast}
            />
          )}

          {/* TAB: ACTIVE SESSIONS & DEVICES */}
          {activeTab === 'active-sessions' && (
            <UserSessionsView
              onBack={() => handleTabChange('profile-settings/security')}
              showToast={showToast}
            />
          )}

          {/* TAB: TWO-FACTOR AUTHENTICATION */}
          {activeTab === 'two-factor-auth' && (
            <UserTwoFactorView
              currentUser={currentUser}
              onUserUpdated={(updated) => setCurrentUser((prev) => (prev ? { ...prev, ...updated } : updated))}
              onBack={() => handleTabChange('profile-settings/security')}
              showToast={showToast}
            />
          )}

          {/* TAB: TEAM MANAGEMENT */}
          {activeTab === 'team-management' && (
            <UserTeamManagementView
              currentUser={currentUser}
              onBack={() => handleTabChange('ecommerce-dashboard')}
              onOpenTwoFactor={() => handleTabChange('two-factor-auth')}
              showToast={showToast}
            />
          )}
        </main>
      </div>
    </div>
  )}
      </Suspense>

      {/* Live Support Widget — strictly rendered ONLY on Tiwlo platform routes (never on merchant storefronts or /admin) */}
      {(() => {
        const pathLower = typeof window !== 'undefined'
          ? String(window.location.pathname || '/').toLowerCase()
          : '/';
        const isStorefront =
          isStorefrontSubdomainHost() ||
          isNewsSiteHost() ||
          activeTab === 'newsroom' ||
          activeTab === 'store' ||
          pathLower === '/store' ||
          pathLower.startsWith('/store/') ||
          pathLower === '/s' ||
          pathLower.startsWith('/s/');
        const isAdminRoute =
          activeTab === 'administrator' ||
          activeTab === 'admin' ||
          pathLower === '/admin' ||
          pathLower.startsWith('/admin/') ||
          pathLower === '/administrator' ||
          pathLower.startsWith('/administrator/');
        const isMobileSupport =
          activeTab === 'mobile-help-support' || activeTab === 'help-support/mobile';
        if (isStorefront || isAdminRoute || isMobileSupport) return null;
        return (
          <Suspense fallback={null}>
            <LiveSupportWidget
              currentUser={currentUser}
              onNavigateSupport={(subRoute) => handleTabChange(subRoute ? `help-support/${subRoute}` : 'help-support')}
            />
          </Suspense>
        );
      })()}

      {/* Global Modals (Rendered conditionally on demand) */}
      <Suspense fallback={null}>
        {isAddModalOpen && (
          <AddProductModal
            isOpen={isAddModalOpen}
            onClose={() => setIsAddModalOpen(false)}
            onAddProduct={handleAddProduct}
            onAddCategory={handleAddCategory}
            categories={categories}
            subcategories={subcategories}
          />
        )}

        {isEditModalOpen && (
          <EditProductModal
            isOpen={isEditModalOpen}
            onClose={() => {
              setIsEditModalOpen(false);
              setSelectedProduct(null);
            }}
            product={selectedProduct}
            onUpdateProduct={handleUpdateProduct}
            categories={categories}
            subcategories={subcategories}
          />
        )}

        {isDeleteModalOpen && (
          <DeleteConfirmModal
            isOpen={isDeleteModalOpen}
            onClose={() => {
              setIsDeleteModalOpen(false);
              setSelectedProduct(null);
            }}
            product={selectedProduct}
            onConfirmDelete={handleDeleteProduct}
          />
        )}

        {isSaleModalOpen && (
          <NewSaleModal
            isOpen={isSaleModalOpen}
            onClose={() => setIsSaleModalOpen(false)}
            products={products}
            onRecordSale={handleRecordSale}
          />
        )}

        {isPurchaseModalOpen && (
          <NewPurchaseModal
            isOpen={isPurchaseModalOpen}
            onClose={() => setIsPurchaseModalOpen(false)}
            products={products}
            onRecordPurchase={handleRecordPurchase}
          />
        )}

        {isBarcodeModalOpen && (
          <ScanBarcodeModal
            isOpen={isBarcodeModalOpen}
            onClose={() => {
              setIsBarcodeModalOpen(false);
              setSelectedBarcodeSku(null);
            }}
            initialSku={selectedBarcodeSku}
            onSelectBarcodeProduct={(sku) => {
              setTableSearch(sku);
              setActiveTab('products');
              showToast(`Filtered inventory by barcode / SKU: ${sku}`);
            }}
          />
        )}

        {isImportModalOpen && (
          <ImportCsvModal
            isOpen={isImportModalOpen}
            onClose={() => setIsImportModalOpen(false)}
            onImportBatch={handleImportBatch}
          />
        )}

        {isReportModalOpen && (
          <GenerateReportModal
            isOpen={isReportModalOpen}
            onClose={() => setIsReportModalOpen(false)}
            stats={stats}
            products={products}
          />
        )}

        {/* Barcode Print Studio Modal */}
        {isPrintBarcodeModalOpen && (
          <PrintBarcodeModal
            isOpen={isPrintBarcodeModalOpen}
            onClose={() => {
              setIsPrintBarcodeModalOpen(false);
              setSelectedPrintBarcodeProduct(null);
            }}
            product={selectedPrintBarcodeProduct}
            storeName="TIWLO STORE"
          />
        )}
      </Suspense>
      <SecurityChallengeGate />
    </div>
  );
}
