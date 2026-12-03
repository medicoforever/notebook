import type { Source } from '../types/notebook';
import { computeLexicalScore, tokenizeForSearch } from './hybridRag';
import { segmentSourceText } from './sourceChunking';

export interface ParsedReportSegment {
  title: string;
  body: string;
  fullText: string;
  hasHeader: boolean;
  hasImpression: boolean;
  needsHeadContinuation: boolean;
  needsTailContinuation: boolean;
  anchorPhrase: string;
}

const REPORT_HEADER_RE = /(?:^|\n)\s*===\s*([^\n=]{3,120}?)\s*===\s*\n/g;
const IMPRESSION_RE = /\bIMPRESSION\s*:/i;
const TECHNIQUE_RE = /\b(?:TECHNIQUE|CLINICAL PROFILE|MRI SCAN|CT SCAN|ULTRASOUND|USG)\b/i;

/**
 * Splits raw Gemini File Search chunks (which come from packed `=== TITLE ===` shards
 * sliced at <=512 tokens) into individual report segments and flags cut boundaries.
 */
export function splitArchiveChunksIntoReportSegments(
  rawChunks: string[]
): ParsedReportSegment[] {
  const segments: ParsedReportSegment[] = [];

  for (const chunk of rawChunks) {
    const clean = chunk.replace(/\r\n/g, '\n').trim();
    if (!clean) continue;

    const matches = Array.from(clean.matchAll(REPORT_HEADER_RE));
    if (matches.length === 0) {
      const hasImp = IMPRESSION_RE.test(clean);
      const hasTech = TECHNIQUE_RE.test(clean);
      segments.push(buildSegment('', clean, false, hasImp, !hasTech));
      continue;
    }

    // Any leading fragment before the first `=== TITLE ===` belongs to the tail of a cut prior report.
    const firstIdx = matches[0].index ?? 0;
    if (firstIdx > 40) {
      const leading = clean.slice(0, firstIdx).trim();
      if (leading) {
        segments.push(
          buildSegment('', leading, false, IMPRESSION_RE.test(leading), true)
        );
      }
    }

    for (let i = 0; i < matches.length; i++) {
      const m = matches[i];
      const title = (m[1] || '').trim();
      const bodyStart = (m.index ?? 0) + m[0].length;
      const bodyEnd = i + 1 < matches.length ? (matches[i + 1].index ?? clean.length) : clean.length;
      const body = clean.slice(bodyStart, bodyEnd).trim();
      if (!body) continue;
      const hasImp = IMPRESSION_RE.test(body);
      segments.push(buildSegment(title, body, true, hasImp, false));
    }
  }

  return segments;
}

function buildSegment(
  title: string,
  body: string,
  hasHeader: boolean,
  hasImpression: boolean,
  needsHeadContinuation: boolean
): ParsedReportSegment {
  const fullText = title ? `=== ${title} ===\n${body}` : body;
  const needsTailContinuation = !hasImpression;

  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length >= 18);
  const anchorSource = needsHeadContinuation
    ? lines[0] || body
    : lines[lines.length - 1] || body;
  const anchorWords = anchorSource.split(/\s+/).slice(0, 12).join(' ');
  const anchorPhrase = title ? `${title} ${anchorWords}` : anchorWords;

  return {
    title,
    body,
    fullText,
    hasHeader,
    hasImpression,
    needsHeadContinuation,
    needsTailContinuation,
    anchorPhrase: anchorPhrase.trim(),
  };
}

/**
 * Selects up to `maxAnchors` high-relevance truncated report segments so File Search can
 * re-fetch missing contiguous sections (Technique / IMPRESSION).
 */
export function extractContinuationAnchors(
  segments: ParsedReportSegment[],
  query: string,
  maxAnchors = 4
): ParsedReportSegment[] {
  const truncated = segments.filter(
    (s) =>
      (s.needsHeadContinuation || s.needsTailContinuation) &&
      s.anchorPhrase.length >= 20
  );
  if (truncated.length === 0) return [];

  const tokens = tokenizeForSearch(query);
  const idfMap = new Map<string, number>();
  for (const t of tokens) idfMap.set(t, 2.5);

  const scored = truncated
    .map((seg) => ({
      seg,
      score:
        computeLexicalScore(tokens, seg.fullText, idfMap) +
        (seg.hasHeader ? 1.5 : 0),
    }))
    .sort((a, b) => b.score - a.score);

  const seenAnchors = new Set<string>();
  const picked: ParsedReportSegment[] = [];
  for (const item of scored) {
    const key = item.seg.anchorPhrase.slice(0, 48).toLowerCase();
    if (seenAnchors.has(key)) continue;
    seenAnchors.add(key);
    picked.push(item.seg);
    if (picked.length >= maxAnchors) break;
  }
  return picked;
}

/**
 * Finds line-overlap or title continuity between Round-1 truncated segments and
 * Round-2 continuation segments, merging adjacent text into whole reports without duplicates.
 */
