import type {
  Citation,
  RetrievalMode,
  Source,
  SourcePassage,
} from '../types/notebook';
import type {
  RetrievalTuningConfig,
  RrfBalanceMode,
} from '../services/geminiKeyManager';
import { findQuoteRange } from './sourceChunking';

/**
 * Matches modern NotebookLM architecture:
 * - Below LONG_CONTEXT_CHAR_BUDGET, pass all selected passages verbatim (lossless long-context grounding).
 * - Above LONG_CONTEXT_CHAR_BUDGET, run Hybrid RAG (Gemini embeddings + lexical BM25-style scoring +
 *   Reciprocal Rank Fusion + neighbor passage expansion) to retrieve the exact relevant passages.
 */
export const LONG_CONTEXT_CHAR_BUDGET = 95_000;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'that',
  'this',
  'with',
  'from',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'how',
  'are',
  'was',
  'were',
  'been',
  'being',
  'have',
  'has',
  'had',
  'does',
  'did',
  'will',
  'would',
  'could',
  'should',
  'about',
  'into',
  'over',
  'under',
  'between',
  'their',
  'there',
  'these',
  'those',
  'your',
  'our',
  'its',
  'can',
  'not',
]);

const META_PROMPT_SENTENCE_RE =
  /\b(?:these are findings by my visual interpretation|my visual interpretation may be wrong|since i am a radiology resident|do not simply copy my raw wording|act as an? expert attending radiologist|translate my descriptive findings into|you must format it exactly like|sample reports in the uploaded|append a separate section titled|attending feedback\s*(?:&|and)\s*teaching points|critical\s*['"]?pertinent negatives['"]?\s*that a resident|what else to look for on the images|based on the pathologies i identified|analyze my raw findings against)\b/i;

const META_LEAD_IN_RE =
  /^(?:i have the following raw findings(?: of an? (?:mri|ct|usg|ultrasound|x-ray|scan|imaging)?\s*report)?\s*[:\-–]?|draft a complete\s+(?:mri|ct|radiology|medical)?\s*report(?:\s+(?:based on these findings|for))?\s*[:\-–]?|write a complete\s+(?:mri|ct|radiology|medical)?\s*report(?:\s+(?:based on|for))?\s*[:\-–]?|these are the findings\s*[:\-–]?|raw findings\s*[:\-–]?|patient findings\s*[:\-–]?|please\s+(?:draft|write|refine)\s+(?:a\s+)?(?:report\s+(?:for|on))?\s*[:\-–]?)\s*/i;

const META_TRAILING_RE =
  /[,;\s]*(?:draft a complete\s+(?:mri|ct|radiology|medical)?\s*report\b.*|based on these findings\b.*|act as an? expert attending\b.*|write (?:a )?consultant report\b.*)$/i;

export function cleanMetaPromptBoilerplate(rawText: string): string {
  const sentences = rawText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const kept: string[] = [];
  for (const sentence of sentences) {
    if (META_PROMPT_SENTENCE_RE.test(sentence)) {
      // Check if anything clinical precedes the meta instruction on the same chunk
      const strippedLead = sentence.replace(META_LEAD_IN_RE, '').replace(META_TRAILING_RE, '').trim();
      if (strippedLead && !META_PROMPT_SENTENCE_RE.test(strippedLead) && strippedLead.length >= 6) {
        kept.push(strippedLead);
      }
      continue;
    }
    const cleaned = sentence.replace(META_LEAD_IN_RE, '').replace(META_TRAILING_RE, '').trim();
    if (cleaned.length >= 4) {
      kept.push(cleaned);
    }
  }

  return kept.join('\n').trim();
}

export function extractRetrievalQuery(rawQuery: string): string {
  // 1. Extract innermost leaf {...} spans so double/triple nested braces (e.g. {prompt {findings}})
  //    or double-opening braces ({{findings}) isolate ONLY the inner clinical text cleanly.
  const leafMatches = [...rawQuery.matchAll(/\{([^{}]{3,4000})\}/g)]
    .map((m) => cleanMetaPromptBoilerplate(m[1].trim()) || m[1].trim())
    .filter((m) => m.length >= 3 && !META_PROMPT_SENTENCE_RE.test(m));

  if (leafMatches.length > 0) {
    return leafMatches.join('\n');
  }

  // 2. Fallback when user did NOT use any {...} braces: strip conversational prompt wrapper
  //    sentences while keeping all clinical findings and semantic descriptions intact.
  const cleanedUnbraced = cleanMetaPromptBoilerplate(rawQuery);
  if (cleanedUnbraced.length >= 4) {
    return cleanedUnbraced.slice(0, 2500);
  }

  return rawQuery.slice(0, 2000);
}

/**
 * Splits a complex multi-pathology query into atomic clinical finding sub-queries
 * so every distinct pathology gets equal retrieval coverage rather than being averaged out.
 * Strips narrative prefixes like "Clinical profile -" instead of dropping the clinical finding text.
 */
export function decomposeClinicalFindings(rawQuery: string, maxSubQueries = 20): string[] {
  const distilled = extractRetrievalQuery(rawQuery);
  const examHeaderMatch = distilled.match(
    /\b((?:MRI|CT|USG|ULTRASOUND|HRCT|X-?RAY|PET)\s+[A-Z0-9\-\/\s]{3,42})/i
  );
  const examTag = examHeaderMatch ? examHeaderMatch[1].trim() : '';

  const lines = distilled
    .split(/\n+/)
    .map((l) =>
      l
        .trim()
        .replace(/^(?:Clinical profile|Clinical history|History|Indication|Findings)\s*[-:]\s*/i, '')
        .trim()
    )
    .filter(
      (l) =>
        l.length >= 12 &&
        !/^(?:MRI SCAN OF|Technique\s*[-:]|MRI right|MRI left)/i.test(l)
    );

  const scopeLine = (l: string) =>
    examTag && !l.toLowerCase().includes(examTag.toLowerCase().split(' ')[0])
      ? `${l} (${examTag})`
      : l;

  if (lines.length >= 3) {
    return lines.slice(0, maxSubQueries).map(scopeLine);
  }

  // Also split long single-paragraph queries on sentence boundaries if > 240 chars
  if (distilled.length > 240) {
    const sentences = distilled
      .split(/(?<=[.!?])\s+/)
      .map((s) =>
        s
          .trim()
          .replace(/^(?:Clinical profile|Clinical history|History|Indication|Findings)\s*[-:]\s*/i, '')
          .trim()
      )
      .filter(
        (s) =>
          s.length >= 12 &&
          !/^(?:MRI SCAN OF|Technique\s*[-:]|MRI right|MRI left)/i.test(s)
      );
    if (sentences.length >= 3) {
      return sentences.slice(0, maxSubQueries).map(scopeLine);
    }
  }

  return [distilled];
}

export interface ResolvedRetrievalParams {
  presetUsed: RetrievalTuningConfig['preset'];
  subQueryCount: number;
  maxCandidates: number;
  maxSubQueries: number;
  perFindingLexicalCap: number;
  charBudget: number;
  neighborWindow: 0 | 1 | 2;
  rrfBalance: RrfBalanceMode;
  semanticWeight: number;
  lexicalWeight: number;
  fileSearchTopK: number;
  longContextBypassChars: number;
}

export function rrfWeightsForMode(mode: RrfBalanceMode): {
  semanticWeight: number;
  lexicalWeight: number;
} {
  if (mode === 'semantic-heavy') {
    return { semanticWeight: 1.6, lexicalWeight: 0.9 };
  }
  if (mode === 'keyword-heavy') {
    return { semanticWeight: 1.15, lexicalWeight: 1.45 };
  }
  return { semanticWeight: 1.35, lexicalWeight: 1.2 };
}

/**
 * Resolves effective RAG parameters based on preset ('auto' scales dynamically
 * with decomposed finding count, exact medical codes/measurements, and drafting mode).
 */
export function resolveAdaptiveRetrievalParams(params: {
  query: string;
  draftingMode: boolean;
  config: RetrievalTuningConfig;
}): ResolvedRetrievalParams {
  const { query, draftingMode, config } = params;
  const distilled = extractRetrievalQuery(query);
  const detectedFindings = decomposeClinicalFindings(query, 24);
  const subQueryCount = detectedFindings.length;
  const hasExactClinicalTokens =
    /\b(?:\d+(?:\.\d+)?\s*(?:mm|cm|ml)|grade\s*(?:i+|v|\d+[ab]?)|type\s*(?:i+|v|\d+)|lhbt|ighl|ac\b|pd\b|fs\b|pcl|acl|mcl|lcl)\b/i.test(
      distilled
    );

  if (config.preset !== 'auto') {
    const weights = rrfWeightsForMode(config.rrfBalance);
    return {
      presetUsed: config.preset,
      subQueryCount,
      maxCandidates: config.maxCandidates,
      maxSubQueries: config.maxSubQueries,
      perFindingLexicalCap: config.perFindingLexicalCap,
      charBudget: config.charBudget,
      neighborWindow: config.neighborWindow,
      rrfBalance: config.rrfBalance,
      semanticWeight: weights.semanticWeight,
      lexicalWeight: weights.lexicalWeight,
      fileSearchTopK: config.fileSearchTopK,
      longContextBypassChars: config.longContextBypassChars,
    };
  }

  // Adaptive spectrum based on query complexity
  let maxCandidates: number;
  let maxSubQueries: number;
  let perFindingLexicalCap: number;
  let charBudget: number;
  let neighborWindow: 0 | 1 | 2;
  let rrfBalance: RrfBalanceMode;
  let fileSearchTopK: number;

  if (subQueryCount <= 2 && distilled.length < 320) {
    // When no exact medical measurements/codes are present (descriptive or semantic phrasing),
    // widen Stage-1 candidates from 45 -> 75 so Stage-2 gemini-embedding-2 catches synonyms reliably.
    maxCandidates = hasExactClinicalTokens ? 50 : 75;
    maxSubQueries = 6;
    perFindingLexicalCap = 16;
    charBudget = 55_000;
    neighborWindow = 2;
    rrfBalance = hasExactClinicalTokens ? 'balanced' : 'semantic-heavy';
    fileSearchTopK = 28;
  } else if (subQueryCount <= 8 && distilled.length < 900) {
    maxCandidates = 80;
    maxSubQueries = 14;
    perFindingLexicalCap = 10;
    charBudget = 85_000;
    neighborWindow = 1;
    rrfBalance = hasExactClinicalTokens ? 'keyword-heavy' : 'balanced';
    fileSearchTopK = 36;
  } else {
    maxCandidates = Math.max(100, Math.min(160, subQueryCount * 10));
    maxSubQueries = 24;
    perFindingLexicalCap = 12;
    charBudget = 95_000;
    neighborWindow = 1;
    rrfBalance = hasExactClinicalTokens ? 'keyword-heavy' : 'balanced';
    fileSearchTopK = 40;
  }

  const weights = rrfWeightsForMode(rrfBalance);
  return {
    presetUsed: 'auto',
    subQueryCount,
    maxCandidates,
    maxSubQueries,
    perFindingLexicalCap,
    charBudget,
    neighborWindow,
    rrfBalance,
    semanticWeight: weights.semanticWeight,
    lexicalWeight: weights.lexicalWeight,
    fileSearchTopK,
    longContextBypassChars: config.longContextBypassChars,
  };
}

export interface MultiFindingPreFilterResult {
  subQueries: string[];
  candidates: LexicalCandidate[];
  totalPassages: number;
  flattened: Array<Omit<LexicalCandidate, 'lexicalScore'>>;
  idfMap: Map<string, number>;
}

/**
 * Stage-1 Interleaved Multi-Finding Lexical Pre-Filter:
 * Collects top lexical passages per atomic sub-query in round-robin order so late/rare findings
 * (e.g. calcific tendinopathy, Perthes lesion, diaphysis marrow signal) are never starved.
 */
export function preFilterMultiFindingCandidates(params: {
  query: string;
  sources: Source[];
  maxCandidates?: number;
  maxSubQueries?: number;
  perFindingLexicalCap?: number;
}): MultiFindingPreFilterResult {
  const maxCandidates = params.maxCandidates ?? 65;
  const maxSubQueries = params.maxSubQueries ?? 20;
  const perFindingCap = params.perFindingLexicalCap ?? 10;
  const subQueries = decomposeClinicalFindings(params.query, maxSubQueries);
  const selectedSources = params.sources.filter((s) => s.selected);

  const flattened: Array<Omit<LexicalCandidate, 'lexicalScore'>> = [];
  selectedSources.forEach((src, sourceIndex) => {
    src.passages.forEach((passage, passageIndex) => {
      flattened.push({
        key: `${src.id}::${passage.id}`,
        sourceId: src.id,
        sourceTitle: src.title,
        sourceIndex,
        passageIndex,
        passage,
      });
    });
  });

  const docFreq = new Map<string, number>();
  for (const item of flattened) {
    const uniqueToks = new Set(tokenizeForSearch(item.passage.text));
    for (const tok of uniqueToks) {
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
  }
  const totalDocs = flattened.length || 1;
  const idfMap = new Map<string, number>();
  for (const [tok, df] of docFreq.entries()) {
    idfMap.set(tok, Math.log((totalDocs + 1) / (df + 0.5)) + 1);
  }

  if (flattened.length <= maxCandidates) {
    return {
      subQueries,
      candidates: flattened.map((item) => ({ ...item, lexicalScore: 1 })),
      totalPassages: flattened.length,
      flattened,
      idfMap,
    };
  }

  const perSubLexRanked = subQueries.map((sq) => {
    const qToks = tokenizeForSearch(sq);
    return flattened
      .map((item) => ({
        ...item,
        lexicalScore: computeLexicalScore(qToks, item.passage.text, idfMap),
      }))
      .filter((x) => x.lexicalScore > 0)
      .sort((a, b) => b.lexicalScore - a.lexicalScore)
      .slice(0, perFindingCap);
  });

  const seenKeys = new Set<string>();
  const interleaved: LexicalCandidate[] = [];
  for (let rank = 0; rank < perFindingCap && interleaved.length < maxCandidates; rank++) {
    for (
      let sqIdx = 0;
      sqIdx < perSubLexRanked.length && interleaved.length < maxCandidates;
      sqIdx++
    ) {
      const hit = perSubLexRanked[sqIdx][rank];
      if (hit && !seenKeys.has(hit.key)) {
        seenKeys.add(hit.key);
        interleaved.push(hit);
      }
    }
  }

  return {
    subQueries,
    candidates: interleaved,
    totalPassages: flattened.length,
    flattened,
    idfMap,
  };
}

/**
 * Stage-3 Multi-Finding RRF Selection:
 * Guarantees top-1 hit per sub-query first, then expands +/-1 neighbors and rank-1 hits.
 */
export function selectMultiFindingPassages(params: {
  preFilter: MultiFindingPreFilterResult;
  sources: Source[];
  subQueryEmbeddings: Array<number[] | null>;
  passageEmbeddings: Map<string, number[]>;
  charBudget?: number;
  semanticWeight?: number;
  lexicalWeight?: number;
  neighborWindow?: 0 | 1 | 2;
}): HybridSelectionResult {
  const charBudget = params.charBudget ?? LONG_CONTEXT_CHAR_BUDGET;
  const semanticWeight = params.semanticWeight ?? 1.35;
  const lexicalWeight = params.lexicalWeight ?? 1.2;
  const neighborWindow = params.neighborWindow ?? 1;
  const selectedSources = params.sources.filter((s) => s.selected);
  const { subQueries, candidates, totalPassages, idfMap } = params.preFilter;

  if (candidates.length === 0 || totalPassages === 0) {
    return {
      mode: 'hybrid-rag',
      filteredSources: selectedSources,
      passagesUsed: 0,
      totalPassages,
    };
  }

  const perSubQueryRanked = subQueries.map((sq, sqIdx) => {
    const qToks = tokenizeForSearch(sq);
    const qVec = params.subQueryEmbeddings[sqIdx];
    const scored = candidates.map((cand) => {
      const lex = computeLexicalScore(qToks, cand.passage.text, idfMap);
      const pVec = params.passageEmbeddings.get(cand.key);
      const sem = qVec && pVec ? cosineSimilarity(qVec, pVec) : 0;
      return { cand, lex, sem };
    });

    const byLex = [...scored].sort((a, b) => b.lex - a.lex);
    const bySem = [...scored].sort((a, b) => b.sem - a.sem);
    const lRank = new Map(byLex.map((x, i) => [x.cand.key, i + 1]));
    const sRank = new Map(bySem.map((x, i) => [x.cand.key, i + 1]));

    return scored
      .map((x) => ({
        cand: x.cand,
        rrf:
          (x.sem > 0 ? semanticWeight / (60 + (sRank.get(x.cand.key) ?? 99)) : 0) +
          (x.lex > 0 ? lexicalWeight / (60 + (lRank.get(x.cand.key) ?? 99)) : 0),
      }))
      .sort((a, b) => b.rrf - a.rrf);
  });

  const chosenKeys = new Set<string>();
  let usedChars = 0;

  const tryAdd = (sourceIdx: number, passageIdx: number): boolean => {
    const src = selectedSources[sourceIdx];
    const p = src?.passages[passageIdx];
    if (!src || !p) return false;
    const key = `${src.id}::${p.id}`;
    if (chosenKeys.has(key)) return true;
    if (usedChars + p.text.length > charBudget && chosenKeys.size > 0) {
      return false;
    }
    chosenKeys.add(key);
    usedChars += p.text.length;
    return true;
  };

  // Pass 1: Guarantee rank-0 match for EVERY sub-query first
  for (let sqIdx = 0; sqIdx < perSubQueryRanked.length; sqIdx++) {
    const pick = perSubQueryRanked[sqIdx][0];
    if (pick) tryAdd(pick.cand.sourceIndex, pick.cand.passageIndex);
  }

  // Pass 2: Expand +/- neighbor passages around rank-0 hits (skip disconnected File Search chunks)
  for (let sqIdx = 0; sqIdx < perSubQueryRanked.length; sqIdx++) {
    const pick0 = perSubQueryRanked[sqIdx][0];
    if (pick0 && neighborWindow > 0) {
      const srcObj = selectedSources[pick0.cand.sourceIndex];
      const isVirtualFsChunk = Boolean(srcObj?.title?.startsWith('Archive · '));
      if (!isVirtualFsChunk) {
        for (let offset = 1; offset <= neighborWindow; offset++) {
          tryAdd(pick0.cand.sourceIndex, pick0.cand.passageIndex - offset);
          tryAdd(pick0.cand.sourceIndex, pick0.cand.passageIndex + offset);
        }
      }
    }
    const pick1 = perSubQueryRanked[sqIdx][1];
    if (pick1) {
      tryAdd(pick1.cand.sourceIndex, pick1.cand.passageIndex);
    }
  }

  const filteredSources: Source[] = selectedSources
    .map((src) => ({
      ...src,
      passages: src.passages.filter((p) => chosenKeys.has(`${src.id}::${p.id}`)),
    }))
    .filter((src) => src.passages.length > 0);

  return {
    mode: 'hybrid-rag',
    filteredSources,
    passagesUsed: chosenKeys.size,
    totalPassages,
  };
}

export interface LexicalCandidate {
  key: string;
  sourceId: string;
  sourceTitle: string;
  sourceIndex: number;
  passageIndex: number;
  passage: SourcePassage;
  lexicalScore: number;
}

/**
 * Fast Stage-1 BM25/IDF pre-filter for massive multi-megabyte documents (e.g. 600+ page PDFs).
 * Shortlists top candidate passages in <200ms so Stage-2 gemini-embedding-2 runs in 1-2s instead of 60s+.
 */
export function preFilterLexicalCandidates(params: {
  query: string;
  sources: Source[];
  maxCandidates?: number;
}): { candidates: LexicalCandidate[]; totalPassages: number; distilledQuery: string } {
  const maxCandidates = params.maxCandidates ?? 120;
  const distilledQuery = extractRetrievalQuery(params.query);
  const selectedSources = params.sources.filter((s) => s.selected);

  const flattened: Array<Omit<LexicalCandidate, 'lexicalScore'>> = [];
  selectedSources.forEach((src, sourceIndex) => {
    src.passages.forEach((passage, passageIndex) => {
      flattened.push({
        key: `${src.id}::${passage.id}`,
        sourceId: src.id,
        sourceTitle: src.title,
        sourceIndex,
        passageIndex,
        passage,
      });
    });
  });

  if (flattened.length <= maxCandidates) {
    return {
      candidates: flattened.map((item) => ({ ...item, lexicalScore: 1 })),
      totalPassages: flattened.length,
      distilledQuery,
    };
  }

  const queryTokens = tokenizeForSearch(distilledQuery);
  const docFreq = new Map<string, number>();
  for (const item of flattened) {
    const uniqueToks = new Set(tokenizeForSearch(item.passage.text));
    for (const tok of uniqueToks) {
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
  }
  const totalDocs = flattened.length;
  const idfMap = new Map<string, number>();
  for (const [tok, df] of docFreq.entries()) {
    idfMap.set(tok, Math.log((totalDocs + 1) / (df + 0.5)) + 1);
  }

  const scored: LexicalCandidate[] = flattened
    .map((item) => ({
      ...item,
      lexicalScore: computeLexicalScore(queryTokens, item.passage.text, idfMap),
    }))
    .sort((a, b) => b.lexicalScore - a.lexicalScore);

  return {
    candidates: scored.slice(0, maxCandidates),
    totalPassages: flattened.length,
    distilledQuery,
  };
}

export function tokenizeForSearch(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, ' ')
    .split(/\s+/)
    .map((tok) => tok.replace(/^[._-]+|[._-]+$/g, ''))
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

const CLINICAL_SYNONYM_BRIDGE: Record<string, string[]> = {
  fluid: ['effusion', 'collection'],
  effusion: ['fluid', 'collection'],
  swelling: ['edema', 'edematous', 'effusion'],
  edema: ['edematous', 'swelling'],
  edematous: ['edema', 'swelling'],
  torn: ['tear', 'rupture'],
  tear: ['torn', 'rupture'],
  rupture: ['tear', 'torn'],
  bursa: ['bursitis', 'bursal'],
  bursitis: ['bursa', 'bursal'],
  bursal: ['bursa', 'bursitis'],
  inflammation: ['tendinitis', 'tendinosis', 'bursitis', 'synovitis', 'inflammatory'],
  heel: ['calcaneal', 'calcaneus', 'plantar', 'retrocalcaneal'],
  sole: ['plantar'],
  tendon: ['tendinosis', 'tendinopathy', 'tendinitis'],
  avulsed: ['avulsion'],
  avulsion: ['avulsed'],
  ligament: ['ligamentous'],
};

export function computeLexicalScore(
  queryTokens: string[],
  passageText: string,
  idfMap: Map<string, number>
): number {
  if (queryTokens.length === 0 || !passageText) return 0;
  const passageTokens = tokenizeForSearch(passageText);
  if (passageTokens.length === 0) return 0;

  const tf = new Map<string, number>();
  const stemTf = new Map<string, number>();
  for (const tok of passageTokens) {
    tf.set(tok, (tf.get(tok) ?? 0) + 1);
    if (tok.length >= 6) {
      const stem = tok.slice(0, 5);
      stemTf.set(stem, (stemTf.get(stem) ?? 0) + 1);
    }
  }

  let score = 0;
  const uniqueQuery = new Set(queryTokens);
  for (const qTok of uniqueQuery) {
    const exactFreq = tf.get(qTok) ?? 0;
    const idf = idfMap.get(qTok) ?? 1;
    if (exactFreq > 0) {
      // BM25-like saturation for exact term matches
      score += idf * ((exactFreq * 2.2) / (exactFreq + 1.2));
      continue;
    }

    // Soft fallback (0.45x): shared 5-char root for >=6-char terms (e.g. calcific/calcification)
    // or safe clinical lay->medical synonym bridge (e.g. fluid->effusion, heel->calcaneal/plantar).
    let softFreq = 0;
    let softIdf = idf;
    if (qTok.length >= 6) {
      const sCount = stemTf.get(qTok.slice(0, 5)) ?? 0;
      if (sCount > 0) softFreq = sCount;
    }
    if (softFreq === 0) {
      const alts = CLINICAL_SYNONYM_BRIDGE[qTok];
      if (alts) {
        for (const alt of alts) {
          const altFreq = tf.get(alt) ?? 0;
          if (altFreq > 0) {
            softFreq = altFreq;
            softIdf = Math.max(idf, idfMap.get(alt) ?? idf);
            break;
          }
        }
      }
    }
    if (softFreq > 0) {
      score += 0.45 * softIdf * ((softFreq * 2.2) / (softFreq + 1.2));
    }
  }
  return score;
}

export interface FlattenedPassage {
  key: string;
  sourceId: string;
  sourceIndex: number;
  passageIndex: number;
  passage: SourcePassage;
}

export interface HybridSelectionResult {
  mode: RetrievalMode;
  filteredSources: Source[];
  passagesUsed: number;
  totalPassages: number;
}

export function getTotalSelectedChars(sources: Source[]): number {
  return sources
    .filter((s) => s.selected)
    .reduce(
      (sum, src) => sum + src.passages.reduce((pSum, p) => pSum + p.text.length, 0),
      0
    );
}

/**
 * Selects grounded passages for the prompt.
 * - Uses full lossless long-context if selected sources fit within charBudget.
 * - Otherwise fuses vector similarity (from gemini-embedding-2) + lexical BM25 scores
 *   via Reciprocal Rank Fusion (RRF), expands top passages with adjacent neighbors,
 *   and reconstructs sources in original passage order.
 */
export function selectGroundedPassages(params: {
  query: string;
  sources: Source[];
  queryEmbedding?: number[] | null;
  passageEmbeddings?: Map<string, number[]>;
  charBudget?: number;
  semanticWeight?: number;
  lexicalWeight?: number;
  neighborWindow?: 0 | 1 | 2;
}): HybridSelectionResult {
  const charBudget = params.charBudget ?? LONG_CONTEXT_CHAR_BUDGET;
  const semanticWeight = params.semanticWeight ?? 1.35;
  const lexicalWeight = params.lexicalWeight ?? 1.0;
  const neighborWindow = params.neighborWindow ?? 1;
  const selectedSources = params.sources.filter((s) => s.selected);

  const flattened: FlattenedPassage[] = [];
  let totalChars = 0;
  selectedSources.forEach((src, sourceIndex) => {
    src.passages.forEach((passage, passageIndex) => {
      totalChars += passage.text.length;
      flattened.push({
        key: `${src.id}::${passage.id}`,
        sourceId: src.id,
        sourceIndex,
        passageIndex,
        passage,
      });
    });
  });

  if (totalChars <= charBudget || flattened.length === 0) {
    return {
      mode: 'long-context',
      filteredSources: selectedSources,
      passagesUsed: flattened.length,
      totalPassages: flattened.length,
    };
  }

  // Build IDF across all selected passages for lexical precision (IDs, numbers, codes).
  const distilledQuery = extractRetrievalQuery(params.query);
  const queryTokens = tokenizeForSearch(distilledQuery);
  const docFreq = new Map<string, number>();
  for (const item of flattened) {
    const uniqueToks = new Set(tokenizeForSearch(item.passage.text));
    for (const tok of uniqueToks) {
      docFreq.set(tok, (docFreq.get(tok) ?? 0) + 1);
    }
  }
  const totalDocs = flattened.length;
  const idfMap = new Map<string, number>();
  for (const [tok, df] of docFreq.entries()) {
    idfMap.set(tok, Math.log((totalDocs + 1) / (df + 0.5)) + 1);
  }

  const scored = flattened.map((item) => {
    const lexical = computeLexicalScore(queryTokens, item.passage.text, idfMap);
    const vec = params.passageEmbeddings?.get(item.key);
    const semantic =
      params.queryEmbedding && vec ? cosineSimilarity(params.queryEmbedding, vec) : 0;
    return { item, lexical, semantic };
  });

  // Reciprocal Rank Fusion (k = 60) combining semantic & lexical rankings
  const bySemantic = [...scored].sort((a, b) => b.semantic - a.semantic);
  const byLexical = [...scored].sort((a, b) => b.lexical - a.lexical);

  const semanticRank = new Map<string, number>();
  const lexicalRank = new Map<string, number>();
  bySemantic.forEach((entry, idx) => semanticRank.set(entry.item.key, idx + 1));
  byLexical.forEach((entry, idx) => lexicalRank.set(entry.item.key, idx + 1));

  const hasSemantic = Boolean(
    params.queryEmbedding && params.passageEmbeddings && params.passageEmbeddings.size > 0
  );

  const fused = scored
    .map((entry) => {
      const sRank = semanticRank.get(entry.item.key) ?? totalDocs;
      const lRank = lexicalRank.get(entry.item.key) ?? totalDocs;
      const rrf =
        (hasSemantic ? semanticWeight / (60 + sRank) : 0) +
        (entry.lexical > 0 ? lexicalWeight / (60 + lRank) : 0.1 / (60 + lRank));
      return { ...entry, rrf };
    })
    .sort((a, b) => b.rrf - a.rrf);

  // Pick top passages plus immediate neighbor context up to charBudget
  const chosenKeys = new Set<string>();
  let usedChars = 0;

  const tryAdd = (sourceIdx: number, passageIdx: number): boolean => {
    const src = selectedSources[sourceIdx];
    const p = src?.passages[passageIdx];
    if (!src || !p) return false;
    const key = `${src.id}::${p.id}`;
    if (chosenKeys.has(key)) return true;
    if (usedChars + p.text.length > charBudget && chosenKeys.size > 0) {
      return false;
    }
    chosenKeys.add(key);
    usedChars += p.text.length;
    return true;
  };

  for (const entry of fused) {
    const addedMain = tryAdd(entry.item.sourceIndex, entry.item.passageIndex);
    if (!addedMain) break;
    // Neighbor expansion preserves cross-paragraph continuity (e.g. full radiology report sections)
    if (neighborWindow > 0) {
      for (let offset = 1; offset <= neighborWindow; offset++) {
        tryAdd(entry.item.sourceIndex, entry.item.passageIndex - offset);
        tryAdd(entry.item.sourceIndex, entry.item.passageIndex + offset);
      }
      if (neighborWindow === 1 && entry.item.passage.text.length < 900) {
        tryAdd(entry.item.sourceIndex, entry.item.passageIndex - 2);
        tryAdd(entry.item.sourceIndex, entry.item.passageIndex + 2);
      }
    }
  }

  const filteredSources: Source[] = selectedSources
    .map((src) => ({
      ...src,
      passages: src.passages.filter((p) => chosenKeys.has(`${src.id}::${p.id}`)),
    }))
    .filter((src) => src.passages.length > 0);

  return {
    mode: 'hybrid-rag',
    filteredSources,
    passagesUsed: chosenKeys.size,
    totalPassages: flattened.length,
  };
}

/**
 * Verifies every citation returned by Gemini against the real selected source passages.
 * If Gemini cited the right verbatim quote under an off-by-one passage ID, aligns it
 * deterministically to the exact passage containing the verbatim quote.
 */
export function verifyAndAlignCitations(
  rawCitations: Array<{
    index: number;
    sourceId: string;
    passageId: string;
    exactQuote: string;
    explanation?: string;
    score?: number;
    chunkId?: string;
    answerSpan?: { start: number; end: number };
  }>,
  selectedSources: Source[]
): Citation[] {
  const sourceMap = new Map(selectedSources.map((s) => [s.id, s]));
  const verified: Citation[] = [];

  for (const item of rawCitations) {
    const source = sourceMap.get(item.sourceId);
    if (!source) continue;

    const quote = (item.exactQuote ?? '').trim();
    let matchedPassage = source.passages.find((p) => p.id === item.passageId);

    // If quote isn't found in the reported passage, scan all passages in that source to align accurately.
    if (quote && (!matchedPassage || !findQuoteRange(matchedPassage.text, quote))) {
      const exactHit = source.passages.find((p) => findQuoteRange(p.text, quote) !== null);
      if (exactHit) {
        matchedPassage = exactHit;
      }
    }

    const finalPassage = matchedPassage ?? source.passages[0];
    if (!finalPassage) continue;

    verified.push({
      index: Number(item.index) || verified.length + 1,
      sourceId: source.id,
      sourceTitle: source.title,
      passageId: finalPassage.id,
      exactQuote: quote || finalPassage.text.slice(0, 180),
      explanation: item.explanation?.trim() || undefined,
      ...(typeof item.score === 'number' ? { score: item.score } : {}),
      ...(item.chunkId ? { chunkId: item.chunkId } : {}),
      ...(item.answerSpan ? { answerSpan: item.answerSpan } : {}),
    });
  }

  return verified;
}

export interface SourceRefEntry {
  refIndex: number; // 1-based [Ref N] index in packed context
  source: Source;
  passage: SourcePassage;
}

interface PassageCandidateSpan {
  text: string;
  start: number;
  end: number;
}

function collectPassageCandidateSpans(passageText: string): PassageCandidateSpan[] {
  const spans: PassageCandidateSpan[] = [];
  const lineRegex = /[^\n]+/g;
  let lineMatch: RegExpExecArray | null;

  while ((lineMatch = lineRegex.exec(passageText)) !== null) {
    const lineRaw = lineMatch[0];
    const lineStart = lineMatch.index;
    const sentenceRegex = /[^.!?]+(?:[.!?]+["')]*|$)/g;
    let sentMatch: RegExpExecArray | null;

    while ((sentMatch = sentenceRegex.exec(lineRaw)) !== null) {
      const rawSent = sentMatch[0];
      const leadTrim = rawSent.length - rawSent.trimStart().length;
      const trimmed = rawSent.trim();
      if (!trimmed) continue;

      const absStart = lineStart + sentMatch.index + leadTrim;
      const absEnd = absStart + trimmed.length;
      spans.push({ text: trimmed, start: absStart, end: absEnd });

      if (trimmed.length > 240) {
        for (let offset = 0; offset < trimmed.length; offset += 120) {
          const winEnd = Math.min(trimmed.length, offset + 180);
          const winText = trimmed.slice(offset, winEnd).trim();
          if (winText.length >= 24) {
            spans.push({
              text: winText,
              start: absStart + offset,
              end: absStart + offset + winText.length,
            });
          }
          if (winEnd >= trimmed.length) break;
        }
      }
    }
  }

  if (spans.length === 0 && passageText.trim()) {
    const trimmed = passageText.trim();
    const start = passageText.indexOf(trimmed);
    for (let offset = 0; offset < trimmed.length; offset += 120) {
      const winEnd = Math.min(trimmed.length, offset + 180);
      const winText = trimmed.slice(offset, winEnd).trim();
      if (winText) {
        spans.push({
          text: winText,
          start: start + offset,
          end: start + offset + winText.length,
        });
      }
      if (winEnd >= trimmed.length) break;
    }
  }

  return spans;
}

function clampVerbatimSnippet(
  passageText: string,
  span: PassageCandidateSpan,
  clauseTokens: Set<string>
): string {
  const trimmedFull = passageText.trim();
  if (!trimmedFull) return '';
  if (trimmedFull.length <= 240 && span.text.length >= 60) {
    return span.text;
  }

  // If the winning span is longer than 240 chars, select the densest ~200-char sub-window inside it.
  if (span.text.length > 240) {
    let bestSub = span.text.slice(0, 220);
    let bestHits = -1;
    for (let i = 0; i < span.text.length; i += 60) {
      const slice = span.text.slice(i, Math.min(span.text.length, i + 220)).trim();
      if (slice.length < 60) continue;
      const toks = tokenizeForSearch(slice);
      let hits = 0;
      for (const t of toks) {
        if (clauseTokens.has(t)) hits++;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestSub = slice;
      }
      if (i + 220 >= span.text.length) break;
    }
    const lastSpace = bestSub.lastIndexOf(' ');
    return (bestSub.length > 235 && lastSpace > 140 ? bestSub.slice(0, lastSpace) : bestSub).trim();
  }

  // If the winning span is shorter than 60 chars, expand along passageText to 60-240 chars verbatim.
  if (span.text.length < 60 && trimmedFull.length > span.text.length) {
    let start = span.start;
    let end = Math.min(passageText.length, span.start + 200);
    if (end - start < 60 && start > 0) {
      start = Math.max(0, end - 200);
    }
    let slice = passageText.slice(start, end).trim();
    if (slice.length > 240) {
      slice = slice.slice(0, 240);
      const lastSpace = slice.lastIndexOf(' ');
      if (lastSpace > 140) slice = slice.slice(0, lastSpace);
      slice = slice.trim();
    }
    if (slice.length >= span.text.length) {
      return slice;
    }
  }

  return span.text;
}

function extractPrecedingClause(text: string, markerIndex: number): string {
  const windowStart = Math.max(0, markerIndex - 280);
  const rawWindow = text
    .slice(windowStart, markerIndex)
    .replace(/\[\d+(?:\.\d+)?(?:\s*,\s*\d+(?:\.\d+)?)*\]/g, ' ')
    .trim();
  if (!rawWindow) return '';

  const boundaryParts = rawWindow.split(/(?:\n+|(?<=[.!?;])\s+)/).filter((p) => p.trim().length > 0);
  const tail = boundaryParts[boundaryParts.length - 1]?.trim() ?? '';
  if (tail.length >= 16) {
    return tail;
  }
  return rawWindow.slice(-180).trim();
}

function extractBestQuoteForClause(clause: string, passageText: string): string {
  const trimmedFull = passageText.trim();
  if (!trimmedFull) return '';

  const fallbackQuote = () => {
    const raw = trimmedFull.slice(0, 200).trim();
    return raw;
  };

  const clauseTokens = new Set(tokenizeForSearch(clause));
  if (clauseTokens.size === 0) {
    return fallbackQuote();
  }

  const candidates = collectPassageCandidateSpans(passageText);
  if (candidates.length === 0) {
    return fallbackQuote();
  }

  let bestSpan: PassageCandidateSpan | null = null;
  let bestScore = 0;

  for (const cand of candidates) {
    const candTokens = new Set(tokenizeForSearch(cand.text));
    if (candTokens.size === 0) continue;
    let overlap = 0;
    for (const tok of clauseTokens) {
      if (candTokens.has(tok)) {
        overlap += 1;
      }
    }
    if (overlap > bestScore) {
      bestScore = overlap;
      bestSpan = cand;
    }
  }

  if (!bestSpan || bestScore === 0) {
    return fallbackQuote();
  }

  const snippet = clampVerbatimSnippet(passageText, bestSpan, clauseTokens);
  return snippet || fallbackQuote();
}

/**
 * Deterministically resolves plain-Markdown [N] inline citations against indexed [Ref N]
 * packed source entries:
 * 1. Strips accidental bracketed float markers like [1.2] or [1.13, 1.20] while preserving prose decimals (e.g. "3.5 cm").
 * 2. Validates [N] / [N, M] against 1..refEntries.length and strips out-of-range markers cleanly.
 * 3. Remaps cited refIndices sequentially (1, 2, 3...) in order of first appearance, reusing indices on repeat citations.
 * 4. Selects the highest token-overlap verbatim quote (60-240 chars) from each cited passage for the local clause.
 */
export function resolveMarkdownCitationsFromRefs(
  rawAnswer: string,
  refEntries: SourceRefEntry[]
): { answer: string; citations: Citation[] } {
  const entryByRefIndex = new Map<number, SourceRefEntry>();
  for (const entry of refEntries) {
    entryByRefIndex.set(entry.refIndex, entry);
  }

  const displayIndexByRef = new Map<number, number>();
  const citations: Citation[] = [];
  let nextDisplayIndex = 1;

  // Match integer, prefixed [Ref 1]/[Source 1], or accidental float brackets [1.2]
  // while never touching unbracketed prose decimals such as "3.5 cm".
  const citationRegex =
    /\[((?:(?:Ref|Source)\s*)?\d+(?:\.\d+)?(?:\s*,\s*(?:(?:Ref|Source)\s*)?\d+(?:\.\d+)?)*)\]/gi;
  let output = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = citationRegex.exec(rawAnswer)) !== null) {
    const rawTokens = match[1]
      .split(',')
      .map((part) => part.trim().replace(/^(?:Ref|Source)\s*/i, '').trim());
    const validRefs: number[] = [];

    for (const tok of rawTokens) {
      if (!/^\d+$/.test(tok)) continue; // Drop float markers like 1.12 cleanly
      const num = Number.parseInt(tok, 10);
      if (num >= 1 && num <= refEntries.length && entryByRefIndex.has(num)) {
        validRefs.push(num);
      }
    }

    const prefix = rawAnswer.slice(lastIndex, match.index);
    if (validRefs.length === 0) {
      const nextChar = rawAnswer[citationRegex.lastIndex] ?? '';
      const shouldTrimSpace = !nextChar || /[\s.,;:!?)]/.test(nextChar);
      output += shouldTrimSpace ? prefix.replace(/[ \t]+$/, '') : prefix;
      lastIndex = citationRegex.lastIndex;
      continue;
    }

    output += prefix;
    const seenInBracket = new Set<number>();
    const displayTokens: string[] = [];

    for (const refNum of validRefs) {
      let displayIdx = displayIndexByRef.get(refNum);
      if (displayIdx === undefined) {
        displayIdx = nextDisplayIndex++;
        displayIndexByRef.set(refNum, displayIdx);
        const entry = entryByRefIndex.get(refNum)!;
        const clause = extractPrecedingClause(rawAnswer, match.index);
        const exactQuote = extractBestQuoteForClause(clause, entry.passage.text);
        citations.push({
          index: displayIdx,
          sourceId: entry.source.id,
          sourceTitle: entry.source.title,
          passageId: entry.passage.id,
          exactQuote,
        });
      }
      if (!seenInBracket.has(displayIdx)) {
        seenInBracket.add(displayIdx);
        displayTokens.push(`[${displayIdx}]`);
      }
    }

    output += displayTokens.join('');
    lastIndex = citationRegex.lastIndex;
  }

  if (lastIndex < rawAnswer.length) {
    output += rawAnswer.slice(lastIndex);
  }

  citations.sort((a, b) => a.index - b.index);
  return {
    answer: output.trim(),
    citations,
  };
}
