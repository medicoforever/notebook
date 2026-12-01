import type {
  ArchiveModeConfig,
  Citation,
  CustomInstructionsConfig,
  RetrievalMode,
  Source,
} from '../types/notebook';
import {
  ARCHIVE_SHARD_STORES,
  ArchiveShardStore,
  selectArchiveStoresForQuery,
} from '../data/archiveStores';
import {
  buildCombinedArchivePlan,
  CombinedArchiveRequestTarget,
} from '../data/notebookCatalog';
import {
  buildGroundedSystemInstruction,
  buildSourceContextBlock,
  validateCustomInstructions,
} from '../utils/promptBuilder';
import {
  decomposeClinicalFindings,
  extractRetrievalQuery,
  getTotalSelectedChars,
  HybridSelectionResult,
  preFilterLexicalCandidates,
  preFilterMultiFindingCandidates,
  resolveAdaptiveRetrievalParams,
  selectGroundedPassages,
  selectMultiFindingPassages,
  verifyAndAlignCitations,
} from '../utils/hybridRag';
import { findQuoteRange, segmentSourceText } from '../utils/sourceChunking';
import {
  extractContinuationAnchors,
  splitArchiveChunksIntoReportSegments,
  stitchReportSegments,
} from '../utils/agenticReportStitcher';
import {
  ApiKeyRecord,
  getAgenticRetrievalConfig,
  getArchiveProxyConfig,
  getAutoModelFallback,
  getFileSearchCitationsEnabled,
  getRetrievalEngine,
  getRetrievalTuningConfig,
  getStoredApiKeys,
  getSelectedModel,
  getSelectedThinkingLevel,
  getStreamingEnabled,
  getStyleModeCitationsEnabled,
  isArchiveProxyConfigured,
  maskApiKey,
  pickRandomKey,
  RAG_EMBEDDING_MODEL,
  ThinkingLevelOption,
  updateApiKeyStatus,
} from './geminiKeyManager';
import {
  loadEmbeddingsBatchFromIDB,
  saveEmbeddingsBatchToIDB,
} from '../utils/storage';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

// In-memory cache for passage embeddings
const embeddingCache = new Map<string, number[]>();
const MAX_EMBEDDING_CACHE = 5000;

