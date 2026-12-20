import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BadgeCheck,
  BarChart3,
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  PenSquare,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Settings,
  Share2,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  BRAND_LOGO_PATH,
  normalizeCardTemplate,
  type AdminPage,
  type Article,
  type AutoPostLogEntry,
  type CardTemplateId,
  type CategoryItem,
  type FacebookPublicConfig,
  type MediaAsset,
  type PollData,
  type ReaderComment,
  type ReporterProfile,
  type SiteSettings,
  type SubscriberRecord,
} from '../../types/news';
import {
  createNewsArticle,
  createNewsCategory,
  deleteNewsArticle,
  deleteNewsCategory,
  deleteNewsCommentApi,
  deleteNewsMediaApi,
  fetchReportersAdminApi,
  getFacebookConfigApi,
  publishFacebookCardApi,
  saveReaderPollApi,
  updateNewsArticle,
  updateNewsCategory,
  updateNewsCommentStatusApi,
  updateNewsSettings,
} from '../../api/newsApi';
import { uploadImageFile } from '../../utils/imageUpload';
import { renderNewsCardDataUrl } from '../../utils/newsCardRenderer';
import { AutoPostPage } from './AutoPostPage';
import { PostEditorPage } from './PostEditorPage';
import { ReportersAdminPage } from './ReportersAdminPage';

interface AdminDashboardProps {
  authToken?: string;
  adminUsername: string;
  initialPage?: AdminPage;
  onPageChange?: (page: AdminPage) => void;
  loadError?: string;
  onRetryLoad?: () => void;
  articles: Article[];
  categories: CategoryItem[];
  mediaLibrary: MediaAsset[];
  reporters: ReporterProfile[];
  comments: ReaderComment[];
  subscribers: SubscriberRecord[];
  poll: PollData | null;
  settings: SiteSettings;
  defaultCardTemplate: CardTemplateId;
  initialFbConfig?: FacebookPublicConfig | null;
  initialFbLogs?: AutoPostLogEntry[];
  onArticlesChange: (articles: Article[]) => void;
  onCategoriesChange: (categories: CategoryItem[]) => void;
  onMediaChange: (media: MediaAsset[]) => void;
  onReportersChange: (reporters: ReporterProfile[]) => void;
  onCommentsChange: (comments: ReaderComment[]) => void;
  onPollChange: (poll: PollData | null) => void;
  onSettingsChange: (settings: SiteSettings) => void;
  onDefaultCardTemplateChange: (template: CardTemplateId) => void;
  onLogout: () => void;
  onViewSite: () => void;
}

const DEFAULT_FB_PUBLIC: FacebookPublicConfig = {
  enabled: false,
  appId: '',
  pageId: '',
  pageLink: '',
  captionTemplate: '📰 【 {headline} 】\n\nMore info: {url}',
  defaultCardTemplate: 'gradient-mint',
  hasAppSecret: false,
  hasAccessToken: false,
  updatedAt: '',
};

