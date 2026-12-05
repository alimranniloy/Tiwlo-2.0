import './loadRootEnv.js';
import { isIPv4, isIPv6 } from 'node:net';

const cleanDomain = (value, fallback = '') => String(value || '')
  .trim()
  .toLowerCase()
  .replace(/^https?:\/\//, '')
  .replace(/\/+$/, '')
  .replace(/^\*\./, '') || fallback;

const primaryDomain = cleanDomain(process.env.VITE_PRIMARY_DOMAIN, 'tiwlo.com');
const storeDomain = cleanDomain(process.env.VITE_STORE_DOMAIN, primaryDomain) || primaryDomain;
const freeSubdomainDomain = cleanDomain(process.env.VITE_FREE_SUBDOMAIN_DOMAIN, 'uids.app');
const dashboardHost = (() => {
  try {
    return new URL(process.env.VITE_DASHBOARD_URL || `https://${freeSubdomainDomain}`).hostname.toLowerCase();
  } catch {
    return freeSubdomainDomain;
  }
})();
const sessionCookieDomain = cleanDomain(
  process.env.SESSION_COOKIE_DOMAIN,
  primaryDomain
);
const configuredDomainList = String(process.env.VITE_MANAGED_DOMAINS || '')
  .split(',')
  .map(domain => cleanDomain(domain))
  .filter(Boolean);
const subdomain = (key, fallback) => String(process.env[key] || fallback).trim().toLowerCase();
const safeSubdomain = subdomain('VITE_SAFE_SUBDOMAIN', 'safe');
const serverIpv4 = String(process.env.VITE_SERVER_IPV4 || '').trim();
const serverIpv6 = String(process.env.VITE_SERVER_IPV6 || '').trim();
if (serverIpv4 && !isIPv4(serverIpv4)) {
  throw new Error('VITE_SERVER_IPV4 must be a valid public IPv4 address or blank.');
}
if (serverIpv6 && !isIPv6(serverIpv6)) {
  throw new Error('VITE_SERVER_IPV6 must be a valid public IPv6 address or blank.');
}
const managedDomains = Object.freeze([...new Set([
  primaryDomain,
  storeDomain,
  freeSubdomainDomain,
  `${subdomain('VITE_WWW_SUBDOMAIN', 'www')}.${freeSubdomainDomain}`,
  ...configuredDomainList,
  ...[
    subdomain('VITE_AUTH_SUBDOMAIN', 'auth'),
    'api',
    'pick',
    subdomain('VITE_TPANEL_SUBDOMAIN', 'tpanel'),
    subdomain('VITE_DNS1_SUBDOMAIN', 'dns1'),
    subdomain('VITE_DNS2_SUBDOMAIN', 'dns2'),
    subdomain('VITE_MAIL_SUBDOMAIN', 'tmail'),
    subdomain('VITE_MTA_SUBDOMAIN', 'mail'),
    subdomain('VITE_DRIVE_SUBDOMAIN', 'drive'),
    safeSubdomain,
    subdomain('VITE_WWW_SUBDOMAIN', 'www')
  ].map(label => `${label}.${primaryDomain}`)
])]);
const email = (key, fallback) => `${subdomain(key, fallback)}@${primaryDomain}`;

export const getSubdomain = (label, domain = primaryDomain) =>
  `${label}.${domain}`;

export const PLATFORM_CONFIG = Object.freeze({
  primaryDomain,
  storeDomain,
  freeSubdomainDomain,
  managedDomains,
  dashboardUrl: process.env.VITE_DASHBOARD_URL || `https://${freeSubdomainDomain}`,
  dashboardHost,
  pickDashboardHost: `pick.${primaryDomain}`,
  cookieDomain: `.${sessionCookieDomain}`,
  authDomain: cleanDomain(process.env.VITE_AUTH_DOMAIN, `auth.${primaryDomain}`),
  serverIpv4,
  serverIpv6,
  serverAddresses: Object.freeze([
    ...(serverIpv4 ? [{ type: 'A', value: serverIpv4 }] : []),
    ...(serverIpv6 ? [{ type: 'AAAA', value: serverIpv6 }] : [])
  ]),
  wwwSubdomain: subdomain('VITE_WWW_SUBDOMAIN', 'www'),
  authSubdomain: subdomain('VITE_AUTH_SUBDOMAIN', 'auth'),
  tpanelSubdomain: subdomain('VITE_TPANEL_SUBDOMAIN', 'tpanel'),
  dns1Subdomain: subdomain('VITE_DNS1_SUBDOMAIN', 'dns1'),
  dns2Subdomain: subdomain('VITE_DNS2_SUBDOMAIN', 'dns2'),
  mailSubdomain: subdomain('VITE_MAIL_SUBDOMAIN', 'mail'),
  mtaSubdomain: subdomain('VITE_MTA_SUBDOMAIN', 'mail'),
  driveSubdomain: subdomain('VITE_DRIVE_SUBDOMAIN', 'drive'),
  safeSubdomain,
  safeDomain: getSubdomain(safeSubdomain, primaryDomain),
  supportEmail: email('VITE_SUPPORT_EMAIL_LOCAL_PART', 'support'),
  sslEmail: email('VITE_SSL_EMAIL_LOCAL_PART', 'support'),
  adminEmail: email('VITE_ADMIN_EMAIL_LOCAL_PART', 'admin'),
  billingEmail: email('VITE_BILLING_EMAIL_LOCAL_PART', 'billing'),
  noreplyEmail: email('VITE_NOREPLY_EMAIL_LOCAL_PART', 'noreply'),
  securityEmail: email('VITE_SECURITY_EMAIL_LOCAL_PART', 'security'),
  dnsTtl: Math.max(1, Number.parseInt(process.env.VITE_DNS_TTL || '300', 10) || 300),
  dnsNsTtl: Math.max(1, Number.parseInt(process.env.VITE_DNS_NS_TTL || '86400', 10) || 86400),
  dnsSoaTtl: Math.max(1, Number.parseInt(process.env.VITE_DNS_SOA_TTL || '3600', 10) || 3600),
  dnsDmarcPolicy: process.env.VITE_DNS_DMARC_POLICY || 'quarantine',
  dnsSpfPolicy: process.env.VITE_DNS_SPF_POLICY || '~all',
  dkimSelector: process.env.VITE_DKIM_SELECTOR || 'tiwlo',
  emailSenderName: process.env.VITE_EMAIL_SENDER_NAME || 'Tiwlo'
});

export const getStoreUrl = (slug) =>
  `https://${String(slug || '').trim()}.${PLATFORM_CONFIG.storeDomain}`;

export const getPlatformUrl = (pathname = '') => {
  const cleanPath = String(pathname).replace(/^\/+/, '');
  return `https://${PLATFORM_CONFIG.primaryDomain}${cleanPath ? `/${cleanPath}` : ''}`;
};
