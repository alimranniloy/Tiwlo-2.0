import { isNewsSiteHost } from '../../utils/navigation';
import type { AdminPage, CategoryItem } from '../types/news';

export const ADMIN_DESK_TABS: readonly AdminPage[] = [
  'overview',
  'posts',
  'editor',
  'categories',
  'reporters',
  'autopost',
  'media',
  'breaking',
  'comments',
  'subscribers',
  'settings',
];

export type NewsRouteView =
  | 'site'
  | 'sign-in'
  | 'create-account'
  | 'desk'
  | 'reporter-apply'
  | 'verify-id'
  | 'reporter-profile'
  | 'article'
  | 'saved'
  | 'search'
  | 'subscribe';

export interface ParsedNewsRoute {
  view: NewsRouteView;
  sectionSlug?: string;
  articleSlug?: string;
  pressId?: string;
  reporterSlug?: string;
  deskTab?: AdminPage;
  searchQuery?: string;
}

export function slugifyRouteSegment(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function getNewsRouteBase(): string {
  if (typeof window === 'undefined') return '';
  if (isNewsSiteHost(window.location.hostname)) return '';
  const path = window.location.pathname.replace(/^\/+|\/+$/g, '');
  if (path === 'newsroom' || path.startsWith('newsroom/')) return '/newsroom';
  return '';
}

export function buildNewsPath(subPath: string): string {
  const base = getNewsRouteBase();
  const cleanSub = subPath.startsWith('/') ? subPath : `/${subPath}`;
  if (cleanSub === '/') return base || '/';
  return `${base}${cleanSub}`;
}

export function resolveSectionBySlug(slug: string, categories: CategoryItem[]): string {
  const normalized = slugifyRouteSegment(slug);
  if (!normalized || normalized === 'home' || normalized === 'all') return 'Home';
  const match = categories.find(
    (c) =>
      slugifyRouteSegment(c.slug || '') === normalized ||
      slugifyRouteSegment(c.name) === normalized,
  );
  if (match) return match.name;
  return normalized.replace(/-/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

export function parseNewsUrl(loc?: Location): ParsedNewsRoute {
  if (typeof window === 'undefined' && !loc) {
    return { view: 'site' };
  }
  const targetLoc = loc || window.location;
  const searchParams = new URLSearchParams(targetLoc.search);
  const rawPath = targetLoc.pathname.replace(/^\/+|\/+$/g, '');
  const trimmed =
    rawPath === 'newsroom'
      ? ''
      : rawPath.startsWith('newsroom/')
        ? rawPath.slice('newsroom/'.length)
        : rawPath === 'dailybulletin'
          ? ''
          : rawPath;

  const segments = trimmed ? trimmed.split('/').filter(Boolean) : [];
  const head = (segments[0] || '').toLowerCase();
  const tail = segments[1] ? decodeURIComponent(segments.slice(1).join('/')) : '';

  const articleParam = searchParams.get('article');
  if (articleParam && !head) {
    return { view: 'article', articleSlug: articleParam };
  }
  if (searchParams.get('desk') === '1' || searchParams.get('newsroom') === 'admin') {
    return { view: 'desk', deskTab: 'overview' };
  }

  if (!head) {
    return { view: 'site' };
  }

  if (head === 'sign-in' || head === 'signin' || head === 'login' || head === 'account') {
    return { view: 'sign-in' };
  }
  if (head === 'create-account' || head === 'register' || head === 'signup' || head === 'join') {
    return { view: 'create-account' };
  }
  if (head === 'desk' || head === 'admin' || head === 'editorial') {
    const requestedTab = (segments[1] || 'overview').toLowerCase() as AdminPage;
    const deskTab = ADMIN_DESK_TABS.includes(requestedTab) ? requestedTab : 'overview';
    return { view: 'desk', deskTab };
  }
  if (head === 'verify-id' || head === 'verify-reporter' || head === 'press-verify') {
    return { view: 'verify-id', pressId: tail || searchParams.get('id') || undefined };
  }
  if (head === 'reporter-apply' || head === 'register-reporter' || head === 'apply') {
    return { view: 'reporter-apply' };
  }
  if (head === 'reporter' && tail) {
    return { view: 'reporter-profile', reporterSlug: tail };
  }
  if (head === 'article' && tail) {
    return { view: 'article', articleSlug: tail };
  }
  if (head === 'saved' || head === 'reading-list') {
    return { view: 'saved' };
  }
  if (head === 'search') {
    return { view: 'search', searchQuery: searchParams.get('q') || '' };
  }
  if (head === 'subscribe' || head === 'briefing' || head === 'newsletter') {
    return { view: 'subscribe' };
  }
  if ((head === 'section' || head === 'category') && tail) {
    return { view: 'site', sectionSlug: slugifyRouteSegment(tail) };
  }

  // Known or dynamic top-level section route (e.g. /world, /politics, /markets, /tech)
  return { view: 'site', sectionSlug: slugifyRouteSegment(head) };
}
