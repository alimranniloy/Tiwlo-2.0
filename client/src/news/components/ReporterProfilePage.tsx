import { useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  Briefcase,
  Calendar,
  Download,
  FileText,
  GraduationCap,
  IdCard,
  Image as ImageIcon,
  MapPin,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { BRAND_LOGO_PATH, type Article, type ReporterProfile } from '../types/news';
import { renderPressIdCardDataUrl } from '../utils/pressCardRenderer';

interface ReporterProfilePageProps {
  reporter: ReporterProfile;
  articles: Article[];
  savedIds: string[];
  onToggleFollow: (reporterId: string) => void;
  onToggleSave: (articleId: string) => void;
  onSelectArticle: (article: Article) => void;
  onBack: () => void;
}

export function ReporterProfilePage({
  reporter,
  articles,
  savedIds,
  onToggleFollow,
  onToggleSave,
  onSelectArticle,
  onBack,
}: ReporterProfilePageProps) {
  const [activeTab, setActiveTab] = useState<'posts' | 'media' | 'about'>('posts');
  const [showIdModal, setShowIdModal] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const authoredArticles = articles.filter(
    (a) => a.author.toLowerCase() === reporter.name.toLowerCase(),
  );
  const mediaArticles = authoredArticles.filter((a) => Boolean(a.imageUrl));
  const totalReads = authoredArticles.reduce((sum, a) => sum + (a.readCount || 0), 0);

  const initials = reporter.name
    .split(/\s+/)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase() || '')
    .join('');

  const handleDownloadId = async () => {
    setDownloading(true);
    try {
      const url = await renderPressIdCardDataUrl(reporter);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${reporter.pressId}-press-id.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="mx-auto max-w-[920px] px-4 py-6 sm:px-6 lg:py-10">
      <button
        type="button"
        onClick={onBack}
        className="mb-5 inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-secondary transition-colors hover:text-bulletin"
      >
        <ArrowLeft className="h-4 w-4" />
        <span>Back to Daily Bulletin</span>
      </button>

      {/* Refined X/Twitter-inspired Broadsheet Profile */}
      <div className="border border-rule bg-white">
        {/* Banner — isolated overflow-hidden so overlapping avatar sits cleanly ABOVE it */}
        <div className="relative h-44 w-full overflow-hidden bg-gradient-to-br from-[#3f0013] via-bulletin to-[#981840] sm:h-56">
          <div
            aria-hidden="true"
            className="absolute inset-0 opacity-15"
            style={{
              backgroundImage:
                'radial-gradient(circle at 20% 20%, rgba(255,255,255,0.45) 0%, transparent 45%), linear-gradient(90deg, rgba(255,255,255,0.18) 1px, transparent 1px)',
              backgroundSize: '100% 100%, 48px 48px',
            }}
          />
          <div className="relative z-10 flex h-full items-start justify-between p-5 sm:p-7">
            <div className="inline-flex items-center gap-2 border border-white/25 bg-black/20 px-3 py-1 text-[11px] font-semibold tracking-wider text-white backdrop-blur-[2px]">
              <BadgeCheck className="h-3.5 w-3.5" />
              <span>{reporter.beat.toUpperCase()} DESK</span>
            </div>
            <div className="text-right">
              <img
                src={BRAND_LOGO_PATH}
                alt="Daily Bulletin"
                className="ml-auto h-7 w-auto brightness-0 invert opacity-95 sm:h-8"
              />
              <div className="mt-1 font-mono text-[11px] font-semibold tracking-wider text-white/85">
                {reporter.pressId}
              </div>
            </div>
          </div>
        </div>

        {/* Profile Identity Row — avatar cleanly layered above banner via relative z-20 */}
        <div className="relative z-20 px-5 pb-6 sm:px-8">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="relative -mt-16 shrink-0 self-start sm:-mt-20">
              <div className="h-32 w-32 overflow-hidden rounded-full bg-bulletin-tint ring-[5px] ring-white shadow-lg sm:h-36 sm:w-36">
                {reporter.avatarUrl ? (
                  <img
                    src={reporter.avatarUrl}
                    alt={reporter.name}
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-bulletin-tint to-white font-display text-4xl font-bold text-bulletin sm:text-5xl">
                    {initials}
                  </div>
                )}
              </div>
              {reporter.verified && (
                <div
                  className="absolute bottom-1 right-1 flex h-8 w-8 items-center justify-center rounded-full bg-bulletin text-white ring-[3px] ring-white shadow-sm"
                  title="Verified Daily Bulletin Journalist"
                >
                  <BadgeCheck className="h-5 w-5" />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:pb-2">
              {reporter.verified && (
                <button
                  type="button"
                  onClick={() => setShowIdModal(true)}
                  className="inline-flex cursor-pointer items-center gap-1.5 border border-rule bg-white px-4 py-2 text-xs font-semibold text-ink transition-colors hover:border-bulletin hover:text-bulletin"
                >
                  <IdCard className="h-4 w-4 text-bulletin" />
                  <span>Press ID Card</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onToggleFollow(reporter.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 px-5 py-2 text-xs font-semibold transition-colors ${
                  reporter.isFollowed
                    ? 'border border-bulletin bg-bulletin-tint text-bulletin'
                    : 'bg-ink text-white hover:bg-bulletin'
                }`}
              >
                {reporter.isFollowed ? (
                  <>
                    <UserCheck className="h-4 w-4" />
                    <span>Following</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="h-4 w-4" />
                    <span>Follow</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="mt-5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-[2.15rem]">
                {reporter.name}
              </h1>
              {reporter.verified && (
                <span className="inline-flex items-center gap-1 bg-bulletin-tint px-2.5 py-0.5 text-[11px] font-bold text-bulletin">
                  <BadgeCheck className="h-3.5 w-3.5" />
                  Verified
                </span>
              )}
            </div>
            <div className="mt-1 text-sm text-ink-muted">
              <span className="font-medium text-ink-secondary">@{reporter.handle}</span>
              <span className="mx-2 text-rule">·</span>
              <span className="font-semibold text-bulletin">{reporter.role}</span>
            </div>

            <p className="mt-4 max-w-2xl font-serif text-[16px] leading-[1.65] text-ink">
              {reporter.bio}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-muted">
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 text-bulletin" />
                <span>{reporter.location} Bureau</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Briefcase className="h-3.5 w-3.5 text-bulletin" />
                <span>{reporter.beat} Desk</span>
              </span>
              {reporter.highestDegree && (
                <span className="inline-flex items-center gap-1.5">
                  <GraduationCap className="h-3.5 w-3.5 text-bulletin" />
                  <span>{reporter.highestDegree}</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-bulletin" />
                <span>Joined {reporter.joinedAt}</span>
              </span>
            </div>

            <div className="mt-5 grid max-w-lg grid-cols-3 divide-x divide-rule border-y border-rule py-3.5 text-center sm:text-left">
              <div className="pr-4">
                <div className="font-display text-xl font-bold text-ink tabular-nums">
                  {reporter.followers.toLocaleString()}
                </div>
                <div className="text-[11px] font-medium text-ink-muted">Followers</div>
              </div>
              <div className="px-4">
                <div className="font-display text-xl font-bold text-ink tabular-nums">
                  {authoredArticles.length}
                </div>
                <div className="text-[11px] font-medium text-ink-muted">Published Posts</div>
              </div>
              <div className="pl-4">
                <div className="font-display text-xl font-bold text-bulletin tabular-nums">
                  {totalReads.toLocaleString()}
                </div>
                <div className="text-[11px] font-medium text-ink-muted">Total Reads</div>
              </div>
            </div>
          </div>
        </div>

        {/* Clean Tabs */}
        <div className="grid grid-cols-3 border-t border-rule text-sm font-semibold">
          {(
            [
              { id: 'posts', label: 'Posts', icon: FileText },
              { id: 'media', label: 'Media', icon: ImageIcon },
              { id: 'about', label: 'Credentials', icon: IdCard },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`relative flex cursor-pointer items-center justify-center gap-2 py-3.5 transition-colors ${
                  active ? 'text-bulletin' : 'text-ink-muted hover:bg-paper-soft hover:text-ink'
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{t.label}</span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[3px] bg-bulletin"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Feed Content */}
        <div className="border-t border-rule">
          {activeTab === 'posts' && (
            <>
              {authoredArticles.length === 0 ? (
                <p className="px-6 py-16 text-center font-serif text-sm text-ink-muted">
                  No stories published by this reporter yet.
                </p>
              ) : (
                <ul className="divide-y divide-rule">
                  {authoredArticles.map((art) => (
                    <li key={art.id} className="p-5 transition-colors hover:bg-paper-soft/40 sm:p-7">
                      <div className="flex items-start gap-4">
                        <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full border border-rule bg-bulletin-tint">
                          {reporter.avatarUrl ? (
                            <img
                              src={reporter.avatarUrl}
                              alt={reporter.name}
                              className="h-full w-full object-cover object-top"
                            />
                          ) : (
                            <div className="flex h-full w-full items-center justify-center font-display text-sm font-bold text-bulletin">
                              {initials}
                            </div>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="font-bold text-ink">{reporter.name}</span>
                            {reporter.verified && (
                              <BadgeCheck className="h-3.5 w-3.5 text-bulletin" />
                            )}
                            <span className="text-ink-muted">
                              @{reporter.handle} · {art.relativeTime} · {art.section}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => onSelectArticle(art)}
                            className="group mt-2 block w-full cursor-pointer text-left"
                          >
                            <h3 className="font-display text-xl font-bold leading-snug text-ink group-hover:text-bulletin sm:text-[1.35rem]">
                              {art.headline}
                            </h3>
                            <p className="mt-1.5 font-serif text-sm leading-relaxed text-ink-secondary">
                              {art.deck}
                            </p>
                            {art.imageUrl && (
                              <div className="mt-3.5 aspect-[16/9] overflow-hidden border border-rule bg-paper-soft">
                                <img
                                  src={art.imageUrl}
                                  alt={art.headline}
                                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                                />
                              </div>
                            )}
                          </button>

                          <div className="mt-3.5 flex items-center justify-between text-xs text-ink-muted tabular-nums">
                            <span>
                              {art.readCount.toLocaleString()} reads · {art.readTimeMinutes}{' '}
                              min read
                            </span>
                            <button
                              type="button"
                              onClick={() => onToggleSave(art.id)}
                              className={`inline-flex cursor-pointer items-center gap-1 hover:text-bulletin ${
                                savedIds.includes(art.id) ? 'text-bulletin' : ''
                              }`}
                            >
                              <Bookmark
                                className="h-3.5 w-3.5"
                                fill={savedIds.includes(art.id) ? 'currentColor' : 'none'}
                              />
                              <span>{savedIds.includes(art.id) ? 'Saved' : 'Save'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}

          {activeTab === 'media' && (
            <div className="p-5 sm:p-7">
              {mediaArticles.length === 0 ? (
                <p className="py-12 text-center font-serif text-sm text-ink-muted">
                  No photography posts yet.
                </p>
              ) : (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  {mediaArticles.map((art) => (
                    <button
                      key={art.id}
                      type="button"
                      onClick={() => onSelectArticle(art)}
                      className="group cursor-pointer overflow-hidden border border-rule bg-white text-left"
                    >
                      <div className="aspect-[4/3] overflow-hidden">
                        <img
                          src={art.imageUrl}
                          alt={art.headline}
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      </div>
                      <div className="p-3.5">
                        <div className="text-[11px] font-semibold text-bulletin">{art.section}</div>
                        <div className="mt-0.5 line-clamp-2 font-display text-sm font-bold text-ink group-hover:text-bulletin">
                          {art.headline}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'about' && (
            <div className="space-y-4 p-6 sm:p-8">
              <h2 className="font-display text-lg font-bold text-ink">
                Accreditation & Editorial Record
              </h2>
              <dl className="divide-y divide-rule border border-rule text-sm">
                <div className="flex justify-between px-4 py-3">
                  <dt className="text-ink-muted">Press ID Number</dt>
                  <dd className="font-mono font-bold text-bulletin">{reporter.pressId}</dd>
                </div>
                <div className="flex justify-between px-4 py-3">
                  <dt className="text-ink-muted">Official Position</dt>
                  <dd className="font-semibold text-ink">{reporter.role}</dd>
                </div>
                <div className="flex justify-between px-4 py-3">
                  <dt className="text-ink-muted">Verification Status</dt>
                  <dd className="font-semibold text-emerald-800">
                    {reporter.verified ? 'Verified Journalist' : 'Pending Review'}
                  </dd>
                </div>
                <div className="flex justify-between px-4 py-3">
                  <dt className="text-ink-muted">Bureau / Desk</dt>
                  <dd className="font-medium text-ink">
                    {reporter.location} ({reporter.beat})
                  </dd>
                </div>
                {reporter.experience && (
                  <div className="px-4 py-3">
                    <dt className="text-ink-muted">Experience</dt>
                    <dd className="mt-1 font-serif text-ink-secondary">{reporter.experience}</dd>
                  </div>
                )}
              </dl>
            </div>
          )}
        </div>
      </div>

      {/* Official Press ID Card Modal */}
      {showIdModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowIdModal(false)}
        >
          <div
            className="relative w-full max-w-[600px] border-[3px] border-bulletin bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setShowIdModal(false)}
              className="absolute right-3 top-3 cursor-pointer text-white/90 hover:text-white"
              aria-label="Close ID card"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="bg-bulletin px-6 py-4 text-white">
              <img
                src={BRAND_LOGO_PATH}
                alt="Daily Bulletin"
                className="h-7 w-auto brightness-0 invert"
              />
              <div className="mt-1 font-mono text-xs font-semibold text-[#f7d5df]">
                OFFICIAL PRESS CREDENTIAL · {reporter.pressId}
              </div>
            </div>
            <div className="flex flex-col gap-5 p-6 sm:flex-row">
              <div className="h-40 w-32 shrink-0 overflow-hidden border border-bulletin-rule bg-paper-soft">
                {reporter.avatarUrl ? (
                  <img
                    src={reporter.avatarUrl}
                    alt={reporter.name}
                    className="h-full w-full object-cover object-top"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center font-display text-3xl font-bold text-bulletin">
                    {initials}
                  </div>
                )}
              </div>
              <div className="space-y-1.5 text-sm">
                <div className="inline-flex items-center gap-1 text-xs font-bold text-bulletin">
                  <BadgeCheck className="h-4 w-4" /> VERIFIED REPORTER
                </div>
                <h3 className="font-display text-2xl font-bold text-ink">{reporter.name}</h3>
                <p className="text-xs font-semibold text-ink-secondary">
                  {reporter.role} · {reporter.beat}
                </p>
                <p className="pt-2 text-xs text-ink-muted">
                  Bureau: <strong className="text-ink">{reporter.location}</strong>
                </p>
                <p className="text-xs text-ink-muted">
                  Issued:{' '}
                  <strong className="text-ink">{reporter.issuedAt || reporter.joinedAt}</strong>
                </p>
                <button
                  type="button"
                  disabled={downloading}
                  onClick={handleDownloadId}
                  className="mt-3 inline-flex cursor-pointer items-center gap-1.5 bg-bulletin px-4 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>{downloading ? 'Rendering…' : 'Download Press ID PNG'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
