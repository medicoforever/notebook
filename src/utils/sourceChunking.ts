import type { SourcePassage } from '../types/notebook';

const MAX_PASSAGE_CHARS = 900;

/**
 * Splits a long paragraph on sentence boundaries so every passage remains
 * accurately highlightable and scannable in the Source Viewer.
 */
function splitLongBlock(block: string, maxPassageChars = MAX_PASSAGE_CHARS): string[] {
  if (block.length <= maxPassageChars) {
    return [block];
  }

  const sentences = block.match(/[^.!?]+(?:[.!?]+["')]*|$)/g) ?? [block];
  const chunks: string[] = [];
  let current = '';

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (!current) {
      current = sentence;
    } else if (current.length + 1 + sentence.length <= maxPassageChars) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }

  if (current) {
    chunks.push(current);
  }

  return chunks.length > 0 ? chunks : [block];
}

/**
 * Deterministically segments source text into numbered passages (P1, P2, ...).
 */
export function segmentSourceText(
  rawText: string,
  maxPassageChars = MAX_PASSAGE_CHARS
): SourcePassage[] {
  const normalized = rawText.replace(/\r\n?/g, '\n').trim();
  if (!normalized) {
    return [];
  }

  const rawBlocks = normalized
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  const flattened: string[] = [];
  for (const block of rawBlocks) {
    flattened.push(...splitLongBlock(block, maxPassageChars));
  }

  return flattened.map((text, idx) => ({
    id: `P${idx + 1}`,
    index: idx + 1,
    text,
  }));
}

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Finds the character range of a verbatim quote inside a passage for exact highlighting.
 * Falls back to case-insensitive and whitespace-normalized matching if needed.
 */
export function findQuoteRange(
  passageText: string,
  exactQuote: string
): { start: number; end: number } | null {
  const quote = exactQuote.trim().replace(/^["'“”]+|["'“”]+$/g, '');
  if (!quote || !passageText) {
    return null;
  }

  // 1. Exact match
  const exactIdx = passageText.indexOf(quote);
  if (exactIdx !== -1) {
    return { start: exactIdx, end: exactIdx + quote.length };
  }

  // 2. Case-insensitive match
  const lowerPassage = passageText.toLowerCase();
  const lowerQuote = quote.toLowerCase();
  const lowerIdx = lowerPassage.indexOf(lowerQuote);
  if (lowerIdx !== -1) {
    return { start: lowerIdx, end: lowerIdx + quote.length };
  }

  // 3. Whitespace-collapsed match (maps normalized indices back to original string)
  const normChars: string[] = [];
  const origIndices: number[] = [];
  let prevSpace = false;

  for (let i = 0; i < passageText.length; i++) {
    const ch = passageText[i];
    const isSpace = /\s/.test(ch);
    if (isSpace) {
      if (!prevSpace && normChars.length > 0) {
        normChars.push(' ');
        origIndices.push(i);
      }
      prevSpace = true;
    } else {
      normChars.push(ch.toLowerCase());
      origIndices.push(i);
      prevSpace = false;
    }
  }

  const normPassage = normChars.join('');
  const normQuote = lowerQuote.replace(/\s+/g, ' ').trim();
  const normIdx = normPassage.indexOf(normQuote);

  if (normIdx !== -1 && normQuote.length > 0) {
    const start = origIndices[normIdx];
    const lastNormIdx = Math.min(normIdx + normQuote.length - 1, origIndices.length - 1);
    const end = origIndices[lastNormIdx] + 1;
    return { start, end };
  }

  return null;
}
