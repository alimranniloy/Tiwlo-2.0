export const MOBILE_APP_SSO_RETURN_TO = 'tiwlo://auth/callback';
export const PICK_MOBILE_SSO_RETURN_TO = 'pick://auth/callback';
export const PICK_DELIVERY_MOBILE_SSO_RETURN_TO = 'pickdelivery://auth/callback';

export function isPickMobileSsoReturnUrl(returnTo) {
  return returnTo === PICK_MOBILE_SSO_RETURN_TO ||
    returnTo === PICK_DELIVERY_MOBILE_SSO_RETURN_TO;
}

export function isAllowedWebSsoReturnUrl(returnTo, { dashboardHost, dashboardHosts = [], mailHost, platformHost, extraHosts = [] }) {
  try {
    const target = new URL(returnTo);
    if (
      target.protocol !== 'https:' ||
      target.username ||
      target.password
    ) {
      return false;
    }

    const hostname = target.hostname.toLowerCase();
    const allowedDashboardHosts = [
      ...(typeof dashboardHost === 'string' ? [dashboardHost] : []),
      ...(Array.isArray(dashboardHosts) ? dashboardHosts : [])
    ].map(host => String(host).toLowerCase());
    const allowedExtraHosts = (Array.isArray(extraHosts) ? extraHosts : [])
      .map(host => String(host || '').toLowerCase())
      .filter(Boolean);
    const isDashboardReturn = allowedDashboardHosts.includes(hostname) &&
      !/^\/(api|login|signin|create-account|register|signup|auth)(\/|$)/i.test(target.pathname);
    const isMailReturn = typeof mailHost === 'string' &&
      hostname === mailHost.toLowerCase();
    const isPlatformReturn = typeof platformHost === 'string' &&
      hostname === platformHost.toLowerCase() &&
      !/^\/(api|login|signin|create-account|register|signup|auth)(\/|$)/i.test(target.pathname);
    const isExtraHostReturn = allowedExtraHosts.includes(hostname) &&
      !/^\/(api|login|signin|create-account|register|signup|auth)(\/|$)/i.test(target.pathname);
    return isDashboardReturn || isMailReturn || isPlatformReturn || isExtraHostReturn;
  } catch {
    return false;
  }
}

export function isAllowedSocialReturnUrl(returnTo, allowlist) {
  return returnTo === MOBILE_APP_SSO_RETURN_TO ||
    isPickMobileSsoReturnUrl(returnTo) ||
    isAllowedWebSsoReturnUrl(returnTo, allowlist);
}

export function getWebSsoBridgeUrl(returnTo, { platformUrl, dashboardHost, mailHost }) {
  if (!isAllowedWebSsoReturnUrl(returnTo, { dashboardHost, mailHost })) return null;

  const target = new URL(returnTo);
  if (target.hostname.toLowerCase() !== mailHost.toLowerCase()) return null;

  const platform = new URL(platformUrl);
  if (
    platform.protocol !== 'https:' ||
    platform.username ||
    platform.password ||
    !mailHost.toLowerCase().endsWith(`.${platform.hostname.toLowerCase()}`)
  ) {
    return null;
  }

  platform.pathname = '/';
  platform.search = '';
  platform.hash = '';
  platform.searchParams.set('web_sso_return_to', target.toString());
  return platform.toString();
}
