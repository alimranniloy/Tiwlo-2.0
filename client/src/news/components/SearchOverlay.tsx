import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import type { Article } from '../types/news';

interface SearchOverlayProps {
  isOpen: boolean;
  articles: Article[];
  onClose: () => void;
  onSelectArticle: (article: Article) => void;
}

export function SearchOverlay({
  isOpen,
  articles,
  onClose,
  onSelectArticle,
}: SearchOverlayProps) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTimeout(() => inputRef.current?.focus(), 40);

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return articles.slice(0, 5);
    return articles.filter(
      (a) =>
        a.headline.toLowerCase().includes(q) ||
        a.deck.toLowerCase().includes(q) ||
        a.section.toLowerCase().includes(q) ||
        a.author.toLowerCase().includes(q) ||
        a.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }, [articles, query]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-16 backdrop-blur-[2px] sm:pt-24"
      role="dialog"
      aria-modal="true"
      aria-label="Search Daily Bulletin"
      onClick={onClose}
    >
      <div
        className="double-rule-top w-full max-w-[680px] bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-rule px-5 py-4">
          <Search className="h-5 w-5 shrink-0 text-bulletin" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search headlines, correspondents, or sections..."
            className="w-full bg-transparent text-base text-ink placeholder:text-ink-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center text-ink-muted hover:text-bulletin"
            aria-label="Close search"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto px-5 py-4">
          <div className="mb-3 flex items-center justify-between text-xs text-ink-muted">
            <span className="font-semibold text-ink">
              {query.trim() ? `Results for “${query.trim()}”` : 'Recent Headlines'}
            </span>
            <span className="tabular-nums">{results.length} stories</span>
          </div>

          {results.length > 0 ? (
            <ul className="divide-y divide-rule">
              {results.map((article) => (
                <li key={article.id} className="py-3.5 first:pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectArticle(article);
                      onClose();
                    }}
                    className="group w-full cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2 text-[11px] text-ink-muted">
                      <span className="font-semibold text-bulletin">{article.section}</span>
                      <span aria-hidden="true">·</span>
                      <span>{article.author}</span>
                      <span aria-hidden="true">·</span>
                      <span>{article.relativeTime}</span>
                    </div>
                    <h3 className="mt-1 font-display text-lg font-semibold leading-snug text-ink transition-colors group-hover:text-bulletin">
                      {article.headline}
                    </h3>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-8 text-center font-serif text-sm text-ink-muted">
              No stories matched your search. Try another keyword or browse sections from the
              front page.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
