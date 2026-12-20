import { useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ImagePlus,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  CARD_TEMPLATES,
  normalizeCardTemplate,
  type Article,
  type ArticleStatus,
  type CardTemplateId,
  type CategoryItem,
  type MarginNote,
  type MediaAsset,
} from '../../types/news';
import { generateArticleHighlights } from '../../utils/articleHighlights';
import { uploadImageFile } from '../../utils/imageUpload';
import {
  buildArticleShareUrl,
  formatTodayCardDate,
  renderNewsCardWithInfo,
  slugifyForCardUrl,
} from '../../utils/newsCardRenderer';
import { SocialCardPreview } from './SocialCardPreview';

interface PostEditorPageProps {
  authToken: string;
  initialArticle?: Article | null;
  categories: CategoryItem[];
  mediaLibrary: MediaAsset[];
  defaultCardTemplate: CardTemplateId;
  fbAutoPostEnabled: boolean;
  onMediaAdded: (asset: MediaAsset) => void;
  onSave: (article: Article, triggerAutoPost: boolean) => Promise<void>;
  onCancel: () => void;
}

export function PostEditorPage({
  authToken,
  initialArticle,
  categories,
  mediaLibrary,
  defaultCardTemplate,
  fbAutoPostEnabled,
  onMediaAdded,
  onSave,
  onCancel,
}: PostEditorPageProps) {
  const [headline, setHeadline] = useState(initialArticle?.headline || '');
  const [deck, setDeck] = useState(initialArticle?.deck || '');
  const [section, setSection] = useState(
    initialArticle?.section || categories[0]?.name || 'World',
  );
  const [kicker, setKicker] = useState(initialArticle?.kicker || '');
  const [author, setAuthor] = useState(initialArticle?.author || 'Daily Bulletin Desk');
  const [authorRole, setAuthorRole] = useState(
    initialArticle?.authorRole || 'Staff Correspondent',
  );
  const [location, setLocation] = useState(initialArticle?.location || 'London');
  const [imageUrl, setImageUrl] = useState(initialArticle?.imageUrl || '');
  const [imageCaption, setImageCaption] = useState(initialArticle?.imageCaption || '');
  const [imageCredit, setImageCredit] = useState(
    initialArticle?.imageCredit || 'Daily Bulletin',
  );
  const [pullQuote, setPullQuote] = useState(initialArticle?.pullQuote || '');
  const [takeawaysText, setTakeawaysText] = useState(
    initialArticle?.keyTakeaways?.join('\n') || '',
  );
  const [marginNotes, setMarginNotes] = useState<MarginNote[]>(
    initialArticle?.marginNotes || [],
  );
  const [autoHighlights, setAutoHighlights] = useState(true);
  const [bodyText, setBodyText] = useState(initialArticle?.body.join('\n\n') || '');
  const [tagsText, setTagsText] = useState(initialArticle?.tags.join(', ') || '');
  const [status, setStatus] = useState<ArticleStatus>(
    initialArticle?.status || 'published',
  );
  const [isLead, setIsLead] = useState(Boolean(initialArticle?.isLead));
  const [isBreaking, setIsBreaking] = useState(Boolean(initialArticle?.isBreaking));
  const [autoPostNow, setAutoPostNow] = useState(!initialArticle && fbAutoPostEnabled);
  const [selectedCardTemplate, setSelectedCardTemplate] = useState<CardTemplateId>(
    normalizeCardTemplate(initialArticle?.cardTemplate || defaultCardTemplate),
  );
  const [cardHighlight, setCardHighlight] = useState(initialArticle?.cardHighlight || '');
  const [cardQuote, setCardQuote] = useState(initialArticle?.cardQuote || '');
  const [cardSpeaker, setCardSpeaker] = useState(initialArticle?.cardSpeaker || '');
  const [cardUrl, setCardUrl] = useState(initialArticle?.cardUrl || '');
  const [downloadingCard, setDownloadingCard] = useState(false);
  const [showMediaPicker, setShowMediaPicker] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const cardDate = initialArticle?.publishedAt || formatTodayCardDate();
  const computedSlug = initialArticle?.slug || slugifyForCardUrl(headline) || 'latest-news';
  const autoQrUrl = buildArticleShareUrl(computedSlug, cardUrl);

  const handleDownloadSelectedCard = async () => {
    setDownloadingCard(true);
    setError('');
    try {
      const rendered = await renderNewsCardWithInfo({
        template: selectedCardTemplate,
        headline: headline || 'Your headline will appear here',
        deck,
        category: section,
        date: cardDate,
        author: author || 'Daily Bulletin Desk',
        kicker,
        imageUrl: imageUrl || undefined,
        highlightText: cardHighlight || undefined,
        quoteText: cardQuote || pullQuote || undefined,
        speakerName: cardSpeaker || author || undefined,
        articleSlug: computedSlug,
        articleUrl: cardUrl || undefined,
        purpose: 'download',
      });
      const link = document.createElement('a');
      link.href = rendered.dataUrl;
      link.download = `daily-bulletin-${selectedCardTemplate}-${rendered.width}x${rendered.height}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch {
      setError('Could not generate the Ultra-HD Facebook news card PNG.');
    } finally {
      setDownloadingCard(false);
    }
  };

  const handleAutoFillHighlights = () => {
    const paragraphs = bodyText
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) {
      setError('Write at least one paragraph in Article Body first to auto-generate highlights.');
      return;
    }
    setError('');
    const words = paragraphs.join(' ').split(/\s+/).length;
    const readTimeMinutes = Math.max(1, Math.round(words / 180));
    const generated = generateArticleHighlights({
      headline: headline.trim(),
      deck: deck.trim(),
      body: paragraphs,
      section,
      location: location.trim() || 'London',
      readTimeMinutes,
    });
    if (generated.pullQuote) setPullQuote(generated.pullQuote);
    if (generated.keyTakeaways.length > 0) setTakeawaysText(generated.keyTakeaways.join('\n'));
    if (generated.marginNotes.length > 0) setMarginNotes(generated.marginNotes);
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    setError('');
    try {
      const asset = await uploadImageFile(file, {
        folder: 'posts',
        section,
        articleId: initialArticle?.id || '',
      });
      onMediaAdded(asset);
      setImageUrl(asset.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!headline.trim()) {
      setError('Headline is required.');
      return;
    }
    if (!deck.trim()) {
      setError('Summary / deck is required.');
      return;
    }
    const paragraphs = bodyText
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) {
      setError('Write at least one paragraph for the article body.');
      return;
    }

    setError('');
    setSaving(true);

    const slug = headline
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 72);

    const nowDate = new Date().toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    });

    const words = paragraphs.join(' ').split(/\s+/).length;
    const readTimeMinutes = Math.max(1, Math.round(words / 180));

    const manualTakeaways = takeawaysText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const manualNotes = marginNotes.filter(
      (n) => n.label.trim().length > 0 && n.text.trim().length > 0,
    );

    const autoGenerated = autoHighlights
      ? generateArticleHighlights({
          headline: headline.trim(),
          deck: deck.trim(),
          body: paragraphs,
          section,
          location: location.trim() || 'London',
          readTimeMinutes,
        })
      : null;

    const finalPullQuote = pullQuote.trim() || autoGenerated?.pullQuote || undefined;
    const finalTakeaways =
      manualTakeaways.length > 0
        ? manualTakeaways
        : autoGenerated?.keyTakeaways || [];
    const finalNotes =
      manualNotes.length > 0
        ? manualNotes.map((n) => ({ label: n.label.trim().toUpperCase(), text: n.text.trim() }))
        : autoGenerated?.marginNotes || [];

    const savedArticle: Article = {
      id: initialArticle?.id || '',
      slug: initialArticle?.slug || slug || `story-${Date.now()}`,
      section,
      kicker: kicker.trim() || undefined,
      headline: headline.trim(),
      deck: deck.trim(),
      author: author.trim() || 'Daily Bulletin Desk',
      authorRole: authorRole.trim() || 'Staff Correspondent',
      location: location.trim() || 'International Desk',
      publishedAt: initialArticle?.publishedAt || nowDate,
      readTimeMinutes,
      views: initialArticle?.views ?? initialArticle?.readCount ?? 0,
      readCount: initialArticle?.views ?? initialArticle?.readCount ?? 0,
      status,
      featured: isLead,
      isLead,
      isBreaking,
      imageUrl: imageUrl || undefined,
      imageAlt: headline.trim(),
      imageCaption: imageCaption.trim() || undefined,
      imageCredit: imageCredit.trim() || undefined,
      pullQuote: finalPullQuote,
      keyTakeaways: finalTakeaways.length > 0 ? finalTakeaways : undefined,
      marginNotes: finalNotes.length > 0 ? finalNotes : undefined,
      body: paragraphs,
      tags: tagsText
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      cardTemplate: selectedCardTemplate,
      cardHighlight: cardHighlight.trim() || undefined,
      cardQuote: cardQuote.trim() || undefined,
      cardSpeaker: cardSpeaker.trim() || undefined,
      cardUrl: cardUrl.trim() || undefined,
    };

    try {
      await onSave(savedArticle, status === 'published' && autoPostNow);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b-2 border-bulletin pb-4">
        <div>
          <button
            type="button"
            onClick={onCancel}
            className="mb-2 inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-ink-muted hover:text-bulletin"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to All Posts</span>
          </button>
          <h1 className="font-display text-3xl font-bold text-ink">
            {initialArticle ? 'Edit Article' : 'Compose New Article'}
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="cursor-pointer border border-rule px-4 py-2.5 text-sm font-medium text-ink hover:border-ink"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="cursor-pointer bg-bulletin px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark disabled:opacity-60"
          >
            {saving
              ? 'Saving…'
              : status === 'published'
                ? 'Publish Article'
                : 'Save as Draft'}
          </button>
        </div>
      </div>

      {error && (
        <div
          className="border border-bulletin-rule bg-bulletin-tint px-4 py-3 text-sm font-medium text-bulletin"
          role="alert"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Main Editorial Writing Column */}
        <div className="space-y-6 lg:col-span-8">
          <div className="space-y-5 border border-rule bg-white p-6">
            <div>
              <label htmlFor="post-headline" className="mb-1.5 block text-xs font-semibold text-ink">
                Headline *
              </label>
              <input
                id="post-headline"
                type="text"
                value={headline}
                onChange={(e) => setHeadline(e.target.value)}
                placeholder="Write a clear, authoritative broadsheet headline…"
                className="w-full border border-rule px-3.5 py-3 font-display text-xl font-bold text-ink focus:border-bulletin focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="post-deck" className="mb-1.5 block text-xs font-semibold text-ink">
                Standfirst / Summary Deck *
              </label>
              <textarea
                id="post-deck"
                rows={2}
                value={deck}
                onChange={(e) => setDeck(e.target.value)}
                placeholder="One concise sentence summarizing the news report…"
                className="w-full border border-rule px-3.5 py-2.5 font-serif text-base text-ink focus:border-bulletin focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="post-body" className="mb-1.5 block text-xs font-semibold text-ink">
                Article Body * (Separate paragraphs with a blank line)
              </label>
              <textarea
                id="post-body"
                rows={12}
                value={bodyText}
                onChange={(e) => setBodyText(e.target.value)}
                placeholder="Write the full article prose here…"
                className="w-full border border-rule px-3.5 py-3 font-serif text-[16px] leading-relaxed text-ink focus:border-bulletin focus:outline-none"
              />
            </div>

            {/* Automatic & Custom In-Article Highlights */}
            <div className="space-y-4 border-t border-rule pt-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-ink">
                    In-Article Highlights & Quotes
                  </h3>
                  <p className="text-xs text-ink-muted">
                    Leave blank to auto-extract Pull Quote, Summary Points & Dispatch Notes on publish.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAutoFillHighlights}
                  className="inline-flex cursor-pointer items-center gap-1.5 border border-bulletin px-3 py-1.5 text-xs font-semibold text-bulletin transition-colors hover:bg-bulletin hover:text-white"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  <span>Auto-Fill From Body</span>
                </button>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={autoHighlights}
                  onChange={(e) => setAutoHighlights(e.target.checked)}
                  className="h-4 w-4 accent-[#790026]"
                />
                <span>Automatically generate any blank highlight boxes when publishing</span>
              </label>

              <div>
                <label htmlFor="post-quote" className="mb-1.5 block text-xs font-semibold text-ink">
                  Mid-Article Pull Quote (Shown between paragraphs)
                </label>
                <input
                  id="post-quote"
                  type="text"
                  value={pullQuote}
                  onChange={(e) => setPullQuote(e.target.value)}
                  placeholder="Leave blank to auto-select the strongest quote or sentence"
                  className="w-full border border-rule px-3.5 py-2.5 font-serif italic text-sm text-ink focus:border-bulletin focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="post-takeaways" className="mb-1.5 block text-xs font-semibold text-ink">
                  Summary Points (One point per line — shown at bottom of article)
                </label>
                <textarea
                  id="post-takeaways"
                  rows={3}
                  value={takeawaysText}
                  onChange={(e) => setTakeawaysText(e.target.value)}
                  placeholder="Leave blank to auto-extract 3 concise summary points…"
                  className="w-full border border-rule px-3.5 py-2.5 text-sm leading-relaxed text-ink focus:border-bulletin focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-ink">
                    Sidebar Dispatch Notes (Shown on the right beside the article)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setMarginNotes((prev) => [...prev, { label: 'CONTEXT', text: '' }])
                    }
                    className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-bulletin hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Note</span>
                  </button>
                </div>

                {marginNotes.length === 0 ? (
                  <p className="border border-dashed border-rule bg-paper-soft px-3.5 py-2.5 text-xs text-ink-muted">
                    No custom notes yet — automatic Filing Brief & Key Figure notes will be created on publish.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {marginNotes.map((note, idx) => (
                      <div key={idx} className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <input
                          type="text"
                          value={note.label}
                          onChange={(e) =>
                            setMarginNotes((prev) =>
                              prev.map((n, i) =>
                                i === idx ? { ...n, label: e.target.value } : n,
                              ),
                            )
                          }
                          placeholder="LABEL"
                          className="border border-rule px-2.5 py-2 text-xs font-semibold uppercase text-ink focus:border-bulletin focus:outline-none sm:col-span-3"
                        />
                        <input
                          type="text"
                          value={note.text}
                          onChange={(e) =>
                            setMarginNotes((prev) =>
                              prev.map((n, i) =>
                                i === idx ? { ...n, text: e.target.value } : n,
                              ),
                            )
                          }
                          placeholder="Short editorial note shown in the sidebar…"
                          className="border border-rule px-2.5 py-2 text-xs text-ink focus:border-bulletin focus:outline-none sm:col-span-8"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setMarginNotes((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex cursor-pointer items-center justify-center border border-rule p-2 text-ink-muted hover:border-bulletin hover:text-bulletin sm:col-span-1"
                          aria-label="Remove note"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Real Device Image Uploader (NO URL input!) */}
          <div className="border border-rule bg-white p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-bold text-ink">
                Featured Photograph (Upload from Device)
              </h2>
              <button
                type="button"
                onClick={() => setShowMediaPicker((prev) => !prev)}
                className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-bulletin hover:underline underline-offset-4"
              >
                <ImagePlus className="h-4 w-4" />
                <span>{showMediaPicker ? 'Hide Media Library' : 'Choose from Media Library'}</span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleFileUpload(e.target.files?.[0])}
            />

            {imageUrl ? (
              <div className="space-y-4">
                <div className="relative aspect-[16/9] w-full overflow-hidden border border-rule bg-paper-soft">
                  <img
                    src={imageUrl}
                    alt={headline || 'Uploaded preview'}
                    className="h-full w-full object-cover"
                  />
                </div>
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex cursor-pointer items-center gap-2 border border-rule px-4 py-2 text-xs font-semibold text-ink hover:border-bulletin hover:text-bulletin"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    <span>{uploading ? 'Uploading…' : 'Replace Image'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageUrl('')}
                    className="inline-flex cursor-pointer items-center gap-2 border border-rule px-4 py-2 text-xs font-semibold text-bulletin hover:bg-bulletin-tint"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  handleFileUpload(e.dataTransfer.files?.[0]);
                }}
                className="flex w-full cursor-pointer flex-col items-center justify-center border-2 border-dashed border-rule bg-paper-soft px-6 py-12 text-center transition-colors hover:border-bulletin hover:bg-bulletin-tint/40"
              >
                <Upload className="mb-3 h-8 w-8 text-bulletin" />
                <span className="text-sm font-semibold text-ink">
                  {uploading ? 'Uploading image…' : 'Click to upload or drag & drop image'}
                </span>
                <span className="mt-1 text-xs text-ink-muted">
                  PNG, JPEG, or WebP up to 5 MB (Direct file upload only)
                </span>
              </button>
            )}

            {showMediaPicker && mediaLibrary.length > 0 && (
              <div className="mt-5 border-t border-rule pt-4">
                <p className="mb-2.5 text-xs font-semibold text-ink-muted">
                  Select from uploaded library:
                </p>
                <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-6">
                  {mediaLibrary.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      onClick={() => {
                        setImageUrl(asset.url);
                        setShowMediaPicker(false);
                      }}
                      className={`aspect-[4/3] cursor-pointer overflow-hidden border-2 ${
                        imageUrl === asset.url ? 'border-bulletin' : 'border-rule'
                      }`}
                    >
                      <img
                        src={asset.url}
                        alt={asset.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="post-caption" className="mb-1 block text-xs font-semibold text-ink">
                  Caption
                </label>
                <input
                  id="post-caption"
                  type="text"
                  value={imageCaption}
                  onChange={(e) => setImageCaption(e.target.value)}
                  placeholder="Describe the photograph"
                  className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="post-credit" className="mb-1 block text-xs font-semibold text-ink">
                  Photo Credit
                </label>
                <input
                  id="post-credit"
                  type="text"
                  value={imageCredit}
                  onChange={(e) => setImageCredit(e.target.value)}
                  placeholder="Daily Bulletin"
                  className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                />
              </div>
            </div>
          </div>

          {/* Facebook News Card Selector (7 exact 4:5 portrait designs) */}
          <div className="border border-rule bg-white p-6">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-rule pb-3">
              <div>
                <h2 className="font-display text-lg font-bold text-ink">
                  Facebook News Card Style (4:5 Portrait)
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Choose which card design to download or auto-post to Facebook for this story.
                </p>
              </div>
              <button
                type="button"
                disabled={downloadingCard}
                onClick={handleDownloadSelectedCard}
                className="inline-flex cursor-pointer items-center gap-1.5 border border-bulletin px-3.5 py-2 text-xs font-semibold text-bulletin transition-colors hover:bg-bulletin hover:text-white disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                <span>{downloadingCard ? 'Rendering 8K…' : 'Download 8K PNG'}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-5">
              {CARD_TEMPLATES.map((tpl, idx) => {
                const isSelected = selectedCardTemplate === tpl.id;
                return (
                  <button
                    key={tpl.id}
                    type="button"
                    onClick={() => setSelectedCardTemplate(tpl.id)}
                    className={`flex cursor-pointer flex-col border p-1.5 text-left transition-colors ${
                      isSelected
                        ? 'border-bulletin bg-bulletin-tint'
                        : 'border-rule bg-white hover:border-ink-muted'
                    }`}
                  >
                    <SocialCardPreview
                      template={tpl.id}
                      headline={headline || 'Headline preview'}
                      deck={deck}
                      category={section}
                      date={cardDate}
                      author={author}
                      kicker={kicker}
                      imageUrl={imageUrl}
                      highlightText={cardHighlight}
                      quoteText={cardQuote || pullQuote}
                      speakerName={cardSpeaker || author}
                      articleSlug={computedSlug}
                      articleUrl={cardUrl || undefined}
                      compact
                    />
                    <div className="mt-1.5 flex items-center justify-between gap-1">
                      <span className="truncate text-[10px] font-bold text-ink">
                        {idx + 1}. {tpl.name}
                      </span>
                      {isSelected && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-bulletin" />}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 border-t border-rule pt-4 sm:grid-cols-2">
              {selectedCardTemplate === 'quote-highlight' ? (
                <>
                  <div>
                    <label htmlFor="post-card-quote" className="mb-1 block text-xs font-semibold text-ink">
                      Quote Text on Card (Optional)
                    </label>
                    <input
                      id="post-card-quote"
                      type="text"
                      value={cardQuote}
                      onChange={(e) => setCardQuote(e.target.value)}
                      placeholder={pullQuote || 'Leave blank to use Pull Quote or Headline'}
                      className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="post-card-speaker" className="mb-1 block text-xs font-semibold text-ink">
                      Speaker Name Badge (Optional)
                    </label>
                    <input
                      id="post-card-speaker"
                      type="text"
                      value={cardSpeaker}
                      onChange={(e) => setCardSpeaker(e.target.value)}
                      placeholder={author || 'e.g. TASKIN AHMED'}
                      className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                    />
                  </div>
                </>
              ) : selectedCardTemplate === 'qr-crimson-frame' ? (
                <div className="sm:col-span-2">
                  <label htmlFor="post-card-url" className="mb-1 block text-xs font-semibold text-ink">
                    QR Code Article Link (Auto-generated — edit only if using a custom link)
                  </label>
                  <input
                    id="post-card-url"
                    type="url"
                    value={cardUrl}
                    onChange={(e) => setCardUrl(e.target.value)}
                    placeholder={autoQrUrl}
                    className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                  />
                  <p className="mt-1 truncate text-[11px] text-ink-muted">
                    Encoded in QR: {autoQrUrl}
                  </p>
                </div>
              ) : (
                <div className="sm:col-span-2">
                  <label htmlFor="post-card-highlight" className="mb-1 block text-xs font-semibold text-ink">
                    Highlighted Headline Part (Optional — auto-splits if left blank)
                  </label>
                  <input
                    id="post-card-highlight"
                    type="text"
                    value={cardHighlight}
                    onChange={(e) => setCardHighlight(e.target.value)}
                    placeholder="Type the exact words to color mint/yellow/orange on the card"
                    className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Publishing Sidebar */}
        <div className="space-y-6 lg:col-span-4">
          <div className="space-y-4 border border-rule bg-white p-6">
            <h2 className="border-b border-rule pb-2 font-display text-lg font-bold text-ink">
              Publish Details
            </h2>

            <div>
              <label htmlFor="post-status" className="mb-1 block text-xs font-semibold text-ink">
                Status
              </label>
              <select
                id="post-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as ArticleStatus)}
                className="w-full border border-rule bg-white px-3 py-2 text-sm text-ink focus:border-bulletin focus:outline-none"
              >
                <option value="published">Published (Live)</option>
                <option value="draft">Draft (Hidden)</option>
              </select>
            </div>

            <div>
              <label htmlFor="post-category" className="mb-1 block text-xs font-semibold text-ink">
                Category
              </label>
              <select
                id="post-category"
                value={section}
                onChange={(e) => setSection(e.target.value)}
                className="w-full border border-rule bg-white px-3 py-2 text-sm text-ink focus:border-bulletin focus:outline-none"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.name}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="post-kicker" className="mb-1 block text-xs font-semibold text-ink">
                Sub-label / Kicker
              </label>
              <input
                id="post-kicker"
                type="text"
                value={kicker}
                onChange={(e) => setKicker(e.target.value)}
                placeholder="e.g. Special Report"
                className="w-full border border-rule px-3 py-2 text-sm text-ink focus:border-bulletin focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="post-author" className="mb-1 block text-xs font-semibold text-ink">
                Author Name
              </label>
              <input
                id="post-author"
                type="text"
                value={author}
                onChange={(e) => setAuthor(e.target.value)}
                className="w-full border border-rule px-3 py-2 text-sm text-ink focus:border-bulletin focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="post-role" className="mb-1 block text-xs font-semibold text-ink">
                  Role
                </label>
                <input
                  id="post-role"
                  type="text"
                  value={authorRole}
                  onChange={(e) => setAuthorRole(e.target.value)}
                  className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="post-location" className="mb-1 block text-xs font-semibold text-ink">
                  Dateline
                </label>
                <input
                  id="post-location"
                  type="text"
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="post-tags" className="mb-1 block text-xs font-semibold text-ink">
                Tags (comma separated)
              </label>
              <input
                id="post-tags"
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Trade, Europe, Policy"
                className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
              />
            </div>

            <div className="space-y-2.5 border-t border-rule pt-3 text-sm">
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={isLead}
                  onChange={(e) => setIsLead(e.target.checked)}
                  className="h-4 w-4 accent-[#790026]"
                />
                <span>Set as Front-Page Lead Story</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2.5">
                <input
                  type="checkbox"
                  checked={isBreaking}
                  onChange={(e) => setIsBreaking(e.target.checked)}
                  className="h-4 w-4 accent-[#790026]"
                />
                <span>Show in Breaking News Bar</span>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={autoPostNow}
                  onChange={(e) => setAutoPostNow(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[#790026]"
                />
                <span>
                  <span className="block font-medium text-bulletin">
                    Auto-Post Card to Facebook
                  </span>
                  {initialArticle && (
                    <span className="block text-[11px] text-ink-muted">
                      Unchecked when editing so photo or copy updates do not repost to Facebook.
                    </span>
                  )}
                </span>
              </label>
            </div>
          </div>

          {/* Live Facebook Card Preview inside Editor */}
          <div className="border border-rule bg-white p-5">
            <div className="mb-3 flex items-center justify-between text-xs">
              <span className="font-bold text-ink">Selected Facebook Card</span>
              <span className="font-medium text-bulletin">
                {CARD_TEMPLATES.find((t) => t.id === selectedCardTemplate)?.name}
              </span>
            </div>
            <div className="mx-auto max-w-[300px]">
              <SocialCardPreview
                template={selectedCardTemplate}
                headline={headline || 'Your headline will appear here'}
                deck={deck}
                category={section}
                date={cardDate}
                author={author}
                kicker={kicker}
                imageUrl={imageUrl}
                highlightText={cardHighlight}
                quoteText={cardQuote || pullQuote}
                speakerName={cardSpeaker || author}
                articleSlug={computedSlug}
                articleUrl={cardUrl || undefined}
              />
            </div>
            <p className="mt-3 text-center text-[11px] text-ink-muted">
              4:5 Portrait · 8K Ultra-HD Download · Crisp Facebook Auto-Post
            </p>
          </div>
        </div>
      </div>
    </form>
  );
}