function simpleHash(str: string): string {
  let h1 = 0xdeadbeef ^ 0;
  let h2 = 0x41c64e6d ^ 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

export interface GroundedChatResponse {
  answer: string;
  citations: Citation[];
  insufficientContext: boolean;
  usedSourceCount: number;
  retrievalMode?: RetrievalMode;
  passagesUsed?: number;
  totalPassages?: number;
  modelUsed?: string;
  retrievalNote?: string;
  retrievedSources?: Source[];
}

function collectCitedSources(citations: Citation[], candidates: Source[]): Source[] {
  if (citations.length === 0 || candidates.length === 0) return [];
  const byId = new Map(candidates.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const out: Source[] = [];
  for (const cit of citations) {
    if (!cit.sourceId || seen.has(cit.sourceId)) continue;
    const match = byId.get(cit.sourceId);
    if (match) {
      seen.add(cit.sourceId);
      out.push(match);
    }
  }
  return out;
}

export interface GeminiApiError extends Error {
  status?: number;
  details?: unknown;
}

const PROXY_KEY_SENTINEL = '__ARCHIVE_PROXY__';

export async function verifyArchiveProxy(
  workerUrl: string,
  passcode: string
): Promise<{
  ok: boolean;
  keyMasksLoaded?: number;
  fullProxyEnabled?: boolean;
  error?: string;
}> {
  const cleanUrl = workerUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/.+/i.test(cleanUrl)) {
    return { ok: false, error: 'Enter a valid http(s):// Cloudflare Worker URL.' };
  }
  if (!passcode.trim()) {
    return { ok: false, error: 'Enter the Archive Proxy access passcode.' };
  }
  try {
    const res = await fetch(`${cleanUrl}/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Archive-Passcode': passcode.trim(),
      },
      body: JSON.stringify({ passcode: passcode.trim() }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json.ok) {
      return {
        ok: false,
        error: json.error || json.message || `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      keyMasksLoaded: Number(json.keyMasksLoaded) || 0,
      fullProxyEnabled: Boolean(json.fullProxyEnabled),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to reach Worker URL.',
    };
  }
}

/**
 * Execute any Gemini API REST request with multi-key random rotation & automatic retry fallback.
 * Falls back cleanly to the configured Shared Archive Proxy when no local API keys exist.
 */
export async function executeWithKeyRotation<T>(
  requestFn: (key: string, keyRecord: ApiKeyRecord) => Promise<T>,
  options?: { operationName?: string; max503Attempts?: number }
): Promise<T> {
  const allKeys = getStoredApiKeys();
  if (allKeys.length === 0) {
    if (isArchiveProxyConfigured()) {
      return await requestFn(PROXY_KEY_SENTINEL, {
        id: 'proxy',
        key: PROXY_KEY_SENTINEL,
        status: 'active',
        addedAt: Date.now(),
      });
    }
    const err = new Error(
      'No Gemini API key found. Please click "Add Gemini Key" to add keys or configure the Shared Archive Proxy passcode.'
    ) as GeminiApiError;
    err.status = 401;
    throw err;
  }

  const attemptedIds = new Set<string>();
  const failureLog: Array<{ keyMask: string; status: number; message: string }> = [];
  let unavailableCount = 0;
  const max503 = options?.max503Attempts ?? 2;

  while (attemptedIds.size < allKeys.length) {
    const candidate = pickRandomKey(attemptedIds);
    if (!candidate) break;

    attemptedIds.add(candidate.id);

    try {
      const result = await requestFn(candidate.key, candidate);
      // Key succeeded: mark active and reset lastError
      updateApiKeyStatus(candidate.id, 'active');
      return result;
    } catch (rawError: unknown) {
      const error = rawError as GeminiApiError;
      const status = error.status || 500;
      const message = error.message || 'Unknown Gemini API error';
      const keyMask = maskApiKey(candidate.key);

      // Classify error and update key status
      if (status === 429 || message.includes('RESOURCE_EXHAUSTED')) {
        updateApiKeyStatus(candidate.id, 'rate_limited', 'Rate limit / quota exceeded (429)');
      } else if (
        status === 400 &&
        (message.includes('API_KEY_INVALID') || message.includes('API key not valid'))
      ) {
        updateApiKeyStatus(candidate.id, 'invalid', 'Invalid API key');
      } else if (status === 403 || message.includes('PERMISSION_DENIED')) {
        updateApiKeyStatus(candidate.id, 'invalid', 'Permission denied (403)');
      } else if (status === 404) {
        updateApiKeyStatus(candidate.id, 'error', `Model unavailable on this key: ${message}`);
      } else if (status !== 400) {
        updateApiKeyStatus(candidate.id, 'error', message);
      }

      failureLog.push({ keyMask, status, message });
      console.warn(
        `[Gemini Rotation] Key ${keyMask} failed (${status}: ${message}). Rotating to another key...`
      );

      // Don't retry key rotation on request-schema 400 errors (not key-related)
      if (status === 400 && !message.includes('API_KEY_INVALID') && !message.includes('API key not valid')) {
        break;
      }
      if (status === 503 || message.includes('UNAVAILABLE')) {
        unavailableCount++;
        if (unavailableCount >= max503) {
          break;
        }
      }
    }
  }

  // All keys failed: provide clear diagnostics
  const summary = failureLog
    .map((f) => `Key ${f.keyMask} (${f.status}): ${f.message}`)
    .join('; ');

  const exhaustedErr = new Error(
    `All available Gemini API keys failed (${failureLog.length} tried). ${summary}`
  ) as GeminiApiError;
  exhaustedErr.status = failureLog[0]?.status || 500;
  throw exhaustedErr;
}

/**
 * Low-level REST call to Gemini models.generateContent with standard error parsing.
 */
async function callGeminiGenerate(
  apiKey: string,
  model: string,
  body: Record<string, unknown>
): Promise<any> {
  const isProxy = apiKey === PROXY_KEY_SENTINEL;
  const proxyCfg = isProxy ? getArchiveProxyConfig() : null;
  const url = isProxy
    ? `${proxyCfg!.workerUrl}/generate`
    : `${GEMINI_API_BASE}/models/${model}:generateContent?key=${apiKey}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(isProxy
        ? { 'X-Archive-Passcode': proxyCfg!.passcode }
        : { 'X-Goog-Api-Client': 'sourcenotebook-web/1.0' }),
    },
    body: JSON.stringify(isProxy ? { model, stream: false, payload: body } : body),
  });

  const json = await res.json();

  if (!res.ok) {
    const errorMsg =
      json.error?.message ||
      json.error?.status ||
      `Gemini API HTTP ${res.status}: ${res.statusText}`;
    const err = new Error(errorMsg) as GeminiApiError;
    err.status = res.status;
    err.details = json.error;
    throw err;
  }

  return json;
}

/**
 * Extracts visible text from Gemini response parts, skipping internal thought traces.
 */
function extractResponseText(responseJson: any): string {
  const parts = responseJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p: any) => !p.thought && typeof p.text === 'string')
    .map((p: any) => p.text)
    .join('\n')
    .trim();
}

/**
 * Progressively decodes the JSON `"answer"` string field while streaming structured output.
 */
export function extractJsonAnswerFieldLive(rawPartialJson: string): string {
  let i = 0;
  const len = rawPartialJson.length;
  let depth = 0;
  let inString = false;
  let escapeNext = false;

  const readJsonString = (startQuoteIdx: number): { value: string; nextIdx: number; closed: boolean } => {
    let out = '';
    let idx = startQuoteIdx + 1;
    while (idx < len) {
      const ch = rawPartialJson[idx];
      if (ch === '\\') {
        if (idx + 1 >= len) {
          return { value: out, nextIdx: len, closed: false };
        }
        const esc = rawPartialJson[idx + 1];
        if (esc === '"') out += '"';
        else if (esc === '\\') out += '\\';
        else if (esc === '/') out += '/';
        else if (esc === 'b') out += '\b';
        else if (esc === 'f') out += '\f';
        else if (esc === 'n') out += '\n';
        else if (esc === 'r') out += '\r';
        else if (esc === 't') out += '\t';
        else if (esc === 'u') {
          const hex = rawPartialJson.slice(idx + 2, idx + 6);
          if (hex.length < 4) {
            return { value: out, nextIdx: len, closed: false };
          }
          const code = parseInt(hex, 16);
          if (!Number.isNaN(code)) {
            out += String.fromCharCode(code);
          }
          idx += 4;
        } else {
          out += esc;
        }
        idx += 2;
        continue;
      }
      if (ch === '"') {
        return { value: out, nextIdx: idx + 1, closed: true };
      }
      out += ch;
      idx += 1;
    }
    return { value: out, nextIdx: len, closed: false };
  };

  while (i < len) {
    const ch = rawPartialJson[i];
    if (inString) {
      if (escapeNext) {
        escapeNext = false;
      } else if (ch === '\\') {
        escapeNext = true;
      } else if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '{' || ch === '[') {
      depth += 1;
      i += 1;
      continue;
    }
    if (ch === '}' || ch === ']') {
      depth = Math.max(0, depth - 1);
      i += 1;
      continue;
    }

    if (ch === '"') {
      if (depth === 1) {
        const keyResult = readJsonString(i);
        i = keyResult.nextIdx;
        if (!keyResult.closed) return '';
        if (keyResult.value === 'answer') {
          while (i < len && /\s/.test(rawPartialJson[i])) i += 1;
          if (rawPartialJson[i] === ':') {
            i += 1;
            while (i < len && /\s/.test(rawPartialJson[i])) i += 1;
            if (rawPartialJson[i] === '"') {
              return readJsonString(i).value;
            }
          }
        }
        continue;
      }
      inString = true;
    }
    i += 1;
  }
  return '';
}

/**
 * Low-level SSE streaming call to Gemini models.streamGenerateContent?alt=sse.
 */
async function callGeminiStream(
  apiKey: string,
  model: string,
  body: Record<string, unknown>,
  onTextDelta?: (accumulatedRawText: string) => void
): Promise<any> {
  const isProxy = apiKey === PROXY_KEY_SENTINEL;
  const proxyCfg = isProxy ? getArchiveProxyConfig() : null;
  const url = isProxy
    ? `${proxyCfg!.workerUrl}/generate`
    : `${GEMINI_API_BASE}/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(isProxy
        ? { 'X-Archive-Passcode': proxyCfg!.passcode }
        : { 'X-Goog-Api-Client': 'sourcenotebook-web/1.0' }),
    },
    body: JSON.stringify(isProxy ? { model, stream: true, payload: body } : body),
  });

  if (!res.ok) {
    let json: any = {};
    try {
      json = await res.json();
    } catch {
      // ignore non-json body
    }
    const errorMsg =
      json.error?.message ||
      json.error?.status ||
      `Gemini API HTTP ${res.status}: ${res.statusText}`;
    const err = new Error(errorMsg) as GeminiApiError;
    err.status = res.status;
    err.details = json.error;
    throw err;
  }

  if (!res.body) {
    throw new Error('Streaming response body is unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let accumulatedText = '';
  let groundingChunks: any[] = [];
  const groundingSupports: any[] = [];
  const seenSupports = new Set<string>();

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payloadStr = trimmed.slice(5).trim();
    if (!payloadStr || payloadStr === '[DONE]') return;

    let chunk: any;
    try {
      chunk = JSON.parse(payloadStr);
    } catch {
      return;
    }

    if (chunk?.error) {
      const err = new Error(chunk.error.message || 'Gemini stream error') as GeminiApiError;
      err.status = chunk.error.code;
      err.details = chunk.error;
      throw err;
    }

    const parts = chunk?.candidates?.[0]?.content?.parts;
    if (Array.isArray(parts)) {
      let delta = '';
      for (const p of parts) {
        if (!p?.thought && typeof p?.text === 'string') {
          delta += p.text;
        }
      }
      if (delta) {
        accumulatedText += delta;
        onTextDelta?.(accumulatedText);
      }
    }

    const gm = chunk?.candidates?.[0]?.groundingMetadata;
    if (gm) {
      if (Array.isArray(gm.groundingChunks) && gm.groundingChunks.length >= groundingChunks.length) {
        groundingChunks = gm.groundingChunks;
      }
      if (Array.isArray(gm.groundingSupports)) {
        for (const sup of gm.groundingSupports) {
          const sig = `${sup?.segment?.startIndex ?? ''}-${sup?.segment?.endIndex ?? ''}-${(
            sup?.groundingChunkIndices || []
          ).join(',')}`;
          if (!seenSupports.has(sig)) {
            seenSupports.add(sig);
            groundingSupports.push(sup);
          }
        }
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      processLine(line);
    }
  }
  if (buffer.trim()) {
    processLine(buffer);
  }

  return {
    candidates: [
      {
        content: {
          parts: [{ text: accumulatedText }],
        },
        ...(groundingChunks.length > 0 || groundingSupports.length > 0
          ? { groundingMetadata: { groundingChunks, groundingSupports } }
          : {}),
      },
    ],
  };
}

/**
 * Matches Gemini File Search `groundingMetadata` back to local `selectedSources`
 * passages and injects clickable inline `[1]`, `[2]` citations.
 */
function buildCitationsFromGroundingMetadata(
  rawText: string,
  groundingMetadata: any,
  selectedSources: Source[]
): { answer: string; citations: Citation[] } {
  const chunks: any[] = Array.isArray(groundingMetadata?.groundingChunks)
    ? groundingMetadata.groundingChunks
    : [];
  const supports: any[] = Array.isArray(groundingMetadata?.groundingSupports)
    ? groundingMetadata.groundingSupports
    : [];

  if (chunks.length === 0) {
    return { answer: rawText, citations: [] };
  }

  const findBestPassageForChunk = (chunk: any): Citation | null => {
    const rc = chunk?.retrievedContext;
    const chunkText = (rc?.text ?? '').trim();
    const chunkTitle = (rc?.title ?? '').toLowerCase().trim();
    if (!chunkText) return null;

    // Prioritize sources whose title matches retrievedContext.title when available
    const orderedSources = [...selectedSources].sort((a, b) => {
      const aMatch = chunkTitle && a.title.toLowerCase().includes(chunkTitle) ? 1 : 0;
      const bMatch = chunkTitle && b.title.toLowerCase().includes(chunkTitle) ? 1 : 0;
      return bMatch - aMatch;
    });

    // Candidate verbatim slices from retrievedContext.text to match against local passages
    const normalizedLines = chunkText
      .split(/\n+/)
      .map((l: string) => l.trim())
      .filter((l: string) => l.length >= 16);
    const probeSnippets = [
      chunkText.slice(0, 140).trim(),
      ...normalizedLines.slice(0, 4).map((l: string) => l.slice(0, 120).trim()),
      chunkText.slice(Math.floor(chunkText.length / 2), Math.floor(chunkText.length / 2) + 120).trim(),
    ].filter((s) => s.length >= 12);

    for (const src of orderedSources) {
      for (const passage of src.passages) {
        for (const probe of probeSnippets) {
          const range = findQuoteRange(passage.text, probe);
          if (range) {
            return {
              index: 0,
              sourceId: src.id,
              sourceTitle: src.title,
              passageId: passage.id,
              exactQuote: passage.text.slice(range.start, range.end),
              explanation: 'Retrieved via Gemini File Search grounding',
            };
          }
        }
      }
    }

    // Fallback: best token-overlap passage across selectedSources
    const chunkTokens = new Set<string>(
      String(chunkText)
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w: string) => w.length >= 4)
    );
    let bestScore = 0;
    let bestSrc: Source | null = null;
    let bestPassage: Source['passages'][number] | null = null;

    for (const src of orderedSources) {
      for (const passage of src.passages) {
        const lowerP = passage.text.toLowerCase();
        let hits = 0;
        for (const tok of chunkTokens) {
          if (lowerP.includes(tok)) hits += 1;
        }
        const score = chunkTokens.size > 0 ? hits / chunkTokens.size : 0;
        if (score > bestScore) {
          bestScore = score;
          bestSrc = src;
          bestPassage = passage;
        }
      }
    }

    if (bestSrc && bestPassage && bestScore >= 0.15) {
      return {
        index: 0,
        sourceId: bestSrc.id,
        sourceTitle: bestSrc.title,
        passageId: bestPassage.id,
        exactQuote: bestPassage.text.slice(0, 140),
        explanation: 'Retrieved via Gemini File Search grounding',
      };
    }

    return null;
  };

  const chunkToCitation = new Map<number, number>();
  const citations: Citation[] = [];
  const dedupeKeyToIndex = new Map<string, number>();

  const ensureChunkCitation = (chunkIdx: number): number | null => {
    if (chunkToCitation.has(chunkIdx)) {
      return chunkToCitation.get(chunkIdx)!;
    }
    const chunk = chunks[chunkIdx];
    if (!chunk) return null;
    const resolved = findBestPassageForChunk(chunk);
    if (!resolved) return null;

    const dedupeKey = `${resolved.sourceId}::${resolved.passageId}`;
    const existing = dedupeKeyToIndex.get(dedupeKey);
    if (existing) {
      chunkToCitation.set(chunkIdx, existing);
      return existing;
    }

    const nextIndex = citations.length + 1;
    citations.push({ ...resolved, index: nextIndex });
    dedupeKeyToIndex.set(dedupeKey, nextIndex);
    chunkToCitation.set(chunkIdx, nextIndex);
    return nextIndex;
  };

  // Convert UTF-8 byte offsets from Gemini groundingSupports to UTF-16 JS indices
  const utf8Bytes = new TextEncoder().encode(rawText);
  const decoder = new TextDecoder();
  const byteOffsetToCharIdx = (byteOffset: number): number => {
    const clamped = Math.max(0, Math.min(byteOffset, utf8Bytes.length));
    return decoder.decode(utf8Bytes.slice(0, clamped)).length;
  };

  const insertions: Array<{ pos: number; markers: string }> = [];
  for (const sup of supports) {
    const indices = Array.isArray(sup?.groundingChunkIndices) ? sup.groundingChunkIndices : [];
    const citNums = Array.from(
      new Set(indices.map((idx: number) => ensureChunkCitation(idx)).filter((n: number | null): n is number => n !== null))
    );
    if (citNums.length === 0) continue;

    let insertPos: number | null = null;
    const segText = typeof sup?.segment?.text === 'string' ? sup.segment.text.trim() : '';
    const endByte = typeof sup?.segment?.endIndex === 'number' ? sup.segment.endIndex : null;

    if (endByte !== null) {
      const approxCharEnd = byteOffsetToCharIdx(endByte);
      if (segText) {
        const winStart = Math.max(0, approxCharEnd - segText.length - 40);
        const foundAt = rawText.indexOf(segText, winStart);
        if (foundAt !== -1) {
          insertPos = foundAt + segText.length;
        }
      }
      if (insertPos === null) {
        insertPos = Math.min(rawText.length, approxCharEnd);
      }
    } else if (segText) {
      const foundAt = rawText.indexOf(segText);
      if (foundAt !== -1) {
        insertPos = foundAt + segText.length;
      }
    }

    if (insertPos !== null) {
      insertions.push({
        pos: insertPos,
        markers: citNums.map((n) => `[${n}]`).join(''),
      });
    }
  }

  // Fallback: ensure any unused grounding chunks still get mapped if supports were absent
  if (citations.length === 0) {
    chunks.forEach((_, idx) => ensureChunkCitation(idx));
  }

  if (insertions.length === 0) {
    return { answer: rawText, citations };
  }

  insertions.sort((a, b) => b.pos - a.pos);
  let annotated = rawText;
  for (const ins of insertions) {
    annotated = `${annotated.slice(0, ins.pos)} ${ins.markers}${annotated.slice(ins.pos)}`;
  }
  return { answer: annotated, citations };
}