export function stitchReportSegments(
  baseChunks: string[],
  continuationChunks: string[]
): ParsedReportSegment[] {
  const baseSegs = splitArchiveChunksIntoReportSegments(baseChunks);
  const contSegs = splitArchiveChunksIntoReportSegments(continuationChunks);

  const stitched: ParsedReportSegment[] = [];
  const usedContIndices = new Set<number>();

  for (const seg of baseSegs) {
    let mergedBody = seg.body;
    let mergedTitle = seg.title;
    let mergedHasHeader = seg.hasHeader;
    let mergedHasImp = seg.hasImpression;

    if (seg.needsHeadContinuation || seg.needsTailContinuation) {
      const segNormLines = new Set(
        mergedBody
          .split('\n')
          .map((l) => l.trim().toLowerCase())
          .filter((l) => l.length >= 16)
      );

      for (let i = 0; i < contSegs.length; i++) {
        if (usedContIndices.has(i)) continue;
        const cand = contSegs[i];

        const sameTitle =
          Boolean(mergedTitle && cand.title) &&
          mergedTitle.toLowerCase() === cand.title.toLowerCase();
        const candLines = cand.body
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        const overlappingLine = candLines.some(
          (l) => l.length >= 16 && segNormLines.has(l.toLowerCase())
        );

        if (!sameTitle && !overlappingLine) continue;
        usedContIndices.add(i);

        if (!mergedTitle && cand.title) {
          mergedTitle = cand.title;
          mergedHasHeader = cand.hasHeader;
        }

        const uniqueExtraLines = candLines.filter(
          (l) => l.length < 16 || !segNormLines.has(l.toLowerCase())
        );
        if (uniqueExtraLines.length > 0) {
          if (seg.needsHeadContinuation && cand.hasHeader && !seg.hasHeader) {
            mergedBody = `${uniqueExtraLines.join('\n')}\n\n${mergedBody}`.trim();
          } else {
            mergedBody = `${mergedBody}\n\n${uniqueExtraLines.join('\n')}`.trim();
          }
          for (const l of uniqueExtraLines) {
            if (l.length >= 16) segNormLines.add(l.toLowerCase());
          }
          mergedHasImp = mergedHasImp || IMPRESSION_RE.test(mergedBody);
        }
      }
    }

    stitched.push(
      buildSegment(
        mergedTitle,
        mergedBody,
        mergedHasHeader,
        mergedHasImp,
        false
      )
    );
  }

  // Append any high-signal unused continuation segments (complete reports returned cleanly)
  for (let i = 0; i < contSegs.length; i++) {
    if (usedContIndices.has(i)) continue;
    const cand = contSegs[i];
    if (cand.hasHeader || cand.hasImpression || cand.body.length >= 300) {
      stitched.push(cand);
    }
  }

  // Final dedup by normalized prefix
  const seen = new Set<string>();
  return stitched.filter((s) => {
    const key = s.fullText.replace(/\s+/g, ' ').trim().slice(0, 180).toLowerCase();
    if (key.length < 25 || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Splits raw File Search chunks into individual per-report virtual Sources on `=== TITLE ===`
 * boundaries without extra API calls, deduplicating overlapping fragments.
 */
export function buildVirtualSourcesFromArchiveChunks(params: {
  chunks: string[];
  storeId: string;
  notebookLabel: string;
  roundLabel: string;
  fallbackSummaryText?: string;
}): Source[] {
  const { chunks, storeId, notebookLabel, roundLabel, fallbackSummaryText } = params;
  const cleanChunks = chunks.map((c) => c.trim()).filter(Boolean);

  if (cleanChunks.length === 0) {
    const summary = (fallbackSummaryText || '').trim();
    if (!summary) return [];
    return [
      {
        id: `${storeId}_${roundLabel}_summary`,
        title: `Archive · ${notebookLabel} (${roundLabel})`,
        type: 'text',
        content: summary,
        passages: segmentSourceText(summary),
        customInstructions: '',
        selected: true,
        wordCount: summary.split(/\s+/).filter(Boolean).length,
        addedAt: new Date().toISOString(),
      },
    ];
  }

  const rawSegments = splitArchiveChunksIntoReportSegments(cleanChunks);
  const seenPrefixes = new Set<string>();
  const dedupedSegments = rawSegments.filter((seg) => {
    const key = seg.fullText.replace(/\s+/g, ' ').trim().slice(0, 180).toLowerCase();
    if (key.length < 25 || seenPrefixes.has(key)) return false;
    seenPrefixes.add(key);
    return true;
  });

  if (dedupedSegments.length === 0) {
    const joined = cleanChunks.join('\n\n');
    return [
      {
        id: `${storeId}_${roundLabel}_raw`,
        title: `Archive · ${notebookLabel} (${roundLabel})`,
        type: 'text',
        content: joined,
        passages: segmentSourceText(joined),
        customInstructions: '',
        selected: true,
        wordCount: joined.split(/\s+/).filter(Boolean).length,
        addedAt: new Date().toISOString(),
      },
    ];
  }

  const now = new Date().toISOString();
  return dedupedSegments.map((seg, idx) => ({
    id: `${storeId}_${roundLabel}_rep_${idx + 1}`,
    title: seg.title
      ? `Report: ${seg.title} [${notebookLabel}]`
      : `Archive · ${notebookLabel} (${roundLabel} #${idx + 1})`,
    type: 'text',
    content: seg.fullText,
    passages: segmentSourceText(seg.fullText),
    customInstructions: '',
    selected: true,
    wordCount: seg.fullText.split(/\s+/).filter(Boolean).length,
    addedAt: now,
  }));
}
