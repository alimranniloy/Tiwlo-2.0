import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ImagePlus,
  Send,
  Shield,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  CARD_TEMPLATES,
  normalizeCardTemplate,
  type Article,
  type AutoPostLogEntry,
  type CardTemplateId,
  type CategoryItem,
  type FacebookPublicConfig,
  type MediaAsset,
} from '../../types/news';
import { uploadImageFile } from '../../utils/imageUpload';
import {
  publishFacebookCardApi,
  saveFacebookConfigApi,
  testFacebookConnectionApi,
} from '../../api/newsApi';
import {
  buildArticleShareUrl,
  formatTodayCardDate,
  renderNewsCardDataUrl,
  renderNewsCardWithInfo,
} from '../../utils/newsCardRenderer';
import { SocialCardPreview } from './SocialCardPreview';

interface AutoPostPageProps {
  authToken: string;
  articles: Article[];
  categories: CategoryItem[];
  mediaLibrary: MediaAsset[];
  onMediaAdded: (asset: MediaAsset) => void;
  defaultTemplate: CardTemplateId;
  onTemplateChange: (template: CardTemplateId) => void;
  fbConfig: FacebookPublicConfig;
  onFbConfigChange: (config: FacebookPublicConfig) => void;
  logs: AutoPostLogEntry[];
  onLogsChange: (logs: AutoPostLogEntry[]) => void;
}

