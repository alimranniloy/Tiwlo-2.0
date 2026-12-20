import QRCode from 'qrcode';
import { BRAND_LOGO_PATH, type CardTemplateId } from '../types/news';

export interface CardRenderInput {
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
  purpose?: 'download' | 'facebook';
}

export interface RenderedCardResult {
  dataUrl: string;
  width: number;
  height: number;
  scale: number;
}

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1350; // Exact 4:5 Facebook portrait coordinate space
const CRIMSON = '#790026';
const DEEP_DARK = '#050814';
const MINT = '#2EE6B8';
const YELLOW = '#FFE600';
const SPEAKER_YELLOW = '#FFD600';
const GOLD = '#FDE678';
const FLAME = '#F04E1F';
const INK = '#141416';
const MUTED = '#5A5A63';

export function formatTodayCardDate(): string {
  return new Date().toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

export function slugifyForCardUrl(text?: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 72);
}

/**
 * Generates the canonical article link encoded into the QR code on news cards.
 */
export function buildArticleShareUrl(
  slugOrHeadline?: string,
  explicitUrl?: string,
): string {
  const manual = (explicitUrl || '').trim();
  if (manual && /^https?:\/\//i.test(manual)) {
    return manual;
  }
  const raw = String(slugOrHeadline || '').trim();
  const slug = /^[a-z0-9-]+$/i.test(raw)
    ? raw
    : slugifyForCardUrl(raw) || 'latest-news';
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://dailybulletin.site';
  return `${origin}/article/${encodeURIComponent(slug)}`;
}

/**
 * Produces a crisp, genuinely scannable QR code PNG data URL.
 */
export async function generateQrDataUrl(url: string, sizePx = 768): Promise<string> {
  return QRCode.toDataURL(url, {
    errorCorrectionLevel: 'M',
    margin: 1,
    width: sizePx,
    color: {
      dark: '#000000',
      light: '#FFFFFF',
    },
  });
}

/**
 * Splits a headline automatically into a normal lead phrase and a highlighted phrase,
 * or honors an explicit custom highlight override entered by the reporter/editor.
 */
export function splitHeadlineParts(
  headline: string,
  customHighlight?: string,
): { lead: string; highlight: string } {
  const clean = headline.trim() || 'Breaking News Headline';
  const custom = (customHighlight || '').trim();
  if (custom) {
    const idx = clean.toLowerCase().indexOf(custom.toLowerCase());
    if (idx > 0) {
      return {
        lead: clean.slice(0, idx).trim(),
        highlight: clean.slice(idx).trim(),
      };
    }
    return { lead: clean, highlight: custom };
  }

  const words = clean.split(/\s+/);
  if (words.length <= 2) {
    return { lead: words[0] || clean, highlight: words.slice(1).join(' ') };
  }

  const targetLen = clean.length * 0.54;
  let running = 0;
  let splitIdx = Math.ceil(words.length / 2);
  for (let i = 0; i < words.length - 1; i++) {
    running += words[i].length + 1;
    if (running >= targetLen) {
      splitIdx = i + 1;
      break;
    }
  }
  splitIdx = Math.max(1, Math.min(words.length - 1, splitIdx));
  return {
    lead: words.slice(0, splitIdx).join(' '),
    highlight: words.slice(splitIdx).join(' '),
  };
}

/**
 * Shared balanced line wrapper (no lonely orphan word on the last line) used by both
 * the high-resolution canvas renderer and the live HTML preview for the Quote card.
 */
