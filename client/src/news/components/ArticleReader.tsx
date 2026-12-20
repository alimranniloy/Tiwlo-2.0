import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Bookmark,
  Check,
  Link2,
  MessageSquare,
  Printer,
  Share2,
} from 'lucide-react';
import type { Article, ReaderComment } from '../types/news';
import { EditorialImage } from './EditorialImage';

interface ArticleReaderProps {
  article: Article;
  relatedArticles: Article[];
  comments: ReaderComment[];
  isSaved: boolean;
  onToggleSave: (articleId: string) => void;
  onAddComment: (article: Article, authorName: string, text: string) => void;
  onOpenAuthor?: (authorName: string) => void;
  onClose: () => void;
  onSelectArticle: (article: Article) => void;
}

export function ArticleReader({
  article,
  relatedArticles,
  comments,
  isSaved,
  onToggleSave,
  onAddComment,
  onOpenAuthor,
  onClose,
  onSelectArticle,
}: ArticleReaderProps) {
  const [readProgress, setReadProgress] = useState(0);
  const [copied, setCopied] = useState(false);
  const [commentAuthor, setCommentAuthor] = useState('');
  const [commentText, setCommentText] = useState('');
  const [commentSubmitted, setCommentSubmitted] = useState(false);

  const approvedComments = comments.filter(
    (c) => c.articleId === article.id && c.status === 'approved',
  );

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });

    const handleScroll = () => {
      const scrollTop = window.scrollY;
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (docHeight <= 0) {
        setReadProgress(100);
        return;
      }
      setReadProgress(Math.min(100, Math.max(0, (scrollTop / docHeight) * 100)));
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [article.id, onClose]);

  const handleCopyLink = async () => {
    const shareUrl = `${window.location.origin}${window.location.pathname}#${article.slug}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
    } catch {
      // Fallback confirmation
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCommentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentAuthor.trim() || !commentText.trim()) return;
    onAddComment(article, commentAuthor.trim(), commentText.trim());
    setCommentAuthor('');
    setCommentText('');
    setCommentSubmitted(true);
    setTimeout(() => setCommentSubmitted(false), 4000);
  };

  return (
    <article className="bg-white">
      <div
        aria-hidden="true"
        className="fixed left-0 top-16 z-30 h-[2px] bg-bulletin transition-[width] duration-100 print:hidden"
        style={{ width: `${readProgress}%` }}
      />

      <div className="mx-auto max-w-[1160px] px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
        {/* Utility bar */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4 print:hidden">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-secondary transition-colors hover:text-bulletin"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to Front Page</span>
          </button>

          <div className="flex flex-wrap items-center gap-3 text-xs font-medium text-ink-secondary">
            <button
              type="button"
              onClick={() => onToggleSave(article.id)}
              className={`inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-2 py-1.5 transition-colors hover:text-bulletin ${
                isSaved ? 'text-bulletin' : ''
              }`}
            >
              <Bookmark className="h-4 w-4" fill={isSaved ? 'currentColor' : 'none'} />
              <span>{isSaved ? 'Saved' : 'Save'}</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-2 py-1.5 transition-colors hover:text-bulletin"
            >
              <Printer className="h-4 w-4" />
              <span>Print</span>
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap px-2 py-1.5 transition-colors hover:text-bulletin"
            >
              {copied ? (
                <>
                  <Check className="h-4 w-4 text-bulletin" />
                  <span className="text-bulletin">Copied</span>
                </>
              ) : (
                <>
                  <Link2 className="h-4 w-4" />
                  <span>Copy Link</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleCopyLink}
              className="hidden cursor-pointer items-center gap-1.5 whitespace-nowrap px-2 py-1.5 transition-colors hover:text-bulletin sm:inline-flex"
            >
              <Share2 className="h-4 w-4" />
              <span>Share</span>
            </button>
          </div>
        </div>

        {/* Masthead Header */}
        <header className="mx-auto max-w-[820px]">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs font-semibold tracking-wider text-bulletin">
            <span>{article.section}</span>
            {article.kicker && (
              <>
                <span aria-hidden="true" className="text-rule">/</span>
                <span className="font-medium text-ink-muted">{article.kicker}</span>
              </>
            )}
          </div>

          <h1 className="font-display text-3xl font-bold leading-[1.12] tracking-[-0.015em] text-ink sm:text-4xl lg:text-[2.85rem]">
            {article.headline}
          </h1>

          <p className="mt-5 font-serif text-lg leading-[1.55] text-ink-secondary sm:text-xl">
            {article.deck}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-y border-rule py-3.5 text-xs text-ink-muted">
            <div className="flex flex-wrap items-center gap-2">
              {onOpenAuthor ? (
                <button
                  type="button"
                  onClick={() => onOpenAuthor(article.author)}
                  className="inline-flex cursor-pointer items-center gap-1 font-semibold text-ink hover:text-bulletin hover:underline underline-offset-4"
                >
                  <span>By {article.author}</span>
                  <BadgeCheck className="h-3.5 w-3.5 text-bulletin" />
                </button>
              ) : (
                <span className="font-semibold text-ink">By {article.author}</span>
              )}
              <span aria-hidden="true">·</span>
              <span>{article.authorRole}</span>
              <span aria-hidden="true">·</span>
              <span>{article.location}</span>
            </div>
            <div className="flex items-center gap-2 tabular-nums">
              <span>{article.publishedAt}</span>
              <span aria-hidden="true">·</span>
              <span>{article.readTimeMinutes} min read</span>
            </div>
          </div>
        </header>

        {article.imageUrl && (
          <div className="mx-auto mt-8 max-w-[960px]">
            <EditorialImage
              src={article.imageUrl}
              alt={article.imageAlt || article.headline}
              aspectClass="aspect-[16/9]"
              figureNumber={article.figureNumber}
              caption={article.imageCaption}
              credit={article.imageCredit}
              priority
            />
          </div>
        )}

        {/* Asymmetric reading canvas */}
        <div className="mx-auto mt-10 grid max-w-[1040px] grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-8">
            <div className="mx-auto max-w-[68ch] space-y-6 font-serif text-[17.5px] leading-[1.8] text-ink">
              {article.body.map((paragraph, index) => (
                <div key={index}>
                  <p className={index === 0 ? 'drop-cap' : ''}>{paragraph}</p>

                  {index === 1 && article.pullQuote && (
                    <blockquote className="my-10 border-y border-bulletin/30 py-7 text-center">
                      <p className="font-display text-2xl font-medium italic leading-[1.35] text-ink sm:text-[1.7rem]">
                        “{article.pullQuote}”
                      </p>
                    </blockquote>
                  )}
                </div>
              ))}
            </div>

            {article.keyTakeaways && article.keyTakeaways.length > 0 && (
              <section className="mx-auto mt-10 max-w-[68ch] border border-rule bg-paper-soft p-6">
                <h2 className="mb-3 font-sans text-xs font-bold tracking-wider text-bulletin">
                  Summary Points
                </h2>
                <ul className="space-y-2.5 text-sm leading-relaxed text-ink-secondary">
                  {article.keyTakeaways.map((point, idx) => (
                    <li key={idx} className="flex gap-3">
                      <span className="shrink-0 font-mono text-xs font-semibold text-bulletin tabular-nums">
                        0{idx + 1}.
                      </span>
                      <span>{point}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {article.tags.length > 0 && (
              <div className="mx-auto mt-10 flex max-w-[68ch] flex-wrap items-center gap-2 border-t border-rule pt-5 text-xs text-ink-muted">
                <span className="font-semibold text-ink">Filed under:</span>
                {article.tags.map((tag, idx) => (
                  <span key={tag} className="inline-flex items-center gap-2">
                    <span>{tag}</span>
                    {idx < article.tags.length - 1 && <span aria-hidden="true">·</span>}
                  </span>
                ))}
              </div>
            )}

            {/* Reader Comments Section */}
            <section className="mx-auto mt-12 max-w-[68ch] border-t-2 border-bulletin pt-8 print:hidden">
              <div className="mb-5 flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-bulletin" />
                <h2 className="font-display text-2xl font-bold text-ink">
                  Letters & Comments ({approvedComments.length})
                </h2>
              </div>

              <form onSubmit={handleCommentSubmit} className="mb-8 space-y-3 border border-rule bg-paper-soft p-5">
                <input
                  type="text"
                  value={commentAuthor}
                  onChange={(e) => setCommentAuthor(e.target.value)}
                  placeholder="Your name"
                  required
                  className="w-full border border-rule bg-white px-3.5 py-2 text-sm focus:border-bulletin focus:outline-none"
                />
                <textarea
                  rows={3}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Share a measured response to this report…"
                  required
                  className="w-full border border-rule bg-white px-3.5 py-2 font-serif text-sm focus:border-bulletin focus:outline-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="submit"
                    className="cursor-pointer bg-bulletin px-4 py-2 text-xs font-semibold text-white hover:bg-bulletin-dark"
                  >
                    Submit Comment
                  </button>
                  {commentSubmitted && (
                    <span className="text-xs font-medium text-emerald-800">
                      Submitted! It will appear once approved by the newsroom.
                    </span>
                  )}
                </div>
              </form>

              {approvedComments.length === 0 ? (
                <p className="font-serif text-sm text-ink-muted">
                  No published comments yet. Be the first reader to respond.
                </p>
              ) : (
                <ul className="divide-y divide-rule">
                  {approvedComments.map((cmt) => (
                    <li key={cmt.id} className="py-4">
                      <div className="text-xs text-ink-muted">
                        <strong className="text-ink">{cmt.authorName}</strong> · {cmt.createdAt}
                      </div>
                      <p className="mt-1.5 font-serif text-sm leading-relaxed text-ink-secondary">
                        {cmt.text}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <aside className="lg:col-span-4 print:hidden">
            <div className="sticky top-24 space-y-8 border-t border-rule pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              {article.marginNotes && article.marginNotes.length > 0 && (
                <div>
                  <h2 className="mb-4 border-b border-rule-strong pb-2 text-xs font-bold tracking-wider text-ink">
                    Dispatch Notes
                  </h2>
                  <dl className="divide-y divide-rule">
                    {article.marginNotes.map((note, idx) => (
                      <div key={idx} className="py-3.5 first:pt-1">
                        <dt className="text-[11px] font-bold tracking-wider text-bulletin">
                          {note.label}
                        </dt>
                        <dd className="mt-1 font-serif text-sm leading-relaxed text-ink-secondary">
                          {note.text}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              <div>
                <h2 className="mb-4 border-b border-rule-strong pb-2 text-xs font-bold tracking-wider text-ink">
                  More in {article.section}
                </h2>
                {relatedArticles.length > 0 ? (
                  <ul className="divide-y divide-rule">
                    {relatedArticles.map((item) => (
                      <li key={item.id} className="py-3.5 first:pt-1">
                        <button
                          type="button"
                          onClick={() => onSelectArticle(item)}
                          className="group cursor-pointer text-left"
                        >
                          <div className="text-[11px] font-medium text-ink-muted">
                            {item.relativeTime} · {item.readTimeMinutes} min read
                          </div>
                          <h3 className="mt-1 font-display text-[17px] font-semibold leading-snug text-ink transition-colors group-hover:text-bulletin">
                            {item.headline}
                          </h3>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-ink-muted">
                    No additional articles are currently filed in this section.
                  </p>
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>
    </article>
  );
}