/**
 * Batch embed texts in parallel across active API keys with persistent IndexedDB + memory cache.
 */
export async function embedTextsWithCacheClient(
  texts: string[]
): Promise<Array<number[] | null>> {
  const results: Array<number[] | null> = new Array(texts.length).fill(null);
  const hashes = texts.map((t) => simpleHash(t));
  const unresolvedIndices: number[] = [];

  hashes.forEach((hash, idx) => {
    const cached = embeddingCache.get(hash);
    if (cached) {
      results[idx] = cached;
    } else {
      unresolvedIndices.push(idx);
    }
  });

  if (unresolvedIndices.length > 0) {
    const idbMap = await loadEmbeddingsBatchFromIDB(
      unresolvedIndices.map((idx) => hashes[idx])
    );
    const stillMissingIndices: number[] = [];
    for (const idx of unresolvedIndices) {
      const h = hashes[idx];
      const vec = idbMap.get(h);
      if (vec) {
        results[idx] = vec;
        if (embeddingCache.size < MAX_EMBEDDING_CACHE) {
          embeddingCache.set(h, vec);
        }
      } else {
        stillMissingIndices.push(idx);
      }
    }

    if (stillMissingIndices.length === 0) {
      return results;
    }

    const BATCH_SIZE = 20;
    const batches: Array<{ indices: number[]; texts: string[]; hashes: string[] }> = [];
    for (let start = 0; start < stillMissingIndices.length; start += BATCH_SIZE) {
      const sliceIndices = stillMissingIndices.slice(start, start + BATCH_SIZE);
      batches.push({
        indices: sliceIndices,
        texts: sliceIndices.map((i) => texts[i]),
        hashes: sliceIndices.map((i) => hashes[i]),
      });
    }

    const activePool = getStoredApiKeys().filter((k) => k.status !== 'invalid');
    if (activePool.length === 0) {
      // Proxy-only mode without local API keys: skip remote embeddings and use fast lexical RRF cleanly
      return results;
    }
    const newIdbEntries: Array<{ hash: string; vector: number[] }> = [];

    await Promise.all(
      batches.map(async (batch, batchIdx) => {
        try {
          const preferredKey =
            activePool.length > 0 ? activePool[batchIdx % activePool.length] : null;

          const callEmbed = async (apiKey: string) => {
            const url = `${GEMINI_API_BASE}/models/${RAG_EMBEDDING_MODEL}:batchEmbedContents?key=${apiKey}`;
            const res = await fetch(url, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                requests: batch.texts.map((t) => ({
                  model: `models/${RAG_EMBEDDING_MODEL}`,
                  content: { parts: [{ text: t }] },
                })),
              }),
            });
            const json = await res.json();
            if (!res.ok) {
              const err = new Error(json.error?.message || 'Embedding error') as GeminiApiError;
              err.status = res.status;
              throw err;
            }
            return json;
          };

          let response: any;
          if (preferredKey) {
            try {
              response = await callEmbed(preferredKey.key);
              updateApiKeyStatus(preferredKey.id, 'active');
            } catch {
              response = await executeWithKeyRotation((key) => callEmbed(key));
            }
          } else {
            response = await executeWithKeyRotation((key) => callEmbed(key));
          }

          const embeddings = response.embeddings ?? [];
          for (let j = 0; j < batch.texts.length; j++) {
            const values = embeddings[j]?.values;
            if (Array.isArray(values) && values.length > 0) {
              const origIdx = batch.indices[j];
              const hash = batch.hashes[j];
              results[origIdx] = values;
              if (embeddingCache.size >= MAX_EMBEDDING_CACHE) {
                const oldestKey = embeddingCache.keys().next().value;
                if (oldestKey) embeddingCache.delete(oldestKey);
              }
              embeddingCache.set(hash, values);
              newIdbEntries.push({ hash, vector: values });
            }
          }
        } catch {
          // If embedding fails across keys, lexical RRF is used as fallback.
        }
      })
    );

    if (newIdbEntries.length > 0) {
      void saveEmbeddingsBatchToIDB(newIdbEntries);
    }
  }

  return results;
}

const HYBRID_RAG_FALLBACK_MODELS = [
  'gemini-robotics-er-2-preview',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
];

const FILE_SEARCH_FALLBACK_MODELS = [
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
  'gemini-3.6-flash',
];

/**
 * Ensures a Gemini File Search Store exists and indexes the source's text using gemini-embedding-2.
 * Note: File Search Stores are project-scoped to the API key that created them.
 */
async function ensureFileSearchStoreForSources(
  sources: Source[]
): Promise<{ storeNames: string[]; ownerKey: string } | null> {
  const activeKeys = getStoredApiKeys().filter((k) => k.status !== 'invalid');
  if (activeKeys.length === 0) return null;

  // Prefer a key that already owns stores for these sources
  const existingOwnerId = sources.find((s) => s.fileSearchStore?.ownerKeyId)?.fileSearchStore
    ?.ownerKeyId;
  const ownerRecord =
    activeKeys.find((k) => k.id === existingOwnerId) || activeKeys[0];

  const storeNames: string[] = [];

  for (const src of sources) {
    if (
      src.fileSearchStore?.storeName &&
      src.fileSearchStore.ownerKeyId === ownerRecord.id
    ) {
      storeNames.push(src.fileSearchStore.storeName);
      continue;
    }

    // Create File Search Store with gemini-embedding-2
    const createRes = await fetch(
      `${GEMINI_API_BASE}/fileSearchStores?key=${ownerRecord.key}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: src.title.slice(0, 60),
          embeddingModel: `models/${RAG_EMBEDDING_MODEL}`,
        }),
      }
    );
    const storeJson = await createRes.json();
    if (!createRes.ok || !storeJson.name) {
      throw new Error(storeJson.error?.message || 'Failed to create Gemini File Search Store');
    }

    const storeName = storeJson.name as string;
    const contentBlob = new Blob([src.content], { type: 'text/plain' });

    const startUpload = await fetch(
      `https://generativelanguage.googleapis.com/upload/v1beta/${storeName}:uploadToFileSearchStore?key=${ownerRecord.key}`,
      {
        method: 'POST',
        headers: {
          'X-Goog-Upload-Protocol': 'resumable',
          'X-Goog-Upload-Command': 'start',
          'X-Goog-Upload-Header-Content-Length': String(contentBlob.size),
          'X-Goog-Upload-Header-Content-Type': 'text/plain',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ displayName: `${src.title}.txt` }),
      }
    );
    const uploadUrl = startUpload.headers.get('x-goog-upload-url');
    if (!uploadUrl) {
      throw new Error('Failed to start File Search upload');
    }

    const finRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
      },
      body: contentBlob,
    });
    let op = await finRes.json();

    // Poll up to 120s for server-side chunking & embedding
    const deadline = Date.now() + 120_000;
    while (op && !op.done && op.name && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      const poll = await fetch(`${GEMINI_API_BASE}/${op.name}?key=${ownerRecord.key}`);
      op = await poll.json();
    }

    src.fileSearchStore = {
      storeName,
      ownerKeyId: ownerRecord.id,
      indexedAt: new Date().toISOString(),
    };
    storeNames.push(storeName);
  }

  return { storeNames, ownerKey: ownerRecord.key };
}

function resolveEffectiveThinkingLevel(
  model: string,
  customInstructions: CustomInstructionsConfig,
  question: string
): Exclude<ThinkingLevelOption, 'auto'> {
  const configured = getSelectedThinkingLevel();
  if (configured !== 'auto') {
    return configured;
  }
  if (
    model === 'gemini-robotics-er-2-preview' ||
    model === 'gemini-3-flash-preview' ||
    model === 'gemini-3.5-flash-lite'
  ) {
    return 'minimal';
  }
  if (model === 'gemini-4-hydrogen' || model === 'gemini-3.8-flash') {
    return 'low';
  }
  const combined = `${customInstructions.customText} ${question}`;
  if (/\b(rapid|second|seconds|fast|quick)\b/i.test(combined)) {
    return 'minimal';
  }
  return 'low';
}

function buildThinkingConfigForModel(
  model: string,
  level: Exclude<ThinkingLevelOption, 'auto'>
): Record<string, unknown> | undefined {
  if (model.startsWith('gemini-2.5')) {
    const budgetMap: Record<Exclude<ThinkingLevelOption, 'auto'>, number> = {
      minimal: 0,
      low: 1024,
      medium: 4096,
      high: 8192,
    };
    return { thinkingBudget: budgetMap[level] };
  }
  return { thinkingLevel: level.toUpperCase() };
}

function isStyleDraftingMode(
  customInstructions: CustomInstructionsConfig,
  question: string
): boolean {
  if (
    /\b(uploaded sample reports|style of sample reports|attending feedback & teaching points|draft a complete report based on these findings)\b/i.test(
      question
    )
  ) {
    return true;
  }
  const custom = customInstructions.customText.trim();
  if (!custom) return false;
  return /\b(style|sample|template|rephrase|draft|format|refine|heading|report|feedback|rapid|confine|verbose)\b/i.test(
    `${custom} ${question}`
  );
}

/**
 * Primary Grounded Chat reasoning:
 * - Uses selected model (gemini-4-hydrogen, gemini-4-neon, gemini-3.8-flash, etc.)
 * - Uses 2-Stage Hybrid RAG (BM25 pre-filter + gemini-embedding-2 + RRF)
 * - Randomly rotates and falls back through API keys
 */