export function splitQuoteBalancedLines(
  text: string,
  targetCharsPerLine = 32,
  maxLines = 5,
): string[] {
  const clean = text.replace(/^[“"'\s]+|[”"'\s]+$/g, '').replace(/\s+/g, ' ').trim();
  if (!clean) return ['Add a quote to preview'];

  const words = clean.split(' ');
  const estimatedLines = Math.max(
    1,
    Math.min(maxLines, Math.ceil(clean.length / targetCharsPerLine)),
  );
  const idealWidth = clean.length / estimatedLines;
  const lines: string[] = [];
  let current = '';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const remainingLines = maxLines - lines.length;
    const candidate = current ? `${current} ${word}` : word;

    if (!current) {
      current = word;
      continue;
    }

    const willOverflow = candidate.length > targetCharsPerLine + 4;
    const balancedBreak =
      lines.length < estimatedLines - 1 &&
      Math.abs(current.length - idealWidth) <= Math.abs(candidate.length - idealWidth);

    if (remainingLines > 1 && (willOverflow || balancedBreak)) {
      lines.push(current);
      current = word;
    } else if (remainingLines === 1 && candidate.length > targetCharsPerLine + 10) {
      current = `${current.replace(/[.,;:!?-]+$/, '')}…`;
      break;
    } else {
      current = candidate;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  x: number,
  y: number,
  w: number,
  h: number,
  focusTop = false,
) {
  if (!img) {
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, '#1e1016');
    grad.addColorStop(1, '#3d0819');
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);
    return;
  }
  const imgRatio = img.width / img.height;
  const boxRatio = w / h;
  let sx = 0;
  let sy = 0;
  let sw = img.width;
  let sh = img.height;
  if (imgRatio > boxRatio) {
    sw = img.height * boxRatio;
    sx = (img.width - sw) / 2;
  } else {
    sh = img.width / boxRatio;
    sy = focusTop ? Math.max(0, (img.height - sh) * 0.16) : (img.height - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawSmoothScrim(
  ctx: CanvasRenderingContext2D,
  yStart: number,
  yEnd: number,
  maxAlpha: number,
  rgb = '0, 0, 0',
  direction: 'up' | 'down' = 'up',
) {
  const grad = ctx.createLinearGradient(0, yStart, 0, yEnd);
  const stops = [0, 0.18, 0.36, 0.54, 0.72, 0.86, 1];
  for (const t of stops) {
    // Cubic ease-in-out curve to prevent gradient banding
    const eased =
      direction === 'up'
        ? t * t * (3 - 2 * t)
        : (1 - t) * (1 - t) * (3 - 2 * (1 - t));
    grad.addColorStop(t, `rgba(${rgb}, ${(eased * maxAlpha).toFixed(3)})`);
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, Math.min(yStart, yEnd), CARD_WIDTH, Math.abs(yEnd - yStart));
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  let truncated = false;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      if (lines.length === maxLines) {
        truncated = true;
        current = '';
        break;
      }
      current = word;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  if (truncated && lines.length > 0) {
    lines[lines.length - 1] = `${lines[lines.length - 1].replace(/[.,;:!?-]+$/, '')}…`;
  }
  return lines;
}

function drawFittedLines(
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  startY: number,
  lineHeight: number,
  align: CanvasTextAlign = 'left',
) {
  ctx.textAlign = align;
  lines.forEach((line, i) => {
    ctx.fillText(line, x, startY + i * lineHeight);
  });
  ctx.textAlign = 'left';
}

function drawLogo(
  ctx: CanvasRenderingContext2D,
  logo: HTMLImageElement | null,
  anchorX: number,
  topY: number,
  height: number,
  renderScale: number,
  options: { invertToWhite?: boolean; alignRight?: boolean } = {},
) {
  const { invertToWhite = false, alignRight = false } = options;
  if (!logo) {
    ctx.font = `700 ${Math.round(height * 0.72)}px "Playfair Display", Georgia, serif`;
    ctx.fillStyle = invertToWhite ? '#FFFFFF' : CRIMSON;
    ctx.textAlign = alignRight ? 'right' : 'left';
    ctx.fillText('Daily Bulletin', anchorX, topY + height * 0.78);
    ctx.textAlign = 'left';
    return;
  }
  const width = (logo.width / logo.height) * height;
  const x = alignRight ? anchorX - width : anchorX;
  if (invertToWhite) {
    // Supersample inverted logo at active renderScale so it stays razor-sharp at 8K
    const tempScale = Math.min(renderScale, 4);
    const temp = document.createElement('canvas');
    temp.width = Math.max(1, Math.round(width * tempScale));
    temp.height = Math.max(1, Math.round(height * tempScale));
    const tctx = temp.getContext('2d');
    if (tctx) {
      tctx.imageSmoothingEnabled = true;
      tctx.imageSmoothingQuality = 'high';
      tctx.drawImage(logo, 0, 0, temp.width, temp.height);
      tctx.globalCompositeOperation = 'source-in';
      tctx.fillStyle = '#FFFFFF';
      tctx.fillRect(0, 0, temp.width, temp.height);
      ctx.drawImage(temp, x, topY, width, height);
      return;
    }
  }
  ctx.drawImage(logo, x, topY, width, height);
}

function pickHeadlineFontSize(
  textLength: number,
  large: number,
  medium: number,
  small: number,
): number {
  if (textLength <= 48) return large;
  if (textLength <= 78) return medium;
  return small;
}

function drawCardScene(
  ctx: CanvasRenderingContext2D,
  input: CardRenderInput,
  photo: HTMLImageElement | null,
  logo: HTMLImageElement | null,
  qrImg: HTMLImageElement | null,
  renderScale: number,
) {
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.textBaseline = 'alphabetic';

  const dateText = input.date?.trim() || formatTodayCardDate();
  const headline = input.headline.trim() || 'Headline will appear here';
  const deck = input.deck?.trim() || '';
  const kicker = input.kicker?.trim() || input.category || 'News';
  const author = input.author?.trim() || 'Daily Bulletin Desk';
  const { lead, highlight } = splitHeadlineParts(headline, input.highlightText);

  if (input.template === 'gradient-mint') {
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, CARD_HEIGHT);
    drawSmoothScrim(ctx, 430, CARD_HEIGHT, 0.98, '0, 0, 0', 'up');

    const fontSize = pickHeadlineFontSize(headline.length, 56, 48, 42);
    const lineHeight = Math.round(fontSize * 1.24);
    ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;

    const leadLines = wrapLines(ctx, lead, CARD_WIDTH - 132, 2);
    const hlLines = highlight ? wrapLines(ctx, highlight, CARD_WIDTH - 132, 2) : [];
    const totalLines = leadLines.length + hlLines.length;
    const blockBottom = 1142;
    const startY = blockBottom - (totalLines - 1) * lineHeight;

    ctx.fillStyle = '#FFFFFF';
    drawFittedLines(ctx, leadLines, CARD_WIDTH / 2, startY, lineHeight, 'center');
    ctx.fillStyle = MINT;
    drawFittedLines(
      ctx,
      hlLines,
      CARD_WIDTH / 2,
      startY + leadLines.length * lineHeight,
      lineHeight,
      'center',
    );

    ctx.fillStyle = '#D4D4D8';
    ctx.font = '400 28px "Source Serif 4", Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText(dateText, 68, 1266);
    drawLogo(ctx, logo, CARD_WIDTH - 68, 1226, 48, renderScale, {
      invertToWhite: true,
      alignRight: true,
    });
    return;
  }

  if (input.template === 'split-yellow') {
    const splitY = 675;
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, splitY, true);

    ctx.fillStyle = DEEP_DARK;
    ctx.fillRect(0, splitY, CARD_WIDTH, CARD_HEIGHT - splitY);

    const fontSize = pickHeadlineFontSize(headline.length, 56, 48, 42);
    const lineHeight = Math.round(fontSize * 1.26);
    ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;

    const leadLines = wrapLines(ctx, lead, CARD_WIDTH - 124, 2);
    const hlLines = highlight ? wrapLines(ctx, highlight, CARD_WIDTH - 124, 2) : [];
    const totalLines = leadLines.length + hlLines.length;
    const centerY = splitY + 258;
    const startY = centerY - ((totalLines - 1) * lineHeight) / 2;

    ctx.fillStyle = '#FFFFFF';
    drawFittedLines(ctx, leadLines, CARD_WIDTH / 2, startY, lineHeight, 'center');
    ctx.fillStyle = YELLOW;
    drawFittedLines(
      ctx,
      hlLines,
      CARD_WIDTH / 2,
      startY + leadLines.length * lineHeight,
      lineHeight,
      'center',
    );

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '400 28px "Source Serif 4", Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText(dateText, 68, 1266);
    drawLogo(ctx, logo, CARD_WIDTH - 68, 1226, 48, renderScale, {
      invertToWhite: true,
      alignRight: true,
    });
    return;
  }

  if (input.template === 'editorial-gold') {
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, CARD_HEIGHT);
    drawSmoothScrim(ctx, 480, CARD_HEIGHT, 1.0, '0, 0, 0', 'up');

    const fontSize = pickHeadlineFontSize(headline.length, 74, 62, 52);
    const lineHeight = Math.round(fontSize * 1.12);
    ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;

    const hlLines = wrapLines(ctx, headline, CARD_WIDTH - 136, 3);
    const subText = input.kicker?.trim() || author;
    const subY = 1142;
    const startY = subY - 64 - (hlLines.length - 1) * lineHeight;

    ctx.fillStyle = GOLD;
    drawFittedLines(ctx, hlLines, 68, startY, lineHeight, 'left');

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '600 44px "Playfair Display", Georgia, serif';
    ctx.textAlign = 'left';
    const subLines = wrapLines(ctx, subText, CARD_WIDTH - 136, 1);
    if (subLines[0]) ctx.fillText(subLines[0], 68, subY);

    drawLogo(ctx, logo, 68, 1226, 48, renderScale, {
      invertToWhite: true,
      alignRight: false,
    });
    ctx.fillStyle = '#E5E7EB';
    ctx.font = '400 28px "Source Serif 4", Georgia, serif';
    ctx.textAlign = 'right';
    ctx.fillText(dateText, CARD_WIDTH - 68, 1266);
    ctx.textAlign = 'left';
    return;
  }

  if (input.template === 'quote-highlight') {
    // Magazine-grade Quote Card: balanced centered strips, crisp anchored “ quote mark, speaker badge
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, CARD_HEIGHT, true);
    drawSmoothScrim(ctx, 0, 290, 0.72, '0, 0, 0', 'down');
    drawSmoothScrim(ctx, 560, CARD_HEIGHT, 0.88, '0, 0, 0', 'up');

    // Clean top-right brand + section lockup
    const deskName = (input.category || 'NEWS').toUpperCase();
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '800 38px "Public Sans", sans-serif';
    ctx.fillText(deskName, CARD_WIDTH - 56, 84);
    const deskW = ctx.measureText(deskName).width;
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.fillRect(CARD_WIDTH - 56 - deskW - 18, 52, 2, 36);
    drawLogo(ctx, logo, CARD_WIDTH - 56 - deskW - 34, 52, 36, renderScale, {
      invertToWhite: true,
      alignRight: true,
    });
    ctx.textAlign = 'left';

    const rawQuote = (input.quoteText || headline).replace(/^[“"']+|[”"']+$/g, '').trim();
    const targetChars = rawQuote.length > 150 ? 36 : rawQuote.length > 90 ? 32 : 28;
    const balancedLines = splitQuoteBalancedLines(rawQuote, targetChars, 5);
    const fontSize =
      balancedLines.length >= 5
        ? 36
        : balancedLines.length === 4
          ? 40
          : rawQuote.length > 80
            ? 42
            : 46;

    ctx.font = `700 ${fontSize}px "Public Sans", sans-serif`;
    const maxLineTextW = Math.max(
      ...balancedLines.map((line) => ctx.measureText(line).width),
      200,
    );
    const safeScale =
      maxLineTextW > CARD_WIDTH - 170 ? (CARD_WIDTH - 170) / maxLineTextW : 1;
    const finalFont = Math.floor(fontSize * safeScale);
    ctx.font = `700 ${finalFont}px "Public Sans", sans-serif`;

    const stripH = Math.round(finalFont * 1.48);
    const stripGap = 10;
    const padX = 28;
    const totalHeight = balancedLines.length * stripH + (balancedLines.length - 1) * stripGap;

    const speakerBarH = 58;
    const speakerBarY = 1206;
    const quoteBottomY = speakerBarY - 34;
    const quoteTopY = quoteBottomY - totalHeight;

    // Measure first strip so the giant quotation mark sits neatly above-left of it
    const boxMetrics = balancedLines.map((line) => {
      const textW = ctx.measureText(line).width;
      const boxW = Math.min(CARD_WIDTH - 104, textW + padX * 2);
      return { line, boxW, boxX: (CARD_WIDTH - boxW) / 2 };
    });

    const firstBox = boxMetrics[0];
    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 4;
    ctx.font = '900 156px "Playfair Display", Georgia, serif';
    ctx.textAlign = 'left';
    const quoteMarkX = Math.max(46, firstBox.boxX - 24);
    const quoteMarkY = quoteTopY + 14;
    ctx.fillText('“', quoteMarkX, quoteMarkY);
    ctx.restore();

    // Draw uniformly spaced crisp crimson strips
    ctx.font = `700 ${finalFont}px "Public Sans", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    boxMetrics.forEach((m, idx) => {
      const boxY = quoteTopY + idx * (stripH + stripGap);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.32)';
      ctx.shadowBlur = 16;
      ctx.shadowOffsetY = 4;
      ctx.fillStyle = CRIMSON;
      drawRoundedRect(ctx, m.boxX, boxY, m.boxW, stripH, 4);
      ctx.fill();
      ctx.restore();

      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(m.line, CARD_WIDTH / 2, boxY + stripH / 2 + 1);
    });

    // Centered crisp yellow speaker name badge
    const speaker = (input.speakerName || author).toUpperCase();
    ctx.font = '800 28px "Public Sans", sans-serif';
    const spW = Math.min(CARD_WIDTH - 160, ctx.measureText(speaker).width + 52);
    const spX = (CARD_WIDTH - spW) / 2;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,0.32)';
    ctx.shadowBlur = 14;
    ctx.shadowOffsetY = 4;
    ctx.fillStyle = SPEAKER_YELLOW;
    drawRoundedRect(ctx, spX, speakerBarY, spW, speakerBarH, 4);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = '#111111';
    ctx.fillText(speaker, CARD_WIDTH / 2, speakerBarY + speakerBarH / 2 + 1);

    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '500 22px "Public Sans", sans-serif';
    ctx.fillText(dateText, CARD_WIDTH - 56, 1308);
    ctx.textAlign = 'left';
    return;
  }

  if (input.template === 'split-flame') {
    const splitY = 665;
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, splitY);

    ctx.fillStyle = DEEP_DARK;
    ctx.fillRect(0, splitY, CARD_WIDTH, CARD_HEIGHT - splitY);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '600 30px "Source Serif 4", Georgia, serif';
    ctx.fillText(kicker, CARD_WIDTH / 2, splitY + 148);

    const hlSize = pickHeadlineFontSize(lead.length, 50, 44, 38);
    ctx.font = `700 ${hlSize}px "Playfair Display", Georgia, serif`;
    ctx.fillStyle = FLAME;
    const orangeLines = wrapLines(ctx, lead, CARD_WIDTH - 120, 1);
    if (orangeLines[0]) ctx.fillText(orangeLines[0], CARD_WIDTH / 2, splitY + 236);

    const restText = highlight || headline;
    const mainSize = pickHeadlineFontSize(restText.length, 58, 50, 42);
    const mainLH = Math.round(mainSize * 1.24);
    ctx.font = `700 ${mainSize}px "Playfair Display", Georgia, serif`;
    ctx.fillStyle = '#FFFFFF';
    const whiteLines = wrapLines(ctx, restText, CARD_WIDTH - 110, 2);
    drawFittedLines(ctx, whiteLines, CARD_WIDTH / 2, splitY + 322, mainLH, 'center');

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '400 28px "Source Serif 4", Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText(dateText, 68, 1266);
    drawLogo(ctx, logo, CARD_WIDTH - 68, 1226, 48, renderScale, {
      invertToWhite: true,
      alignRight: true,
    });
    return;
  }

  if (input.template === 'white-crimson') {
    const splitY = 620;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, splitY, true);

    const fontSize = pickHeadlineFontSize(headline.length, 62, 52, 46);
    const lineHeight = Math.round(fontSize * 1.14);
    ctx.font = `800 ${fontSize}px "Public Sans", sans-serif`;
    const hlLines = wrapLines(ctx, headline, CARD_WIDTH - 144, 3);

    const hlStartY = splitY + 118;
    ctx.fillStyle = CRIMSON;
    drawFittedLines(ctx, hlLines, 72, hlStartY, lineHeight, 'left');

    let nextY = hlStartY + hlLines.length * lineHeight + 18;
    if (deck) {
      ctx.fillStyle = INK;
      ctx.font = '500 32px "Public Sans", sans-serif';
      const deckLines = wrapLines(ctx, deck, CARD_WIDTH - 144, 2);
      drawFittedLines(ctx, deckLines, 72, nextY, 44, 'left');
      nextY += deckLines.length * 44 + 44;
    } else {
      nextY += 32;
    }

    ctx.fillStyle = '#4B5563';
    ctx.font = '600 30px "Public Sans", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(author, 72, Math.min(1152, nextY));

    ctx.fillStyle = MUTED;
    ctx.font = '500 28px "Public Sans", sans-serif';
    ctx.fillText(dateText, 72, 1266);
    drawLogo(ctx, logo, CARD_WIDTH - 72, 1222, 50, renderScale, {
      invertToWhite: false,
      alignRight: true,
    });
    return;
  }

  if (input.template === 'top-dark-split') {
    const splitY = 615;
    ctx.fillStyle = DEEP_DARK;
    ctx.fillRect(0, 0, CARD_WIDTH, splitY);

    drawLogo(ctx, logo, 68, 48, 46, renderScale, {
      invertToWhite: true,
      alignRight: false,
    });
    ctx.fillStyle = '#E2E8F0';
    ctx.font = '400 26px "Source Serif 4", Georgia, serif';
    ctx.textAlign = 'right';
    ctx.fillText(dateText, CARD_WIDTH - 68, 82);
    ctx.textAlign = 'left';

    const fontSize = pickHeadlineFontSize(headline.length, 62, 52, 45);
    const lineHeight = Math.round(fontSize * 1.15);
    ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;
    const hlLines = wrapLines(ctx, headline, CARD_WIDTH - 136, 4);

    const hlStartY = 188;
    ctx.fillStyle = '#FFFFFF';
    drawFittedLines(ctx, hlLines, 68, hlStartY, lineHeight, 'left');

    if (deck) {
      const deckY = hlStartY + hlLines.length * lineHeight + 18;
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '400 29px "Source Serif 4", Georgia, serif';
      const deckLines = wrapLines(ctx, deck, CARD_WIDTH - 136, 2);
      if (deckY < splitY - 26) {
        drawFittedLines(ctx, deckLines, 68, deckY, 39, 'left');
      }
    }

    drawCoverImage(ctx, photo, 0, splitY, CARD_WIDTH, CARD_HEIGHT - splitY, true);
    return;
  }

  if (input.template === 'bbc-crimson-block') {
    // Card 8: BBC News Broadcast Style — Full photo + bold broadcast block + crisp solid crimson footer
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, CARD_HEIGHT - 110, true);
    drawSmoothScrim(ctx, 480, CARD_HEIGHT - 110, 0.85, '6, 6, 10', 'up');

    const fontSize = pickHeadlineFontSize(headline.length, 58, 50, 44);
    const lineHeight = Math.round(fontSize * 1.18);
    ctx.font = `800 ${fontSize}px "Public Sans", sans-serif`;
    const hlLines = wrapLines(ctx, headline, CARD_WIDTH - 190, 3);
    const textBlockH = hlLines.length * lineHeight;

    const panelBottom = CARD_HEIGHT - 148;
    const panelPadY = 44;
    const panelH = textBlockH + panelPadY * 2;
    const panelTop = panelBottom - panelH;

    // Crimson category tab directly attached above top-left of headline panel
    const tabLabel = kicker.toUpperCase();
    ctx.font = '800 24px "Public Sans", sans-serif';
    const tabW = Math.min(460, ctx.measureText(tabLabel).width + 48);
    ctx.fillStyle = CRIMSON;
    ctx.fillRect(58, panelTop - 52, tabW, 52);
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.fillText(tabLabel, 82, panelTop - 25);
    ctx.textBaseline = 'alphabetic';

    // Deep broadcast slate headline panel with crisp vertical crimson broadcast bar
    ctx.fillStyle = 'rgba(10, 10, 14, 0.9)';
    ctx.fillRect(58, panelTop, CARD_WIDTH - 116, panelH);
    ctx.fillStyle = CRIMSON;
    ctx.fillRect(58, panelTop, 14, panelH);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${fontSize}px "Public Sans", sans-serif`;
    drawFittedLines(
      ctx,
      hlLines,
      102,
      panelTop + panelPadY + Math.round(fontSize * 0.84),
      lineHeight,
      'left',
    );

    // Solid BBC-style crimson footer bar
    ctx.fillStyle = CRIMSON;
    ctx.fillRect(0, CARD_HEIGHT - 110, CARD_WIDTH, 110);
    drawLogo(ctx, logo, 58, CARD_HEIGHT - 80, 48, renderScale, {
      invertToWhite: true,
      alignRight: false,
    });
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = '600 26px "Public Sans", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(dateText, CARD_WIDTH - 58, CARD_HEIGHT - 46);
    ctx.textAlign = 'left';
    return;
  }

  if (input.template === 'minimal-editorial') {
    // Card 9: Swiss / Monocle Minimal Magazine Graphic
    ctx.fillStyle = '#FAF8F6';
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    // Fine outer museum hairline frame
    ctx.strokeStyle = '#DDD6D2';
    ctx.lineWidth = 2;
    ctx.strokeRect(36, 36, CARD_WIDTH - 72, CARD_HEIGHT - 72);

    // Clean top bar
    drawLogo(ctx, logo, 78, 72, 46, renderScale, {
      invertToWhite: false,
      alignRight: false,
    });
    ctx.textAlign = 'right';
    ctx.fillStyle = CRIMSON;
    ctx.font = '700 22px "Public Sans", sans-serif';
    ctx.fillText(kicker.toUpperCase(), CARD_WIDTH - 78, 92);
    ctx.fillStyle = MUTED;
    ctx.font = '500 20px "Public Sans", sans-serif';
    ctx.fillText(dateText, CARD_WIDTH - 78, 120);
    ctx.textAlign = 'left';

    ctx.fillStyle = '#D6CECA';
    ctx.fillRect(78, 148, CARD_WIDTH - 156, 1.5);

    // Framed editorial photograph
    const imgX = 78;
    const imgY = 184;
    const imgW = CARD_WIDTH - 156;
    const imgH = 590;
    drawCoverImage(ctx, photo, imgX, imgY, imgW, imgH, true);
    ctx.strokeStyle = '#D6CECA';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(imgX, imgY, imgW, imgH);

    // Short refined crimson accent rule
    ctx.fillStyle = CRIMSON;
    ctx.fillRect(78, 822, 84, 5);

    const fontSize = pickHeadlineFontSize(headline.length, 58, 50, 44);
    const lineHeight = Math.round(fontSize * 1.18);
    ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;
    ctx.fillStyle = INK;
    const hlLines = wrapLines(ctx, headline, CARD_WIDTH - 156, 3);
    const hlStartY = 890;
    drawFittedLines(ctx, hlLines, 78, hlStartY, lineHeight, 'left');

    if (deck) {
      const deckY = hlStartY + hlLines.length * lineHeight + 18;
      ctx.fillStyle = '#4B4B52';
      ctx.font = '400 28px "Source Serif 4", Georgia, serif';
      const deckLines = wrapLines(ctx, deck, CARD_WIDTH - 156, 2);
      drawFittedLines(ctx, deckLines, 78, deckY, 39, 'left');
    }

    // Bottom Swiss footer bar
    ctx.fillStyle = '#D6CECA';
    ctx.fillRect(78, 1218, CARD_WIDTH - 156, 1.5);
    ctx.fillStyle = INK;
    ctx.font = '600 24px "Public Sans", sans-serif';
    ctx.fillText(author, 78, 1264);
    ctx.textAlign = 'right';
    ctx.fillStyle = MUTED;
    ctx.font = '500 21px "Public Sans", sans-serif';
    ctx.fillText('INDEPENDENT ENGLISH NEWS', CARD_WIDTH - 78, 1264);
    ctx.textAlign = 'left';
    return;
  }

  if (input.template === 'modern-glass-wire') {
    // Card 10: modern-glass-wire (Satin Magazine Overlay with crisp translucent hairline panel)
    drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, CARD_HEIGHT, true);
    drawSmoothScrim(ctx, 0, 260, 0.72, '8, 10, 18', 'down');
    drawSmoothScrim(ctx, 500, CARD_HEIGHT, 0.9, '8, 10, 18', 'up');

    drawLogo(ctx, logo, 64, 52, 42, renderScale, {
      invertToWhite: true,
      alignRight: false,
    });
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 22px "Public Sans", sans-serif';
    ctx.fillText(kicker.toUpperCase(), CARD_WIDTH - 64, 80);
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fillRect(64, 118, CARD_WIDTH - 128, 1);

    const fontSize = pickHeadlineFontSize(headline.length, 54, 46, 40);
    const lineHeight = Math.round(fontSize * 1.2);
    ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;
    const hlLines = wrapLines(ctx, headline, CARD_WIDTH - 196, 3);

    ctx.font = '400 27px "Source Serif 4", Georgia, serif';
    const deckLines = deck ? wrapLines(ctx, deck, CARD_WIDTH - 196, 2) : [];

    const innerPadX = 42;
    const innerPadY = 44;
    const contentH =
      hlLines.length * lineHeight +
      (deckLines.length > 0 ? 32 + deckLines.length * 38 : 0) +
      62;
    const cardBottom = CARD_HEIGHT - 64;
    const cardH = contentH + innerPadY * 2;
    const cardTop = cardBottom - cardH;
    const cardX = 56;
    const cardW = CARD_WIDTH - 112;

    ctx.save();
    ctx.fillStyle = 'rgba(12, 14, 22, 0.80)';
    drawRoundedRect(ctx, cardX, cardTop, cardW, cardH, 16);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = CRIMSON;
    drawRoundedRect(ctx, cardX + innerPadX, cardTop + innerPadY - 10, 68, 5, 3);
    ctx.fill();

    const hlStart = cardTop + innerPadY + Math.round(fontSize * 0.96);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;
    drawFittedLines(ctx, hlLines, cardX + innerPadX, hlStart, lineHeight, 'left');

    if (deckLines.length > 0) {
      ctx.fillStyle = '#E2E8F0';
      ctx.font = '400 27px "Source Serif 4", Georgia, serif';
      drawFittedLines(
        ctx,
        deckLines,
        cardX + innerPadX,
        hlStart + hlLines.length * lineHeight + 12,
        38,
        'left',
      );
    }

    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(cardX + innerPadX, cardBottom - 68, cardW - innerPadX * 2, 1);

    ctx.fillStyle = '#F1F5F9';
    ctx.font = '600 22px "Public Sans", sans-serif';
    ctx.fillText(author, cardX + innerPadX, cardBottom - 32);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 22px "Public Sans", sans-serif';
    ctx.fillText(dateText, cardX + cardW - innerPadX, cardBottom - 32);
    ctx.textAlign = 'left';
    return;
  }

  // Card 11: qr-crimson-frame (4:5 portrait matching the user's attached curved crimson + black footer + QR design)
  // 1. Deep black base footer canvas
  ctx.fillStyle = '#030305';
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

  // 2. Upper photograph (0..740px)
  drawCoverImage(ctx, photo, 0, 0, CARD_WIDTH, 740, true);

  // 3. Silky smooth crimson fade from transparent over photo into rich deep #790026
  const photoFade = ctx.createLinearGradient(0, 480, 0, 725);
  photoFade.addColorStop(0, 'rgba(121, 0, 38, 0)');
  photoFade.addColorStop(0.28, 'rgba(121, 0, 38, 0.25)');
  photoFade.addColorStop(0.58, 'rgba(121, 0, 38, 0.78)');
  photoFade.addColorStop(0.84, 'rgba(121, 0, 38, 0.96)');
  photoFade.addColorStop(1, CRIMSON);
  ctx.fillStyle = photoFade;
  ctx.fillRect(0, 480, CARD_WIDTH, 250);

  // 4. Sweeping crimson panel with curved bottom-right cutout over black footer
  const crimsonGrad = ctx.createLinearGradient(0, 700, 0, 1245);
  crimsonGrad.addColorStop(0, CRIMSON);
  crimsonGrad.addColorStop(0.55, '#640020');
  crimsonGrad.addColorStop(1, '#470016');

  ctx.save();
  ctx.fillStyle = crimsonGrad;
  ctx.beginPath();
  ctx.moveTo(0, 700);
  ctx.lineTo(CARD_WIDTH, 700);
  // Drop along right side stopping higher to give space for QR code & helper caption
  ctx.lineTo(CARD_WIDTH, 1086);
  // Smooth signature S-curve sweeping down toward bottom footer at x=730
  ctx.bezierCurveTo(960, 1086, 860, 1222, 700, 1222);
  ctx.lineTo(0, 1222);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // 5. Crisp date top-left inside crimson band above headline frame
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.font = '500 28px "Source Serif 4", Georgia, serif';
  ctx.textAlign = 'left';
  ctx.fillText(dateText, 58, 728);

  // 6. Subtle rounded inner editorial border frame around centered headline
  const frameX = 48;
  const frameY = 754;
  const frameW = CARD_WIDTH - 96;
  const frameH = 382;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, frameX, frameY, frameW, frameH, 24);
  ctx.stroke();
  ctx.restore();

  // 7. Centered bold crisp white headline inside frame (never colliding with QR code)
  const fontSize = pickHeadlineFontSize(headline.length, 56, 48, 42);
  const lineHeight = Math.round(fontSize * 1.24);
  ctx.font = `700 ${fontSize}px "Playfair Display", Georgia, serif`;
  ctx.fillStyle = '#FFFFFF';
  const hlLines = wrapLines(ctx, headline, frameW - 104, 3);
  const textBlockH = hlLines.length * lineHeight;
  const textCenterY = frameY + frameH / 2 - 12;
  const firstLineY = textCenterY - textBlockH / 2 + Math.round(fontSize * 0.8);
  drawFittedLines(ctx, hlLines, CARD_WIDTH / 2, firstLineY, lineHeight, 'center');

  // 8. Bottom black footer bar: White Daily Bulletin Logo (left) + CTA text (center)
  drawLogo(ctx, logo, 54, 1262, 48, renderScale, {
    invertToWhite: true,
    alignRight: false,
  });

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 30px "Public Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Details in comment', 515, 1296);
  ctx.textAlign = 'left';

  // 9. Right QR Code module with clean helper label nested on the black corner curve
  const qrSize = 186;
  const qrPad = 10;
  const qrBoxSize = qrSize + qrPad * 2;
  const qrBoxX = CARD_WIDTH - qrBoxSize - 44;
  const qrBoxY = CARD_HEIGHT - qrBoxSize - 26;

  ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
  ctx.font = '600 17px "Public Sans", sans-serif';
  ctx.textAlign = 'center';
  const qrCenterX = qrBoxX + qrBoxSize / 2;
  ctx.fillText('Scan to read', qrCenterX, qrBoxY - 30);
  ctx.fillText('full story', qrCenterX, qrBoxY - 10);
  ctx.textAlign = 'left';

  // Crisp white backing pad for maximum phone scanner contrast
  ctx.save();
  ctx.fillStyle = '#FFFFFF';
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 4;
  drawRoundedRect(ctx, qrBoxX, qrBoxY, qrBoxSize, qrBoxSize, 10);
  ctx.fill();
  ctx.restore();

  if (qrImg) {
    ctx.save();
    ctx.imageSmoothingEnabled = false; // Keep QR code matrix modules 100% razor-sharp at 8K
    ctx.drawImage(qrImg, qrBoxX + qrPad, qrBoxY + qrPad, qrSize, qrSize);
    ctx.restore();
  }
}