const SIDEBAR_ITEMS: { id: AdminPage; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'overview', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'posts', label: 'All Posts', icon: FileText },
  { id: 'editor', label: 'New Post', icon: PenSquare },
  { id: 'categories', label: 'Categories', icon: FolderOpen },
  { id: 'reporters', label: 'Reporters & IDs', icon: BadgeCheck },
  { id: 'autopost', label: 'Auto Post', icon: Share2 },
  { id: 'media', label: 'Media Library', icon: ImageIcon },
  { id: 'breaking', label: 'Breaking & Poll', icon: Radio },
  { id: 'comments', label: 'Comments', icon: MessageSquare },
  { id: 'subscribers', label: 'Subscribers', icon: Users },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function AdminDashboard({
  authToken = '',
  adminUsername,
  initialPage = 'overview',
  onPageChange,
  loadError = '',
  onRetryLoad,
  articles,
  categories,
  mediaLibrary,
  reporters,
  comments,
  subscribers,
  poll,
  settings,
  defaultCardTemplate,
  initialFbConfig = null,
  initialFbLogs = [],
  onArticlesChange,
  onCategoriesChange,
  onMediaChange,
  onReportersChange,
  onCommentsChange,
  onPollChange,
  onSettingsChange,
  onDefaultCardTemplateChange,
  onLogout,
  onViewSite,
}: AdminDashboardProps) {
  const [activePage, setActivePage] = useState<AdminPage>(initialPage);

  useEffect(() => {
    setActivePage(initialPage);
  }, [initialPage]);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [editingArticle, setEditingArticle] = useState<Article | null>(null);
  const [postSearch, setPostSearch] = useState('');
  const [postCatFilter, setPostCatFilter] = useState('All');
  const [toast, setToast] = useState<string | null>(null);

  // Facebook Auto Post server state
  const [fbConfig, setFbConfig] = useState<FacebookPublicConfig>(initialFbConfig || DEFAULT_FB_PUBLIC);
  const [fbLogs, setFbLogs] = useState<AutoPostLogEntry[]>(initialFbLogs || []);

  // Category form state
  const [newCatName, setNewCatName] = useState('');
  const [newCatDesc, setNewCatDesc] = useState('');
  const [newCatInNav, setNewCatInNav] = useState(true);

  // Media upload state
  const mediaInputRef = useRef<HTMLInputElement>(null);
  const [uploadingMedia, setUploadingMedia] = useState(false);
  const [refreshingReporters, setRefreshingReporters] = useState(false);
  const [retryingFbId, setRetryingFbId] = useState<string | null>(null);

  // Local draft editors for Poll & Settings before persisting to PostgreSQL
  const [draftPoll, setDraftPoll] = useState<PollData>(
    poll || { active: false, question: '', options: [{ id: 'opt-1', label: '', votes: 0 }, { id: 'opt-2', label: '', votes: 0 }] },
  );
  const [savingSettings, setSavingSettings] = useState(false);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    if (poll) setDraftPoll({ ...poll, active: poll.active ?? true });
  }, [poll]);

  const refreshReportersLive = async () => {
    setRefreshingReporters(true);
    try {
      const res = await fetchReportersAdminApi();
      if (Array.isArray(res?.reporters)) {
        onReportersChange(res.reporters);
      }
    } catch {
      // Non-fatal fallback to existing list
    } finally {
      setRefreshingReporters(false);
    }
  };

  useEffect(() => {
    if (activePage === 'overview' || activePage === 'reporters') {
      fetchReportersAdminApi()
        .then((res) => {
          if (Array.isArray(res?.reporters)) {
            onReportersChange(res.reporters);
          }
        })
        .catch(() => {});
    }
  }, [activePage, onReportersChange]);

  useEffect(() => {
    if (initialFbConfig) {
      setFbConfig(initialFbConfig);
      return;
    }
    getFacebookConfigApi()
      .then((data) => {
        if (data?.config) {
          setFbConfig(data.config);
          if (data.config.defaultCardTemplate) {
            onDefaultCardTemplateChange(normalizeCardTemplate(data.config.defaultCardTemplate));
          }
        }
        if (Array.isArray(data?.logs) && data.logs.length > 0) {
          setFbLogs(data.logs);
        }
      })
      .catch(() => {});
  }, [initialFbConfig, onDefaultCardTemplateChange]);

  const totalViews = useMemo(
    () => articles.reduce((sum, a) => sum + (a.views ?? a.readCount ?? 0), 0),
    [articles],
  );
  const publishedCount = useMemo(
    () => articles.filter((a) => (a.status || 'published') === 'published').length,
    [articles],
  );
  const pendingCommentsCount = useMemo(
    () => comments.filter((c) => c.status === 'pending').length,
    [comments],
  );
  const pendingReportersCount = useMemo(
    () => reporters.filter((r) => r.status === 'pending').length,
    [reporters],
  );

  const categoryCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const art of articles) {
      map.set(art.section, (map.get(art.section) || 0) + 1);
    }
    return map;
  }, [articles]);

  const filteredPosts = useMemo(() => {
    return articles.filter((art) => {
      const matchesCat = postCatFilter === 'All' || art.section === postCatFilter;
      const q = postSearch.trim().toLowerCase();
      const matchesQ =
        !q ||
        art.headline.toLowerCase().includes(q) ||
        art.author.toLowerCase().includes(q) ||
        art.section.toLowerCase().includes(q);
      return matchesCat && matchesQ;
    });
  }, [articles, postCatFilter, postSearch]);

  const dispatchFacebookForArticle = async (target: Article, currentArticles: Article[] = articles) => {
    const chosenTemplate = normalizeCardTemplate(target.cardTemplate || defaultCardTemplate);
    const cleanDomain = (settings.siteDomain || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    const baseDomain = cleanDomain ? `https://${cleanDomain}` : window.location.origin;
    const articleUrl = target.cardUrl || `${baseDomain}/article/${encodeURIComponent(target.slug)}`;
    try {
      const cardImageDataUrl = await renderNewsCardDataUrl({
        template: chosenTemplate,
        headline: target.headline,
        deck: target.deck,
        category: target.section,
        date: target.publishedAt,
        author: target.author,
        kicker: target.kicker,
        imageUrl: target.imageUrl,
        highlightText: target.cardHighlight,
        quoteText: target.cardQuote || target.pullQuote,
        speakerName: target.cardSpeaker || target.author,
        articleSlug: target.slug,
        articleUrl,
        purpose: 'facebook',
      });
      const data = await publishFacebookCardApi({
        articleId: target.id,
        headline: target.headline,
        deck: target.deck,
        section: target.section,
        date: target.publishedAt,
        articleUrl,
        cardTemplate: chosenTemplate,
        cardImageDataUrl,
      });
      if (data.entry) {
        setFbLogs((prev) => [data.entry!, ...prev]);
      } else if (data.message) {
        setFbLogs((prev) => [
          {
            id: `fblog-${Date.now()}`,
            articleId: target.id,
            headline: target.headline,
            template: chosenTemplate,
            cardTemplate: chosenTemplate,
            ok: Boolean(data.ok),
            status: data.ok ? 'published' : 'error',
            message: data.message || '',
            fbPostId: data.fbPostId,
            createdAt: new Date().toISOString(),
          },
          ...prev,
        ]);
      }
      const nextArticle: Article = data.article
        ? { ...target, ...data.article }
        : {
            ...target,
            fbPostId: data.fbPostId ?? target.fbPostId,
            fbPostedAt: data.ok ? new Date().toISOString() : target.fbPostedAt,
            fbError: data.ok ? '' : (data.error || data.message || ''),
          };
      onArticlesChange(currentArticles.map((a) => (a.id === target.id ? nextArticle : a)));
      return { ok: Boolean(data.ok), message: data.message || 'Facebook post dispatched.' };
    } catch (fbErr) {
      const errMsg = fbErr instanceof Error ? fbErr.message : 'Facebook auto-post could not complete.';
      const nextArticle: Article = { ...target, fbError: errMsg };
      onArticlesChange(currentArticles.map((a) => (a.id === target.id ? nextArticle : a)));
      setFbLogs((prev) => [
        {
          id: `fblog-${Date.now()}`,
          articleId: target.id,
          headline: target.headline,
          template: chosenTemplate,
          cardTemplate: chosenTemplate,
          ok: false,
          status: 'error',
          message: errMsg,
          createdAt: new Date().toISOString(),
        },
        ...prev,
      ]);
      return { ok: false, message: errMsg };
    }
  };

  const handleRetryFacebookPost = async (target: Article) => {
    setRetryingFbId(target.id);
    try {
      const res = await dispatchFacebookForArticle(target, articles);
      showToast(res.ok ? res.message : `Facebook Auto-Post failed: ${res.message}`);
    } finally {
      setRetryingFbId(null);
    }
  };

  const handleSaveArticle = async (saved: Article, triggerAutoPost: boolean) => {
    const exists = Boolean(saved.id) && articles.some((a) => a.id === saved.id);
    try {
      const { article: persisted } = exists
        ? await updateNewsArticle(saved.id, saved)
        : await createNewsArticle(saved);

      let updated = exists
        ? articles.map((a) => (a.id === persisted.id ? persisted : a))
        : [persisted, ...articles];
      if (persisted.isLead || persisted.featured) {
        updated = updated.map((a) => ({
          ...a,
          featured: a.id === persisted.id,
          isLead: a.id === persisted.id,
        }));
      }
      onArticlesChange(updated);

      if (triggerAutoPost) {
        const fbRes = await dispatchFacebookForArticle(persisted, updated);
        showToast(
          fbRes.ok
            ? fbRes.message || 'Article saved & Facebook card dispatched.'
            : `Article saved live. Facebook Auto-Post: ${fbRes.message}`,
        );
      } else {
        showToast(exists ? 'Article updated and published.' : 'New dispatch published live.');
      }

      setEditingArticle(null);
      navigate('posts');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save article.');
    }
  };

  const handleDeleteArticle = async (id: string) => {
    try {
      await deleteNewsArticle(id);
      onArticlesChange(articles.filter((a) => a.id !== id));
      showToast('Article removed from PostgreSQL.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not delete article.');
    }
  };

  const handleToggleLead = async (id: string) => {
    try {
      await updateNewsArticle(id, { featured: true, isLead: true });
      onArticlesChange(articles.map((a) => ({ ...a, featured: a.id === id, isLead: a.id === id })));
      showToast('Lead story updated.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update lead story.');
    }
  };

  const handleToggleBreaking = async (id: string) => {
    const target = articles.find((a) => a.id === id);
    if (!target) return;
    try {
      const { article } = await updateNewsArticle(id, { isBreaking: !target.isBreaking });
      onArticlesChange(articles.map((a) => (a.id === id ? article : a)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not toggle breaking status.');
    }
  };

  const handleToggleStatus = async (id: string) => {
    const target = articles.find((a) => a.id === id);
    if (!target) return;
    const nextStatus = (target.status || 'published') === 'published' ? 'draft' : 'published';
    try {
      const { article } = await updateNewsArticle(id, { status: nextStatus });
      onArticlesChange(articles.map((a) => (a.id === id ? article : a)));
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update article status.');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCatName.trim();
    if (!name) return;
    if (categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
      showToast('A category with that name already exists.');
      return;
    }
    try {
      const { category } = await createNewsCategory({
        name,
        description: newCatDesc.trim() || `Coverage and analysis for ${name}.`,
        showInNav: newCatInNav,
      });
      onCategoriesChange([...categories, category]);
      setNewCatName('');
      setNewCatDesc('');
      showToast(`Category "${name}" saved.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not add category.');
    }
  };

  const handleMediaUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadingMedia(true);
    try {
      const asset = await uploadImageFile(file, { folder: 'media' });
      onMediaChange([asset, ...mediaLibrary]);
      showToast(`Uploaded "${asset.name}" to news/upload/media.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploadingMedia(false);
      if (mediaInputRef.current) mediaInputRef.current.value = '';
    }
  };

  const handleSaveSiteSettings = async (patch: Partial<SiteSettings>, message = 'Publication settings saved in PostgreSQL.') => {
    setSavingSettings(true);
    try {
      const res = await updateNewsSettings(patch);
      onSettingsChange(res.settings);
      showToast(res.message || message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSavePoll = async () => {
    const cleanOptions = draftPoll.options.map((o) => o.label.trim()).filter(Boolean);
    if (!draftPoll.active || !draftPoll.question.trim() || cleanOptions.length < 2) {
      try {
        await saveReaderPollApi(null);
        onPollChange(null);
        showToast('Homepage poll disabled.');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not update poll.');
      }
      return;
    }
    try {
      const res = await saveReaderPollApi({
        question: draftPoll.question.trim(),
        options: cleanOptions,
      });
      if (res.poll) onPollChange({ ...res.poll, active: true });
      showToast('Live Reader Poll saved to PostgreSQL.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not save reader poll.');
    }
  };

  const handleExportSubscribersCsv = () => {
    const header = 'Email,Editions,SubscribedAt\n';
    const rows = subscribers
      .map(
        (s) =>
          `"${s.email.replace(/"/g, '""')}","${s.editions.join('; ')}","${s.subscribedAt}"`,
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'daily-bulletin-subscribers.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const navigate = (page: AdminPage) => {
    if (page === 'editor') setEditingArticle(null);
    setActivePage(page);
    onPageChange?.(page);
    setMobileSidebarOpen(false);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  return (
    <div className="flex min-h-screen bg-paper-soft text-ink">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-rule bg-white lg:flex">
        <div className="border-b border-rule px-6 py-5">
          <button
            type="button"
            onClick={onViewSite}
            className="cursor-pointer"
            title="View live website"
          >
            <img src={BRAND_LOGO_PATH} alt="Daily Bulletin" className="h-9 w-auto" />
          </button>
          <div className="mt-2 text-[11px] font-semibold tracking-wider text-ink-muted">
            NEWSROOM ADMIN · {adminUsername}
          </div>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-4" aria-label="Admin menu">
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(item.id)}
                className={`flex w-full cursor-pointer items-center justify-between px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-bulletin text-white'
                    : 'text-ink-secondary hover:bg-bulletin-tint hover:text-bulletin'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {item.id === 'comments' && pendingCommentsCount > 0 && (
                  <span
                    className={`text-[11px] font-bold tabular-nums ${
                      isActive ? 'text-white' : 'text-bulletin'
                    }`}
                  >
                    {pendingCommentsCount}
                  </span>
                )}
                {item.id === 'reporters' && pendingReportersCount > 0 && (
                  <span
                    className={`text-[11px] font-bold tabular-nums ${
                      isActive ? 'text-white' : 'text-bulletin'
                    }`}
                  >
                    {pendingReportersCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="space-y-1 border-t border-rule p-3">
          <button
            type="button"
            onClick={onViewSite}
            className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-xs font-semibold text-ink-secondary hover:bg-paper-soft hover:text-bulletin"
          >
            <ExternalLink className="h-4 w-4" />
            <span>View Live Site</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full cursor-pointer items-center gap-2.5 px-3 py-2 text-xs font-semibold text-bulletin hover:bg-bulletin-tint"
          >
            <LogOut className="h-4 w-4" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-50 flex bg-black/50 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
        >
          <aside
            className="flex h-full w-64 flex-col bg-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-rule px-4 py-4">
              <img src={BRAND_LOGO_PATH} alt="Daily Bulletin" className="h-8 w-auto" />
              <button
                type="button"
                onClick={() => setMobileSidebarOpen(false)}
                className="cursor-pointer p-1 text-ink-muted"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto px-3 py-3">
              {SIDEBAR_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigate(item.id)}
                    className={`flex w-full cursor-pointer items-center justify-between px-3 py-2.5 text-sm font-medium ${
                      activePage === item.id
                        ? 'bg-bulletin text-white'
                        : 'text-ink-secondary hover:bg-bulletin-tint'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'reporters' && pendingReportersCount > 0 && (
                      <span
                        className={`text-[11px] font-bold tabular-nums ${
                          activePage === item.id ? 'text-white' : 'text-bulletin'
                        }`}
                      >
                        {pendingReportersCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-rule p-3">
              <button
                type="button"
                onClick={onLogout}
                className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-xs font-semibold text-bulletin"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Strip */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-rule bg-white px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center border border-rule lg:hidden"
              aria-label="Open admin menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="text-xs font-semibold tracking-wider text-ink-muted">
              {SIDEBAR_ITEMS.find((s) => s.id === activePage)?.label.toUpperCase()}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onViewSite}
              className="hidden cursor-pointer whitespace-nowrap text-xs font-semibold text-ink-secondary hover:text-bulletin sm:inline-flex sm:items-center sm:gap-1.5"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Live Site</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingArticle(null);
                setActivePage('editor');
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap bg-bulletin px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-bulletin-dark"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Post</span>
            </button>
          </div>
        </header>

        {toast && (
          <div className="border-b border-bulletin-rule bg-bulletin-tint px-6 py-2.5 text-xs font-semibold text-bulletin">
            {toast}
          </div>
        )}

        <main className="mx-auto w-full max-w-[1220px] flex-1 p-4 sm:p-6 lg:p-8">
          {loadError && (
            <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border border-bulletin bg-bulletin-tint px-5 py-4 text-sm">
              <div>
                <div className="font-bold text-bulletin">Newsroom Data Load Error</div>
                <div className="mt-0.5 text-xs text-ink-secondary">
                  {loadError} Do not republish existing stories until data reloads.
                </div>
              </div>
              {onRetryLoad && (
                <button
                  type="button"
                  onClick={onRetryLoad}
                  className="inline-flex cursor-pointer items-center gap-1.5 bg-bulletin px-4 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Retry Loading</span>
                </button>
              )}
            </div>
          )}

          {/* 1. OVERVIEW */}
          {activePage === 'overview' && (
            <div className="space-y-8">
              <div className="border-b-2 border-bulletin pb-4">
                <div className="text-xs font-semibold tracking-wider text-bulletin">
                  EDITORIAL OVERVIEW
                </div>
                <h1 className="mt-1 font-display text-3xl font-bold text-ink">
                  Newsroom Dashboard
                </h1>
              </div>

              {pendingReportersCount > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-4 border border-bulletin-rule bg-bulletin-tint px-5 py-4">
                  <div className="flex items-center gap-3">
                    <BadgeCheck className="h-5 w-5 shrink-0 text-bulletin" />
                    <div>
                      <div className="text-sm font-bold text-ink">
                        {pendingReportersCount} Pending Journalist Application{pendingReportersCount === 1 ? '' : 's'}
                      </div>
                      <p className="text-xs text-ink-secondary">
                        Review submitted Press ID KYC documents and approve credentials.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate('reporters')}
                    className="cursor-pointer bg-bulletin px-4 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
                  >
                    Review Pending IDs →
                  </button>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="border border-rule bg-white p-5">
                  <div className="text-xs font-medium text-ink-muted">Total Articles</div>
                  <div className="mt-2 font-display text-3xl font-bold text-ink tabular-nums">
                    {loadError && articles.length === 0 ? '—' : articles.length}
                  </div>
                  <div className="mt-1 text-xs text-ink-muted tabular-nums">
                    {loadError && articles.length === 0 ? 'Load failed — retry above' : `${publishedCount} published`}
                  </div>
                </div>
                <div className="border border-rule bg-white p-5">
                  <div className="text-xs font-medium text-ink-muted">Total Reads</div>
                  <div className="mt-2 font-display text-3xl font-bold text-bulletin tabular-nums">
                    {loadError && articles.length === 0 ? '—' : totalViews.toLocaleString()}
                  </div>
                  <div className="mt-1 text-xs text-ink-muted">Across all sections</div>
                </div>
                <div className="border border-rule bg-white p-5">
                  <div className="text-xs font-medium text-ink-muted">Categories</div>
                  <div className="mt-2 font-display text-3xl font-bold text-ink tabular-nums">
                    {loadError && categories.length === 0 ? '—' : categories.length}
                  </div>
                  <div className="mt-1 text-xs text-ink-muted">
                    {pendingCommentsCount} comments pending
                  </div>
                </div>
                <div className="border border-rule bg-white p-5">
                  <div className="text-xs font-medium text-ink-muted">Auto-Post Status</div>
                  <div className="mt-2 font-display text-2xl font-bold text-ink">
                    {fbConfig.enabled ? 'Enabled' : 'Standby'}
                  </div>
                  <div className="mt-1 text-xs text-ink-muted tabular-nums">
                    {fbLogs.length} dispatches logged
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
                <div className="border border-rule bg-white p-6 lg:col-span-7">
                  <div className="mb-4 flex items-center justify-between border-b border-rule pb-2">
                    <h2 className="font-display text-lg font-bold text-ink">Recent Stories</h2>
                    <button
                      type="button"
                      onClick={() => navigate('posts')}
                      className="cursor-pointer text-xs font-semibold text-bulletin hover:underline"
                    >
                      Manage All
                    </button>
                  </div>
                  <ul className="divide-y divide-rule">
                    {articles.slice(0, 5).map((art) => (
                      <li key={art.id} className="flex items-center justify-between gap-4 py-3">
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-bulletin">
                            {art.section} · {art.relativeTime}
                          </div>
                          <div className="truncate font-serif text-sm font-semibold text-ink">
                            {art.headline}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingArticle(art);
                            setActivePage('editor');
                          }}
                          className="shrink-0 cursor-pointer border border-rule px-3 py-1 text-xs font-medium hover:border-bulletin hover:text-bulletin"
                        >
                          Edit
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="border border-rule bg-white p-6 lg:col-span-5">
                  <div className="mb-4 flex items-center gap-2 border-b border-rule pb-2">
                    <BarChart3 className="h-4 w-4 text-bulletin" />
                    <h2 className="font-display text-lg font-bold text-ink">
                      Posts by Category
                    </h2>
                  </div>
                  <div className="space-y-3">
                    {categories.map((cat) => {
                      const count = categoryCounts.get(cat.name) || 0;
                      const pct = articles.length > 0 ? Math.round((count / articles.length) * 100) : 0;
                      return (
                        <div key={cat.id}>
                          <div className="mb-1 flex justify-between text-xs">
                            <span className="font-medium text-ink">{cat.name}</span>
                            <span className="text-ink-muted tabular-nums">
                              {count} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 w-full bg-paper-soft">
                            <div
                              className="h-full bg-bulletin"
                              style={{ width: `${Math.max(pct, count > 0 ? 6 : 0)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. ALL POSTS */}
          {activePage === 'posts' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-bulletin pb-4">
                <div>
                  <div className="text-xs font-semibold tracking-wider text-bulletin">
                    EDITORIAL ARCHIVE
                  </div>
                  <h1 className="mt-1 font-display text-3xl font-bold text-ink">All Posts</h1>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingArticle(null);
                    setActivePage('editor');
                  }}
                  className="inline-flex cursor-pointer items-center gap-2 bg-bulletin px-4 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
                >
                  <Plus className="h-4 w-4" />
                  <span>Write New Post</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
                  <input
                    type="search"
                    value={postSearch}
                    onChange={(e) => setPostSearch(e.target.value)}
                    placeholder="Filter by headline or author…"
                    className="w-full border border-rule bg-white py-2 pl-9 pr-3 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <select
                  value={postCatFilter}
                  onChange={(e) => setPostCatFilter(e.target.value)}
                  className="border border-rule bg-white px-3 py-2 text-sm focus:border-bulletin focus:outline-none"
                >
                  <option value="All">All Categories</option>
                  {categories.map((cat) => (
                    <option key={cat.id} value={cat.name}>
                      {cat.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="overflow-x-auto border border-rule bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-rule bg-paper-soft text-xs text-ink-muted">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Story</th>
                      <th className="px-4 py-3 font-semibold">Category</th>
                      <th className="px-4 py-3 font-semibold">Status</th>
                      <th className="px-4 py-3 font-semibold">Facebook</th>
                      <th className="px-4 py-3 font-semibold">Flags</th>
                      <th className="px-4 py-3 font-semibold text-right">Reads</th>
                      <th className="px-4 py-3 font-semibold text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {loadError && filteredPosts.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-sm text-bulletin">
                          Could not load articles from server ({loadError}). Use Retry Loading above before editing or posting.
                        </td>
                      </tr>
                    )}
                    {!loadError && filteredPosts.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-xs text-ink-muted">
                          No matching articles found.
                        </td>
                      </tr>
                    )}
                    {filteredPosts.map((art) => (
                      <tr key={art.id} className="hover:bg-paper-soft/50">
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-3">
                            <div className="h-12 w-16 shrink-0 overflow-hidden border border-rule bg-paper-soft">
                              {art.imageUrl && (
                                <img
                                  src={art.imageUrl}
                                  alt={art.headline}
                                  className="h-full w-full object-cover"
                                />
                              )}
                            </div>
                            <div className="min-w-0 max-w-[320px]">
                              <div className="truncate font-serif font-semibold text-ink">
                                {art.headline}
                              </div>
                              <div className="text-xs text-ink-muted">
                                {art.author} · {art.publishedAt}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-xs font-semibold text-bulletin">
                          {art.section}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5">
                          <button
                            type="button"
                            onClick={() => handleToggleStatus(art.id)}
                            className={`cursor-pointer text-xs font-semibold underline underline-offset-4 ${
                              (art.status || 'published') === 'published'
                                ? 'text-emerald-800'
                                : 'text-ink-muted'
                            }`}
                          >
                            {(art.status || 'published') === 'published' ? 'Published' : 'Draft'}
                          </button>
                        </td>
                        <td className="px-4 py-3.5 text-xs">
                          <div className="flex flex-col items-start gap-1">
                            {art.fbPostId ? (
                              <a
                                href={`https://www.facebook.com/${art.fbPostId}`}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:underline"
                                title={`Facebook Post ID: ${art.fbPostId}`}
                              >
                                <span>Posted ✓</span>
                                <ExternalLink className="h-3 w-3" />
                              </a>
                            ) : art.fbError ? (
                              <span
                                className="max-w-[200px] truncate font-medium text-bulletin"
                                title={art.fbError}
                              >
                                Failed: {art.fbError}
                              </span>
                            ) : (
                              <span className="text-ink-muted">Not posted</span>
                            )}
                            <button
                              type="button"
                              disabled={retryingFbId === art.id || !fbConfig.hasAccessToken}
                              onClick={() => handleRetryFacebookPost(art)}
                              className="inline-flex cursor-pointer items-center gap-1 border border-rule px-2 py-0.5 text-[11px] font-medium text-ink-secondary hover:border-bulletin hover:text-bulletin disabled:cursor-not-allowed disabled:opacity-50"
                              title={
                                !fbConfig.hasAccessToken
                                  ? 'Configure Facebook Auto Post token first'
                                  : 'Send card to Facebook with highlighted headline and auto-comment'
                              }
                            >
                              <RefreshCw
                                className={`h-3 w-3 ${retryingFbId === art.id ? 'animate-spin' : ''}`}
                              />
                              <span>
                                {retryingFbId === art.id
                                  ? 'Sending…'
                                  : art.fbPostId
                                    ? 'Repost to FB'
                                    : art.fbError
                                      ? 'Retry Facebook post'
                                      : 'Post to FB'}
                              </span>
                            </button>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-xs">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleToggleLead(art.id)}
                              className={`cursor-pointer ${
                                art.isLead ? 'font-bold text-bulletin' : 'text-ink-muted hover:text-ink'
                              }`}
                            >
                              {art.isLead ? 'Lead ★' : 'Set Lead'}
                            </button>
                            <span className="text-rule">/</span>
                            <button
                              type="button"
                              onClick={() => handleToggleBreaking(art.id)}
                              className={`cursor-pointer ${
                                art.isBreaking
                                  ? 'font-bold text-bulletin'
                                  : 'text-ink-muted hover:text-ink'
                              }`}
                            >
                              {art.isBreaking ? 'Breaking' : 'Mark Break'}
                            </button>
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right text-xs tabular-nums text-ink-secondary">
                          {((art.views ?? art.readCount) || 0).toLocaleString()}
                        </td>
                        <td className="whitespace-nowrap px-4 py-3.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingArticle(art);
                                setActivePage('editor');
                              }}
                              className="cursor-pointer border border-rule px-2.5 py-1 text-xs font-medium hover:border-bulletin hover:text-bulletin"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteArticle(art.id)}
                              className="cursor-pointer p-1 text-ink-muted hover:text-bulletin"
                              aria-label="Delete article"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 3. NEW / EDIT POST */}
          {activePage === 'editor' && (
            <PostEditorPage
              authToken={authToken}
              initialArticle={editingArticle}
              categories={categories}
              mediaLibrary={mediaLibrary}
              defaultCardTemplate={defaultCardTemplate}
              fbAutoPostEnabled={fbConfig.enabled}
              onMediaAdded={(asset) => onMediaChange([asset, ...mediaLibrary])}
              onSave={handleSaveArticle}
              onCancel={() => {
                setEditingArticle(null);
                setActivePage('posts');
              }}
            />
          )}

          {/* 4. CATEGORIES */}
          {activePage === 'categories' && (
            <div className="space-y-8">
              <div className="border-b-2 border-bulletin pb-4">
                <div className="text-xs font-semibold tracking-wider text-bulletin">
                  TAXONOMY
                </div>
                <h1 className="mt-1 font-display text-3xl font-bold text-ink">
                  Categories
                </h1>
              </div>

              <form
                onSubmit={handleAddCategory}
                className="grid grid-cols-1 gap-4 border border-rule bg-white p-6 md:grid-cols-12"
              >
                <div className="md:col-span-3">
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Category Name
                  </label>
                  <input
                    type="text"
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    placeholder="e.g. Sports"
                    className="w-full border border-rule px-3 py-2 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div className="md:col-span-5">
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Description
                  </label>
                  <input
                    type="text"
                    value={newCatDesc}
                    onChange={(e) => setNewCatDesc(e.target.value)}
                    placeholder="Short desk summary…"
                    className="w-full border border-rule px-3 py-2 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div className="flex items-end md:col-span-2">
                  <label className="flex cursor-pointer items-center gap-2 pb-2 text-xs font-medium">
                    <input
                      type="checkbox"
                      checked={newCatInNav}
                      onChange={(e) => setNewCatInNav(e.target.checked)}
                      className="h-4 w-4 accent-[#790026]"
                    />
                    <span>Show in Menu</span>
                  </label>
                </div>
                <div className="flex items-end md:col-span-2">
                  <button
                    type="submit"
                    className="w-full cursor-pointer bg-bulletin px-4 py-2 text-sm font-semibold text-white hover:bg-bulletin-dark"
                  >
                    Add Category
                  </button>
                </div>
              </form>

              <div className="overflow-x-auto border border-rule bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-rule bg-paper-soft text-xs text-ink-muted">
                    <tr>
                      <th className="px-4 py-3 font-semibold">Name</th>
                      <th className="px-4 py-3 font-semibold">Description</th>
                      <th className="px-4 py-3 font-semibold">Posts</th>
                      <th className="px-4 py-3 font-semibold">Top Menu</th>
                      <th className="px-4 py-3 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule">
                    {categories.map((cat) => {
                      const count = categoryCounts.get(cat.name) || 0;
                      return (
                        <tr key={cat.id}>
                          <td className="px-4 py-3 font-semibold text-ink">{cat.name}</td>
                          <td className="px-4 py-3 text-xs text-ink-secondary">
                            {cat.description}
                          </td>
                          <td className="px-4 py-3 text-xs tabular-nums text-ink-muted">
                            {count}
                          </td>
                          <td className="px-4 py-3">
                            <input
                              type="checkbox"
                              checked={cat.showInNav}
                              onChange={async () => {
                                try {
                                  const { category } = await updateNewsCategory(cat.id, { showInNav: !cat.showInNav });
                                  onCategoriesChange(categories.map((c) => (c.id === cat.id ? category : c)));
                                } catch (err) {
                                  showToast(err instanceof Error ? err.message : 'Could not update category.');
                                }
                              }}
                              className="h-4 w-4 accent-[#790026]"
                            />
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={async () => {
                                if (count > 0) {
                                  showToast('Reassign or delete posts in this category first.');
                                  return;
                                }
                                try {
                                  await deleteNewsCategory(cat.id);
                                  onCategoriesChange(categories.filter((c) => c.id !== cat.id));
                                  showToast(`Deleted "${cat.name}".`);
                                } catch (err) {
                                  showToast(err instanceof Error ? err.message : 'Could not delete category.');
                                }
                              }}
                              className="cursor-pointer text-xs font-medium text-ink-muted hover:text-bulletin"
                            >
                              Delete
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4b. REPORTERS & PRESS ID CARDS */}
          {activePage === 'reporters' && (
            <ReportersAdminPage
              reporters={reporters}
              onReportersChange={onReportersChange}
              onRefresh={refreshReportersLive}
              refreshing={refreshingReporters}
            />
          )}

          {/* 5. AUTO POST (FACEBOOK + 5 CARD STYLES) */}
          {activePage === 'autopost' && (
            <AutoPostPage
              authToken={authToken}
              articles={articles}
              categories={categories}
              mediaLibrary={mediaLibrary}
              onMediaAdded={(asset) => onMediaChange([asset, ...mediaLibrary])}
              defaultTemplate={defaultCardTemplate}
              onTemplateChange={onDefaultCardTemplateChange}
              fbConfig={fbConfig}
              onFbConfigChange={setFbConfig}
              logs={fbLogs}
              onLogsChange={setFbLogs}
            />
          )}

          {/* 6. MEDIA LIBRARY */}
          {activePage === 'media' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-bulletin pb-4">
                <div>
                  <div className="text-xs font-semibold tracking-wider text-bulletin">
                    UPLOADED ASSETS
                  </div>
                  <h1 className="mt-1 font-display text-3xl font-bold text-ink">
                    Media Library
                  </h1>
                </div>

                <div>
                  <input
                    ref={mediaInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={(e) => handleMediaUpload(e.target.files?.[0])}
                  />
                  <button
                    type="button"
                    disabled={uploadingMedia}
                    onClick={() => mediaInputRef.current?.click()}
                    className="inline-flex cursor-pointer items-center gap-2 bg-bulletin px-4 py-2.5 text-sm font-semibold text-white hover:bg-bulletin-dark"
                  >
                    <Upload className="h-4 w-4" />
                    <span>{uploadingMedia ? 'Uploading…' : 'Upload New Image'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {mediaLibrary.map((asset) => (
                  <div key={asset.id} className="border border-rule bg-white">
                    <div className="aspect-[4/3] overflow-hidden bg-paper-soft">
                      <img
                        src={asset.url}
                        alt={asset.name}
                        className="h-full w-full object-cover"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2 p-3">
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-ink">
                          {asset.name}
                        </div>
                        <div className="text-[11px] text-ink-muted">
                          {asset.source === 'uploaded' ? 'Uploaded' : 'Editorial'}
                        </div>
                      </div>
                      {(asset.source === 'uploaded' || asset.source === 'social_card') && (
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await deleteNewsMediaApi(asset.id);
                              onMediaChange(mediaLibrary.filter((m) => m.id !== asset.id));
                              showToast('Image deleted from storage.');
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Could not delete image.');
                            }
                          }}
                          className="cursor-pointer p-1 text-ink-muted hover:text-bulletin"
                          aria-label="Remove image"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 7. BREAKING NEWS & READER POLL */}
          {activePage === 'breaking' && (
            <div className="space-y-8">
              <div className="border-b-2 border-bulletin pb-4">
                <div className="text-xs font-semibold tracking-wider text-bulletin">
                  FRONT-PAGE MODULES
                </div>
                <h1 className="mt-1 font-display text-3xl font-bold text-ink">
                  Breaking Bar & Reader Poll
                </h1>
              </div>

              <div className="border border-rule bg-white p-6 space-y-4">
                <h2 className="font-display text-xl font-bold text-ink">
                  Breaking News Ticker & Urgent Banner
                </h2>
                <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={settings.breakingTickerEnabled}
                    onChange={(e) =>
                      onSettingsChange({ ...settings, breakingTickerEnabled: e.target.checked })
                    }
                    className="h-4 w-4 accent-[#790026]"
                  />
                  <span>Show &ldquo;LATEST&rdquo; wire ticker on homepage</span>
                </label>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Custom Urgent Banner Alert (Optional — leave blank to hide)
                  </label>
                  <input
                    type="text"
                    value={settings.breakingBannerText}
                    onChange={(e) =>
                      onSettingsChange({ ...settings, breakingBannerText: e.target.value })
                    }
                    placeholder="e.g. Live coverage: Parliamentary vote scheduled"
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={() =>
                    handleSaveSiteSettings({
                      breakingTickerEnabled: settings.breakingTickerEnabled,
                      breakingBannerText: settings.breakingBannerText,
                    }, 'Breaking news controls saved.')
                  }
                  className="cursor-pointer bg-bulletin px-4 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
                >
                  Save Breaking Controls
                </button>
              </div>

              <div className="border border-rule bg-white p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-xl font-bold text-ink">
                    Reader Poll of the Day
                  </h2>
                  <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={Boolean(draftPoll.active)}
                      onChange={(e) => setDraftPoll({ ...draftPoll, active: e.target.checked })}
                      className="h-4 w-4 accent-[#790026]"
                    />
                    <span>Visible on Homepage</span>
                  </label>
                </div>

                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Poll Question
                  </label>
                  <input
                    type="text"
                    value={draftPoll.question}
                    onChange={(e) => setDraftPoll({ ...draftPoll, question: e.target.value })}
                    placeholder="Ask readers a live question..."
                    className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                  />
                </div>

                <div className="space-y-2.5">
                  {draftPoll.options.map((opt, idx) => (
                    <div key={opt.id} className="flex items-center gap-3">
                      <input
                        type="text"
                        value={opt.label}
                        onChange={(e) =>
                          setDraftPoll({
                            ...draftPoll,
                            options: draftPoll.options.map((o) =>
                              o.id === opt.id ? { ...o, label: e.target.value } : o,
                            ),
                          })
                        }
                        placeholder={`Option ${idx + 1}`}
                        className="flex-1 border border-rule px-3 py-2 text-sm focus:border-bulletin focus:outline-none"
                      />
                      <span className="w-20 text-right text-xs text-ink-muted tabular-nums">
                        {opt.votes} votes
                      </span>
                      {draftPoll.options.length > 2 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraftPoll({
                              ...draftPoll,
                              options: draftPoll.options.filter((_, i) => i !== idx),
                            })
                          }
                          className="cursor-pointer p-1 text-ink-muted hover:text-bulletin"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() =>
                      setDraftPoll({
                        ...draftPoll,
                        options: [
                          ...draftPoll.options,
                          { id: `opt-${Date.now()}`, label: '', votes: 0 },
                        ],
                      })
                    }
                    className="cursor-pointer border border-rule px-3.5 py-2 text-xs font-semibold hover:border-bulletin hover:text-bulletin"
                  >
                    + Add Poll Option
                  </button>
                  <button
                    type="button"
                    onClick={handleSavePoll}
                    className="cursor-pointer bg-bulletin px-4 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
                  >
                    Publish / Update Poll
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 8. COMMENTS MODERATION */}
          {activePage === 'comments' && (
            <div className="space-y-6">
              <div className="border-b-2 border-bulletin pb-4">
                <div className="text-xs font-semibold tracking-wider text-bulletin">
                  READER DISCUSSION
                </div>
                <h1 className="mt-1 font-display text-3xl font-bold text-ink">
                  Comments Moderation
                </h1>
              </div>

              {comments.length === 0 ? (
                <p className="border border-rule bg-white py-12 text-center font-serif text-sm text-ink-muted">
                  No reader comments submitted yet.
                </p>
              ) : (
                <div className="divide-y divide-rule border border-rule bg-white">
                  {comments.map((cmt) => (
                    <div
                      key={cmt.id}
                      className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-start"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                          <strong className="text-ink">{cmt.authorName || cmt.author}</strong>
                          <span>·</span>
                          <span>{cmt.createdAt}</span>
                          <span>·</span>
                          <span
                            className={`font-semibold ${
                              cmt.status === 'approved'
                                ? 'text-emerald-800'
                                : cmt.status === 'pending'
                                  ? 'text-bulletin'
                                  : 'text-ink-muted'
                            }`}
                          >
                            {cmt.status}
                          </span>
                        </div>
                        <p className="mt-2 font-serif text-sm leading-relaxed text-ink">
                          {cmt.text}
                        </p>
                        <div className="mt-1.5 text-[11px] text-ink-muted">
                          On: {cmt.articleHeadline}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2 text-xs font-semibold">
                        {cmt.status !== 'approved' && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const { comment } = await updateNewsCommentStatusApi(cmt.id, 'approved');
                                onCommentsChange(comments.map((c) => (c.id === cmt.id ? comment : c)));
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Action failed.');
                              }
                            }}
                            className="cursor-pointer border border-rule px-3 py-1.5 text-emerald-800 hover:bg-emerald-50"
                          >
                            Approve
                          </button>
                        )}
                        {cmt.status !== 'hidden' && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const { comment } = await updateNewsCommentStatusApi(cmt.id, 'hidden');
                                onCommentsChange(comments.map((c) => (c.id === cmt.id ? comment : c)));
                              } catch (err) {
                                showToast(err instanceof Error ? err.message : 'Action failed.');
                              }
                            }}
                            className="cursor-pointer border border-rule px-3 py-1.5 text-ink-secondary hover:border-ink"
                          >
                            Hide
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await deleteNewsCommentApi(cmt.id);
                              onCommentsChange(comments.filter((c) => c.id !== cmt.id));
                            } catch (err) {
                              showToast(err instanceof Error ? err.message : 'Delete failed.');
                            }
                          }}
                          className="cursor-pointer p-1.5 text-ink-muted hover:text-bulletin"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 9. SUBSCRIBERS */}
          {activePage === 'subscribers' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4 border-b-2 border-bulletin pb-4">
                <div>
                  <div className="text-xs font-semibold tracking-wider text-bulletin">
                    AUDIENCE
                  </div>
                  <h1 className="mt-1 font-display text-3xl font-bold text-ink">
                    Newsletter Subscribers
                  </h1>
                </div>
                {subscribers.length > 0 && (
                  <button
                    type="button"
                    onClick={handleExportSubscribersCsv}
                    className="inline-flex cursor-pointer items-center gap-2 border border-rule bg-white px-4 py-2 text-xs font-semibold hover:border-bulletin hover:text-bulletin"
                  >
                    <Download className="h-4 w-4" />
                    <span>Export CSV</span>
                  </button>
                )}
              </div>

              {subscribers.length === 0 ? (
                <div className="border border-rule bg-white p-12 text-center font-serif text-sm text-ink-muted">
                  No newsletter sign-ups recorded yet. Readers who click Subscribe on the
                  front page will appear here.
                </div>
              ) : (
                <div className="overflow-x-auto border border-rule bg-white">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-rule bg-paper-soft text-xs text-ink-muted">
                      <tr>
                        <th className="px-4 py-3 font-semibold">Email</th>
                        <th className="px-4 py-3 font-semibold">Editions</th>
                        <th className="px-4 py-3 font-semibold">Subscribed</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rule">
                      {subscribers.map((sub) => (
                        <tr key={sub.id}>
                          <td className="px-4 py-3 font-medium text-ink">{sub.email}</td>
                          <td className="px-4 py-3 text-xs text-ink-secondary">
                            {sub.editions.join(', ')}
                          </td>
                          <td className="px-4 py-3 text-xs text-ink-muted tabular-nums">
                            {sub.subscribedAt}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* 10. SITE SETTINGS & ADMIN PASSWORD */}
          {activePage === 'settings' && (
            <div className="space-y-8">
              <div className="border-b-2 border-bulletin pb-4">
                <div className="text-xs font-semibold tracking-wider text-bulletin">
                  PUBLICATION
                </div>
                <h1 className="mt-1 font-display text-3xl font-bold text-ink">
                  Site Settings
                </h1>
              </div>

              <div className="space-y-6 border border-rule bg-white p-6">
                <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Publication Name
                    </label>
                    <input
                      type="text"
                      value={settings.siteName}
                      onChange={(e) => onSettingsChange({ ...settings, siteName: e.target.value })}
                      className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Live Website Domain
                    </label>
                    <input
                      type="text"
                      value={settings.siteDomain}
                      onChange={(e) => onSettingsChange({ ...settings, siteDomain: e.target.value })}
                      placeholder="dailybulletin.site"
                      className="w-full border border-rule px-3.5 py-2.5 font-mono text-sm focus:border-bulletin focus:outline-none"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Publication Tagline
                    </label>
                    <input
                      type="text"
                      value={settings.tagline}
                      onChange={(e) => onSettingsChange({ ...settings, tagline: e.target.value })}
                      className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Edition Label
                    </label>
                    <input
                      type="text"
                      value={settings.editionLabel}
                      onChange={(e) =>
                        onSettingsChange({ ...settings, editionLabel: e.target.value })
                      }
                      className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Editorial Contact Email
                    </label>
                    <input
                      type="email"
                      value={settings.contactEmail}
                      onChange={(e) =>
                        onSettingsChange({ ...settings, contactEmail: e.target.value })
                      }
                      className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Facebook Page URL
                    </label>
                    <input
                      type="url"
                      value={settings.facebookPageUrl}
                      onChange={(e) =>
                        onSettingsChange({ ...settings, facebookPageUrl: e.target.value })
                      }
                      placeholder="https://facebook.com/dailybulletin"
                      className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Footer Copyright Notice
                    </label>
                    <input
                      type="text"
                      value={settings.copyrightText}
                      onChange={(e) =>
                        onSettingsChange({ ...settings, copyrightText: e.target.value })
                      }
                      className="w-full border border-rule px-3.5 py-2.5 text-sm focus:border-bulletin focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-rule pt-4">
                  <p className="text-xs text-ink-muted">
                    Authentication & Admin Access are unified with Tiwlo Master Accounts & OAuth.
                  </p>
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => handleSaveSiteSettings(settings)}
                    className="cursor-pointer bg-bulletin px-5 py-2.5 text-xs font-semibold text-white hover:bg-bulletin-dark"
                  >
                    {savingSettings ? 'Saving…' : 'Save Publication & Domain Settings'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