export async function queryGroundedChatClient(params: {
  question: string;
  sources: Source[];
  customInstructions: CustomInstructionsConfig;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  archiveMode?: ArchiveModeConfig;
  primaryNotebookId?: string;
  overrideModel?: string;
  forceAgenticDeepen?: boolean;
  previousWeakAnswer?: string;
  onStreamDelta?: (partialText: string) => void;
}): Promise<GroundedChatResponse> {
  const {
    question,
    sources,
    customInstructions,
    history,
    archiveMode,
    primaryNotebookId,
    overrideModel,
    forceAgenticDeepen = false,
    previousWeakAnswer,
    onStreamDelta,
  } = params;
  const selectedSources = sources.filter((s) => s.selected);
  const archiveEnabled = Boolean(archiveMode?.enabled);

  if (selectedSources.length === 0 && !archiveEnabled) {
    throw new Error('Select at least one source before asking a question.');
  }

  const validationErr = validateCustomInstructions(customInstructions);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const primaryModel = overrideModel || getSelectedModel();
  const draftingMode = isStyleDraftingMode(customInstructions, question);
  const tuningConfig = getRetrievalTuningConfig();
  const retrievalParams = resolveAdaptiveRetrievalParams({
    query: question,
    draftingMode,
    config: tuningConfig,
  });
  const retrievalEngine = getRetrievalEngine();
  const streamingEnabled = getStreamingEnabled() && typeof onStreamDelta === 'function';
  const fileSearchCitationsEnabled = getFileSearchCitationsEnabled();
  const styleModeCitationsEnabled = getStyleModeCitationsEnabled();

  const tryGenerateForModel = async (
    targetModel: string,
    basePayload: Record<string, unknown>,
    baseGenConfig: Record<string, unknown>,
    forcedKey?: string,
    streamJsonAnswerOnly = false
  ) => {
    const modelThinkingLevel = resolveEffectiveThinkingLevel(
      targetModel,
      customInstructions,
      question
    );
    const thinkingCfg = buildThinkingConfigForModel(targetModel, modelThinkingLevel);
    const payload = {
      ...basePayload,
      generationConfig: {
        ...baseGenConfig,
        ...(thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
      },
    };

    let lastEmitted = '';
    const handleStreamRaw = streamingEnabled
      ? (accumulatedRaw: string) => {
          const nextText = streamJsonAnswerOnly
            ? extractJsonAnswerFieldLive(accumulatedRaw)
            : accumulatedRaw;
          if (nextText && nextText !== lastEmitted) {
            lastEmitted = nextText;
            onStreamDelta!(nextText);
          }
        }
      : undefined;

    const run = (p: Record<string, unknown>) => {
      if (streamingEnabled && handleStreamRaw) {
        return forcedKey
          ? callGeminiStream(forcedKey, targetModel, p, handleStreamRaw)
          : executeWithKeyRotation((key) =>
              callGeminiStream(key, targetModel, p, handleStreamRaw)
            );
      }
      return forcedKey
        ? callGeminiGenerate(forcedKey, targetModel, p)
        : executeWithKeyRotation((key) => callGeminiGenerate(key, targetModel, p));
    };

    try {
      return await run(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (modelThinkingLevel === 'minimal' && /minimal is not supported/i.test(msg)) {
        const fallbackThinking = buildThinkingConfigForModel(targetModel, 'low');
        const retryPayload = {
          ...basePayload,
          generationConfig: {
            ...baseGenConfig,
            ...(fallbackThinking ? { thinkingConfig: fallbackThinking } : {}),
          },
        };
        lastEmitted = '';
        return await run(retryPayload);
      }
      throw err;
    }
  };

  const generateWithResilience = async (
    basePayload: Record<string, unknown>,
    baseGenConfig: Record<string, unknown>,
    forcedKey?: string,
    useFileSearchPool = false,
    streamJsonAnswerOnly = false
  ): Promise<{ json: any; modelUsed: string }> => {
    const autoFallback = getAutoModelFallback();
    const pool = useFileSearchPool ? FILE_SEARCH_FALLBACK_MODELS : HYBRID_RAG_FALLBACK_MODELS;
    const candidates = autoFallback
      ? [primaryModel, ...pool.filter((m) => m !== primaryModel)]
      : [primaryModel];

    let lastErr: unknown;
    for (const candidateModel of candidates) {
      try {
        const json = await tryGenerateForModel(
          candidateModel,
          basePayload,
          baseGenConfig,
          forcedKey,
          streamJsonAnswerOnly
        );
        return { json, modelUsed: candidateModel };
      } catch (err) {
        lastErr = err;
        const status = (err as GeminiApiError)?.status;
        const msg = err instanceof Error ? err.message : '';
        const shouldFallbackModel =
          autoFallback &&
          (status === 503 ||
            status === 429 ||
            status === 404 ||
            /UNAVAILABLE|high demand|quota|not found/i.test(msg));
        if (!shouldFallbackModel) {
          throw err;
        }
        console.warn(
          `[Gemini Model Fallback] ${candidateModel} unavailable (${status || msg}). Switching to next model...`
        );
      }
    }
    throw lastErr;
  };

  // Built-in Archive.db Sharded File Search Path (Multi-Notebook Plan + Modular Agentic RAG)
  let archiveVirtualSources: Source[] = [];
  let synthesisForcedKey: string | undefined;
  const retrievalNoteParts: string[] = [];
  const agenticCfg = getAgenticRetrievalConfig();
  const effectiveAgentic = forceAgenticDeepen
    ? {
        ...agenticCfg,
        enabled: true,
        maxRefinementRounds: (Math.max(2, agenticCfg.maxRefinementRounds) as 1 | 2),
        enableHyDE: true,
        enableWholeReportContinuity: true,
        enableHybridArchiveFusion: true,
        enableLlmReranking: true,
        enableCragLoop: true,
      }
    : agenticCfg;
  const runAgenticLoop = effectiveAgentic.enabled;

  const callAgentModel = async (
    targetModel: string,
    payload: Record<string, unknown>,
    hasKeys: boolean,
    allowProxy: boolean
  ) => {
    if (hasKeys) {
      return await executeWithKeyRotation((key) =>
        callGeminiGenerate(key, targetModel, payload)
      );
    }
    if (allowProxy) {
      return await callGeminiGenerate(PROXY_KEY_SENTINEL, targetModel, payload);
    }
    throw new Error('No key available for agent model');
  };

  if (archiveEnabled && archiveMode) {
    const allStoredKeys = getStoredApiKeys();
    const usableKeys = allStoredKeys.filter((k) => k.status !== 'invalid');
    const keyPool = usableKeys.length > 0 ? usableKeys : allStoredKeys;
    const keyByMask = new Map(keyPool.map((k) => [maskApiKey(k.key), k.key]));
    const proxyCfg = getArchiveProxyConfig();
    const hasPasscodeProxy = isArchiveProxyConfigured();
    const hasWorkerUrl = /^https?:\/\/.+/i.test(proxyCfg.workerUrl);
    const hasKeyOnlyProxy = hasWorkerUrl && keyPool.length > 0;
    const proxyReady = hasPasscodeProxy || hasKeyOnlyProxy;

    const distilled = extractRetrievalQuery(question);
    const storeById = new Map(ARCHIVE_SHARD_STORES.map((s) => [s.id, s]));

    let planRequests: Array<CombinedArchiveRequestTarget & { store: ArchiveShardStore }> = [];
    let combinedNotebookCount = 1;

    if (primaryNotebookId) {
      const plan = buildCombinedArchivePlan(
        primaryNotebookId,
        archiveMode.extraNotebookIds ?? []
      );
      combinedNotebookCount = plan.combinedNotebooks.length;
      planRequests = plan.requests
        .map((r) => {
          const st = storeById.get(r.storeId);
          return st ? { ...r, store: st } : null;
        })
        .filter((x): x is CombinedArchiveRequestTarget & { store: ArchiveShardStore } => x !== null);
    }

    if (planRequests.length === 0) {
      const rankedStores = selectArchiveStoresForQuery(
        distilled,
        archiveMode.modalityFilter,
        3,
        archiveMode.storeIds
      );
      const fallbackFilter = archiveMode.metadataFilter?.trim() || '';
      planRequests = rankedStores.map((st) => ({
        storeId: st.id,
        metadataFilter: fallbackFilter,
        notebookIds: [],
        notebookTitles: [st.region],
        store: st,
      }));
    }

    if (combinedNotebookCount > 1) {
      retrievalNoteParts.push(`Combined ${combinedNotebookCount} notebooks`);
    }

    const runnableRequests = planRequests.filter(
      (r) => keyByMask.has(r.store.keyMask) || proxyReady
    );
    if (runnableRequests.length === 0) {
      const neededMasks = planRequests
        .map((r) => `${r.store.keyMask} (${r.store.modality})`)
        .join(', ');
      throw new Error(
        `No matching API key or Shared Proxy found for archive.db File Search stores (${neededMasks}). Open "Add Gemini Key" to add your key(s) or enter the Shared Archive Proxy URL + Passcode.`
      );
    }

    // Determine synthesis routing: prefer user's own local key(s) whenever present & preferred
    if (hasPasscodeProxy && (keyPool.length === 0 || !proxyCfg.preferOwnKeyForSynthesis)) {
      synthesisForcedKey = PROXY_KEY_SENTINEL;
    }

    const canDirectSingleStoreFs =
      !runAgenticLoop &&
      runnableRequests.length === 1 &&
      keyByMask.has(runnableRequests[0].store.keyMask) &&
      selectedSources.length === 0 &&
      (FILE_SEARCH_FALLBACK_MODELS.includes(primaryModel) ||
        primaryModel === 'gemini-2.5-flash');

    if (canDirectSingleStoreFs) {
      const targetReq = runnableRequests[0];
      const ownerKey = keyByMask.get(targetReq.store.keyMask)!;
      const singleFilter = targetReq.metadataFilter?.trim() || undefined;
      const lengthInstruction =
        customInstructions.responseLength === 'longer'
          ? 'Provide a thorough, complete response.'
          : customInstructions.responseLength === 'shorter'
            ? 'Keep the response concise and tight.'
            : 'Use an appropriate balanced length.';
      const customTrim = customInstructions.customText.trim();
      const fsSystem = draftingMode
        ? [
            ...(customTrim
              ? ['MANDATORY USER CUSTOM INSTRUCTIONS:', customTrim, '']
              : []),
            'STYLE & GROUNDING RULES:',
            '1. Retrieve sample reports from the archive.db File Search store and strictly mirror their structure, section labels, and medical lexicon.',
            '2. Do NOT copy patient dates, patient IDs, ages/genders, or doctor signatures from sample reports.',
            '3. Do NOT add artificial markdown headings (#, ##) or bold wrappers inside the drafted report unless present in the sample reports.',
            `4. ${lengthInstruction}`,
          ].join('\n')
        : buildGroundedSystemInstruction(customInstructions, []);

      const { json: fsJson, modelUsed: fsModelUsed } = await generateWithResilience(
        {
          systemInstruction: { parts: [{ text: fsSystem }] },
          contents: [{ role: 'user', parts: [{ text: question }] }],
          tools: [
            {
              fileSearch: {
                fileSearchStoreNames: [targetReq.store.storeName],
                topK: retrievalParams.fileSearchTopK,
                ...(singleFilter ? { metadataFilter: singleFilter } : {}),
              },
            },
          ],
        },
        {},
        ownerKey,
        true
      );

      const fsText = extractResponseText(fsJson);
      if (!fsText) {
        throw new Error('Archive File Search returned an empty answer.');
      }

      const gmChunks: any[] = Array.isArray(
        fsJson?.candidates?.[0]?.groundingMetadata?.groundingChunks
      )
        ? fsJson.candidates[0].groundingMetadata.groundingChunks
        : [];
      const retrievedChunkTexts = gmChunks
        .map((c: any) => (c?.retrievedContext?.text ?? '').trim())
        .filter(Boolean);
      const joinedText = retrievedChunkTexts.join('\n\n');
      const virtualSource: Source = {
        id: targetReq.store.id,
        title: `Archive (${targetReq.notebookTitles.join(' + ')})`,
        type: 'text',
        content: joinedText,
        passages: segmentSourceText(joinedText),
        customInstructions: '',
        selected: true,
        wordCount: joinedText.split(/\s+/).filter(Boolean).length,
        addedAt: new Date().toISOString(),
      };

      const allowFsCitations =
        fileSearchCitationsEnabled && (!draftingMode || styleModeCitationsEnabled);
      const fsGrounding =
        allowFsCitations && virtualSource.passages.length > 0
          ? buildCitationsFromGroundingMetadata(
              fsText,
              fsJson?.candidates?.[0]?.groundingMetadata,
              [virtualSource]
            )
          : { answer: fsText, citations: [] as Citation[] };

      return {
        answer: fsGrounding.answer,
        insufficientContext: false,
        citations: fsGrounding.citations,
        usedSourceCount: 1,
        retrievalMode: 'file-search',
        passagesUsed: gmChunks.length,
        totalPassages: targetReq.store.reportCount,
        modelUsed: fsModelUsed,
        retrievalNote: retrievalNoteParts.join(' · ') || undefined,
        retrievedSources: collectCitedSources(fsGrounding.citations, [virtualSource]),
      };
    }

    // 2-Step Retrieval helper across any combination of notebooks (direct keys + Worker proxy batches of up to 12)
    const fsRetrieverModels = [
      'gemini-3-flash-preview',
      'gemini-3.5-flash-lite',
      'gemini-2.5-flash',
    ];

    const graderModel =
      effectiveAgentic.agentModel === 'selected'
        ? primaryModel
        : effectiveAgentic.agentModel === 'auto'
          ? 'gemini-3-flash-preview'
          : effectiveAgentic.agentModel;
    const rawArchiveChunkPool: string[] = [];

    const executeArchiveRetrievalPass = async (
      queryText: string,
      topK: number,
      roundLabel: string,
      seenChunkHashes: Set<string>,
      collectRawChunks?: string[]
    ): Promise<Source[]> => {
      const localTargets: Array<{
        req: CombinedArchiveRequestTarget & { store: ArchiveShardStore };
        ownerKey: string;
      }> = [];
      const proxyTargets: Array<CombinedArchiveRequestTarget & { store: ArchiveShardStore }> = [];

      for (const req of runnableRequests) {
        const ownerKey = keyByMask.get(req.store.keyMask);
        if (ownerKey) {
          localTargets.push({ req, ownerKey });
        } else if (proxyReady) {
          proxyTargets.push(req);
        }
      }

      const localPromise = Promise.all(
        localTargets.map(async ({ req, ownerKey }, idx) => {
          const filter = req.metadataFilter?.trim() || undefined;
          for (const rModel of fsRetrieverModels) {
            try {
              const body: Record<string, unknown> = {
                contents: [{ role: 'user', parts: [{ text: queryText }] }],
                tools: [
                  {
                    fileSearch: {
                      fileSearchStoreNames: [req.store.storeName],
                      topK,
                      ...(filter ? { metadataFilter: filter } : {}),
                    },
                  },
                ],
                generationConfig: {
                  thinkingConfig: buildThinkingConfigForModel(rModel, 'minimal'),
                },
              };
              const resJson = await callGeminiGenerate(ownerKey, rModel, body);
              const gm = resJson?.candidates?.[0]?.groundingMetadata;
              const rawChunks = Array.isArray(gm?.groundingChunks)
                ? gm.groundingChunks
                    .map((c: any) => (c?.retrievedContext?.text ?? '').trim())
                    .filter(Boolean)
                : [];
              const deduped = rawChunks.filter((txt: string) => {
                const h = simpleHash(txt.slice(0, 260));
                if (seenChunkHashes.has(h)) return false;
                seenChunkHashes.add(h);
                if (collectRawChunks) collectRawChunks.push(txt);
                return true;
              });
              const summaryTxt = extractResponseText(resJson);
              const combined =
                deduped.length > 0
                  ? deduped.join('\n\n')
                  : seenChunkHashes.size === 0
                    ? summaryTxt
                    : '';
              if (!combined.trim()) return null;
              const label =
                req.notebookTitles.length > 0 ? req.notebookTitles.join(' + ') : req.store.region;
              return {
                id: `${req.storeId}_${roundLabel}_${idx}`,
                title: `Archive · ${label} (${roundLabel})`,
                type: 'text' as const,
                content: combined,
                passages: segmentSourceText(combined),
                customInstructions: '',
                selected: true,
                wordCount: combined.split(/\s+/).length,
                addedAt: new Date().toISOString(),
              } satisfies Source;
            } catch {
              // Try next retriever model
            }
          }
          return null;
        })
      );

      const proxyPromise: Promise<Array<Source | null>> =
        proxyTargets.length > 0 && proxyReady
          ? (async () => {
              const batches: Array<typeof proxyTargets> = [];
              for (let i = 0; i < proxyTargets.length; i += 12) {
                batches.push(proxyTargets.slice(i, i + 12));
              }
              const batchResults = await Promise.all(
                batches.map(async (batch, bIdx) => {
                  const reqHeaders: Record<string, string> = {
                    'Content-Type': 'application/json',
                    'X-Archive-Client': 'sourcenotebook-key-only',
                  };
                  if (proxyCfg.passcode) {
                    reqHeaders['X-Archive-Passcode'] = proxyCfg.passcode;
                  }
                  const res = await fetch(`${proxyCfg.workerUrl}/archive-retrieve`, {
                    method: 'POST',
                    headers: reqHeaders,
                    body: JSON.stringify({
                      requests: batch.map((target) => ({
                        storeId: target.store.id,
                        keyMask: target.store.keyMask,
                        storeName: target.store.storeName,
                        query: queryText,
                        topK,
                        ...(target.metadataFilter?.trim()
                          ? { metadataFilter: target.metadataFilter.trim() }
                          : {}),
                      })),
                    }),
                  });
                  const json = await res.json().catch(() => ({}));
                  if (!res.ok) {
                    throw new Error(
                      json.error?.message ||
                        `Shared Archive Proxy error (HTTP ${res.status}). Check Worker URL and passcode.`
                    );
                  }
                  const items: any[] = Array.isArray(json.results) ? json.results : [];
                  return items
                    .map((item, idx): Source | null => {
                      const target = batch[idx];
                      if (!target) return null;
                      const chunks: string[] = Array.isArray(item.chunks) ? item.chunks : [];
                      const deduped = chunks.filter((txt) => {
                        const clean = txt.trim();
                        if (!clean) return false;
                        const h = simpleHash(clean.slice(0, 260));
                        if (seenChunkHashes.has(h)) return false;
                        seenChunkHashes.add(h);
                        if (collectRawChunks) collectRawChunks.push(clean);
                        return true;
                      });
                      const combined =
                        deduped.length > 0
                          ? deduped.join('\n\n')
                          : seenChunkHashes.size === 0
                            ? String(item.summaryText || '')
                            : '';
                      if (!combined.trim()) return null;
                      const label =
                        target.notebookTitles.length > 0
                          ? target.notebookTitles.join(' + ')
                          : target.store.region;
                      return {
                        id: `${target.store.id}_${roundLabel}_${bIdx}_${idx}`,
                        title: `Archive · ${label} (${roundLabel})`,
                        type: 'text',
                        content: combined,
                        passages: segmentSourceText(combined),
                        customInstructions: '',
                        selected: true,
                        wordCount: combined.split(/\s+/).length,
                        addedAt: new Date().toISOString(),
                      };
                    })
                    .filter((x): x is Source => x !== null);
                })
              );
              return batchResults.flat();
            })()
          : Promise.resolve([] as Source[]);

      const [localRes, proxyRes] = await Promise.all([localPromise, proxyPromise]);
      return [...localRes, ...proxyRes].filter((s): s is Source => s !== null);
    };

    const decomposed = decomposeClinicalFindings(question, retrievalParams.maxSubQueries);
    const fsRetrievalQuery = [
      'Retrieve representative verbatim sample radiology reports, section layouts, normal negatives, and clinical phrasings matching these findings:',
      ...decomposed.slice(0, 14).map((line, i) => `${i + 1}. ${line}`),
    ].join('\n');

    const seenChunkHashes = new Set<string>();
    const hasModelAccess = keyPool.length > 0 || hasPasscodeProxy;

    // Option 1: HyDE (Hypothetical Consultant Report + Formal Lexicon Expansion) alongside Round 1
    let hydeSearchPromise: Promise<Source[]> = Promise.resolve([]);
    if (runAgenticLoop && effectiveAgentic.enableHyDE && hasModelAccess) {
      if (streamingEnabled && onStreamDelta) {
        onStreamDelta(
          `*Agentic HyDE (${graderModel}): translating findings into formal consultant report lexicon & searching...*`
        );
      }
      hydeSearchPromise = (async () => {
        try {
          const hydeJson = await callAgentModel(
            graderModel,
            {
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: [
                        'Translate these rough/resident radiology findings into BOTH a compact hypothetical attending report excerpt (FINDINGS + IMPRESSION terminology) AND formal medical keywords/synonyms so vector + keyword search can match gold-standard sample reports.',
                        `SELECTED EXAM(S): ${runnableRequests.map((r) => r.notebookTitles.join(', ')).join(' | ')}`,
                        'RAW FINDINGS:',
                        decomposed.join('\n'),
                      ].join('\n'),
                    },
                  ],
                },
              ],
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'OBJECT',
                  properties: {
                    hypotheticalFindings: {
                      type: 'STRING',
                      description: '4-6 lines mimicking an attending radiologist report findings/impression.',
                    },
                    lexiconKeywords: {
                      type: 'STRING',
                      description: 'Comma-separated standard radiology synonyms and secondary signs.',
                    },
                  },
                  required: ['hypotheticalFindings', 'lexiconKeywords'],
                },
                thinkingConfig: buildThinkingConfigForModel(graderModel, 'minimal'),
              },
            },
            keyPool.length > 0,
            hasPasscodeProxy
          );
          const parsedHyde = JSON.parse(extractResponseText(hydeJson) || '{}');
          const hydeQueryText = [
            'Retrieve sample radiology reports phrased similarly to:',
            String(parsedHyde.hypotheticalFindings || '').trim(),
            `Key medical terms: ${String(parsedHyde.lexiconKeywords || '').trim()}`,
          ]
            .filter(Boolean)
            .join('\n');
          if (hydeQueryText.length > 40) {
            retrievalNoteParts.push('HyDE');
            return await executeArchiveRetrievalPass(
              hydeQueryText,
              Math.max(retrievalParams.fileSearchTopK, 22),
              'HyDE',
              seenChunkHashes,
              rawArchiveChunkPool
            );
          }
        } catch {
          // Graceful fallback without HyDE
        }
        return [];
      })();
    }

    const r1Sources = await executeArchiveRetrievalPass(
      fsRetrievalQuery,
      retrievalParams.fileSearchTopK,
      'R1',
      seenChunkHashes,
      rawArchiveChunkPool
    );
    const hydeSources = await hydeSearchPromise;
    archiveVirtualSources = [...r1Sources, ...hydeSources];

    if (archiveVirtualSources.length === 0 && selectedSources.length === 0) {
      throw new Error(
        'Could not retrieve matching reports from the archive.db File Search stores. Check your API keys or Proxy passcode.'
      );
    }

    // Option 2: CRAG Self-Reflective Corrective Retrieval Loop
    if (runAgenticLoop && effectiveAgentic.enableCragLoop && hasModelAccess) {
      const totalExtraRounds = effectiveAgentic.maxRefinementRounds;
      let totalAddedPassages = 0;
      let latestReason = '';

      for (let round = 1; round <= totalExtraRounds; round++) {
        if (streamingEnabled && onStreamDelta) {
          onStreamDelta(
            `*Agentic CRAG (${graderModel}): inspecting coverage after Round ${round}...*`
          );
        }

        const previewBlock = archiveVirtualSources
          .map((s) => `[${s.title}]\n${s.content.slice(0, 2200)}`)
          .join('\n\n')
          .slice(0, 18000);

        const evalPrompt = [
          'You are a Radiology Retrieval Quality Inspector inside an agentic RAG pipeline.',
          'Compare the USER CLINICAL FINDINGS against the RETRIEVED ARCHIVE SAMPLES below.',
          forceAgenticDeepen && round === 1 && previousWeakAnswer
            ? `The user marked the previous output unsatisfactory and clicked "Refine retrieval":\nPREVIOUS OUTPUT EXCERPT:\n${previousWeakAnswer.slice(0, 1200)}\n`
            : '',
          'USER CLINICAL FINDINGS / QUESTION:',
          decomposed.join('\n'),
          '',
          `SELECTED NOTEBOOKS: ${runnableRequests.map((r) => r.notebookTitles.join(', ')).join(' | ')}`,
          '',
          'RETRIEVED ARCHIVE SAMPLES SO FAR:',
          previewBlock || '(None retrieved yet)',
          '',
          'Evaluate strictly:',
          '1. Are specific findings, secondary associated signs, measurements, anatomical structures, and standard report formatting/impression templates well represented in the retrieved samples?',
          '2. If "partial" or "poor" (or user requested deeper refinement), produce 2 to 3 targeted File Search queries converting any lay/resident phrasing into formal radiologist terminology, differential keywords, and exact anatomic terms.',
        ].join('\n');

        let evalResult: {
          sufficiency?: 'good' | 'partial' | 'poor';
          reason?: string;
          refinedQueries?: string[];
          recommendedTopK?: number;
        } | null = null;

        try {
          const evalJson = await callAgentModel(
            graderModel,
            {
              contents: [{ role: 'user', parts: [{ text: evalPrompt }] }],
              generationConfig: {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: 'OBJECT',
                  properties: {
                    sufficiency: {
                      type: 'STRING',
                      description: 'Exactly one of: good, partial, poor',
                    },
                    reason: {
                      type: 'STRING',
                      description: 'Short 1-sentence assessment of missing pathologies or phrasing gaps.',
                    },
                    refinedQueries: {
                      type: 'ARRAY',
                      items: { type: 'STRING' },
                      description: 'Up to 3 targeted medical-lexicon File Search queries to recover missing findings/layouts.',
                    },
                    recommendedTopK: {
                      type: 'INTEGER',
                      description: 'Recommended File Search topK (between 16 and 36).',
                    },
                  },
                  required: ['sufficiency', 'reason', 'refinedQueries'],
                },
                thinkingConfig: buildThinkingConfigForModel(graderModel, 'minimal'),
              },
            },
            keyPool.length > 0,
            hasPasscodeProxy
          );
          const rawEval = extractResponseText(evalJson);
          if (rawEval) {
            evalResult = JSON.parse(rawEval);
          }
        } catch {
          break;
        }

        const suff = (evalResult?.sufficiency || 'good').toLowerCase();
        latestReason = (evalResult?.reason || '').trim();
        const queries = Array.isArray(evalResult?.refinedQueries)
          ? evalResult!.refinedQueries.map((q) => String(q).trim()).filter(Boolean).slice(0, 3)
          : [];

        if (suff === 'good' && !(forceAgenticDeepen && round === 1)) {
          if (round === 1) {
            retrievalNoteParts.push(`CRAG: sufficient`);
          }
          break;
        }
        if (queries.length === 0) break;

        if (streamingEnabled && onStreamDelta) {
          onStreamDelta(
            `*Agentic CRAG: gap detected (${latestReason || suff}). Running Round ${round + 1} with ${queries.length} refined queries...*`
          );
        }

        const boostedTopK = Math.max(
          retrievalParams.fileSearchTopK,
          Math.min(36, Number(evalResult?.recommendedTopK) || 28)
        );
        const extraSourcesNested = await Promise.all(
          queries.map((rq, qIdx) =>
            executeArchiveRetrievalPass(
              `Find verbatim sample radiology reports matching: ${rq}`,
              boostedTopK,
              `CRAG_R${round + 1}Q${qIdx + 1}`,
              seenChunkHashes,
              rawArchiveChunkPool
            )
          )
        );
        const extraSources = extraSourcesNested.flat();
        const newlyAddedCount = extraSources.reduce((acc, s) => acc + s.passages.length, 0);
        totalAddedPassages += newlyAddedCount;
        archiveVirtualSources = [...archiveVirtualSources, ...extraSources];

        if (newlyAddedCount === 0) {
          break;
        }
      }

      if (totalAddedPassages > 0) {
        retrievalNoteParts.push(
          `CRAG +${totalAddedPassages} passages${latestReason ? ` (${latestReason})` : ''}`
        );
      }
    }

    // Option 3: Whole-Report Boundary Continuity (Small-to-Big Parent Report Reconstruction)
    if (runAgenticLoop && effectiveAgentic.enableWholeReportContinuity && rawArchiveChunkPool.length > 0) {
      const parsedSegs = splitArchiveChunksIntoReportSegments(rawArchiveChunkPool);
      const anchors = extractContinuationAnchors(
        parsedSegs,
        decomposed.join(' '),
        4
      );
      const continuationChunks: string[] = [];

      if (anchors.length > 0) {
        if (streamingEnabled && onStreamDelta) {
          onStreamDelta(
            `*Whole-Report Continuity: stitching ${anchors.length} split report boundaries (Technique -> IMPRESSION)...*`
          );
        }
        await Promise.all(
          anchors.map((anc, aIdx) =>
            executeArchiveRetrievalPass(
              `Retrieve the full contiguous radiology report text (including === title header, Technique, Findings, and IMPRESSION:) containing this exact phrase:\n${anc.anchorPhrase}`,
              10,
              `Cont_${aIdx + 1}`,
              seenChunkHashes,
              continuationChunks
            )
          )
        );
      }

      const stitchedReports = stitchReportSegments(
        rawArchiveChunkPool,
        continuationChunks
      );

      if (stitchedReports.length > 0) {
        archiveVirtualSources = stitchedReports.map((rep, idx) => ({
          id: `stitched_report_${idx + 1}`,
          title: rep.title ? `Report: ${rep.title}` : `Complete Report Sample ${idx + 1}`,
          type: 'text' as const,
          content: rep.fullText,
          passages: segmentSourceText(rep.fullText),
          customInstructions: '',
          selected: true,
          wordCount: rep.fullText.split(/\s+/).length,
          addedAt: new Date().toISOString(),
        }));
        const wholeImpCount = stitchedReports.filter((r) => r.hasHeader && r.hasImpression).length;
        retrievalNoteParts.push(
          `Stitched ${stitchedReports.length} reports (${wholeImpCount} complete)`
        );
      }
    }
  }

  // Combine any Archive.db retrieved sources with user-selected sources
  const combinedSources = [...archiveVirtualSources, ...selectedSources];

  // Optional Gemini File Search API path (when user selects Gemini File Search Store & model supports it)
  if (
    !archiveEnabled &&
    retrievalEngine === 'file-search' &&
    getTotalSelectedChars(selectedSources) > retrievalParams.longContextBypassChars &&
    !primaryModel.includes('robotics')
  ) {
    const storeInfo = await ensureFileSearchStoreForSources(selectedSources);
    if (storeInfo && storeInfo.storeNames.length > 0) {
      const lengthInstruction =
        customInstructions.responseLength === 'longer'
          ? 'Provide a thorough, complete response.'
          : customInstructions.responseLength === 'shorter'
            ? 'Keep the response concise and tight.'
            : 'Use an appropriate balanced length.';
      const fsSystem = draftingMode
        ? [
            'MANDATORY USER CUSTOM INSTRUCTIONS:',
            customInstructions.customText.trim(),
            '',
            'STYLE & GROUNDING RULES:',
            '1. Retrieve sample reports from the File Search tool and strictly mirror their structure, section labels, and medical lexicon.',
            '2. Do NOT copy patient dates, patient IDs, ages/genders, or doctor signatures from sample reports.',
            '3. Do NOT add artificial markdown headings (#, ##) or bold wrappers inside the drafted report unless present in the sample reports.',
            `4. ${lengthInstruction}`,
          ].join('\n')
        : buildGroundedSystemInstruction(customInstructions, selectedSources);

      const { json: fsJson, modelUsed: fsModelUsed } = await generateWithResilience(
        {
          systemInstruction: { parts: [{ text: fsSystem }] },
          contents: [{ role: 'user', parts: [{ text: question }] }],
          tools: [
            {
              fileSearch: {
                fileSearchStoreNames: storeInfo.storeNames,
                topK: retrievalParams.fileSearchTopK,
              },
            },
          ],
        },
        {},
        storeInfo.ownerKey,
        true
      );

      const fsText = extractResponseText(fsJson);
      if (!fsText) {
        throw new Error('Gemini File Search returned an empty answer.');
      }

      const allowFsCitations =
        fileSearchCitationsEnabled && (!draftingMode || styleModeCitationsEnabled);
      const fsGrounding = allowFsCitations
        ? buildCitationsFromGroundingMetadata(
            fsText,
            fsJson?.candidates?.[0]?.groundingMetadata,
            selectedSources
          )
        : { answer: fsText, citations: [] as Citation[] };

      return {
        answer: fsGrounding.answer,
        insufficientContext: false,
        citations: fsGrounding.citations,
        usedSourceCount: selectedSources.length,
        retrievalMode: 'file-search',
        modelUsed: fsModelUsed,
      };
    }
  }

  // Stage 4: Adaptive Multi-Finding Hybrid RAG + Optional Forced Archive Fusion + Whole-Report Budget
  const totalSelectedChars = getTotalSelectedChars(combinedSources);
  const wholeContinuityActive = runAgenticLoop && effectiveAgentic.enableWholeReportContinuity;
  const effectiveBypassChars = wholeContinuityActive
    ? Math.max(retrievalParams.longContextBypassChars, 160_000)
    : retrievalParams.longContextBypassChars;
  const effectiveCharBudget = wholeContinuityActive
    ? Math.max(retrievalParams.charBudget, 120_000)
    : retrievalParams.charBudget;
  const forceHybridFusion =
    runAgenticLoop &&
    effectiveAgentic.enableHybridArchiveFusion &&
    combinedSources.length > 0;

  let selection: HybridSelectionResult;

  if (totalSelectedChars > effectiveBypassChars || forceHybridFusion) {
    const multiPre = preFilterMultiFindingCandidates({
      query: question,
      sources: combinedSources,
      maxCandidates: Math.max(retrievalParams.maxCandidates, forceHybridFusion ? 140 : 80),
      maxSubQueries: retrievalParams.maxSubQueries,
      perFindingLexicalCap: retrievalParams.perFindingLexicalCap,
    });

    if (multiPre.subQueries.length > 1) {
      let subQueryEmbeddings: Array<number[] | null> = new Array(
        multiPre.subQueries.length
      ).fill(null);
      const passageEmbeddings = new Map<string, number[]>();

      try {
        const textsToEmbed = [
          ...multiPre.subQueries,
          ...multiPre.candidates.map((c) => `${c.sourceTitle}\n${c.passage.text}`),
        ];
        const allVectors = await embedTextsWithCacheClient(textsToEmbed);
        subQueryEmbeddings = allVectors.slice(0, multiPre.subQueries.length);
        for (let i = 0; i < multiPre.candidates.length; i++) {
          const vec = allVectors[multiPre.subQueries.length + i];
          if (vec) passageEmbeddings.set(multiPre.candidates[i].key, vec);
        }
      } catch {
        // Graceful fallback to multi-finding lexical RRF
      }

      selection = selectMultiFindingPassages({
        preFilter: multiPre,
        sources: combinedSources,
        subQueryEmbeddings,
        passageEmbeddings,
        charBudget: effectiveCharBudget,
        semanticWeight: retrievalParams.semanticWeight,
        lexicalWeight: retrievalParams.lexicalWeight,
        neighborWindow: wholeContinuityActive ? Math.max(1, retrievalParams.neighborWindow) as 0 | 1 | 2 : retrievalParams.neighborWindow,
      });
    } else {
      let queryEmbedding: number[] | null = null;
      const passageEmbeddings = new Map<string, number[]>();
      try {
        const { candidates, distilledQuery } = preFilterLexicalCandidates({
          query: question,
          sources: combinedSources,
          maxCandidates: Math.max(retrievalParams.maxCandidates, forceHybridFusion ? 140 : 80),
        });
        const textsToEmbed = [
          distilledQuery,
          ...candidates.map((c) => `${c.sourceTitle}\n${c.passage.text}`),
        ];
        const allVectors = await embedTextsWithCacheClient(textsToEmbed);
        queryEmbedding = allVectors[0];
        for (let i = 0; i < candidates.length; i++) {
          const vec = allVectors[i + 1];
          if (vec) passageEmbeddings.set(candidates[i].key, vec);
        }
      } catch {
        // Graceful fallback to lexical RRF
      }

      selection = selectGroundedPassages({
        query: question,
        sources: combinedSources,
        queryEmbedding,
        passageEmbeddings,
        charBudget: effectiveCharBudget,
        semanticWeight: retrievalParams.semanticWeight,
        lexicalWeight: retrievalParams.lexicalWeight,
        neighborWindow: wholeContinuityActive ? Math.max(1, retrievalParams.neighborWindow) as 0 | 1 | 2 : retrievalParams.neighborWindow,
      });
    }

    if (forceHybridFusion) {
      retrievalNoteParts.push('Hybrid RRF');
    }
  } else {
    selection = selectGroundedPassages({
      query: question,
      sources: combinedSources,
      charBudget: effectiveBypassChars,
    });
  }

  // Stage 5: Optional Listwise LLM Reranker (RankGPT precision filter)
  if (
    runAgenticLoop &&
    effectiveAgentic.enableLlmReranking &&
    selection.filteredSources.length > 4 &&
    (getStoredApiKeys().length > 0 || isArchiveProxyConfigured())
  ) {
    const rankerModel =
      effectiveAgentic.agentModel === 'selected'
        ? primaryModel
        : effectiveAgentic.agentModel === 'auto'
          ? 'gemini-3-flash-preview'
          : effectiveAgentic.agentModel;
    if (streamingEnabled && onStreamDelta) {
      onStreamDelta(
        `*RankGPT Reranker (${rankerModel}): filtering ${selection.filteredSources.length} candidates...*`
      );
    }
    try {
      const capItems = selection.filteredSources.slice(0, 24);
      const listBlock = capItems
        .map((src, idx) => `[${idx}] (${src.title})\n${src.content.slice(0, 520)}`)
        .join('\n\n');
      const rerankPrompt = [
        'You are a RankGPT Listwise Radiology Reranker.',
        'Order the most clinically useful sample reports FIRST and exclude off-topic or pure negative hits unless needed as normal templates.',
        `USER QUERY:\n${extractRetrievalQuery(question).slice(0, 1400)}`,
        '',
        'CANDIDATE PASSAGES:',
        listBlock,
        '',
        'Return JSON with "keepIndices" (best indices first, keep at least 6 if available) and "droppedSummary".',
      ].join('\n');
      const hasKeys = getStoredApiKeys().length > 0;
      const allowProxy = isArchiveProxyConfigured();
      const rerankJson = await callAgentModel(
        rankerModel,
        {
          contents: [{ role: 'user', parts: [{ text: rerankPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: 'OBJECT',
              properties: {
                keepIndices: {
                  type: 'ARRAY',
                  items: { type: 'INTEGER' },
                },
                droppedSummary: { type: 'STRING' },
              },
              required: ['keepIndices'],
            },
            thinkingConfig: buildThinkingConfigForModel(rankerModel, 'minimal'),
          },
        },
        hasKeys,
        allowProxy
      );
      const parsedRank = JSON.parse(extractResponseText(rerankJson) || '{}');
      const indices: number[] = Array.isArray(parsedRank.keepIndices)
        ? parsedRank.keepIndices.filter(
            (n: unknown): n is number =>
              typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < capItems.length
          )
        : [];
      const dedupedIndices = Array.from(new Set(indices));
      if (dedupedIndices.length >= Math.min(4, capItems.length)) {
        const reordered = dedupedIndices.map((i) => capItems[i]);
        const keptSet = new Set(dedupedIndices);
        // Preserve minimum floor of 6 sources if too many dropped
        if (reordered.length < Math.min(6, capItems.length)) {
          for (let i = 0; i < capItems.length && reordered.length < 6; i++) {
            if (!keptSet.has(i)) reordered.push(capItems[i]);
          }
        }
        selection = {
          ...selection,
          filteredSources: reordered,
        };
        retrievalNoteParts.push(`RankGPT kept ${reordered.length}/${capItems.length}`);
      }
    } catch {
      // Non-fatal: keep RRF order if reranker fails
    }
  }

  const sourceContextBlock = buildSourceContextBlock(selection.filteredSources);
  const historyText =
    history.length > 0
      ? history
          .slice(-8)
          .map((turn) => `${turn.role === 'user' ? 'USER' : 'ASSISTANT'}: ${turn.content}`)
          .join('\n\n')
      : 'None (start of conversation).';

  if (draftingMode) {
    const lengthInstruction =
      customInstructions.responseLength === 'longer'
        ? 'Provide a thorough, complete report and comprehensive feedback as requested.'
        : customInstructions.responseLength === 'shorter'
          ? 'Keep the response concise and tight.'
          : 'Use an appropriate balanced length.';

    const citationRule = styleModeCitationsEnabled
      ? '4. Do NOT add artificial markdown headings (#, ##) or bold labels (**...**) unless present in samples. Include inline clickable [1], [2] citations referencing exact passages from SELECTED SOURCES that supplied the phrasing, template structure, or teaching points.'
      : '4. Do NOT add artificial markdown headings (#, ##), bold labels (**...**), or [1]/[2] citation brackets inside a drafted report unless present in the uploaded sample reports or explicitly requested.';

    const customTrim = customInstructions.customText.trim();
    const systemInstructionText = [
      'You are an expert assistant following the user’s instructions and uploaded reference documents.',
      '',
      ...(customTrim
        ? ['MANDATORY USER CUSTOM INSTRUCTIONS (HIGHEST PRIORITY):', customTrim, '']
        : []),
      'REFERENCE DOCUMENT & STYLE RULES:',
      '1. Use the SELECTED SOURCES below as your template database for report structure, section labels, medical terminology, lexicon, and phrasing.',
      '2. Preserve EVERY finding, measurement, quadrant, and clinical profile detail provided by the user while refining resident wording/typos into expert consultant phrasing.',
      '3. Do NOT copy patient dates, patient IDs, ages/genders, or doctor names/signatures from the sample reports.',
      citationRule,
      '5. If the user explicitly asks for an additional section (e.g., "Attending Feedback & Teaching Points"), include it cleanly after the main output.',
      `6. ${lengthInstruction}`,
    ].join('\n');

    const userPrompt = [
      'RETRIEVED REFERENCE SAMPLES FROM SELECTED SOURCES:',
      sourceContextBlock,
      '',
      'RECENT CONVERSATION HISTORY:',
      historyText,
      '',
      'USER REQUEST:',
      question,
      ...(styleModeCitationsEnabled
        ? [
            '',
            'Return a JSON object with "answer", "insufficientContext", and "citations". Put your full formatted output in "answer" with [1], [2] markers and match exact sourceId, passageId, and verbatim exactQuote from RETRIEVED REFERENCE SAMPLES above.',
          ]
        : []),
    ].join('\n');

    if (styleModeCitationsEnabled) {
      const { json: responseJson, modelUsed: actualModelUsed } = await generateWithResilience(
        {
          systemInstruction: { parts: [{ text: systemInstructionText }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        },
        {
          responseMimeType: 'application/json',
          responseSchema: {
            type: 'OBJECT',
            properties: {
              answer: {
                type: 'STRING',
                description:
                  'Exact formatted report/response containing inline [1], [2] citation markers.',
              },
              insufficientContext: {
                type: 'BOOLEAN',
                description: 'False unless sources are completely irrelevant.',
              },
              citations: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    index: { type: 'INTEGER' },
                    sourceId: { type: 'STRING' },
                    passageId: { type: 'STRING' },
                    exactQuote: { type: 'STRING' },
                    explanation: { type: 'STRING' },
                  },
                  required: ['index', 'sourceId', 'passageId', 'exactQuote'],
                },
              },
            },
            required: ['answer', 'insufficientContext', 'citations'],
          },
        },
        synthesisForcedKey,
        false,
        true
      );

      const rawCandidateText = extractResponseText(responseJson);
      if (!rawCandidateText) {
        throw new Error('Gemini returned an empty answer. Please try asking again.');
      }

      let parsed: {
        answer?: string;
        insufficientContext?: boolean;
        citations?: Citation[];
      };
      try {
        parsed = JSON.parse(rawCandidateText);
      } catch {
        throw new Error('Could not parse structured citation JSON from Gemini response.');
      }

      const verifiedCitations = Array.isArray(parsed.citations)
        ? verifyAndAlignCitations(parsed.citations, combinedSources)
        : [];

      return {
        answer: (parsed.answer ?? '').trim(),
        insufficientContext: Boolean(parsed.insufficientContext),
        citations: verifiedCitations,
        usedSourceCount: combinedSources.length,
        retrievalMode: archiveVirtualSources.length > 0 ? 'file-search' : selection.mode,
        passagesUsed: selection.passagesUsed,
        totalPassages: selection.totalPassages,
        modelUsed: actualModelUsed,
        retrievalNote: retrievalNoteParts.join(' · ') || undefined,
        retrievedSources: collectCitedSources(verifiedCitations, combinedSources),
      };
    }

    const { json: responseJson, modelUsed: actualModelUsed } = await generateWithResilience(
      {
        systemInstruction: { parts: [{ text: systemInstructionText }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      },
      {},
      synthesisForcedKey
    );

    let answerText = extractResponseText(responseJson);
    if (!answerText) {
      throw new Error('Gemini returned an empty answer. Please try asking again.');
    }

    // Stage 6: Optional Post-Draft Self-RAG Verification Hop
    if (
      runAgenticLoop &&
      effectiveAgentic.enablePostDraftSelfRag &&
      (getStoredApiKeys().length > 0 || isArchiveProxyConfigured())
    ) {
      const verifierModel =
        effectiveAgentic.agentModel === 'selected'
          ? primaryModel
          : effectiveAgentic.agentModel === 'auto'
            ? 'gemini-3-flash-preview'
            : effectiveAgentic.agentModel;
      try {
        const selfRagCheck = await callAgentModel(
          verifierModel,
          {
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: [
                      'Verify this drafted radiology response against the user prompt.',
                      'Check if EVERY raw finding was included and refined, whether IMPRESSION is present, and whether "Attending Feedback & Teaching Points" was included if requested.',
                      `USER PROMPT:\n${question.slice(0, 3000)}`,
                      '',
                      `DRAFTED OUTPUT:\n${answerText.slice(0, 9000)}`,
                    ].join('\n'),
                  },
                ],
              },
            ],
            generationConfig: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: 'OBJECT',
                properties: {
                  needsCorrection: { type: 'BOOLEAN' },
                  gapNote: { type: 'STRING' },
                },
                required: ['needsCorrection', 'gapNote'],
              },
              thinkingConfig: buildThinkingConfigForModel(verifierModel, 'minimal'),
            },
          },
          getStoredApiKeys().length > 0,
          isArchiveProxyConfigured()
        );
        const parsedCheck = JSON.parse(extractResponseText(selfRagCheck) || '{}');
        if (parsedCheck.needsCorrection && parsedCheck.gapNote) {
          if (streamingEnabled && onStreamDelta) {
            onStreamDelta(
              `${answerText}\n\n---\n*Self-RAG Verification: correcting (${parsedCheck.gapNote})...*`
            );
          }
          const repairRes = await generateWithResilience(
            {
              systemInstruction: { parts: [{ text: systemInstructionText }] },
              contents: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `${userPrompt}\n\nPREVIOUS DRAFT HAD THIS GAP: ${parsedCheck.gapNote}\n\nRegenerate the complete polished response fixing this gap strictly.`,
                    },
                  ],
                },
              ],
            },
            {},
            synthesisForcedKey
          );
          const repaired = extractResponseText(repairRes.json);
          if (repaired) {
            answerText = repaired;
            retrievalNoteParts.push(`Self-RAG polished (${parsedCheck.gapNote})`);
          }
        } else {
          retrievalNoteParts.push('Self-RAG verified');
        }
      } catch {
        // Non-fatal: return verified Round 1 draft
      }
    }

    return {
      answer: answerText,
      insufficientContext: false,
      citations: [],
      usedSourceCount: combinedSources.length,
      retrievalMode: archiveVirtualSources.length > 0 ? 'file-search' : selection.mode,
      passagesUsed: selection.passagesUsed,
      totalPassages: selection.totalPassages,
      modelUsed: actualModelUsed,
      retrievalNote: retrievalNoteParts.join(' · ') || undefined,
    };
  }

  const systemInstructionText = buildGroundedSystemInstruction(
    customInstructions,
    selection.filteredSources
  );

  const userPrompt = [
    'SELECTED SOURCES:',
    sourceContextBlock,
    '',
    'RECENT CONVERSATION HISTORY:',
    historyText,
    '',
    'CURRENT USER QUESTION:',
    question,
    '',
    'Return a JSON object with "answer", "insufficientContext", and "citations". Cite every factual statement inline with [1], [2], etc., matching exact sourceId, passageId, and verbatim exactQuote from the SELECTED SOURCES above.',
  ].join('\n');

  const { json: responseJson, modelUsed: actualModelUsed } = await generateWithResilience(
    {
      systemInstruction: { parts: [{ text: systemInstructionText }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    },
    {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          answer: {
            type: 'STRING',
            description:
              'Exact grounded markdown answer containing inline citation markers like [1], [2].',
          },
          insufficientContext: {
            type: 'BOOLEAN',
            description:
              'True if the selected sources do not contain enough information to answer the question.',
          },
          citations: {
            type: 'ARRAY',
            description:
              'List of verbatim citations corresponding to each [N] marker in the answer.',
            items: {
              type: 'OBJECT',
              properties: {
                index: {
                  type: 'INTEGER',
                  description: '1-based citation number matching [index] in answer.',
                },
                sourceId: {
                  type: 'STRING',
                  description: 'Exact SOURCE_ID from the selected sources.',
                },
                passageId: {
                  type: 'STRING',
                  description: 'Exact passage identifier like P1, P2, etc.',
                },
                exactQuote: {
                  type: 'STRING',
                  description:
                    'Verbatim substring copied directly from that passage supporting the claim.',
                },
                explanation: {
                  type: 'STRING',
                  description: 'Short note on how this excerpt supports the claim.',
                },
              },
              required: ['index', 'sourceId', 'passageId', 'exactQuote'],
            },
          },
        },
        required: ['answer', 'insufficientContext', 'citations'],
      },
    },
    synthesisForcedKey,
    false,
    true
  );

  const rawCandidateText = extractResponseText(responseJson);

  if (!rawCandidateText) {
    throw new Error('Gemini returned an empty answer. Please try asking again.');
  }

  let parsed: {
    answer?: string;
    insufficientContext?: boolean;
    citations?: Citation[];
  };

  try {
    parsed = JSON.parse(rawCandidateText);
  } catch {
    throw new Error('Could not parse structured citation JSON from Gemini response.');
  }

  const verifiedCitations = Array.isArray(parsed.citations)
    ? verifyAndAlignCitations(parsed.citations, combinedSources)
    : [];

  return {
    answer: (parsed.answer ?? '').trim(),
    insufficientContext: Boolean(parsed.insufficientContext),
    citations: verifiedCitations,
    usedSourceCount: combinedSources.length,
    retrievalMode: archiveVirtualSources.length > 0 ? 'file-search' : selection.mode,
    passagesUsed: selection.passagesUsed,
    totalPassages: selection.totalPassages,
    modelUsed: actualModelUsed,
    retrievalNote: retrievalNoteParts.join(' · ') || undefined,
    retrievedSources: collectCitedSources(verifiedCitations, combinedSources),
  };
}