/**
 * Renders an ultra-sharp PNG news card with automatic 8K-class supersampling for downloads
 * (6480×8100 → graceful fallback to 4320×5400 → 3240×4050 → 2160×2700 if memory-limited),
 * and crisp 2160×2700 resolution for Facebook Graph API uploads.
 */
export async function renderNewsCardWithInfo(
  input: CardRenderInput,
): Promise<RenderedCardResult> {
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly
    }
  }

  let qrPromise: Promise<HTMLImageElement | null> = Promise.resolve(null);
  if (input.template === 'qr-crimson-frame') {
    const shareUrl = buildArticleShareUrl(input.articleSlug || input.headline, input.articleUrl);
    qrPromise = generateQrDataUrl(shareUrl, 1024)
      .then((qrDataUrl) => loadImage(qrDataUrl))
      .catch(() => null);
  }

  const [photo, logo, qrImg] = await Promise.all([
    input.imageUrl ? loadImage(input.imageUrl) : Promise.resolve(null),
    loadImage(BRAND_LOGO_PATH),
    qrPromise,
  ]);

  const candidateScales = input.purpose === 'facebook' ? [2, 1] : [6, 4, 3, 2, 1];

  for (const scale of candidateScales) {
    const w = CARD_WIDTH * scale;
    const h = CARD_HEIGHT * scale;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.scale(scale, scale);
      drawCardScene(ctx, input, photo, logo, qrImg, scale);

      let dataUrl = canvas.toDataURL('image/png');
      if (input.purpose === 'facebook' && dataUrl.length > 2_500_000) {
        const jpegUrl = canvas.toDataURL('image/jpeg', 0.92);
        if (jpegUrl && jpegUrl.startsWith('data:image/jpeg;base64,')) {
          dataUrl = jpegUrl;
        }
      }
      if (dataUrl && /^data:image\/(png|jpeg);base64,/i.test(dataUrl) && dataUrl.length > 2000) {
        // Release canvas memory promptly
        canvas.width = 0;
        canvas.height = 0;
        return { dataUrl, width: w, height: h, scale };
      }
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // Browser exceeded canvas limit at this scale; try next lower ultra-HD scale
    }
  }

  throw new Error('Could not render high-resolution PNG card in this browser.');
}

export async function renderNewsCardDataUrl(input: CardRenderInput): Promise<string> {
  const result = await renderNewsCardWithInfo(input);
  return result.dataUrl;
}
