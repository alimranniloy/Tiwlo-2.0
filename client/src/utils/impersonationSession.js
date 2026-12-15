import { getMainAppUrl } from './navigation';

export function stripImpersonationFromUser(user) {
  if (!user || typeof user !== 'object') return user || null;
  if (!Object.prototype.hasOwnProperty.call(user, 'impersonation')) {
    return user;
  }
  const { impersonation: _discarded, ...rest } = user;
  return rest;
}

export function isVerifiedImpersonationActive(impersonation) {
  return Boolean(impersonation && impersonation.active === true && impersonation.id);
}

export function activateImpersonationSession({ sessionToken, user }) {
  if (!sessionToken || !user) {
    throw new Error('Missing impersonated session credentials.');
  }
  try {
    sessionStorage.removeItem('tiwlo.selectedStore');
    sessionStorage.removeItem('tiwlo_banned_info');
    localStorage.removeItem('tiwlo_banned_info');
  } catch {
    // Ignore storage cleanup error
  }
  const storableUser = stripImpersonationFromUser(user);
  localStorage.setItem('stockpro_session', sessionToken);
  localStorage.setItem('stockpro_user', JSON.stringify(storableUser));

  const targetPath = user?.isBanned ? '/account-disabled' : '/workspace';
  window.location.replace(getMainAppUrl(targetPath));
}

export async function requestExitImpersonationSession({
  apiBase,
  showToast,
  onInvalidated
} = {}) {
  const token = (() => {
    try {
      return localStorage.getItem('stockpro_session');
    } catch {
      return null;
    }
  })();

  const base = apiBase || (
    typeof window !== 'undefined' &&
    (window.location.origin.includes('localhost') || window.location.origin.includes('127.0.0.1'))
      ? 'http://localhost:5000/api'
      : '/api'
  );

  const response = await fetch(`${base}/auth/impersonation/exit`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: '{}'
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.success || !data?.sessionToken || !data?.user) {
    if (response.status === 401 || response.status === 403) {
      onInvalidated?.();
    }
    const errMsg = data?.error || 'Could not restore administrator session.';
    showToast?.(errMsg, 'error');
    throw new Error(errMsg);
  }

  try {
    sessionStorage.removeItem('tiwlo.selectedStore');
    sessionStorage.removeItem('tiwlo_banned_info');
    localStorage.removeItem('tiwlo_banned_info');
  } catch {
    // Ignore storage cleanup error
  }

  const storableAdmin = stripImpersonationFromUser(data.user);
  localStorage.setItem('stockpro_session', data.sessionToken);
  localStorage.setItem('stockpro_user', JSON.stringify(storableAdmin));
  onInvalidated?.();
  showToast?.('Returned to Administrator account.', 'success');
  window.location.replace(getMainAppUrl(data.redirectPath || '/administrator/customers'));
  return data;
}