/**
 * Builds Source Guide (2-sentence summary + 3-5 key topics)
 */
export async function generateSourceGuideClient(source: Source): Promise<{
  summary: string;
  keyTopics: string[];
}> {
  const modelToUse = getSelectedModel();
  const excerpt = source.content.slice(0, 45000);

  const payload = {
    systemInstruction: {
      parts: [
        {
          text: 'Summarize strictly from the provided source text with zero outside knowledge.',
        },
      ],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: [
              `SOURCE TITLE: ${source.title}`,
              '',
              'SOURCE CONTENT:',
              excerpt,
              '',
              'Create a concise NotebookLM Source Guide strictly from this source: a 2-sentence factual summary and 3 to 5 concise key topic labels (2-4 words each).',
            ].join('\n'),
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          summary: { type: 'STRING' },
          keyTopics: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
        required: ['summary', 'keyTopics'],
      },
    },
  };

  const responseJson = await executeWithKeyRotation(async (key) => {
    return await callGeminiGenerate(key, modelToUse, payload);
  });

  const rawText = extractResponseText(responseJson) || '{}';
  const parsed = JSON.parse(rawText);

  return {
    summary: (parsed.summary || '').trim(),
    keyTopics: Array.isArray(parsed.keyTopics)
      ? parsed.keyTopics.slice(0, 5).map((t: string) => String(t).trim()).filter(Boolean)
      : [],
  };
}

