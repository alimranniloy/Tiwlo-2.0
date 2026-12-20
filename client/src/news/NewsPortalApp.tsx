import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgeCheck,
  Bookmark,
  BookOpen,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Feather,
  FlaskConical,
  Globe,
  IdCard,
  Landmark,
  LayoutGrid,
  LogIn,
  LogOut,
  Newspaper,
  PenSquare,
  Radio,
  Search,
  TrendingDown,
  TrendingUp,
  User,
  UserPlus,
  Zap,
} from 'lucide-react';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { ArticleReader } from './components/ArticleReader';
import CreateAccountView from '../views/CreateAccountView.jsx';
import LoginView from '../views/LoginView.jsx';
import { EditorialImage } from './components/EditorialImage';
import { Footer } from './components/Footer';
import { Header } from './components/Header';
import { NewsletterModal } from './components/NewsletterModal';
import { ReporterProfilePage } from './components/ReporterProfilePage';
import { ReporterRegisterPage } from './components/ReporterRegisterPage';
import { SearchOverlay } from './components/SearchOverlay';
import { SearchPage } from './components/SearchPage';
import { SubscribePage } from './components/SubscribePage';
import { VerifyReporterPage } from './components/VerifyReporterPage';
import { WeatherWidget } from './components/WeatherWidget';
import {
  addNewsCommentApi,
  fetchLiveMarkets,
  fetchNewsBootstrap,
  recordArticleRead,
  subscribeNewsletterApi,
  toggleFollowReporterApi,
  toggleSavedArticleApi,
  voteReaderPollApi,
} from './api/newsApi';
import {
  DEFAULT_NEWS_DOMAIN_FALLBACK,
  normalizeNewsUser,
} from './utils/newsHelpers';
import {
  buildNewsPath,
  parseNewsUrl,
  resolveSectionBySlug,
  slugifyRouteSegment,
} from './utils/newsRoutes';
import {
  normalizeCardTemplate,
  type AdminPage,
  type Article,
  type AutoPostLogEntry,
  type CardTemplateId,
  type CategoryItem,
  type EditionName,
  type FacebookPublicConfig,
  type MarketMetric,
  type MediaAsset,
  type NavSection,
  type PollData,
  type ReaderComment,
  type ReporterProfile,
  type SignedInUser,
  type SiteSettings,
  type SubscriberRecord,
} from './types/news';

const EDITIONS: EditionName[] = ['International', 'London', 'New York'];

type AppView =
  | 'site'
  | 'sign-in'
  | 'create-account'
  | 'desk'
  | 'reporter-register'
  | 'verify-reporter'
  | 'reporter-profile'
  | 'search'
  | 'subscribe';

interface NewsPortalAppProps {
  tiwloUser?: Record<string, unknown> | null;
  onTiwloUserChange?: (user: Record<string, unknown> | null) => void;
  onBackToTiwlo?: () => void;
}

function getSectionIcon(section: string) {
  const lower = section.toLowerCase();
  if (lower.includes('world')) return Globe;
  if (lower.includes('politic')) return Landmark;
  if (lower.includes('busin') || lower.includes('market')) return Briefcase;
  if (lower.includes('tech')) return Cpu;
  if (lower.includes('cultur') || lower.includes('book')) return BookOpen;
  if (lower.includes('opin')) return Feather;
  if (lower.includes('scien') || lower.includes('climat')) return FlaskConical;
  return Newspaper;
}

