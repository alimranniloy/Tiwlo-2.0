import type { SignedInUser } from '../types/news';

export const DEFAULT_NEWS_DOMAIN_FALLBACK = 'dailybulletin.site';

export function normalizeNewsUser(user: Record<string, unknown> | null): SignedInUser | null {
  if (!user || !user.id) return null;
  const role = String(user.role || 'owner');
  return {
    id: String(user.id),
    name: String(user.name || user.storeName || user.email || 'Tiwlo User'),
    email: typeof user.email === 'string' ? user.email : undefined,
    avatar: typeof user.avatar === 'string' ? user.avatar : undefined,
    role,
    isAdmin: role === 'admin' || role === 'super_admin',
  };
}
