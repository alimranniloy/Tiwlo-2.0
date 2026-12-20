import { useMemo, useState } from 'react';
import { ArrowLeft, BadgeCheck, Search } from 'lucide-react';
import type { Article, CategoryItem } from '../types/news';
import { EditorialImage } from './EditorialImage';

interface SearchPageProps {
  articles: Article[];
  categories: CategoryItem[];
  initialQuery?: string;
  onQueryChange?: (q: string) => void;
  onSelectArticle: (article: Article) => void;
  onSelectSection: (section: string) => void;
  onBack: () => void;
}

export function SearchPage({
  articles,
  categories,
  initialQuery = '',
  onQueryChange,
  onSelectArticle,
  onSelectSection,
  onBack,
}: SearchPageProps) {
  const [query, setQuery] = useState(initialQuery);
  const [sectionFilter, setSectionFilter] = useState<string>('All');

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return articles.filter((a) => {
      if (sectionFilter !== 'All' && a.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        a.headline.toLowerCase().includes(q) ||
        a.deck.toLowerCase().includes(q) ||
        a.section.toLowerCase().includes(q) ||
        a.author.toLowerCase().includes(q)
      );
    });
  }, [articles, query, sectionFilter]);

  const handleUpdateQuery = (next: string) => {
    setQuery(next);
    onQueryChange?.(next);
  };

  return (
    <section className="mx-auto max-w-[1120px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex items-center justify-between gap-4 border-b border-rule pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-secondary hover:text-bulletin"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Back to Front Page</span>
        </button>
        <span className="text-xs font-semibold tracking-wider text-ink-muted">
          ARCHIVE SEARCH
        </span>
      </div>

      <div className="double-rule-top border border-rule bg-paper-soft p-6 sm:p-8">
        <h1 className="font-display text-3xl font-bold text-ink sm:text-4xl">
          Search Dispatches & Archive
        </h1>
        <p className="mt-2 font-serif text-base text-ink-secondary">
          Explore reports, investigations, market briefings, and correspondent coverage by keyword or desk.
        </p>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-bulletin" />
            <input
              type="search"
              value={query}
              onChange={(e) => handleUpdateQuery(e.target.value)}
              placeholder="Search headlines, correspondents, or sections…"
              aria-label="Search dispatches"
              className="w-full border border-rule bg-white py-3 pl-10 pr-4 text-sm text-ink placeholder:text-ink-muted focus:border-bulletin focus:outline-none"
              autoFocus
            />
          </div>
          {query && (
            <button
              type="button"
              onClick={() => handleUpdateQuery('')}
              className="cursor-pointer border border-rule bg-white px-4 py-2.5 text-xs font-semibold text-ink-secondary hover:border-bulletin hover:text-bulletin"
            >
              Clear Query
            </button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {['All', ...categories.map((c) => c.name)].map((catName) => (
            <button
              key={catName}
              type="button"
              onClick={() => setSectionFilter(catName)}
              className={`cursor-pointer border px-3 py-1 text-xs font-semibold transition-colors ${
                sectionFilter === catName
                  ? 'border-bulletin bg-bulletin text-white'
                  : 'border-rule bg-white text-ink-secondary hover:border-bulletin hover:text-bulletin'
              }`}
            >
              {catName}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-8">
        <div className="mb-4 flex items-center justify-between border-b border-rule pb-2 text-xs text-ink-muted">
          <span className="font-semibold text-ink">
            {results.length} {results.length === 1 ? 'report' : 'reports'} matched
          </span>
          {sectionFilter !== 'All' && (
            <button
              type="button"
              onClick={() => onSelectSection(sectionFilter)}
              className="cursor-pointer font-semibold text-bulletin hover:underline"
            >
              Browse {sectionFilter} Desk →
            </button>
          )}
        </div>

        {results.length === 0 ? (
          <div className="border border-rule bg-paper-soft px-6 py-12 text-center">
            <p className="font-serif text-lg text-ink-secondary">
              {articles.length === 0
                ? 'No published stories are available in the archive yet.'
                : `No dispatches matched "${query || sectionFilter}".`}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-7 md:grid-cols-2 lg:grid-cols-3">
            {results.map((article) => (
              <article key={article.id} className="group flex flex-col border-b border-rule pb-5">
                {article.imageUrl && (
                  <button
                    type="button"
                    onClick={() => onSelectArticle(article)}
                    className="mb-3 block w-full cursor-pointer text-left"
                  >
                    <EditorialImage src={article.imageUrl} alt={article.headline} aspectClass="aspect-[16/10]" />
                  </button>
                )}
                <div className="mb-1.5 text-[11px] font-bold tracking-wider text-bulletin">
                  {article.kicker || article.section}
                </div>
                <button
                  type="button"
                  onClick={() => onSelectArticle(article)}
                  className="cursor-pointer text-left"
                >
                  <h2 className="font-display text-xl font-bold leading-snug text-ink group-hover:text-bulletin">
                    {article.headline}
                  </h2>
                  <p className="mt-2 font-serif text-sm leading-relaxed text-ink-secondary">
                    {article.deck}
                  </p>
                </button>
                <div className="mt-auto pt-3 flex items-center gap-1.5 text-xs text-ink-muted">
                  <span className="inline-flex items-center gap-1 font-medium text-ink">
                    <span>{article.author}</span>
                    <BadgeCheck className="h-3 w-3 text-bulletin" />
                  </span>
                  <span>·</span>
                  <span>{article.publishedAt}</span>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