function formatEditorialDate(): string {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export default function NewsPortalApp({
  tiwloUser = null,
  onTiwloUserChange,
  onBackToTiwlo,
}: NewsPortalAppProps) {
  const initialRoute = useMemo(() => parseNewsUrl(), []);

  const [view, setView] = useState<AppView>(() => {
    if (initialRoute.view === 'sign-in') return 'sign-in';
    if (initialRoute.view === 'create-account') return 'create-account';
    if (initialRoute.view === 'desk') return 'desk';
    if (initialRoute.view === 'reporter-apply') return 'reporter-register';
    if (initialRoute.view === 'verify-id') return 'verify-reporter';
    if (initialRoute.view === 'reporter-profile') return 'reporter-profile';
    if (initialRoute.view === 'search') return 'search';
    if (initialRoute.view === 'subscribe') return 'subscribe';
    return 'site';
  });
  const [deskTab, setDeskTab] = useState<AdminPage>(initialRoute.deskTab || 'overview');
  const [verifyPressId, setVerifyPressId] = useState<string>(initialRoute.pressId || '');
  const [pendingSectionSlug, setPendingSectionSlug] = useState<string | null>(initialRoute.sectionSlug || null);
  const [pendingArticleSlug, setPendingArticleSlug] = useState<string | null>(initialRoute.articleSlug || null);
  const [pendingReporterSlug, setPendingReporterSlug] = useState<string | null>(initialRoute.reporterSlug || null);
  const [searchPageQuery, setSearchPageQuery] = useState<string>(initialRoute.searchQuery || '');

  const [loadingBootstrap, setLoadingBootstrap] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [viewer, setViewer] = useState<SignedInUser | null>(() => normalizeNewsUser(tiwloUser));
  const [activeReporterId, setActiveReporterId] = useState<string | null>(null);
  const [followedReporterIds, setFollowedReporterIds] = useState<string[]>([]);

  const [articles, setArticles] = useState<Article[]>([]);
  const [categories, setCategories] = useState<CategoryItem[]>([]);
  const [mediaLibrary, setMediaLibrary] = useState<MediaAsset[]>([]);
  const [reporters, setReporters] = useState<ReporterProfile[]>([]);
  const [comments, setComments] = useState<ReaderComment[]>([]);
  const [subscribers, setSubscribers] = useState<SubscriberRecord[]>([]);
  const [poll, setPoll] = useState<PollData | null>(null);
  const [fbConfig, setFbConfig] = useState<FacebookPublicConfig | null>(null);
  const [fbLogs, setFbLogs] = useState<AutoPostLogEntry[]>([]);
  const [markets, setMarkets] = useState<MarketMetric[]>([]);

  const [settings, setSettings] = useState<SiteSettings>({
    siteDomain: DEFAULT_NEWS_DOMAIN_FALLBACK,
    siteName: 'Daily Bulletin',
    activeTheme: 'daily-bulletin',
    tagline: 'Independent English reporting on world affairs, politics, markets, technology, and culture.',
    editionLabel: 'International Print & Digital Edition',
    contactEmail: `desk@${DEFAULT_NEWS_DOMAIN_FALLBACK}`,
    copyrightText: '© Daily Bulletin Media Group. All rights reserved.',
    breakingTickerEnabled: false,
    breakingBannerText: '',
    facebookPageUrl: '',
    twitterHandle: '',
    defaultCardTemplate: 'gradient-mint',
  });
  const [defaultCardTemplate, setDefaultCardTemplate] = useState<CardTemplateId>('gradient-mint');

  const [activeSection, setActiveSection] = useState<NavSection>('Home');
  const [headlineTab, setHeadlineTab] = useState<string>('All');
  const [viewingSaved, setViewingSaved] = useState<boolean>(initialRoute.view === 'saved');
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [edition, setEdition] = useState<EditionName>('International');
  const [sortBy, setSortBy] = useState<'latest' | 'mostRead'>('latest');
  const [tickerIndex, setTickerIndex] = useState(0);
  const [isSubscribeOpen, setIsSubscribeOpen] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [savedIds, setSavedIds] = useState<string[]>([]);

  const pushNewsRoute = useCallback((subPath: string, replace = false) => {
    if (typeof window === 'undefined') return;
    const nextPath = buildNewsPath(subPath);
    const current = window.location.pathname + window.location.search;
    if (current === nextPath) return;
    if (replace) {
      window.history.replaceState(null, '', nextPath);
    } else {
      window.history.pushState(null, '', nextPath);
    }
  }, []);

  const loadPortalData = useCallback(async () => {
    setLoadingBootstrap(true);
    setLoadError('');
    try {
      const data = await fetchNewsBootstrap();
      setSettings(data.settings);
      setDefaultCardTemplate(normalizeCardTemplate(data.settings?.defaultCardTemplate));
      setCategories(data.categories || []);
      setArticles(data.articles || []);
      setReporters(
        (data.reporters || []).map((r) => ({
          ...r,
          isFollowed: (data.followedReporterIds || []).includes(r.id),
        })),
      );
      setComments(data.comments || []);
      setSavedIds(data.savedIds || []);
      setFollowedReporterIds(data.followedReporterIds || []);
      if (data.poll) {
        setPoll({
          ...data.poll,
          active: true,
          votedOptionId: data.votedOptionId,
        });
      } else {
        setPoll(null);
      }
      if (data.viewer) {
        setViewer(data.viewer);
      } else if (!tiwloUser) {
        setViewer(null);
      }
      if (data.subscribers) setSubscribers(data.subscribers);
      if (data.media) setMediaLibrary(data.media);
      if (data.fbConfig) setFbConfig(data.fbConfig);
      if (data.fbLogs) setFbLogs(data.fbLogs);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach editorial edition right now.');
    } finally {
      setLoadingBootstrap(false);
    }
  }, [tiwloUser]);

  useEffect(() => {
    loadPortalData();
  }, [loadPortalData]);

  useEffect(() => {
    fetchLiveMarkets()
      .then((res) => {
        if (res.available && Array.isArray(res.items)) {
          setMarkets(res.items);
        }
      })
      .catch(() => {});
  }, []);

  const publishedArticles = useMemo(
    () => articles.filter((a) => (a.status || 'published') === 'published'),
    [articles],
  );

  const navItems = useMemo(
    () => categories.filter((c) => c.showInNav).map((c) => c.name),
    [categories],
  );

  const breakingHeadlines = useMemo(
    () => publishedArticles.filter((a) => a.isBreaking || a.isLead || a.featured).slice(0, 6),
    [publishedArticles],
  );

  useEffect(() => {
    if (breakingHeadlines.length <= 1 || selectedArticle || view !== 'site') return;
    const timer = window.setInterval(() => {
      setTickerIndex((prev) => (prev + 1) % breakingHeadlines.length);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [breakingHeadlines.length, selectedArticle, view]);

  // Sync section, article, and reporter route parameters once bootstrap loads
  useEffect(() => {
    if (!pendingSectionSlug || categories.length === 0) return;
    setActiveSection(resolveSectionBySlug(pendingSectionSlug, categories));
    setViewingSaved(false);
    setSelectedArticle(null);
  }, [categories, pendingSectionSlug]);

  useEffect(() => {
    if (!pendingArticleSlug) return;
    const pool = viewer?.isAdmin ? articles : publishedArticles;
    if (pool.length === 0) return;
    const match = pool.find(
      (a) =>
        a.slug.toLowerCase() === pendingArticleSlug.toLowerCase() ||
        a.id.toLowerCase() === pendingArticleSlug.toLowerCase(),
    );
    if (match) {
      setSelectedArticle(match);
      setView('site');
      setViewingSaved(false);
      setPendingArticleSlug(null);
    }
  }, [articles, pendingArticleSlug, publishedArticles, viewer?.isAdmin]);

  useEffect(() => {
    if (!pendingReporterSlug || reporters.length === 0) return;
    const clean = pendingReporterSlug.toLowerCase();
    const found = reporters.find(
      (r) =>
        r.id.toLowerCase() === clean ||
        r.pressId.toLowerCase() === clean ||
        (r.handle && r.handle.toLowerCase() === clean) ||
        slugifyRouteSegment(r.name) === clean,
    );
    if (found) {
      setActiveReporterId(found.id);
      setView('reporter-profile');
      setPendingReporterSlug(null);
    }
  }, [pendingReporterSlug, reporters]);

  // Listen to browser Back / Forward navigation across dedicated routes
  useEffect(() => {
    const syncFromUrl = () => {
      const next = parseNewsUrl();
      setIsSubscribeOpen(false);
      setIsSearchOpen(false);
      setPendingArticleSlug(next.articleSlug || null);
      setPendingReporterSlug(next.reporterSlug || null);
      setPendingSectionSlug(next.sectionSlug || null);
      if (next.view === 'sign-in' || next.view === 'create-account') {
        setSelectedArticle(null);
        setViewingSaved(false);
        setView(next.view);
      } else if (next.view === 'desk') {
        setSelectedArticle(null);
        setDeskTab(next.deskTab || 'overview');
        setView('desk');
      } else if (next.view === 'reporter-apply') {
        setSelectedArticle(null);
        setView('reporter-register');
      } else if (next.view === 'verify-id') {
        setSelectedArticle(null);
        setVerifyPressId(next.pressId || '');
        setView('verify-reporter');
      } else if (next.view === 'reporter-profile') {
        setSelectedArticle(null);
        setView('reporter-profile');
      } else if (next.view === 'search') {
        setSelectedArticle(null);
        setSearchPageQuery(next.searchQuery || '');
        setView('search');
      } else if (next.view === 'subscribe') {
        setSelectedArticle(null);
        setView('subscribe');
      } else if (next.view === 'saved') {
        setSelectedArticle(null);
        setViewingSaved(true);
        setView('site');
      } else if (next.view === 'article') {
        setViewingSaved(false);
        setView('site');
      } else {
        setSelectedArticle(null);
        setViewingSaved(false);
        setView('site');
        if (next.sectionSlug) {
          setActiveSection(resolveSectionBySlug(next.sectionSlug, categories));
        } else {
          setActiveSection('Home');
        }
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    return () => window.removeEventListener('popstate', syncFromUrl);
  }, [categories]);

  // Dynamic browser tab title per dedicated page
  useEffect(() => {
    const brand = settings.siteName || 'Daily Bulletin';
    if (selectedArticle) {
      document.title = `${selectedArticle.headline} · ${brand}`;
    } else if (view === 'sign-in') {
      document.title = `Sign In · ${brand}`;
    } else if (view === 'create-account') {
      document.title = `Create Account · ${brand}`;
    } else if (view === 'verify-reporter') {
      document.title = `Verify Press ID · ${brand}`;
    } else if (view === 'reporter-register') {
      document.title = `Apply as Correspondent · ${brand}`;
    } else if (view === 'reporter-profile') {
      document.title = `Correspondent Profile · ${brand}`;
    } else if (view === 'search') {
      document.title = `Search Archive · ${brand}`;
    } else if (view === 'subscribe') {
      document.title = `Morning Briefing · ${brand}`;
    } else if (view === 'desk') {
      document.title = `Editorial Desk · ${brand}`;
    } else if (viewingSaved) {
      document.title = `Saved Reading List · ${brand}`;
    } else if (activeSection !== 'Home') {
      document.title = `${activeSection} · ${brand}`;
    } else {
      document.title = `${brand} · Independent News & Analysis`;
    }
  }, [activeSection, selectedArticle, settings.siteName, view, viewingSaved]);

  const navigateHome = (replace = false) => {
    setSelectedArticle(null);
    setViewingSaved(false);
    setActiveSection('Home');
    setPendingSectionSlug(null);
    setPendingArticleSlug(null);
    setView('site');
    pushNewsRoute('/', replace);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleOpenArticle = async (article: Article) => {
    setSelectedArticle(article);
    setViewingSaved(false);
    setView('site');
    pushNewsRoute(`/article/${encodeURIComponent(article.slug || article.id)}`);
    window.scrollTo({ top: 0, behavior: 'auto' });
    try {
      const { views } = await recordArticleRead(article.id);
      setArticles((prev) =>
        prev.map((a) => (a.id === article.id ? { ...a, views, readCount: views } : a)),
      );
    } catch {
      // Non-blocking telemetry update
    }
  };

  const handleOpenReporterByName = (authorName: string) => {
    const existing = reporters.find(
      (r) => r.name.toLowerCase() === authorName.toLowerCase(),
    );
    if (existing) {
      setActiveReporterId(existing.id);
      setView('reporter-profile');
      setSelectedArticle(null);
      const slug = existing.handle || slugifyRouteSegment(existing.name) || existing.id;
      pushNewsRoute(`/reporter/${encodeURIComponent(slug)}`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const handleToggleFollow = async (reporterId: string) => {
    try {
      const { following, followers } = await toggleFollowReporterApi(reporterId);
      setFollowedReporterIds((prev) =>
        following ? [...new Set([...prev, reporterId])] : prev.filter((id) => id !== reporterId),
      );
      setReporters((prev) =>
        prev.map((r) => (r.id === reporterId ? { ...r, isFollowed: following, followers } : r)),
      );
    } catch {
      // Ignore network glitch
    }
  };

  const toggleSave = async (articleId: string) => {
    if (!viewer) {
      setView('sign-in');
      pushNewsRoute('/sign-in');
      return;
    }
    const isCurrentlySaved = savedIds.includes(articleId);
    try {
      const res = await toggleSavedArticleApi(articleId, !isCurrentlySaved);
      setSavedIds(res.savedIds);
    } catch {
      // Non-fatal
    }
  };

  const handleAddComment = async (article: Article, authorName: string, text: string) => {
    const { comment } = await addNewsCommentApi({
      articleId: article.id,
      author: authorName,
      text,
    });
    setComments((prev) => [comment, ...prev]);
  };

  const handleNewSubscriber = async (email: string, editions: string[]) => {
    const { subscriber } = await subscribeNewsletterApi(email, editions);
    setSubscribers((prev) => {
      const rest = prev.filter((s) => s.email.toLowerCase() !== subscriber.email.toLowerCase());
      return [subscriber, ...rest];
    });
  };

  const handleVotePoll = async (optionId: string) => {
    if (!poll?.id || poll.votedOptionId) return;
    try {
      const res = await voteReaderPollApi(poll.id, optionId);
      if (res.poll) {
        setPoll({ ...res.poll, active: true, votedOptionId: res.votedOptionId });
      }
    } catch {
      // Ignore
    }
  };

  const handleSelectSection = (section: NavSection) => {
    setActiveSection(section);
    setViewingSaved(false);
    setSelectedArticle(null);
    setPendingSectionSlug(null);
    setPendingArticleSlug(null);
    setView('site');
    setSortBy('latest');
    if (section === 'Home') {
      pushNewsRoute('/');
    } else {
      const cat = categories.find((c) => c.name === section);
      const slug = slugifyRouteSegment(cat?.slug || section);
      pushNewsRoute(`/section/${encodeURIComponent(slug)}`);
    }
  };

  const handleOpenSaved = () => {
    setViewingSaved(true);
    setSelectedArticle(null);
    setView('site');
    pushNewsRoute('/saved');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenAuthRoute = (mode: 'login' | 'signup') => {
    setSelectedArticle(null);
    setViewingSaved(false);
    const nextView: AppView = mode === 'signup' ? 'create-account' : 'sign-in';
    setView(nextView);
    pushNewsRoute(mode === 'signup' ? '/create-account' : '/sign-in');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleOpenVerifyRoute = (pressId = '') => {
    setSelectedArticle(null);
    setViewingSaved(false);
    setVerifyPressId(pressId);
    setView('verify-reporter');
    pushNewsRoute(pressId ? `/verify-id/${encodeURIComponent(pressId)}` : '/verify-id');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenReporterApplyRoute = () => {
    setSelectedArticle(null);
    setViewingSaved(false);
    setView('reporter-register');
    pushNewsRoute('/reporter-apply');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenSearchRoute = () => {
    setSelectedArticle(null);
    setViewingSaved(false);
    setIsSearchOpen(false);
    setView('search');
    pushNewsRoute('/search');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleOpenSubscribeRoute = () => {
    setSelectedArticle(null);
    setViewingSaved(false);
    setIsSubscribeOpen(false);
    setView('subscribe');
    pushNewsRoute('/subscribe');
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleOpenDeskRoute = (tab: AdminPage = 'overview') => {
    setSelectedArticle(null);
    setViewingSaved(false);
    setDeskTab(tab);
    setView('desk');
    pushNewsRoute(tab === 'overview' ? '/desk' : `/desk/${tab}`);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleSignedIn = async (rawUser: SignedInUser | Record<string, unknown>) => {
    const normalized = normalizeNewsUser(rawUser as Record<string, unknown>);
    if (normalized) {
      setViewer(normalized);
      onTiwloUserChange?.(rawUser as Record<string, unknown>);
    }
    await loadPortalData();
    if (normalized?.isAdmin) {
      handleOpenDeskRoute('overview');
    } else {
      navigateHome();
    }
  };

  const handleLogout = async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Ignore logout network issue
    }
    localStorage.removeItem('stockpro_session');
    localStorage.removeItem('stockpro_user');
    setViewer(null);
    onTiwloUserChange?.(null);
    navigateHome();
    loadPortalData();
  };

  const leadArticle = useMemo(
    () => publishedArticles.find((a) => a.isLead || a.featured) || publishedArticles[0] || null,
    [publishedArticles],
  );

  const topHeadlinesRail = useMemo(
    () =>
      publishedArticles
        .filter((a) => a.id !== leadArticle?.id && a.section !== 'Opinion')
        .slice(0, 5),
    [publishedArticles, leadArticle],
  );

  const opinionArticles = useMemo(
    () => publishedArticles.filter((a) => a.section === 'Opinion').slice(0, 3),
    [publishedArticles],
  );

  const primaryTrio = useMemo(
    () =>
      publishedArticles
        .filter((a) => a.id !== leadArticle?.id && a.section !== 'Opinion')
        .slice(0, 3),
    [publishedArticles, leadArticle],
  );

  const weekendPair = useMemo(
    () =>
      publishedArticles
        .filter(
          (a) =>
            a.id !== leadArticle?.id &&
            !primaryTrio.some((t) => t.id === a.id) &&
            a.imageUrl,
        )
        .slice(0, 2),
    [publishedArticles, leadArticle, primaryTrio],
  );

  const filteredDirectoryHeadlines = useMemo(() => {
    if (headlineTab === 'All') return publishedArticles.slice(0, 8);
    return publishedArticles.filter((a) => a.section === headlineTab).slice(0, 8);
  }, [publishedArticles, headlineTab]);

  const sectionArticles = useMemo(() => {
    const base = viewingSaved
      ? publishedArticles.filter((a) => savedIds.includes(a.id))
      : activeSection === 'Home'
        ? publishedArticles
        : publishedArticles.filter((a) => a.section === activeSection);

    if (sortBy === 'mostRead') {
      return [...base].sort((a, b) => (b.views ?? b.readCount ?? 0) - (a.views ?? a.readCount ?? 0));
    }
    return base;
  }, [activeSection, publishedArticles, savedIds, sortBy, viewingSaved]);

  const relatedForReader = useMemo(() => {
    if (!selectedArticle) return [];
    return publishedArticles
      .filter((a) => a.section === selectedArticle.section && a.id !== selectedArticle.id)
      .slice(0, 3);
  }, [publishedArticles, selectedArticle]);

  const activeTickerArticle =
    breakingHeadlines.length > 0
      ? breakingHeadlines[tickerIndex % breakingHeadlines.length]
      : null;

  const activeReporter = reporters.find((r) => r.id === activeReporterId) || null;
  const totalPollVotes = useMemo(
    () => (poll?.options || []).reduce((sum, o) => sum + o.votes, 0),
    [poll?.options],
  );

  if (view === 'sign-in' || view === 'create-account' || (view === 'desk' && !viewer?.isAdmin)) {
    const defaultReturnTo =
      typeof window !== 'undefined'
        ? `${window.location.origin}${buildNewsPath('/')}`
        : `https://${settings.siteDomain}/`;
    const portalContext = {
      siteName: settings.siteName || 'Daily Bulletin',
      siteDomain: settings.siteDomain,
      defaultReturnTo,
      onBack: () => navigateHome(),
    };
    return view === 'create-account' ? (
      <CreateAccountView
        portalContext={portalContext}
        onNavigateToLogin={() => handleOpenAuthRoute('login')}
        onRegisterSuccess={(userPayload: Record<string, unknown>) => {
          handleSignedIn(userPayload);
        }}
      />
    ) : (
      <LoginView
        portalContext={portalContext}
        onLoginSuccess={(userPayload: Record<string, unknown>) => {
          handleSignedIn(userPayload);
        }}
        onNavigateToRegister={() => handleOpenAuthRoute('signup')}
        onAccountDisabled={() => navigateHome()}
      />
    );
  }

  if (view === 'desk' && viewer?.isAdmin) {
    return (
      <div className="daily-bulletin-theme min-h-screen bg-white text-ink">
        <AdminDashboard
          adminUsername={viewer.name}
          initialPage={deskTab}
          loadError={loadError}
          onRetryLoad={() => loadPortalData()}
          onPageChange={(tab) => {
            setDeskTab(tab);
            pushNewsRoute(tab === 'overview' ? '/desk' : `/desk/${tab}`);
          }}
          articles={articles}
          categories={categories}
          mediaLibrary={mediaLibrary}
          reporters={reporters}
          comments={comments}
          subscribers={subscribers}
          poll={poll}
          settings={settings}
          defaultCardTemplate={defaultCardTemplate}
          initialFbConfig={fbConfig}
          initialFbLogs={fbLogs}
          onArticlesChange={setArticles}
          onCategoriesChange={setCategories}
          onMediaChange={setMediaLibrary}
          onReportersChange={setReporters}
          onCommentsChange={setComments}
          onPollChange={setPoll}
          onSettingsChange={setSettings}
          onDefaultCardTemplateChange={setDefaultCardTemplate}
          onLogout={handleLogout}
          onViewSite={() => navigateHome()}
        />
      </div>
    );
  }

  return (
    <div className="daily-bulletin-theme flex min-h-screen flex-col bg-white text-ink">
      <Header
        activeSection={viewingSaved ? 'Home' : activeSection}
        navItems={navItems}
        onSelectSection={handleSelectSection}
        onOpenSubscribe={handleOpenSubscribeRoute}
      />

      {settings.breakingBannerText.trim().length > 0 && (
        <div className="flex items-center justify-center gap-2 bg-bulletin px-4 py-2 text-center text-xs font-semibold tracking-wide text-white print:hidden">
          <Zap className="h-3.5 w-3.5 shrink-0" />
          <span>{settings.breakingBannerText}</span>
        </div>
      )}

      <main className="flex-1">
        {view === 'reporter-register' ? (
          <ReporterRegisterPage
            categories={categories}
            onSubmitApplication={(rep) => setReporters((prev) => [rep, ...prev])}
            onBack={() => navigateHome()}
          />
        ) : view === 'verify-reporter' ? (
          <VerifyReporterPage
            reporters={reporters}
            initialPressId={verifyPressId}
            onPressIdLookup={(id) => {
              setVerifyPressId(id);
              pushNewsRoute(`/verify-id/${encodeURIComponent(id)}`, true);
            }}
            onOpenProfile={(rep) => {
              setActiveReporterId(rep.id);
              setView('reporter-profile');
              const slug = rep.handle || slugifyRouteSegment(rep.name) || rep.id;
              pushNewsRoute(`/reporter/${encodeURIComponent(slug)}`);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onBack={() => navigateHome()}
          />
        ) : view === 'search' ? (
          <SearchPage
            articles={publishedArticles}
            categories={categories}
            initialQuery={searchPageQuery}
            onQueryChange={(q) => setSearchPageQuery(q)}
            onSelectArticle={handleOpenArticle}
            onSelectSection={handleSelectSection}
            onBack={() => navigateHome()}
          />
        ) : view === 'subscribe' ? (
          <SubscribePage
            siteName={settings.siteName}
            onSubscribed={handleNewSubscriber}
            onBack={() => navigateHome()}
          />
        ) : view === 'reporter-profile' && activeReporter ? (
          <ReporterProfilePage
            reporter={{
              ...activeReporter,
              isFollowed: followedReporterIds.includes(activeReporter.id) || activeReporter.isFollowed,
            }}
            articles={publishedArticles}
            savedIds={savedIds}
            onToggleFollow={handleToggleFollow}
            onToggleSave={toggleSave}
            onSelectArticle={handleOpenArticle}
            onBack={() => navigateHome()}
          />
        ) : selectedArticle ? (
          <ArticleReader
            article={selectedArticle}
            relatedArticles={relatedForReader}
            comments={comments}
            isSaved={savedIds.includes(selectedArticle.id)}
            onToggleSave={toggleSave}
            onAddComment={handleAddComment}
            onOpenAuthor={handleOpenReporterByName}
            onClose={() => navigateHome()}
            onSelectArticle={handleOpenArticle}
          />
        ) : (
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
            {/* Edition & Utility Masthead Strip */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule py-3 text-xs text-ink-muted">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-ink">{formatEditorialDate()}</span>
                <span aria-hidden="true">·</span>
                <span>{settings.editionLabel}</span>
                {onBackToTiwlo && (
                  <>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={onBackToTiwlo}
                      className="cursor-pointer font-semibold text-bulletin hover:underline underline-offset-4"
                    >
                      Dashboard
                    </button>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 sm:gap-5">
                <div
                  className="hidden items-center gap-2 sm:flex"
                  role="group"
                  aria-label="Select newspaper edition"
                >
                  {EDITIONS.map((ed, idx) => (
                    <span key={ed} className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setEdition(ed)}
                        className={`cursor-pointer whitespace-nowrap transition-colors ${
                          edition === ed
                            ? 'font-semibold text-bulletin underline underline-offset-4'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        {ed}
                      </button>
                      {idx < EDITIONS.length - 1 && (
                        <span aria-hidden="true" className="text-rule">/</span>
                      )}
                    </span>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleOpenSaved}
                  className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap transition-colors hover:text-bulletin ${
                    viewingSaved ? 'font-semibold text-bulletin' : 'text-ink-secondary'
                  }`}
                >
                  <Bookmark
                    className="h-3.5 w-3.5"
                    fill={viewingSaved ? 'currentColor' : 'none'}
                  />
                  <span className="tabular-nums">Saved ({savedIds.length})</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenSearchRoute}
                  className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap font-medium text-ink-secondary transition-colors hover:text-bulletin"
                >
                  <Search className="h-3.5 w-3.5" />
                  <span>Search</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleOpenVerifyRoute()}
                  className="hidden cursor-pointer items-center gap-1.5 whitespace-nowrap font-medium text-ink-secondary transition-colors hover:text-bulletin sm:inline-flex"
                >
                  <IdCard className="h-3.5 w-3.5" />
                  <span>Verify ID</span>
                </button>

                {viewer ? (
                  <div className="inline-flex items-center gap-3">
                    {viewer.isAdmin ? (
                      <button
                        type="button"
                        onClick={() => handleOpenDeskRoute('overview')}
                        className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap font-semibold text-bulletin hover:underline underline-offset-4"
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                        <span>Editorial Desk ({viewer.name})</span>
                      </button>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-semibold text-ink">
                        <User className="h-3.5 w-3.5 text-bulletin" />
                        <span>{viewer.name}</span>
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="inline-flex cursor-pointer items-center gap-1 text-ink-muted hover:text-bulletin"
                      title="Sign out"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="inline-flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => handleOpenAuthRoute('login')}
                      className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap font-semibold text-bulletin transition-colors hover:underline underline-offset-4"
                    >
                      <LogIn className="h-3.5 w-3.5" />
                      <span>Sign In</span>
                    </button>
                    <span aria-hidden="true" className="text-rule">|</span>
                    <button
                      type="button"
                      onClick={() => handleOpenAuthRoute('signup')}
                      className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap font-semibold text-ink transition-colors hover:text-bulletin"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      <span>Create Account</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {loadError && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border border-bulletin-rule bg-bulletin-tint px-4 py-3 text-xs text-bulletin">
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={() => loadPortalData()}
                  className="cursor-pointer bg-bulletin px-3 py-1 font-semibold text-white hover:bg-bulletin-dark"
                >
                  Retry Loading
                </button>
              </div>
            )}

            {/* Breaking News Wire Bar */}
            {settings.breakingTickerEnabled &&
              activeTickerArticle &&
              !viewingSaved &&
              activeSection === 'Home' && (
                <div className="flex items-center justify-between gap-4 border-b border-rule-strong py-2.5">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="inline-flex shrink-0 items-center gap-1.5 bg-bulletin px-2 py-0.5 text-[10px] font-bold tracking-[0.08em] text-white">
                      <Radio className="h-3 w-3" />
                      BREAKING
                    </span>
                    <button
                      type="button"
                      onClick={() => handleOpenArticle(activeTickerArticle)}
                      className="min-w-0 cursor-pointer truncate text-left font-serif text-sm font-semibold text-ink transition-colors hover:text-bulletin"
                    >
                      {activeTickerArticle.headline}
                    </button>
                  </div>

                  {breakingHeadlines.length > 1 && (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          setTickerIndex(
                            (prev) =>
                              (prev - 1 + breakingHeadlines.length) %
                              breakingHeadlines.length,
                          )
                        }
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center text-ink-muted hover:text-bulletin"
                        aria-label="Previous headline"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <span className="text-[11px] text-ink-muted tabular-nums">
                        {tickerIndex + 1}/{breakingHeadlines.length}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setTickerIndex((prev) => (prev + 1) % breakingHeadlines.length)
                        }
                        className="inline-flex h-7 w-7 cursor-pointer items-center justify-center text-ink-muted hover:text-bulletin"
                        aria-label="Next headline"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              )}

            {loadingBootstrap ? (
              <div className="py-24 text-center font-serif text-sm text-ink-muted">
                Loading {settings.siteName} live edition…
              </div>
            ) : loadError && publishedArticles.length === 0 ? (
              <section className="py-12">
                <div className="double-rule-top mx-auto max-w-2xl border border-bulletin-rule bg-paper-soft px-6 py-12 text-center">
                  <div className="text-xs font-semibold tracking-wider text-bulletin">
                    EDITORIAL FEED TEMPORARILY UNAVAILABLE
                  </div>
                  <h1 className="mt-2 font-display text-2xl font-bold text-ink">
                    Unable to Load Articles Right Now
                  </h1>
                  <p className="mt-2 font-serif text-sm text-ink-secondary">
                    {loadError}
                  </p>
                  <button
                    type="button"
                    onClick={() => loadPortalData()}
                    className="mt-6 cursor-pointer bg-bulletin px-5 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
                  >
                    Retry Loading Edition
                  </button>
                </div>
              </section>
            ) : viewingSaved || activeSection !== 'Home' ? (
              <section className="py-8 lg:py-10">
                <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b-2 border-bulletin pb-4">
                  <div>
                    <div className="text-xs font-semibold tracking-wider text-bulletin">
                      {viewingSaved ? 'Reader Archive' : `${edition} Edition`}
                    </div>
                    <h1 className="mt-1 font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
                      {viewingSaved ? 'Saved Articles' : activeSection}
                    </h1>
                  </div>

                  {!viewingSaved && sectionArticles.length > 1 && (
                    <div className="flex items-center gap-1 bg-paper-soft p-1">
                      <button
                        type="button"
                        onClick={() => setSortBy('latest')}
                        className={`cursor-pointer whitespace-nowrap px-3 py-1.5 text-xs font-medium ${
                          sortBy === 'latest'
                            ? 'bg-white text-bulletin shadow-sm'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        Latest
                      </button>
                      <button
                        type="button"
                        onClick={() => setSortBy('mostRead')}
                        className={`cursor-pointer whitespace-nowrap px-3 py-1.5 text-xs font-medium ${
                          sortBy === 'mostRead'
                            ? 'bg-white text-bulletin shadow-sm'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        Most Read
                      </button>
                    </div>
                  )}
                </div>

                {sectionArticles.length === 0 ? (
                  <div className="border border-rule bg-paper-soft px-6 py-16 text-center">
                    <h2 className="font-display text-2xl font-semibold text-ink">
                      {viewingSaved
                        ? 'Your reading list is currently empty.'
                        : `No published stories filed under ${activeSection} yet.`}
                    </h2>
                    <button
                      type="button"
                      onClick={() => handleSelectSection('Home')}
                      className="mt-6 cursor-pointer bg-bulletin px-5 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
                    >
                      Back to Front Page
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-8 md:grid-cols-2 lg:grid-cols-3">
                    {sectionArticles.map((article, idx) => (
                      <article
                        key={article.id}
                        className={`group flex flex-col border-b border-rule pb-6 ${
                          idx === 0 && sectionArticles.length >= 2
                            ? 'md:col-span-2 lg:col-span-2'
                            : ''
                        }`}
                      >
                        {article.imageUrl && (
                          <button
                            type="button"
                            onClick={() => handleOpenArticle(article)}
                            className="mb-4 block w-full cursor-pointer text-left"
                          >
                            <EditorialImage
                              src={article.imageUrl}
                              alt={article.headline}
                              aspectClass={
                                idx === 0 && sectionArticles.length >= 2
                                  ? 'aspect-[16/9]'
                                  : 'aspect-[4/3]'
                              }
                            />
                          </button>
                        )}
                        <div className="mb-2 flex items-center justify-between gap-2 text-xs text-ink-muted">
                          <span className="font-semibold text-bulletin">
                            {article.kicker || article.section}
                          </span>
                          <button
                            type="button"
                            onClick={() => toggleSave(article.id)}
                            aria-label="Save article"
                            className={`cursor-pointer p-1 hover:text-bulletin ${
                              savedIds.includes(article.id) ? 'text-bulletin' : ''
                            }`}
                          >
                            <Bookmark
                              className="h-4 w-4"
                              fill={savedIds.includes(article.id) ? 'currentColor' : 'none'}
                            />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleOpenArticle(article)}
                          className="cursor-pointer text-left"
                        >
                          <h2
                            className={`font-display font-bold leading-[1.18] text-ink group-hover:text-bulletin ${
                              idx === 0 && sectionArticles.length >= 2
                                ? 'text-2xl sm:text-3xl'
                                : 'text-xl'
                            }`}
                          >
                            {article.headline}
                          </h2>
                          <p className="mt-2.5 font-serif text-[15px] leading-relaxed text-ink-secondary">
                            {article.deck}
                          </p>
                        </button>
                        <div className="mt-auto pt-4 text-xs text-ink-muted">
                          <button
                            type="button"
                            onClick={() => handleOpenReporterByName(article.author)}
                            className="inline-flex cursor-pointer items-center gap-1 font-medium text-ink hover:text-bulletin hover:underline underline-offset-2"
                          >
                            <span>{article.author}</span>
                            <BadgeCheck className="h-3 w-3 text-bulletin" />
                          </button>
                          <span className="mx-1.5">·</span>
                          <span>{article.publishedAt}</span>
                          <span className="mx-1.5">·</span>
                          <span>{article.readTimeMinutes} min read</span>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            ) : publishedArticles.length === 0 ? (
              <section className="grid grid-cols-1 gap-8 py-10 lg:grid-cols-12">
                <div className="lg:col-span-8">
                  <div className="double-rule-top border border-rule bg-paper-soft px-6 py-14 text-center sm:px-10">
                    <div className="mx-auto mb-3 inline-flex h-12 w-12 items-center justify-center border border-bulletin-rule bg-white text-bulletin">
                      <Newspaper className="h-6 w-6" />
                    </div>
                    <h1 className="font-display text-3xl font-bold text-ink">
                      {settings.siteName} — Today&apos;s Edition
                    </h1>
                    <p className="mx-auto mt-3 max-w-lg font-serif text-base leading-relaxed text-ink-secondary">
                      Our correspondents and editorial desks at <strong>{settings.siteDomain}</strong> are
                      preparing today&apos;s verified dispatches. Subscribe to the Morning Briefing or explore
                      reader services below.
                    </p>
                    <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                      {viewer?.isAdmin ? (
                        <button
                          type="button"
                          onClick={() => handleOpenDeskRoute('editor')}
                          className="inline-flex cursor-pointer items-center gap-2 bg-bulletin px-5 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
                        >
                          <PenSquare className="h-4 w-4" />
                          <span>Publish First Dispatch</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleOpenAuthRoute('login')}
                            className="inline-flex cursor-pointer items-center gap-2 bg-bulletin px-5 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
                          >
                            <LogIn className="h-4 w-4" />
                            <span>Sign In</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenAuthRoute('signup')}
                            className="inline-flex cursor-pointer items-center gap-2 border border-ink bg-ink px-5 py-2.5 text-sm font-semibold text-white hover:bg-bulletin hover:border-bulletin"
                          >
                            <UserPlus className="h-4 w-4" />
                            <span>Create Account</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenVerifyRoute()}
                        className="cursor-pointer border border-rule bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:border-bulletin hover:text-bulletin"
                      >
                        Verify Press ID
                      </button>
                      <button
                        type="button"
                        onClick={handleOpenReporterApplyRoute}
                        className="cursor-pointer border border-rule bg-white px-5 py-2.5 text-sm font-semibold text-ink hover:border-bulletin hover:text-bulletin"
                      >
                        Apply as Correspondent
                      </button>
                    </div>
                  </div>
                </div>

                <aside className="space-y-6 lg:col-span-4">
                  <WeatherWidget />
                  {markets.length > 0 && (
                    <div className="border border-rule bg-white p-5">
                      <div className="mb-2.5 flex items-baseline justify-between border-b-2 border-ink pb-2">
                        <h2 className="text-xs font-bold tracking-[0.06em] text-ink">
                          Live Markets & FX
                        </h2>
                        <span className="text-[10px] font-medium text-emerald-700">Live Spot</span>
                      </div>
                      <dl className="divide-y divide-rule text-xs">
                        {markets.slice(0, 5).map((metric) => (
                          <div key={metric.symbol} className="flex items-center justify-between gap-2 py-2">
                            <dt className="font-semibold text-ink">{metric.symbol}</dt>
                            <dd className="text-right tabular-nums">
                              <div className="font-semibold text-ink">{metric.value}</div>
                              <div className={`inline-flex items-center gap-0.5 text-[11px] ${(metric.up ?? metric.isPositive) ? 'text-emerald-800' : 'text-bulletin'}`}>
                                {(metric.up ?? metric.isPositive) ? <TrendingUp className="h-3 w-3" /> : <TrendingDown className="h-3 w-3" />}
                                <span>{metric.change}</span>
                              </div>
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </aside>
              </section>
            ) : (
              <>
                {/* Tier 1: Classic 3-Column Broadsheet Hero */}
                <section className="grid grid-cols-1 gap-8 border-b border-rule-strong py-8 lg:grid-cols-12 lg:gap-0">
                  <div className="order-2 border-t border-rule pt-6 lg:order-1 lg:col-span-3 lg:border-r lg:border-t-0 lg:pr-6 lg:pt-0">
                    <h2 className="mb-4 flex items-center gap-1.5 border-b-2 border-bulletin pb-2 text-xs font-bold tracking-[0.06em] text-bulletin">
                      <Zap className="h-3.5 w-3.5" />
                      <span>TOP HEADLINES</span>
                    </h2>
                    <ol className="divide-y divide-rule">
                      {topHeadlinesRail.map((story, idx) => (
                        <li key={story.id} className="py-4 first:pt-1 last:pb-0">
                          <button
                            type="button"
                            onClick={() => handleOpenArticle(story)}
                            className="group flex w-full cursor-pointer items-start gap-3 text-left"
                          >
                            <span className="mt-0.5 shrink-0 font-display text-sm font-bold text-bulletin tabular-nums">
                              0{idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-[11px] text-ink-muted">
                                <span className="font-semibold text-ink-secondary">
                                  {story.section}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span>{story.publishedAt}</span>
                              </div>
                              <h3 className="mt-1 font-display text-[17px] font-bold leading-[1.25] text-ink transition-colors group-hover:text-bulletin">
                                {story.headline}
                              </h3>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ol>
                  </div>

                  {leadArticle && (
                    <article className="group order-1 lg:order-2 lg:col-span-6 lg:px-7">
                      <button
                        type="button"
                        onClick={() => handleOpenArticle(leadArticle)}
                        className="block w-full cursor-pointer text-left"
                      >
                        <EditorialImage
                          src={leadArticle.imageUrl}
                          alt={leadArticle.headline}
                          aspectClass="aspect-[16/9]"
                          caption={leadArticle.imageCaption}
                          credit={leadArticle.imageCredit}
                          priority
                        />

                        <div className="mt-5 flex items-center gap-2 text-xs font-semibold tracking-wider text-bulletin">
                          <span>{leadArticle.section}</span>
                          {leadArticle.kicker && (
                            <>
                              <span aria-hidden="true" className="text-rule">/</span>
                              <span className="font-medium text-ink-muted">
                                {leadArticle.kicker}
                              </span>
                            </>
                          )}
                        </div>

                        <h1 className="mt-2 font-display text-3xl font-bold leading-[1.1] tracking-[-0.015em] text-ink transition-colors group-hover:text-bulletin sm:text-[2.35rem] lg:text-[2.6rem]">
                          {leadArticle.headline}
                        </h1>

                        <p className="mt-3.5 font-serif text-[17px] leading-[1.58] text-ink-secondary">
                          {leadArticle.deck}
                        </p>
                      </button>

                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-3 text-xs text-ink-muted">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenReporterByName(leadArticle.author)}
                            className="inline-flex cursor-pointer items-center gap-1 font-semibold text-ink hover:text-bulletin hover:underline underline-offset-2"
                          >
                            <span>By {leadArticle.author}</span>
                            <BadgeCheck className="h-3.5 w-3.5 text-bulletin" />
                          </button>
                          <span>·</span>
                          <span>{leadArticle.location}</span>
                          <span>·</span>
                          <span>{leadArticle.readTimeMinutes} min read</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleSave(leadArticle.id)}
                          className={`inline-flex cursor-pointer items-center gap-1 text-xs font-medium hover:text-bulletin ${
                            savedIds.includes(leadArticle.id)
                              ? 'text-bulletin'
                              : 'text-ink-muted'
                          }`}
                        >
                          <Bookmark
                            className="h-3.5 w-3.5"
                            fill={savedIds.includes(leadArticle.id) ? 'currentColor' : 'none'}
                          />
                          <span>{savedIds.includes(leadArticle.id) ? 'Saved' : 'Save'}</span>
                        </button>
                      </div>
                    </article>
                  )}

                  {/* Right Rail: Real Live Weather + Live Markets + Opinion */}
                  <div className="order-3 space-y-6 border-t border-rule pt-6 lg:col-span-3 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                    <WeatherWidget />

                    {markets.length > 0 && (
                      <div>
                        <div className="mb-2.5 flex items-baseline justify-between border-b-2 border-ink pb-2">
                          <h2 className="text-xs font-bold tracking-[0.06em] text-ink">
                            Live Markets
                          </h2>
                          <span className="text-[10px] font-medium text-emerald-700">
                            Live Feed
                          </span>
                        </div>
                        <dl className="divide-y divide-rule text-xs">
                          {markets.slice(0, 4).map((metric) => {
                            const positive = metric.up ?? metric.isPositive ?? true;
                            return (
                              <div
                                key={metric.symbol}
                                className="flex items-center justify-between gap-2 py-2"
                              >
                                <dt className="font-semibold text-ink">{metric.symbol}</dt>
                                <div className="text-right tabular-nums">
                                  <div className="font-semibold text-ink">{metric.value}</div>
                                  <div
                                    className={`inline-flex items-center gap-0.5 text-[11px] font-medium ${
                                      positive ? 'text-emerald-800' : 'text-bulletin'
                                    }`}
                                  >
                                    {positive ? (
                                      <TrendingUp className="h-3 w-3" />
                                    ) : (
                                      <TrendingDown className="h-3 w-3" />
                                    )}
                                    <span>{metric.change}</span>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </dl>
                      </div>
                    )}

                    {opinionArticles.length > 0 && (
                      <div>
                        <h2 className="mb-3 flex items-center gap-1.5 border-b-2 border-bulletin pb-2 text-xs font-bold tracking-[0.06em] text-bulletin">
                          <Feather className="h-3.5 w-3.5" />
                          <span>OPINION</span>
                        </h2>
                        <ul className="divide-y divide-rule">
                          {opinionArticles.slice(0, 2).map((essay) => (
                            <li key={essay.id} className="py-3 first:pt-1 last:pb-0">
                              <button
                                type="button"
                                onClick={() => handleOpenReporterByName(essay.author)}
                                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-bulletin"
                              >
                                <span>{essay.author}</span>
                                <BadgeCheck className="h-3 w-3 text-bulletin" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenArticle(essay)}
                                className="group block w-full cursor-pointer text-left"
                              >
                                <h3 className="mt-0.5 font-display text-[16px] font-medium italic leading-snug text-ink transition-colors group-hover:text-bulletin">
                                  {essay.headline}
                                </h3>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </section>

                {/* Tier 2: Breaking News Visual Grid */}
                {breakingHeadlines.length >= 2 && (
                  <section className="border-b border-rule py-10">
                    <div className="mb-6 flex items-baseline justify-between border-b-2 border-bulletin pb-2">
                      <h2 className="flex items-center gap-2 font-display text-xl font-bold text-ink">
                        <Radio className="h-5 w-5 text-bulletin" />
                        <span>Breaking News Dispatches</span>
                      </h2>
                      <span className="text-xs font-semibold text-bulletin">Live Edition</span>
                    </div>

                    <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
                      {breakingHeadlines.slice(0, 3).map((item) => (
                        <article
                          key={item.id}
                          className="group flex flex-col justify-between border border-rule bg-paper-soft p-5 transition-colors hover:border-bulletin"
                        >
                          <div>
                            <div className="flex items-center justify-between text-[11px] font-bold tracking-wider text-bulletin">
                              <span className="inline-flex items-center gap-1">
                                <Zap className="h-3 w-3" /> {item.section.toUpperCase()}
                              </span>
                              <span className="font-medium text-ink-muted">
                                {item.publishedAt}
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenArticle(item)}
                              className="cursor-pointer text-left"
                            >
                              <h3 className="mt-2 font-display text-lg font-bold leading-snug text-ink group-hover:text-bulletin">
                                {item.headline}
                              </h3>
                              <p className="mt-2 line-clamp-2 font-serif text-sm text-ink-secondary">
                                {item.deck}
                              </p>
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleOpenReporterByName(item.author)}
                            className="mt-4 inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-ink hover:text-bulletin"
                          >
                            <span>{item.author}</span>
                            <BadgeCheck className="h-3.5 w-3.5 text-bulletin" />
                          </button>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* Tier 3: Featured Stories */}
                {primaryTrio.length > 0 && (
                  <section className="border-b border-rule py-10">
                    <div className="mb-6 flex items-baseline justify-between border-b border-rule-strong pb-2">
                      <h2 className="flex items-center gap-2 font-display text-xl font-bold text-ink">
                        <Briefcase className="h-5 w-5 text-bulletin" />
                        <span>World, Politics & Markets</span>
                      </h2>
                      <button
                        type="button"
                        onClick={() => handleSelectSection('Markets')}
                        className="cursor-pointer text-xs font-semibold text-bulletin hover:underline underline-offset-4"
                      >
                        Explore Markets
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
                      {primaryTrio.map((story) => (
                        <article
                          key={story.id}
                          className="group flex flex-col border-b border-rule pb-6 md:border-b-0 md:pb-0"
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenArticle(story)}
                            className="block w-full cursor-pointer text-left"
                          >
                            <EditorialImage
                              src={story.imageUrl}
                              alt={story.headline}
                              aspectClass="aspect-[4/3]"
                            />
                            <div className="mt-3.5 text-xs font-semibold tracking-wider text-bulletin">
                              {story.section}
                              {story.kicker && (
                                <span className="font-normal text-ink-muted">
                                  {' '}
                                  · {story.kicker}
                                </span>
                              )}
                            </div>
                            <h3 className="mt-1.5 font-display text-[22px] font-bold leading-[1.2] text-ink transition-colors group-hover:text-bulletin">
                              {story.headline}
                            </h3>
                            <p className="mt-2 font-serif text-[14.5px] leading-relaxed text-ink-secondary">
                              {story.deck}
                            </p>
                          </button>

                          <div className="mt-auto flex items-center justify-between pt-4 text-xs text-ink-muted">
                            <button
                              type="button"
                              onClick={() => handleOpenReporterByName(story.author)}
                              className="inline-flex cursor-pointer items-center gap-1 font-medium text-ink hover:text-bulletin hover:underline underline-offset-2"
                            >
                              <span>{story.author}</span>
                              <BadgeCheck className="h-3 w-3 text-bulletin" />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleSave(story.id)}
                              aria-label="Save article"
                              className={`cursor-pointer p-1 hover:text-bulletin ${
                                savedIds.includes(story.id) ? 'text-bulletin' : ''
                              }`}
                            >
                              <Bookmark
                                className="h-3.5 w-3.5"
                                fill={savedIds.includes(story.id) ? 'currentColor' : 'none'}
                              />
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* Tier 5: Culture & Features Pair */}
                {weekendPair.length > 0 && (
                  <section className="border-b border-rule py-10">
                    <div className="mb-6 flex items-baseline justify-between border-b border-rule-strong pb-2">
                      <h2 className="flex items-center gap-2 font-display text-xl font-bold text-ink">
                        <BookOpen className="h-5 w-5 text-bulletin" />
                        <span>Culture & In-Depth Reports</span>
                      </h2>
                    </div>

                    <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-2 lg:gap-10">
                      {weekendPair.map((story) => (
                        <article
                          key={story.id}
                          className="group flex flex-col justify-between border-b border-rule pb-6 lg:border-b-0 lg:pb-0"
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenArticle(story)}
                            className="block w-full cursor-pointer text-left"
                          >
                            <EditorialImage
                              src={story.imageUrl}
                              alt={story.headline}
                              aspectClass="aspect-[4/3]"
                              caption={story.imageCaption}
                            />
                            <div className="mt-4 text-xs font-semibold tracking-wider text-bulletin">
                              {story.section}
                              {story.kicker && (
                                <span className="font-normal text-ink-muted">
                                  {' '}
                                  · {story.kicker}
                                </span>
                              )}
                            </div>
                            <h3 className="mt-1.5 font-display text-2xl font-bold leading-[1.18] text-ink group-hover:text-bulletin sm:text-[1.65rem]">
                              {story.headline}
                            </h3>
                            <p className="mt-2.5 font-serif text-[15.5px] leading-relaxed text-ink-secondary">
                              {story.deck}
                            </p>
                          </button>

                          <div className="mt-4 flex items-center justify-between text-xs text-ink-muted">
                            <button
                              type="button"
                              onClick={() => handleOpenReporterByName(story.author)}
                              className="inline-flex cursor-pointer items-center gap-1 font-medium text-ink hover:text-bulletin hover:underline underline-offset-2"
                            >
                              <span>By {story.author}</span>
                              <BadgeCheck className="h-3.5 w-3.5 text-bulletin" />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleSave(story.id)}
                              aria-label="Save article"
                              className={`cursor-pointer p-1 hover:text-bulletin ${
                                savedIds.includes(story.id) ? 'text-bulletin' : ''
                              }`}
                            >
                              <Bookmark
                                className="h-4 w-4"
                                fill={savedIds.includes(story.id) ? 'currentColor' : 'none'}
                              />
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                )}

                {/* Tier 6: Headlines Directory + Poll + Briefing */}
                <section className="py-10">
                  <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
                    <div className="lg:col-span-8">
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-rule-strong pb-2">
                        <h2 className="flex items-center gap-2 font-display text-xl font-bold text-ink">
                          <Newspaper className="h-5 w-5 text-bulletin" />
                          <span>All Headlines</span>
                        </h2>
                        <div className="flex flex-wrap items-center gap-1">
                          {['All', ...navItems.slice(0, 4)].map((tabName) => (
                            <button
                              key={tabName}
                              type="button"
                              onClick={() => setHeadlineTab(tabName)}
                              className={`cursor-pointer px-2.5 py-1 text-xs font-semibold transition-colors ${
                                headlineTab === tabName
                                  ? 'bg-bulletin text-white'
                                  : 'bg-paper-soft text-ink-muted hover:text-ink'
                              }`}
                            >
                              {tabName}
                            </button>
                          ))}
                        </div>
                      </div>

                      <ul className="divide-y divide-rule">
                        {filteredDirectoryHeadlines.map((art) => {
                          const SecIcon = getSectionIcon(art.section);
                          return (
                            <li key={art.id} className="py-4 first:pt-2">
                              <div className="flex items-start gap-3">
                                <div className="mt-1 flex h-8 w-8 shrink-0 items-center justify-center border border-rule bg-paper-soft text-bulletin">
                                  <SecIcon className="h-4 w-4" />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-ink-muted">
                                    <span className="font-bold text-bulletin">{art.section}</span>
                                    <span>·</span>
                                    <span>{art.publishedAt}</span>
                                    <span>·</span>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenReporterByName(art.author)}
                                      className="inline-flex cursor-pointer items-center gap-0.5 font-medium text-ink hover:text-bulletin"
                                    >
                                      <span>{art.author}</span>
                                      <BadgeCheck className="h-3 w-3 text-bulletin" />
                                    </button>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleOpenArticle(art)}
                                    className="group block w-full cursor-pointer text-left"
                                  >
                                    <h3 className="mt-1 font-display text-lg font-bold leading-snug text-ink group-hover:text-bulletin">
                                      {art.headline}
                                    </h3>
                                  </button>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>

                    <aside className="space-y-6 lg:col-span-4">
                      {poll && poll.options.length >= 2 && (
                        <div className="border border-rule bg-white p-6">
                          <div className="text-[11px] font-bold tracking-[0.08em] text-bulletin">
                            READER POLL
                          </div>
                          <h2 className="mt-2 font-display text-lg font-bold leading-snug text-ink">
                            {poll.question}
                          </h2>
                          <div className="mt-4 space-y-2.5">
                            {poll.options.map((opt) => {
                              const pct =
                                totalPollVotes > 0
                                  ? Math.round((opt.votes / totalPollVotes) * 100)
                                  : 0;
                              const isChosen = poll.votedOptionId === opt.id;
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={Boolean(poll.votedOptionId)}
                                  onClick={() => handleVotePoll(opt.id)}
                                  className={`relative block w-full overflow-hidden border px-3.5 py-2.5 text-left text-xs transition-colors ${
                                    isChosen
                                      ? 'border-bulletin bg-bulletin-tint'
                                      : 'border-rule hover:border-bulletin'
                                  } ${poll.votedOptionId ? 'cursor-default' : 'cursor-pointer'}`}
                                >
                                  {poll.votedOptionId && (
                                    <span
                                      aria-hidden="true"
                                      className="absolute inset-y-0 left-0 bg-bulletin/12 transition-[width] duration-300"
                                      style={{ width: `${pct}%` }}
                                    />
                                  )}
                                  <span className="relative flex items-center justify-between gap-2 font-medium text-ink">
                                    <span>{opt.label}</span>
                                    {poll.votedOptionId && (
                                      <span className="shrink-0 font-bold text-bulletin tabular-nums">
                                        {pct}%
                                      </span>
                                    )}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                          <p className="mt-3 text-[11px] text-ink-muted tabular-nums">
                            {totalPollVotes.toLocaleString()} total votes
                            {poll.votedOptionId ? ' · Thank you for voting.' : ''}
                          </p>
                        </div>
                      )}

                      <div className="double-rule-top border border-rule bg-paper-soft p-6">
                        <div className="text-[11px] font-bold tracking-[0.08em] text-bulletin">
                          DAILY BRIEFING
                        </div>
                        <h2 className="mt-2 font-display text-2xl font-bold leading-tight text-ink">
                          The morning headlines in one concise dispatch.
                        </h2>
                        <button
                          type="button"
                          onClick={() => setIsSubscribeOpen(true)}
                          className="mt-4 w-full cursor-pointer bg-bulletin px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark"
                        >
                          Subscribe to Briefing
                        </button>
                      </div>
                    </aside>
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </main>

      <Footer
        navItems={navItems}
        settings={settings}
        isAdmin={Boolean(viewer?.isAdmin)}
        onSelectSection={handleSelectSection}
        onOpenSubscribe={handleOpenSubscribeRoute}
        onOpenSearch={handleOpenSearchRoute}
        onOpenSaved={handleOpenSaved}
        onOpenSignIn={() => handleOpenAuthRoute('login')}
        onOpenCreateAccount={() => handleOpenAuthRoute('signup')}
        onOpenDesk={() => handleOpenDeskRoute('overview')}
        onOpenReporterRegister={handleOpenReporterApplyRoute}
        onOpenVerifyReporter={() => handleOpenVerifyRoute()}
      />

      <NewsletterModal
        isOpen={isSubscribeOpen}
        onClose={() => setIsSubscribeOpen(false)}
        onSubscribed={handleNewSubscriber}
      />

      <SearchOverlay
        isOpen={isSearchOpen}
        articles={publishedArticles}
        onClose={() => setIsSearchOpen(false)}
        onSelectArticle={handleOpenArticle}
      />
    </div>
  );
}