/**
 * Builds Notebook Overview Summary and 3 suggested questions
 */
export async function generateNotebookSummaryClient(sources: Source[]): Promise<{
  summary: string;
  suggestedQuestions: string[];
}> {
  const selectedSources = sources.filter((s) => s.selected);
  if (selectedSources.length === 0) {
    return { summary: '', suggestedQuestions: [] };
  }

  const modelToUse = getSelectedModel();
  const contextBlock = buildSourceContextBlock(selectedSources).slice(0, 60000);

  const payload = {
    systemInstruction: {
      parts: [
        {
          text: 'Summarize strictly from the provided sources with zero outside assumptions.',
        },
      ],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: [
              'Based strictly on the following sources, write:',
              '1) A concise, factual 2-3 sentence notebook overview summarizing what these sources cover.',
              '2) Exactly 3 specific, directly answerable questions a researcher would ask about these sources.',
              '',
              contextBlock,
            ].join('\n'),
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'OBJECT',
        properties: {
          summary: { type: 'STRING' },
          suggestedQuestions: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
        },
        required: ['summary', 'suggestedQuestions'],
      },
    },
  };

  const responseJson = await executeWithKeyRotation(async (key) => {
    return await callGeminiGenerate(key, modelToUse, payload);
  });

  const rawText = extractResponseText(responseJson) || '{}';
  const parsed = JSON.parse(rawText);

  return {
    summary: (parsed.summary || '').trim(),
    suggestedQuestions: Array.isArray(parsed.suggestedQuestions)
      ? parsed.suggestedQuestions.slice(0, 3).map((q: string) => String(q).trim()).filter(Boolean)
      : [],
  };
}

/**
 * Quick validation check for an API key by pinging the model list
 */
export async function testApiKey(
  key: string
): Promise<{ valid: boolean; error?: string }> {
  try {
    const url = `${GEMINI_API_BASE}/models?key=${key}&pageSize=1`;
    const res = await fetch(url);
    const json = await res.json();
    if (!res.ok) {
      return {
        valid: false,
        error: json.error?.message || `HTTP ${res.status}: ${res.statusText}`,
      };
    }
    return { valid: true };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Network error testing API key',
    };
  }
}
