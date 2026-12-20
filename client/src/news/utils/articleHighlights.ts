import type { MarginNote } from '../types/news';

export interface ArticleHighlightInput {
  headline: string;
  deck: string;
  body: string[];
  section: string;
  location: string;
  readTimeMinutes?: number;
}

export interface GeneratedHighlights {
  pullQuote?: string;
  keyTakeaways: string[];
  marginNotes: MarginNote[];
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?।])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 28);
}

/**
 * Deterministically extracts magazine-style editorial highlights (mid-article Pull Quote,
 * numbered Summary Points, and sidebar Dispatch Notes) directly from the reporter's text.
 */
export function generateArticleHighlights(
  input: ArticleHighlightInput,
): GeneratedHighlights {
  const fullText = input.body.join(' ').replace(/\s+/g, ' ').trim();
  const sentences = splitSentences(fullText);

  // 1. Pull Quote: prefer an actual quoted statement inside the body, else strongest mid-article sentence
  let pullQuote: string | undefined;
  const quotedMatch = fullText.match(/[“"]([^”"]{42,175})[”"]/);
  if (quotedMatch?.[1]) {
    pullQuote = quotedMatch[1].trim().replace(/^[.,;\s]+|[.,;\s]+$/g, '');
  } else {
    const midStart = Math.min(sentences.length - 1, 1);
    const candidates = sentences
      .slice(midStart)
      .filter((s) => s.length >= 55 && s.length <= 165);
    const picked = candidates[0] || sentences.find((s) => s.length >= 45 && s.length <= 180);
    if (picked) {
      pullQuote = picked.replace(/^[“"']+|[”"']+$/g, '').trim();
    }
  }

  // 2. Summary Points (3 concise, non-duplicate points)
  const keyTakeaways: string[] = [];
  const used = new Set<string>();
  const addPoint = (raw: string) => {
    const clean = raw.trim().replace(/\s+/g, ' ');
    if (clean.length < 28) return;
    const key = clean.slice(0, 48).toLowerCase();
    if (used.has(key)) return;
    used.add(key);
    keyTakeaways.push(clean.length > 185 ? `${clean.slice(0, 182).replace(/\s+\S*$/, '')}…` : clean);
  };

  if (input.deck.trim()) addPoint(input.deck);
  if (sentences.length > 0) addPoint(sentences[0]);
  if (sentences.length > 2) addPoint(sentences[Math.floor(sentences.length / 2)]);
  if (sentences.length > 1 && keyTakeaways.length < 3) {
    addPoint(sentences[sentences.length - 1]);
  }
  for (const s of sentences) {
    if (keyTakeaways.length >= 3) break;
    addPoint(s);
  }

  // 3. Sidebar Dispatch Notes (context, key figure/stat if present, dateline brief)
  const marginNotes: MarginNote[] = [
    {
      label: 'FILING BRIEF',
      text: `${input.section} desk report filed from ${input.location || 'headquarters'}${
        input.readTimeMinutes ? ` · ${input.readTimeMinutes} min read` : ''
      }.`,
    },
  ];

  const numericSentence = sentences.find((s) => /\d+/.test(s) && s !== pullQuote);
  if (numericSentence) {
    marginNotes.push({
      label: 'KEY FIGURE',
      text:
        numericSentence.length > 150
          ? `${numericSentence.slice(0, 147).replace(/\s+\S*$/, '')}…`
          : numericSentence,
    });
  } else if (sentences.length > 1) {
    const contextLine = sentences[1];
    marginNotes.push({
      label: 'CONTEXT',
      text:
        contextLine.length > 150
          ? `${contextLine.slice(0, 147).replace(/\s+\S*$/, '')}…`
          : contextLine,
    });
  }

  return {
    pullQuote,
    keyTakeaways: keyTakeaways.slice(0, 3),
    marginNotes: marginNotes.slice(0, 3),
  };
}