export function AutoPostPage({
  authToken,
  articles,
  categories,
  mediaLibrary,
  onMediaAdded,
  defaultTemplate,
  onTemplateChange,
  fbConfig,
  onFbConfigChange,
  logs,
  onLogsChange,
}: AutoPostPageProps) {
  const [enabled, setEnabled] = useState(fbConfig.enabled);
  const [appId, setAppId] = useState(fbConfig.appId);
  const [appSecret, setAppSecret] = useState('');
  const [pageId, setPageId] = useState(fbConfig.pageId);
  const [pageLink, setPageLink] = useState(fbConfig.pageLink);
  const [pageAccessToken, setPageAccessToken] = useState('');
  const [captionTemplate, setCaptionTemplate] = useState(fbConfig.captionTemplate);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Live Card Studio state
  const [previewArticleId, setPreviewArticleId] = useState(articles[0]?.id || '');
  const activeArticle = articles.find((a) => a.id === previewArticleId) || articles[0];
  const [customHeadline, setCustomHeadline] = useState(
    activeArticle?.headline || 'Global Envoys Reach Landmark Framework on Maritime Trade Corridors',
  );
  const [customCategory, setCustomCategory] = useState(
    activeArticle?.section || categories[0]?.name || 'World',
  );
  const [customDeck, setCustomDeck] = useState(activeArticle?.deck || '');
  const [customAuthor, setCustomAuthor] = useState(
    activeArticle?.author || 'Daily Bulletin Desk',
  );
  const [customHighlight, setCustomHighlight] = useState(activeArticle?.cardHighlight || '');
  const [customQuote, setCustomQuote] = useState(
    activeArticle?.cardQuote || activeArticle?.pullQuote || '',
  );
  const [customSpeaker, setCustomSpeaker] = useState(
    activeArticle?.cardSpeaker || activeArticle?.author || '',
  );
  const [customCardUrl, setCustomCardUrl] = useState(activeArticle?.cardUrl || '');
  const [customImageUrl, setCustomImageUrl] = useState<string | undefined>(
    activeArticle?.imageUrl,
  );
  const [uploadingCardImg, setUploadingCardImg] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [publishingNow, setPublishingNow] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const safeActiveTemplate = normalizeCardTemplate(defaultTemplate);
  const todayDate = formatTodayCardDate();
  const autoQrUrl = buildArticleShareUrl(
    activeArticle?.slug || customHeadline,
    customCardUrl,
  );

  useEffect(() => {
    setEnabled(fbConfig.enabled);
    setAppId(fbConfig.appId);
    setPageId(fbConfig.pageId);
    setPageLink(fbConfig.pageLink);
    setCaptionTemplate(fbConfig.captionTemplate);
  }, [fbConfig]);

  const handleSelectPreviewArticle = (id: string) => {
    setPreviewArticleId(id);
    const chosen = articles.find((a) => a.id === id);
    if (chosen) {
      setCustomHeadline(chosen.headline);
      setCustomDeck(chosen.deck);
      setCustomAuthor(chosen.author);
      setCustomCategory(chosen.section);
      setCustomImageUrl(chosen.imageUrl);
      setCustomHighlight(chosen.cardHighlight || '');
      setCustomQuote(chosen.cardQuote || chosen.pullQuote || '');
      setCustomSpeaker(chosen.cardSpeaker || chosen.author || '');
      setCustomCardUrl(chosen.cardUrl || '');
      if (chosen.cardTemplate) {
        onTemplateChange(normalizeCardTemplate(chosen.cardTemplate));
      }
    }
  };

  const handleUploadCardImage = async (file: File | undefined) => {
    if (!file) return;
    setUploadingCardImg(true);
    setStatusMessage(null);
    try {
      const asset = await uploadImageFile(file, {
        folder: 'media',
        section: customCategory,
      });
      onMediaAdded(asset);
      setCustomImageUrl(asset.url);
      setStatusMessage({
        type: 'success',
        text: `Uploaded "${asset.name}" and applied it live across all 11 card templates.`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Image upload failed.',
      });
    } finally {
      setUploadingCardImg(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSaveConfig = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setStatusMessage(null);
    try {
      const data = await saveFacebookConfigApi({
        enabled,
        appId,
        appSecret,
        pageId,
        pageLink,
        pageAccessToken,
        captionTemplate,
        defaultCardTemplate: defaultTemplate,
      });
      onFbConfigChange(data.config);
      setAppSecret('');
      setPageAccessToken('');
      setStatusMessage({
        type: 'success',
        text: data.message || 'Settings saved securely in PostgreSQL.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not save Facebook auto-post settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setStatusMessage(null);
    try {
      const data = await testFacebookConnectionApi();
      setStatusMessage({
        type: data.ok ? 'info' : 'error',
        text: data.message || 'Test completed.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not run connection test.',
      });
    } finally {
      setTesting(false);
    }
  };

  const handleDownloadCard = async () => {
    setDownloading(true);
    try {
      const rendered = await renderNewsCardWithInfo({
        template: safeActiveTemplate,
        headline: customHeadline,
        deck: customDeck,
        category: customCategory,
        date: todayDate,
        author: customAuthor,
        kicker: activeArticle?.kicker,
        imageUrl: customImageUrl,
        highlightText: customHighlight || undefined,
        quoteText: customQuote || undefined,
        speakerName: customSpeaker || undefined,
        articleSlug: activeArticle?.slug || customHeadline,
        articleUrl: customCardUrl || undefined,
        purpose: 'download',
      });
      const link = document.createElement('a');
      link.href = rendered.dataUrl;
      link.download = `daily-bulletin-${safeActiveTemplate}-${rendered.width}x${rendered.height}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setStatusMessage({
        type: 'success',
        text: `News card downloaded in ultra-high resolution (${rendered.width}×${rendered.height} px lossless PNG).`,
      });
    } catch {
      setStatusMessage({ type: 'error', text: 'Could not render ultra-HD card image.' });
    } finally {
      setDownloading(false);
    }
  };

  const handlePublishCardNow = async () => {
    setPublishingNow(true);
    setStatusMessage(null);
    try {
      const cardImageDataUrl = await renderNewsCardDataUrl({
        template: safeActiveTemplate,
        headline: customHeadline,
        deck: customDeck,
        category: customCategory,
        date: todayDate,
        author: customAuthor,
        kicker: activeArticle?.kicker,
        imageUrl: customImageUrl,
        highlightText: customHighlight || undefined,
        quoteText: customQuote || undefined,
        speakerName: customSpeaker || undefined,
        articleSlug: activeArticle?.slug || customHeadline,
        articleUrl: customCardUrl || undefined,
        purpose: 'facebook',
      });

      const targetArticleUrl =
        customCardUrl ||
        (activeArticle?.slug
          ? `${window.location.origin}/article/${encodeURIComponent(activeArticle.slug)}`
          : autoQrUrl);
      const effectiveTemplate =
        String(captionTemplate || '').trim() || '📰 【 {headline} 】\n\nMore info: {url}';
      const caption = effectiveTemplate
        .replaceAll('{headline}', customHeadline)
        .replaceAll('{deck}', customDeck)
        .replaceAll('{summary}', customDeck)
        .replaceAll('{category}', customCategory)
        .replaceAll('{date}', todayDate)
        .replaceAll('{url}', targetArticleUrl);

      const data = await publishFacebookCardApi({
        articleId: activeArticle?.id || '',
        headline: customHeadline,
        deck: customDeck,
        section: customCategory,
        date: todayDate,
        articleUrl: targetArticleUrl,
        caption,
        cardTemplate: safeActiveTemplate,
        cardImageDataUrl,
      });
      if (data.entry) {
        onLogsChange([data.entry, ...logs]);
      } else if (data.message) {
        const entry: AutoPostLogEntry = {
          id: `log-${Date.now()}`,
          articleId: activeArticle?.id || '',
          headline: customHeadline,
          template: safeActiveTemplate,
          cardTemplate: safeActiveTemplate,
          ok: Boolean(data.ok),
          status: data.ok ? 'published' : 'error',
          message: data.message,
          fbPostId: data.fbPostId,
          createdAt: new Date().toISOString(),
        };
        onLogsChange([entry, ...logs]);
      }
      setStatusMessage({
        type: data.ok ? 'success' : 'error',
        text: data.message || 'Auto-post request processed.',
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not publish card to Facebook.',
      });
    } finally {
      setPublishingNow(false);
    }
  };

  return (
    <div className="space-y-10">
      {/* Page Title */}
      <div className="border-b-2 border-bulletin pb-4">
        <div className="text-xs font-semibold tracking-wider text-bulletin">
          SOCIAL DISTRIBUTION
        </div>
        <h1 className="mt-1 font-display text-3xl font-bold text-ink">
          Facebook Auto Post & Card Studio
        </h1>
        <p className="mt-1.5 font-serif text-sm text-ink-secondary">
          Configure your Facebook Page credentials below so newly published stories
          automatically dispatch with your selected Daily Bulletin news card.
        </p>
      </div>

      {statusMessage && (
        <div
          className={`border px-4 py-3 text-sm ${
            statusMessage.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : statusMessage.type === 'error'
                ? 'border-bulletin-rule bg-bulletin-tint text-bulletin'
                : 'border-rule bg-paper-soft text-ink'
          }`}
          role="status"
        >
          {statusMessage.text}
        </div>
      )}

      {/* Part 1: Facebook API Credentials */}
      <form
        onSubmit={handleSaveConfig}
        className="border border-rule bg-white p-6 sm:p-8"
      >
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-rule pb-4">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-bulletin" />
            <h2 className="font-display text-xl font-bold text-ink">
              Facebook Page Connection
            </h2>
          </div>

          <label className="flex cursor-pointer items-center gap-2.5 text-sm font-semibold text-ink">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 accent-[#790026]"
            />
            <span>Enable Auto-Post on Publish</span>
          </label>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div>
            <label htmlFor="fb-app-id" className="mb-1.5 block text-xs font-semibold text-ink">
              Facebook App ID
            </label>
            <input
              id="fb-app-id"
              type="text"
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              placeholder="e.g. 104829104829104"
              className="w-full border border-rule px-3.5 py-2.5 text-sm text-ink focus:border-bulletin focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="fb-app-secret"
              className="mb-1.5 flex items-center justify-between text-xs font-semibold text-ink"
            >
              <span>Facebook App Secret</span>
              {fbConfig.hasAppSecret && (
                <span className="text-[11px] font-medium text-emerald-800">
                  Saved on server
                </span>
              )}
            </label>
            <input
              id="fb-app-secret"
              type="password"
              value={appSecret}
              onChange={(e) => setAppSecret(e.target.value)}
              placeholder={
                fbConfig.hasAppSecret ? '•••••••• (leave blank to keep)' : 'Enter App Secret'
              }
              className="w-full border border-rule px-3.5 py-2.5 text-sm text-ink focus:border-bulletin focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="fb-page-id" className="mb-1.5 block text-xs font-semibold text-ink">
              Facebook Page ID
            </label>
            <input
              id="fb-page-id"
              type="text"
              value={pageId}
              onChange={(e) => setPageId(e.target.value)}
              placeholder="e.g. 112233445566778"
              className="w-full border border-rule px-3.5 py-2.5 text-sm text-ink focus:border-bulletin focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="fb-page-link" className="mb-1.5 block text-xs font-semibold text-ink">
              Facebook Page Link
            </label>
            <input
              id="fb-page-link"
              type="url"
              value={pageLink}
              onChange={(e) => setPageLink(e.target.value)}
              placeholder="https://www.facebook.com/yourpage"
              className="w-full border border-rule px-3.5 py-2.5 text-sm text-ink focus:border-bulletin focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="fb-page-token"
              className="mb-1.5 flex items-center justify-between text-xs font-semibold text-ink"
            >
              <span>Page Access Token (Required for live Meta Graph API posting)</span>
              {fbConfig.hasAccessToken && (
                <span className="text-[11px] font-medium text-emerald-800">
                  Saved on server
                </span>
              )}
            </label>
            <input
              id="fb-page-token"
              type="password"
              value={pageAccessToken}
              onChange={(e) => setPageAccessToken(e.target.value)}
              placeholder={
                fbConfig.hasAccessToken
                  ? '•••••••• (leave blank to keep)'
                  : 'Paste long-lived Page Access Token'
              }
              className="w-full border border-rule px-3.5 py-2.5 text-sm text-ink focus:border-bulletin focus:outline-none"
            />
          </div>

          <div className="md:col-span-2">
            <label
              htmlFor="fb-caption-template"
              className="mb-1.5 block text-xs font-semibold text-ink"
            >
              Post Caption Template
            </label>
            <textarea
              id="fb-caption-template"
              rows={3}
              value={captionTemplate}
              onChange={(e) => setCaptionTemplate(e.target.value)}
              className="w-full border border-rule px-3.5 py-2.5 font-serif text-sm text-ink focus:border-bulletin focus:outline-none"
            />
            <p className="mt-1 text-xs text-ink-muted">
              Default shows highlighted headline + <code>More info: {'{url}'}</code>. Each Page post
              also receives an automatic <code>More info: {'{url}'}</code> comment. Placeholders:{' '}
              <code>{'{headline}'}</code>, <code>{'{deck}'}</code>, <code>{'{category}'}</code>,{' '}
              <code>{'{date}'}</code>, <code>{'{url}'}</code>.
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="submit"
            disabled={saving}
            className="cursor-pointer bg-bulletin px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-bulletin-dark disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save Facebook Settings'}
          </button>
          <button
            type="button"
            disabled={testing}
            onClick={handleTestConnection}
            className="cursor-pointer border border-rule px-5 py-2.5 text-sm font-semibold text-ink transition-colors hover:border-bulletin hover:text-bulletin"
          >
            {testing ? 'Checking…' : 'Test Connection'}
          </button>
          <span className="text-xs text-ink-muted">
            Secrets stay strictly on the server and are never returned to the browser.
          </span>
        </div>
      </form>

      {/* Part 2: Seven 4:5 Portrait News Card Designs + Direct Upload */}
      <section className="border border-rule bg-white p-6 sm:p-8">
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-b border-rule pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold tracking-wider text-bulletin">
              <Sparkles className="h-4 w-4" />
              <span>CARD TEMPLATE SELECTOR</span>
            </div>
            <h2 className="mt-1 font-display text-2xl font-bold text-ink">
              Choose Your Facebook News Card Design (4:5 Portrait)
            </h2>
            <p className="mt-1 text-sm text-ink-secondary">
              Upload any photo directly from your device to see it appear live inside all 11
              high-resolution portrait card styles with today&apos;s date.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(e) => handleUploadCardImage(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={uploadingCardImg}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex cursor-pointer items-center gap-2 bg-ink px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-bulletin"
            >
              <Upload className="h-4 w-4" />
              <span>{uploadingCardImg ? 'Uploading…' : 'Upload Card Image'}</span>
            </button>
          </div>
        </div>

        {/* Live Card Customizer Controls + Large Selected Preview */}
        <div className="mb-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-5">
            <div>
              <label htmlFor="card-article" className="mb-1.5 block text-xs font-semibold text-ink">
                Preview From Article
              </label>
              <select
                id="card-article"
                value={previewArticleId}
                onChange={(e) => handleSelectPreviewArticle(e.target.value)}
                className="w-full border border-rule bg-white px-3 py-2.5 text-sm text-ink focus:border-bulletin focus:outline-none"
              >
                {articles.map((art) => (
                  <option key={art.id} value={art.id}>
                    [{art.section}] {art.headline.slice(0, 56)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="card-headline" className="mb-1.5 block text-xs font-semibold text-ink">
                Card Headline
              </label>
              <textarea
                id="card-headline"
                rows={3}
                value={customHeadline}
                onChange={(e) => setCustomHeadline(e.target.value)}
                className="w-full border border-rule px-3 py-2 text-sm text-ink focus:border-bulletin focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="card-category" className="mb-1.5 block text-xs font-semibold text-ink">
                Category Label
              </label>
              <select
                id="card-category"
                value={customCategory}
                onChange={(e) => setCustomCategory(e.target.value)}
                className="w-full border border-rule bg-white px-3 py-2 text-sm text-ink focus:border-bulletin focus:outline-none"
              >
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.name}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            {safeActiveTemplate === 'quote-highlight' ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="card-quote-text" className="mb-1 block text-xs font-semibold text-ink">
                    Quote Text
                  </label>
                  <input
                    id="card-quote-text"
                    type="text"
                    value={customQuote}
                    onChange={(e) => setCustomQuote(e.target.value)}
                    placeholder="Quote inside crimson bars"
                    className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                  />
                </div>
                <div>
                  <label htmlFor="card-speaker-name" className="mb-1 block text-xs font-semibold text-ink">
                    Speaker Name Badge
                  </label>
                  <input
                    id="card-speaker-name"
                    type="text"
                    value={customSpeaker}
                    onChange={(e) => setCustomSpeaker(e.target.value)}
                    placeholder="e.g. SPEAKER NAME"
                    className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                  />
                </div>
              </div>
            ) : safeActiveTemplate === 'qr-crimson-frame' ? (
              <div>
                <label htmlFor="card-qr-url" className="mb-1 block text-xs font-semibold text-ink">
                  QR Code Article Link (Auto-generated)
                </label>
                <input
                  id="card-qr-url"
                  type="url"
                  value={customCardUrl}
                  onChange={(e) => setCustomCardUrl(e.target.value)}
                  placeholder={autoQrUrl}
                  className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                />
                <p className="mt-1 truncate text-[11px] text-ink-muted">
                  QR target: {autoQrUrl}
                </p>
              </div>
            ) : (
              <div>
                <label htmlFor="card-highlight-phrase" className="mb-1 block text-xs font-semibold text-ink">
                  Highlight Phrase (Optional — auto-splits if blank)
                </label>
                <input
                  id="card-highlight-phrase"
                  type="text"
                  value={customHighlight}
                  onChange={(e) => setCustomHighlight(e.target.value)}
                  placeholder="Words colored mint, yellow, or orange"
                  className="w-full border border-rule px-3 py-2 text-xs text-ink focus:border-bulletin focus:outline-none"
                />
              </div>
            )}

            {/* Quick pick from uploaded media library */}
            {mediaLibrary.length > 0 && (
              <div>
                <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-ink">
                  <ImagePlus className="h-3.5 w-3.5 text-bulletin" />
                  <span>Or Pick Uploaded Image</span>
                </div>
                <div className="grid grid-cols-5 gap-2">
                  {mediaLibrary.slice(0, 5).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setCustomImageUrl(item.url)}
                      className={`aspect-square cursor-pointer overflow-hidden border-2 ${
                        customImageUrl === item.url
                          ? 'border-bulletin'
                          : 'border-rule hover:border-ink-muted'
                      }`}
                      title={item.name}
                    >
                      <img
                        src={item.url}
                        alt={item.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-2.5 pt-2">
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownloadCard}
                className="inline-flex cursor-pointer items-center gap-2 border border-rule px-4 py-2.5 text-xs font-semibold text-ink transition-colors hover:border-bulletin hover:text-bulletin"
              >
                <Download className="h-4 w-4" />
                <span>{downloading ? 'Rendering 8K…' : 'Download 8K PNG'}</span>
              </button>
              <button
                type="button"
                disabled={publishingNow}
                onClick={handlePublishCardNow}
                className="inline-flex cursor-pointer items-center gap-2 bg-bulletin px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-bulletin-dark"
              >
                <Send className="h-4 w-4" />
                <span>{publishingNow ? 'Sending…' : 'Post Card to Facebook'}</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="mb-2 flex items-center justify-between text-xs text-ink-muted">
              <span className="font-semibold text-ink">
                Selected Active Style:{' '}
                <span className="text-bulletin">
                  {CARD_TEMPLATES.find((t) => t.id === safeActiveTemplate)?.name}
                </span>
              </span>
              <span>Up to 6480 × 8100 px (8K 4:5)</span>
            </div>
            <div className="mx-auto max-w-[380px]">
              <SocialCardPreview
                template={safeActiveTemplate}
                headline={customHeadline}
                deck={customDeck}
                category={customCategory}
                date={todayDate}
                author={customAuthor}
                kicker={activeArticle?.kicker}
                imageUrl={customImageUrl}
                highlightText={customHighlight}
                quoteText={customQuote}
                speakerName={customSpeaker}
                articleSlug={activeArticle?.slug || customHeadline}
                articleUrl={customCardUrl || undefined}
              />
            </div>
          </div>
        </div>

        {/* 11 Selectable Portrait Card Style Thumbnails */}
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {CARD_TEMPLATES.map((tpl, idx) => {
            const isSelected = safeActiveTemplate === tpl.id;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => onTemplateChange(tpl.id)}
                className={`group flex cursor-pointer flex-col border p-2 text-left transition-colors ${
                  isSelected
                    ? 'border-bulletin bg-bulletin-tint'
                    : 'border-rule bg-white hover:border-ink-muted'
                }`}
              >
                <SocialCardPreview
                  template={tpl.id}
                  headline={customHeadline}
                  deck={customDeck}
                  category={customCategory}
                  date={todayDate}
                  author={customAuthor}
                  kicker={activeArticle?.kicker}
                  imageUrl={customImageUrl}
                  highlightText={customHighlight}
                  quoteText={customQuote}
                  speakerName={customSpeaker}
                  articleSlug={activeArticle?.slug || customHeadline}
                  articleUrl={customCardUrl || undefined}
                  compact
                />
                <div className="mt-2 flex items-center justify-between gap-1">
                  <span className="truncate text-[11px] font-bold text-ink">
                    {idx + 1}. {tpl.name}
                  </span>
                  {isSelected && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-bulletin" />}
                </div>
                <span className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-ink-muted">
                  {tpl.subtitle}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Part 3: Auto-Post Log */}
      <section className="border border-rule bg-white p-6">
        <h2 className="mb-4 border-b border-rule-strong pb-2 font-display text-lg font-bold text-ink">
          Recent Auto-Post Activity
        </h2>
        {logs.length === 0 ? (
          <p className="py-6 text-center font-serif text-sm text-ink-muted">
            No Facebook auto-posts sent yet. Publish a new story or click &ldquo;Post Card
            to Facebook&rdquo; above.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-rule text-ink-muted">
                  <th className="py-2 pr-4 font-semibold">Headline</th>
                  <th className="py-2 pr-4 font-semibold">Card Style</th>
                  <th className="py-2 pr-4 font-semibold">Status</th>
                  <th className="py-2 pr-4 font-semibold">Details</th>
                  <th className="py-2 font-semibold">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule">
                {logs.map((entry) => (
                  <tr key={entry.id}>
                    <td className="max-w-[240px] truncate py-3 pr-4 font-medium text-ink">
                      {entry.headline}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 text-ink-secondary">
                      {entry.cardTemplate}
                    </td>
                    <td className="whitespace-nowrap py-3 pr-4 font-semibold">
                      <span
                        className={
                          entry.status === 'published'
                            ? 'text-emerald-800'
                            : entry.status === 'error'
                              ? 'text-bulletin'
                              : 'text-ink-secondary'
                        }
                      >
                        {entry.status === 'published'
                          ? 'Published'
                          : entry.status === 'error'
                            ? 'Failed'
                            : 'Queued'}
                      </span>
                    </td>
                    <td className="py-3 pr-4 text-ink-muted">{entry.message}</td>
                    <td className="whitespace-nowrap py-3 text-ink-muted tabular-nums">
                      {new Date(entry.createdAt).toLocaleTimeString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
