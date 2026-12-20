import { useEffect, useId, useState } from 'react';
import { BRAND_LOGO_PATH, type CardTemplateId } from '../../types/news';
import { isSafeImageSrc } from '../../utils/imageUpload';
import {
  buildArticleShareUrl,
  formatTodayCardDate,
  generateQrDataUrl,
  splitHeadlineParts,
  splitQuoteBalancedLines,
} from '../../utils/newsCardRenderer';

interface SocialCardPreviewProps {
  template: CardTemplateId;
  headline: string;
  deck?: string;
  category: string;
  date?: string;
  author?: string;
  kicker?: string;
  imageUrl?: string;
  highlightText?: string;
  quoteText?: string;
  speakerName?: string;
  articleSlug?: string;
  articleUrl?: string;
  compact?: boolean;
}

export function SocialCardPreview({
  template,
  headline,
  deck,
  category,
  date,
  author,
  kicker,
  imageUrl,
  highlightText,
  quoteText,
  speakerName,
  articleSlug,
  articleUrl,
  compact = false,
}: SocialCardPreviewProps) {
  const safeSrc = isSafeImageSrc(imageUrl) ? imageUrl : undefined;
  const displayDate = date?.trim() || formatTodayCardDate();
  const displayHeadline = headline.trim() || 'Headline will appear here';
  const displayKicker = kicker?.trim() || category || 'News';
  const displayAuthor = author?.trim() || 'Daily Bulletin Desk';
  const { lead, highlight } = splitHeadlineParts(displayHeadline, highlightText);
  const qrTargetUrl = buildArticleShareUrl(articleSlug || displayHeadline, articleUrl);
  const [qrSrc, setQrSrc] = useState<string>('');
  const gradId = `qrCrimson-${useId().replace(/:/g, '')}`;

  useEffect(() => {
    if (template !== 'qr-crimson-frame') return;
    let cancelled = false;
    generateQrDataUrl(qrTargetUrl, compact ? 180 : 360)
      .then((url) => {
        if (!cancelled) setQrSrc(url);
      })
      .catch(() => {
        if (!cancelled) setQrSrc('');
      });
    return () => {
      cancelled = true;
    };
  }, [template, qrTargetUrl, compact]);

  const photoFallback = (
    <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1e1016] to-[#3d0819] px-3 text-center">
      <span className="font-display italic text-white/75" style={{ fontSize: compact ? '7.5px' : '12px' }}>
        Upload photo
      </span>
    </div>
  );

  // Card 1: Full-bleed gradient with white + mint highlight
  if (template === 'gradient-mint') {
    return (
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-black">
        {safeSrc ? (
          <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover" />
        ) : (
          photoFallback
        )}
        <div
          className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/70 to-transparent"
          style={{ height: '68%' }}
        />
        <div className="absolute inset-x-[6%] bottom-[13%] text-center">
          <div
            className="font-display font-bold leading-[1.2] text-white"
            style={{ fontSize: compact ? '8px' : '17.5px' }}
          >
            {lead}
          </div>
          {highlight && (
            <div
              className="mt-[2px] font-display font-bold leading-[1.2]"
              style={{ color: '#2EE6B8', fontSize: compact ? '8px' : '17.5px' }}
            >
              {highlight}
            </div>
          )}
        </div>
        <div className="absolute inset-x-[6%] bottom-[4%] flex items-center justify-between">
          <span className="font-serif text-zinc-300" style={{ fontSize: compact ? '5px' : '10.5px' }}>
            {displayDate}
          </span>
          <img
            src={BRAND_LOGO_PATH}
            alt="Daily Bulletin"
            className="w-auto brightness-0 invert"
            style={{ height: compact ? '9px' : '19px' }}
          />
        </div>
      </div>
    );
  }

  // Card 2: Split photo top / deep black bottom with white + yellow highlight
  if (template === 'split-yellow') {
    return (
      <div className="flex aspect-[4/5] w-full flex-col overflow-hidden bg-[#050814]">
        <div className="relative h-[50%] w-full overflow-hidden bg-[#1e1016]">
          {safeSrc ? (
            <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
          ) : (
            photoFallback
          )}
        </div>
        <div className="flex flex-1 flex-col justify-between px-[6%] pb-[4.5%] pt-[8%]">
          <div className="my-auto text-center">
            <div
              className="font-display font-bold leading-[1.22] text-white"
              style={{ fontSize: compact ? '8px' : '17.5px' }}
            >
              {lead}
            </div>
            {highlight && (
              <div
                className="mt-[2px] font-display font-bold leading-[1.22]"
                style={{ color: '#FFE600', fontSize: compact ? '8px' : '17.5px' }}
              >
                {highlight}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between">
            <span className="font-serif text-slate-300" style={{ fontSize: compact ? '5px' : '10.5px' }}>
              {displayDate}
            </span>
            <img
              src={BRAND_LOGO_PATH}
              alt="Daily Bulletin"
              className="w-auto brightness-0 invert"
              style={{ height: compact ? '9px' : '19px' }}
            />
          </div>
        </div>
      </div>
    );
  }

  // Card 3: Full-bleed editorial gold left-aligned serif headline + white sub/source
  if (template === 'editorial-gold') {
    return (
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-black">
        {safeSrc ? (
          <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover" />
        ) : (
          photoFallback
        )}
        <div
          className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/78 to-transparent"
          style={{ height: '65%' }}
        />
        <div className="absolute inset-x-[6%] bottom-[13%] text-left">
          <div
            className="line-clamp-3 font-display font-bold leading-[1.12]"
            style={{ color: '#FDE678', fontSize: compact ? '10px' : '23px' }}
          >
            {displayHeadline}
          </div>
          <div
            className="mt-[4px] truncate font-display font-semibold text-white"
            style={{ fontSize: compact ? '6.5px' : '14.5px' }}
          >
            {kicker?.trim() || displayAuthor}
          </div>
        </div>
        <div className="absolute inset-x-[6%] bottom-[4%] flex items-center justify-between">
          <img
            src={BRAND_LOGO_PATH}
            alt="Daily Bulletin"
            className="w-auto brightness-0 invert"
            style={{ height: compact ? '9px' : '19px' }}
          />
          <span className="font-serif text-zinc-200" style={{ fontSize: compact ? '5px' : '10.5px' }}>
            {displayDate}
          </span>
        </div>
      </div>
    );
  }

  // Card 4: Quote Highlight Card (balanced centered strips + crisp anchored opening quote mark)
  if (template === 'quote-highlight') {
    const rawQuote = (quoteText || displayHeadline).trim();
    const targetChars = rawQuote.length > 150 ? 36 : rawQuote.length > 90 ? 32 : 28;
    const lines = splitQuoteBalancedLines(rawQuote, targetChars, 5);
    const displaySpeaker = (speakerName || displayAuthor).toUpperCase();

    return (
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-black">
        {safeSrc ? (
          <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
        ) : (
          photoFallback
        )}
        <div className="absolute inset-x-0 top-0 h-[22%] bg-gradient-to-b from-black/72 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/90 via-black/48 to-transparent" />

        {/* Clean top-right brand + section lockup */}
        <div className="absolute right-[5%] top-[4%] flex items-center gap-1.5">
          <img
            src={BRAND_LOGO_PATH}
            alt="Daily Bulletin"
            className="w-auto brightness-0 invert"
            style={{ height: compact ? '7px' : '13px' }}
          />
          <span className="h-2.5 w-px bg-white/45" aria-hidden="true" />
          <span
            className="font-sans font-extrabold tracking-tight text-white"
            style={{ fontSize: compact ? '6.5px' : '13px' }}
          >
            {(category || 'NEWS').toUpperCase()}
          </span>
        </div>

        {/* Perfectly balanced stacked crimson highlight strips */}
        <div className="absolute inset-x-[6%] bottom-[9.5%] flex flex-col items-center">
          <div className="relative flex max-w-[96%] flex-col items-center" style={{ gap: compact ? '2px' : '4px' }}>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute font-display font-black leading-none text-white drop-shadow"
              style={{
                fontSize: compact ? '22px' : '54px',
                top: compact ? '-15px' : '-35px',
                left: compact ? '-7px' : '-14px',
              }}
            >
              “
            </span>
            {lines.map((line, idx) => (
              <span
                key={idx}
                className="whitespace-nowrap rounded-[2px] bg-[#790026] font-sans font-bold leading-none text-white shadow-md"
                style={{
                  fontSize: compact ? '5.5px' : '12.5px',
                  padding: compact ? '2.5px 5px' : '5px 11px',
                }}
              >
                {line}
              </span>
            ))}
          </div>
          <div
            className="rounded-[2px] bg-[#FFD600] font-sans font-extrabold tracking-wide text-[#111] shadow-md"
            style={{
              marginTop: compact ? '5px' : '12px',
              fontSize: compact ? '5px' : '10px',
              padding: compact ? '2px 6px' : '4.5px 14px',
            }}
          >
            {displaySpeaker}
          </div>
        </div>

        <span
          className="absolute bottom-[2.2%] right-[5%] font-sans text-white/75"
          style={{ fontSize: compact ? '4px' : '8px' }}
        >
          {displayDate}
        </span>
      </div>
    );
  }

  // Card 5: Split Dark Report (kicker + orange-red line + bold white headline)
  if (template === 'split-flame') {
    return (
      <div className="flex aspect-[4/5] w-full flex-col overflow-hidden bg-[#050814]">
        <div className="relative h-[49%] w-full overflow-hidden bg-[#1e1016]">
          {safeSrc ? (
            <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover" />
          ) : (
            photoFallback
          )}
        </div>
        <div className="flex flex-1 flex-col justify-between px-[6%] pb-[4.5%] pt-[7%]">
          <div className="my-auto text-center">
            <div className="font-serif font-medium text-slate-100" style={{ fontSize: compact ? '5px' : '11px' }}>
              {displayKicker}
            </div>
            <div
              className="mt-[4px] font-display font-bold leading-[1.18]"
              style={{ color: '#F04E1F', fontSize: compact ? '7px' : '15px' }}
            >
              {lead}
            </div>
            {highlight && (
              <div
                className="mt-[2px] line-clamp-2 font-display font-bold leading-[1.18] text-white"
                style={{ fontSize: compact ? '8px' : '17.5px' }}
              >
                {highlight}
              </div>
            )}
          </div>
          <div className="flex items-center justify-between">
            <span className="font-serif text-slate-300" style={{ fontSize: compact ? '5px' : '10.5px' }}>
              {displayDate}
            </span>
            <img
              src={BRAND_LOGO_PATH}
              alt="Daily Bulletin"
              className="w-auto brightness-0 invert"
              style={{ height: compact ? '9px' : '19px' }}
            />
          </div>
        </div>
      </div>
    );
  }

  // Card 6: White Broadsheet Crimson (top photo, pure white bottom, crimson headline + deck + author)
  if (template === 'white-crimson') {
    return (
      <div className="flex aspect-[4/5] w-full flex-col overflow-hidden border border-rule bg-white">
        <div className="relative h-[46%] w-full overflow-hidden bg-paper-soft">
          {safeSrc ? (
            <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
          ) : (
            photoFallback
          )}
        </div>
        <div className="flex flex-1 flex-col justify-between px-[6.5%] pb-[4.5%] pt-[6%]">
          <div>
            <h3
              className="line-clamp-3 font-sans font-extrabold leading-[1.12] tracking-tight text-bulletin"
              style={{ fontSize: compact ? '8.5px' : '19px' }}
            >
              {displayHeadline}
            </h3>
            {deck && (
              <p
                className="mt-[5px] line-clamp-2 font-sans font-medium leading-[1.35] text-ink"
                style={{ fontSize: compact ? '5px' : '11px' }}
              >
                {deck}
              </p>
            )}
            <div
              className="mt-[8px] font-sans font-semibold text-zinc-600"
              style={{ fontSize: compact ? '5px' : '10.5px' }}
            >
              {displayAuthor}
            </div>
          </div>
          <div className="flex items-center justify-between">
            <span className="font-sans font-medium text-ink-muted" style={{ fontSize: compact ? '5px' : '10px' }}>
              {displayDate}
            </span>
            <img
              src={BRAND_LOGO_PATH}
              alt="Daily Bulletin"
              className="w-auto"
              style={{ height: compact ? '9px' : '20px' }}
            />
          </div>
        </div>
      </div>
    );
  }

  // Card 7: top-dark-split (Inverted: dark top panel with logo/date/serif headline/deck + bottom photo)
  if (template === 'top-dark-split') {
    return (
      <div className="flex aspect-[4/5] w-full flex-col overflow-hidden bg-[#050814]">
        <div className="flex h-[46%] flex-col justify-between px-[6%] pb-[4%] pt-[4%]">
          <div className="flex items-center justify-between">
            <img
              src={BRAND_LOGO_PATH}
              alt="Daily Bulletin"
              className="w-auto brightness-0 invert"
              style={{ height: compact ? '9px' : '18px' }}
            />
            <span className="font-serif text-slate-200" style={{ fontSize: compact ? '4.8px' : '9.5px' }}>
              {displayDate}
            </span>
          </div>
          <div className="my-auto pt-[3%]">
            <h3
              className="line-clamp-3 font-display font-bold leading-[1.14] text-white"
              style={{ fontSize: compact ? '8.5px' : '19px' }}
            >
              {displayHeadline}
            </h3>
            {deck && (
              <p
                className="mt-[4px] line-clamp-2 font-serif leading-[1.3] text-slate-200"
                style={{ fontSize: compact ? '5px' : '10px' }}
              >
                {deck}
              </p>
            )}
          </div>
        </div>
        <div className="relative flex-1 overflow-hidden bg-[#1e1016]">
          {safeSrc ? (
            <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
          ) : (
            photoFallback
          )}
        </div>
      </div>
    );
  }

  // Card 8: BBC Crimson Block (broadcast red tab + dark panel + vertical red bar + solid crimson footer)
  if (template === 'bbc-crimson-block') {
    return (
      <div className="flex aspect-[4/5] w-full flex-col overflow-hidden bg-black">
        <div className="relative flex-1 overflow-hidden">
          {safeSrc ? (
            <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
          ) : (
            photoFallback
          )}
          <div className="absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/85 via-black/35 to-transparent" />
          <div className="absolute inset-x-[5.5%] bottom-[4%]">
            <span
              className="inline-block bg-bulletin font-sans font-extrabold tracking-wide text-white"
              style={{
                fontSize: compact ? '4.5px' : '9px',
                padding: compact ? '2px 5px' : '4px 10px',
              }}
            >
              {displayKicker.toUpperCase()}
            </span>
            <div className="relative bg-[#0a0a0e]/92 px-[5%] py-[5%]" style={{ borderLeft: compact ? '3px solid #790026' : '5px solid #790026' }}>
              <h3
                className="line-clamp-3 font-sans font-extrabold leading-[1.16] text-white"
                style={{ fontSize: compact ? '8px' : '17.5px' }}
              >
                {displayHeadline}
              </h3>
            </div>
          </div>
        </div>
        <div className="flex h-[8.2%] shrink-0 items-center justify-between bg-bulletin px-[5.5%]">
          <img
            src={BRAND_LOGO_PATH}
            alt="Daily Bulletin"
            className="w-auto brightness-0 invert"
            style={{ height: compact ? '9px' : '18px' }}
          />
          <span className="font-sans font-semibold text-white/95" style={{ fontSize: compact ? '4.5px' : '9.5px' }}>
            {displayDate}
          </span>
        </div>
      </div>
    );
  }

  // Card 9: Minimal Editorial (warm Swiss gallery frame)
  if (template === 'minimal-editorial') {
    return (
      <div className="aspect-[4/5] w-full overflow-hidden bg-[#FAF8F6] p-[3.2%]">
        <div className="flex h-full w-full flex-col justify-between border border-[#DDD6D2] px-[4%] py-[3.8%]">
          <div>
            <div className="flex items-center justify-between border-b border-[#D6CECA] pb-[3%]">
              <img
                src={BRAND_LOGO_PATH}
                alt="Daily Bulletin"
                className="w-auto"
                style={{ height: compact ? '8.5px' : '18px' }}
              />
              <div className="text-right">
                <div className="font-sans font-bold tracking-wider text-bulletin" style={{ fontSize: compact ? '4px' : '8px' }}>
                  {displayKicker.toUpperCase()}
                </div>
                <div className="font-sans font-medium text-ink-muted" style={{ fontSize: compact ? '3.8px' : '7.5px' }}>
                  {displayDate}
                </div>
              </div>
            </div>
            <div className="mt-[4%] aspect-[16/10] w-full overflow-hidden border border-[#D6CECA] bg-paper-soft">
              {safeSrc ? (
                <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
              ) : (
                photoFallback
              )}
            </div>
            <div className="mt-[4%] h-[2px] w-[10%] bg-bulletin" />
            <h3
              className="mt-[3%] line-clamp-3 font-display font-bold leading-[1.16] text-[#141416]"
              style={{ fontSize: compact ? '8.2px' : '17.5px' }}
            >
              {displayHeadline}
            </h3>
            {deck && (
              <p
                className="mt-[3%] line-clamp-2 font-serif leading-[1.32] text-[#4B4B52]"
                style={{ fontSize: compact ? '4.8px' : '10px' }}
              >
                {deck}
              </p>
            )}
          </div>
          <div className="flex items-center justify-between border-t border-[#D6CECA] pt-[3%]">
            <span className="truncate font-sans font-semibold text-ink" style={{ fontSize: compact ? '4.2px' : '8.5px' }}>
              {displayAuthor}
            </span>
            <span className="shrink-0 font-sans font-medium tracking-wider text-ink-muted" style={{ fontSize: compact ? '3.8px' : '7.5px' }}>
              ENGLISH NEWS
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Card 10: modern-glass-wire (Satin Magazine Overlay with translucent card)
  if (template === 'modern-glass-wire') {
    return (
      <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#0a0c12]">
        {safeSrc ? (
          <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
        ) : (
          photoFallback
        )}
        <div className="absolute inset-x-0 top-0 h-[22%] bg-gradient-to-b from-[#080a12]/75 to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[62%] bg-gradient-to-t from-[#080a12]/90 via-[#080a12]/40 to-transparent" />

        <div className="absolute inset-x-[6%] top-[4%] flex items-center justify-between border-b border-white/25 pb-[2.5%]">
          <img
            src={BRAND_LOGO_PATH}
            alt="Daily Bulletin"
            className="w-auto brightness-0 invert"
            style={{ height: compact ? '8.5px' : '17px' }}
          />
          <span className="font-sans font-bold tracking-wider text-white" style={{ fontSize: compact ? '4.5px' : '9px' }}>
            {displayKicker.toUpperCase()}
          </span>
        </div>

        <div
          className="absolute inset-x-[5%] bottom-[4.5%] border border-white/25 bg-[#0c0e16]/82 backdrop-blur-sm"
          style={{
            borderRadius: compact ? '6px' : '12px',
            padding: compact ? '7px 8px' : '16px 18px',
          }}
        >
          <div className="bg-bulletin" style={{ width: compact ? '14px' : '28px', height: compact ? '2px' : '3px', borderRadius: '2px' }} />
          <h3
            className="mt-[4%] line-clamp-3 font-display font-bold leading-[1.18] text-white"
            style={{ fontSize: compact ? '8px' : '17px' }}
          >
            {displayHeadline}
          </h3>
          {deck && (
            <p
              className="mt-[3%] line-clamp-2 font-serif leading-[1.32] text-slate-200"
              style={{ fontSize: compact ? '4.6px' : '9.5px' }}
            >
              {deck}
            </p>
          )}
          <div className="mt-[5%] flex items-center justify-between border-t border-white/20 pt-[3.5%]">
            <span className="truncate font-sans font-semibold text-slate-100" style={{ fontSize: compact ? '4.2px' : '8.5px' }}>
              {displayAuthor}
            </span>
            <span className="shrink-0 font-sans font-medium text-slate-300" style={{ fontSize: compact ? '4px' : '8.2px' }}>
              {displayDate}
            </span>
          </div>
        </div>
      </div>
    );
  }

  // Card 11: qr-crimson-frame (4:5 curved crimson panel + rounded headline box + black footer + live scannable QR code)
  return (
    <div className="relative aspect-[4/5] w-full overflow-hidden bg-[#030305]">
      {/* Upper photo */}
      <div className="absolute inset-x-0 top-0 h-[55%] overflow-hidden bg-[#2b0410]">
        {safeSrc ? (
          <img src={safeSrc} alt={displayHeadline} className="h-full w-full object-cover object-top" />
        ) : (
          photoFallback
        )}
        <div
          className="absolute inset-x-0 bottom-0 h-[46%]"
          style={{
            background:
              'linear-gradient(to bottom, rgba(121,0,38,0) 0%, rgba(121,0,38,0.65) 55%, #790026 100%)',
          }}
        />
      </div>

      {/* Curved crimson body sweeping cleanly over black footer */}
      <svg
        viewBox="0 0 1080 650"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[48.2%] w-full"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#790026" />
            <stop offset="60%" stopColor="#640020" />
            <stop offset="100%" stopColor="#470016" />
          </linearGradient>
        </defs>
        <path
          d="M0,0 L1080,0 L1080,386 C960,386 860,522 700,522 L0,522 Z"
          fill={`url(#${gradId})`}
        />
      </svg>

      {/* Date top-left above rounded frame */}
      <div
        className="absolute left-[5.4%] top-[52.3%] font-serif font-medium text-white/95"
        style={{ fontSize: compact ? '4.8px' : '10.5px' }}
      >
        {displayDate}
      </div>

      {/* Subtle rounded editorial frame with centered crisp white headline */}
      <div
        className="absolute inset-x-[4.5%] top-[55.8%] flex h-[28.3%] items-center justify-center border border-white/25 px-[5%]"
        style={{ borderRadius: compact ? '5px' : '11px' }}
      >
        <h3
          className="line-clamp-3 text-center font-display font-bold leading-[1.22] text-white"
          style={{ fontSize: compact ? '8px' : '17.5px' }}
        >
          {displayHeadline}
        </h3>
      </div>

      {/* Bottom black footer bar: White logo left + CTA center */}
      <div className="absolute bottom-[3.2%] left-[5%] flex w-[62%] items-center justify-between">
        <img
          src={BRAND_LOGO_PATH}
          alt="Daily Bulletin"
          className="w-auto brightness-0 invert"
          style={{ height: compact ? '9px' : '19px' }}
        />
        <span
          className="font-sans font-bold tracking-tight text-white"
          style={{ fontSize: compact ? '5px' : '11px' }}
        >
          Details in comment
        </span>
      </div>

      {/* Right real scannable QR code */}
      <div className="absolute bottom-[2%] right-[4%] flex flex-col items-center">
        <div
          className="mb-[2px] text-center font-sans font-semibold leading-[1.12] text-white/95"
          style={{ fontSize: compact ? '3.4px' : '6.8px' }}
        >
          Scan to read
          <br />
          full story
        </div>
        <div
          className="overflow-hidden bg-white shadow-lg"
          style={{
            width: compact ? '31px' : '72px',
            height: compact ? '31px' : '72px',
            padding: compact ? '2px' : '4px',
            borderRadius: compact ? '3px' : '6px',
          }}
        >
          {qrSrc ? (
            <img
              src={qrSrc}
              alt="Article QR code"
              className="h-full w-full object-contain [image-rendering:pixelated]"
            />
          ) : (
            <div className="h-full w-full bg-zinc-200" />
          )}
        </div>
      </div>
    </div>
  );
}
