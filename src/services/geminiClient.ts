import type {
  ArchiveModeConfig,
  ArchiveSearchHit,
  AudioOverviewFormat,
  AudioOverviewLength,
  Citation,
  CustomInstructionsConfig,
  RetrievalMode,
  SavedNote,
  Source,
  StudioArtifact,
  StudioArtifactType,
  StudioAudioChapter,
  StudioAudioTurn,
  StudioDataTable,
  StudioFlashcardItem,
  StudioMindMapNode,
  StudioQuizItem,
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
  buildContextualArchiveRetrievalQuery,
  buildDraftingFollowUpQuestions,
  buildGroundedSystemInstruction,
  buildMultiTurnConversationContents,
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
  buildVirtualSourcesFromArchiveChunks,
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
  thoughtSummary?: string;
  feedback?: {
    rating: 'up' | 'down';
    reason?: string;
  };
  citations: Citation[];
  insufficientContext: boolean;
  usedSourceCount: number;
  retrievalMode?: RetrievalMode;
  passagesUsed?: number;
  totalPassages?: number;
  modelUsed?: string;
  retrievalNote?: string;
  retrievedSources?: Source[];
  referencedSources?: Source[];
  followUpQuestions?: string[];
}

export const STREAM_STALL_TIMEOUT_MS = 30_000;

export class StreamStallError extends Error {
  readonly code = 'STREAM_STALLED';
  constructor(timeoutMs: number) {
    super(`SSE stream stalled with no data chunk for ${timeoutMs}ms.`);
    this.name = 'StreamStallError';
  }
}

function isStreamStallError(err: unknown): boolean {
  return (
    err instanceof StreamStallError ||
    (err instanceof Error && err.name === 'StreamStallError') ||
    (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'STREAM_STALLED')
  );
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Request aborted', 'AbortError');
  }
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
  options?: { operationName?: string; max503Attempts?: number; signal?: AbortSignal }
): Promise<T> {
  throwIfAborted(options?.signal);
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
    throwIfAborted(options?.signal);
    const candidate = pickRandomKey(attemptedIds);
    if (!candidate) break;

    attemptedIds.add(candidate.id);

    try {
      const result = await requestFn(candidate.key, candidate);
      // Key succeeded: mark active and reset lastError
      updateApiKeyStatus(candidate.id, 'active');
      return result;
    } catch (rawError: unknown) {
      if (isAbortError(rawError) || options?.signal?.aborted || isStreamStallError(rawError)) {
        throw rawError;
      }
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
  body: Record<string, unknown>,
  signal?: AbortSignal
): Promise<any> {
  throwIfAborted(signal);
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
    signal,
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
export function extractResponseText(responseJson: any): string {
  const parts = responseJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p: any) => !p.thought && typeof p.text === 'string')
    .map((p: any) => p.text)
    .join('\n')
    .trim();
}

/**
 * Extracts model thinking trace (`part.thought === true`) from Gemini response parts.
 */
export function extractResponseThoughts(responseJson: any): string {
  const parts = responseJson?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p: any) => p?.thought === true && typeof p?.text === 'string')
    .map((p: any) => p.text)
    .join('')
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
 * Low-level SSE streaming call to Gemini models.streamGenerateContent?alt=sse
 * with real `part.thought === true` trace separation and a 30s stall watchdog.
 */
export async function callGeminiStream(
  apiKey: string,
  model: string,
  body: Record<string, unknown>,
  onTextDelta?: (accumulatedRawText: string) => void,
  signal?: AbortSignal,
  onThoughtDelta?: (accumulatedThoughts: string) => void,
  stallTimeoutMs = STREAM_STALL_TIMEOUT_MS
): Promise<any> {
  throwIfAborted(signal);
  const isProxy = apiKey === PROXY_KEY_SENTINEL;
  const proxyCfg = isProxy ? getArchiveProxyConfig() : null;
  const url = isProxy
    ? `${proxyCfg!.workerUrl}/generate`
    : `${GEMINI_API_BASE}/models/${model}:streamGenerateContent?alt=sse&key=${apiKey}`;

  const streamController = new AbortController();
  let stalled = false;
  let stallTimer: ReturnType<typeof setTimeout> | null = null;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let rejectPendingStall: ((err: Error) => void) | null = null;

  const onParentAbort = () => {
    streamController.abort();
    void activeReader?.cancel().catch(() => {});
  };
  if (signal) {
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  const clearStallTimer = () => {
    if (stallTimer !== null) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
  };

  const armStallTimer = () => {
    clearStallTimer();
    stallTimer = setTimeout(() => {
      stalled = true;
      const stallErr = new StreamStallError(stallTimeoutMs);
      streamController.abort();
      void activeReader?.cancel().catch(() => {});
      rejectPendingStall?.(stallErr);
      rejectPendingStall = null;
    }, stallTimeoutMs);
  };

  try {
    armStallTimer();
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(isProxy
            ? { 'X-Archive-Passcode': proxyCfg!.passcode }
            : { 'X-Goog-Api-Client': 'sourcenotebook-web/1.0' }),
        },
        body: JSON.stringify(isProxy ? { model, stream: true, payload: body } : body),
        signal: streamController.signal,
      });
    } catch (fetchErr) {
      if (stalled && !signal?.aborted) {
        throw new StreamStallError(stallTimeoutMs);
      }
      throw fetchErr;
    }

    if (!res.ok) {
      clearStallTimer();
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
      clearStallTimer();
      throw new Error('Streaming response body is unavailable.');
    }

    const reader = res.body.getReader();
    activeReader = reader;
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulatedText = '';
    let accumulatedThoughts = '';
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
        let textDelta = '';
        let thoughtDelta = '';
        for (const p of parts) {
          if (typeof p?.text !== 'string') continue;
          if (p?.thought === true) {
            thoughtDelta += p.text;
          } else {
            textDelta += p.text;
          }
        }
        if (thoughtDelta) {
          accumulatedThoughts += thoughtDelta;
          onThoughtDelta?.(accumulatedThoughts);
        }
        if (textDelta) {
          accumulatedText += textDelta;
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

    const readNextWithWatchdog = (): Promise<ReadableStreamReadResult<Uint8Array>> => {
      armStallTimer();
      return new Promise((resolve, reject) => {
        rejectPendingStall = reject;
        reader.read().then(
          (resChunk) => {
            rejectPendingStall = null;
            clearStallTimer();
            resolve(resChunk);
          },
          (err) => {
            rejectPendingStall = null;
            clearStallTimer();
            if (stalled && !signal?.aborted) {
              reject(new StreamStallError(stallTimeoutMs));
            } else {
              reject(err);
            }
          }
        );
      });
    };

    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => {});
        throw new DOMException('Request aborted', 'AbortError');
      }
      const { value, done } = await readNextWithWatchdog();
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

    const finalParts: Array<Record<string, unknown>> = [];
    if (accumulatedThoughts.trim()) {
      finalParts.push({ thought: true, text: accumulatedThoughts.trim() });
    }
    finalParts.push({ text: accumulatedText });

    return {
      candidates: [
        {
          content: {
            parts: finalParts,
          },
          ...(groundingChunks.length > 0 || groundingSupports.length > 0
            ? { groundingMetadata: { groundingChunks, groundingSupports } }
            : {}),
        },
      ],
    };
  } finally {
    clearStallTimer();
    rejectPendingStall = null;
    if (signal) {
      signal.removeEventListener('abort', onParentAbort);
    }
  }
}

/**
 * Streams via SSE with the 30s stall watchdog, falling back once to `:generateContent` on stall.
 */
export async function callGeminiStreamWithStallFallback(params: {
  apiKey: string;
  model: string;
  body: Record<string, unknown>;
  onTextDelta?: (accumulatedRawText: string) => void;
  onThoughtDelta?: (accumulatedThoughts: string) => void;
  signal?: AbortSignal;
  stallTimeoutMs?: number;
}): Promise<any> {
  const {
    apiKey,
    model,
    body,
    onTextDelta,
    onThoughtDelta,
    signal,
    stallTimeoutMs = STREAM_STALL_TIMEOUT_MS,
  } = params;
  try {
    return await callGeminiStream(
      apiKey,
      model,
      body,
      onTextDelta,
      signal,
      onThoughtDelta,
      stallTimeoutMs
    );
  } catch (err) {
    if (isAbortError(err) || signal?.aborted) {
      throw err;
    }
    if (isStreamStallError(err)) {
      console.warn(
        `[Gemini Stream] ${model} SSE stalled after ${stallTimeoutMs}ms; falling back once to :generateContent.`
      );
      return await callGeminiGenerate(apiKey, model, body, signal);
    }
    throw err;
  }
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

  const ensureChunkCitation = (chunkIdx: number, score?: number): number | null => {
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
    const chunkUri = typeof chunk?.retrievedContext?.uri === 'string'
      ? chunk.retrievedContext.uri
      : undefined;
    citations.push({
      ...resolved,
      index: nextIndex,
      chunkId: chunkUri || `fs-chunk-${chunkIdx}`,
      ...(typeof score === 'number' ? { score } : {}),
    });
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
    const indices: number[] = Array.isArray(sup?.groundingChunkIndices)
      ? sup.groundingChunkIndices.filter((x: unknown): x is number => typeof x === 'number')
      : [];
    const scores: unknown[] = Array.isArray(sup?.confidenceScores) ? sup.confidenceScores : [];
    const citNums: number[] = Array.from(
      new Set<number>(
        indices
          .map((idx: number, i: number) =>
            ensureChunkCitation(idx, typeof scores[i] === 'number' ? (scores[i] as number) : undefined)
          )
          .filter((n: number | null): n is number => n !== null)
      )
    );
    if (citNums.length === 0) continue;

    let insertStart: number | null = null;
    let insertPos: number | null = null;
    const segText = typeof sup?.segment?.text === 'string' ? sup.segment.text.trim() : '';
    const startByte = typeof sup?.segment?.startIndex === 'number' ? sup.segment.startIndex : null;
    const endByte = typeof sup?.segment?.endIndex === 'number' ? sup.segment.endIndex : null;

    if (endByte !== null) {
      const approxCharEnd = byteOffsetToCharIdx(endByte);
      if (segText) {
        const winStart = Math.max(0, approxCharEnd - segText.length - 40);
        const foundAt = rawText.indexOf(segText, winStart);
        if (foundAt !== -1) {
          insertStart = foundAt;
          insertPos = foundAt + segText.length;
        }
      }
      if (insertPos === null) {
        insertStart = startByte !== null ? byteOffsetToCharIdx(startByte) : Math.max(0, approxCharEnd - segText.length);
        insertPos = Math.min(rawText.length, approxCharEnd);
      }
    } else if (segText) {
      const foundAt = rawText.indexOf(segText);
      if (foundAt !== -1) {
        insertStart = foundAt;
        insertPos = foundAt + segText.length;
      }
    }

    if (insertPos !== null) {
      if (insertStart !== null) {
        for (const cNum of citNums) {
          const citObj = citations[cNum - 1];
          if (citObj && !citObj.answerSpan) {
            citObj.answerSpan = { start: insertStart, end: insertPos };
          }
        }
      }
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
  texts: string[],
  options?: { signal?: AbortSignal }
): Promise<Array<number[] | null>> {
  throwIfAborted(options?.signal);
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

    // Cap concurrency to 2 in 1-key mode to avoid RPM bursts on batchEmbedContents
    const concurrency = activePool.length <= 1 ? 2 : Math.min(activePool.length, 6);
    let nextBatchIdx = 0;

    const processBatch = async (
      batch: { indices: number[]; texts: string[]; hashes: string[] },
      batchIdx: number
    ) => {
      throwIfAborted(options?.signal);
      try {
        const preferredKey =
          activePool.length > 0 ? activePool[batchIdx % activePool.length] : null;

        const callEmbed = async (apiKey: string) => {
          throwIfAborted(options?.signal);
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
            signal: options?.signal,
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
          } catch (err) {
            if (isAbortError(err) || options?.signal?.aborted) throw err;
            response = await executeWithKeyRotation((key) => callEmbed(key), {
              signal: options?.signal,
            });
          }
        } else {
          response = await executeWithKeyRotation((key) => callEmbed(key), {
            signal: options?.signal,
          });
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
      } catch (err) {
        if (isAbortError(err) || options?.signal?.aborted) throw err;
        // If embedding fails across keys, lexical RRF is used as fallback.
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, batches.length) }, async () => {
        while (nextBatchIdx < batches.length) {
          throwIfAborted(options?.signal);
          const idx = nextBatchIdx++;
          await processBatch(batches[idx], idx);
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
  'gemini-2.5-flash',
];

const FILE_SEARCH_FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-robotics-er-2-preview',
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
  const clampForModel = (
    lvl: Exclude<ThinkingLevelOption, 'auto'>
  ): Exclude<ThinkingLevelOption, 'auto'> =>
    model === 'gemini-4-hydrogen' && lvl === 'minimal' ? 'low' : lvl;

  const configured = getSelectedThinkingLevel();
  if (configured !== 'auto') {
    return clampForModel(configured);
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
    return clampForModel('minimal');
  }
  return 'low';
}

export function buildThinkingConfigForModel(
  model: string,
  level: Exclude<ThinkingLevelOption, 'auto'>,
  includeThoughts?: boolean
): Record<string, unknown> | undefined {
  // Empirically verified: gemini-4-hydrogen rejects thinkingLevel=MINIMAL with 400 INVALID_ARGUMENT
  const safeLevel: Exclude<ThinkingLevelOption, 'auto'> =
    model === 'gemini-4-hydrogen' && level === 'minimal' ? 'low' : level;
  const shouldIncludeThoughts =
    typeof includeThoughts === 'boolean' ? includeThoughts : safeLevel !== 'minimal';

  if (model.startsWith('gemini-2.5')) {
    const budgetMap: Record<Exclude<ThinkingLevelOption, 'auto'>, number> = {
      minimal: 0,
      low: 1024,
      medium: 4096,
      high: 8192,
    };
    const thinkingBudget = budgetMap[safeLevel];
    return {
      thinkingBudget,
      ...(includeThoughts === false
        ? { includeThoughts: false }
        : shouldIncludeThoughts && thinkingBudget > 0
          ? { includeThoughts: true }
          : {}),
    };
  }
  return {
    thinkingLevel: safeLevel.toUpperCase(),
    ...(includeThoughts === false
      ? { includeThoughts: false }
      : shouldIncludeThoughts
        ? { includeThoughts: true }
        : {}),
  };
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

const FS_RETRIEVER_MODELS = [
  'gemini-2.5-flash',
  'gemini-robotics-er-2-preview',
  'gemini-3-flash-preview',
  'gemini-3.5-flash-lite',
];

function resolveArchivePlanRequests(params: {
  primaryNotebookId?: string;
  archiveMode?: ArchiveModeConfig;
  distilledQuery: string;
}): {
  planRequests: Array<CombinedArchiveRequestTarget & { store: ArchiveShardStore }>;
  combinedNotebookCount: number;
} {
  const { primaryNotebookId, archiveMode, distilledQuery } = params;
  const storeById = new Map(ARCHIVE_SHARD_STORES.map((s) => [s.id, s]));
  let planRequests: Array<CombinedArchiveRequestTarget & { store: ArchiveShardStore }> = [];
  let combinedNotebookCount = 1;

  if (primaryNotebookId) {
    const plan = buildCombinedArchivePlan(
      primaryNotebookId,
      archiveMode?.extraNotebookIds ?? []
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
      distilledQuery,
      archiveMode?.modalityFilter ?? 'auto',
      3,
      archiveMode?.storeIds
    );
    const fallbackFilter = archiveMode?.metadataFilter?.trim() || '';
    planRequests = rankedStores.map((st) => ({
      storeId: st.id,
      metadataFilter: fallbackFilter,
      notebookIds: [],
      notebookTitles: [st.region],
      store: st,
    }));
  }

  return { planRequests, combinedNotebookCount };
}

async function executeArchiveFileSearchTargets(params: {
  runnableRequests: Array<CombinedArchiveRequestTarget & { store: ArchiveShardStore }>;
  keyByMask: Map<string, string>;
  proxyCfg: ReturnType<typeof getArchiveProxyConfig>;
  proxyReady: boolean;
  queryText: string;
  topK: number;
  roundLabel: string;
  seenChunkHashes: Set<string>;
  collectRawChunks?: string[];
  signal?: AbortSignal;
}): Promise<Source[]> {
  const {
    runnableRequests,
    keyByMask,
    proxyCfg,
    proxyReady,
    queryText,
    topK,
    roundLabel,
    seenChunkHashes,
    collectRawChunks,
    signal,
  } = params;
  throwIfAborted(signal);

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
    localTargets.map(async ({ req, ownerKey }) => {
      throwIfAborted(signal);
      const filter = req.metadataFilter?.trim() || undefined;
      let fallbackSummarySources: Source[] = [];
      for (const rModel of FS_RETRIEVER_MODELS) {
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
              thinkingConfig: buildThinkingConfigForModel(rModel, 'minimal', false),
            },
          };
          const resJson = await callGeminiGenerate(ownerKey, rModel, body, signal);
          const gm = resJson?.candidates?.[0]?.groundingMetadata;
          const rawChunks: string[] = Array.isArray(gm?.groundingChunks)
            ? gm.groundingChunks
                .map((c: any) => (c?.retrievedContext?.text ?? '').trim())
                .filter(Boolean)
            : [];
          const hadPriorChunks = seenChunkHashes.size > 0;
          const deduped = rawChunks.filter((txt: string) => {
            const h = simpleHash(txt);
            if (seenChunkHashes.has(h)) return false;
            seenChunkHashes.add(h);
            if (collectRawChunks) collectRawChunks.push(txt);
            return true;
          });
          const label =
            req.notebookTitles.length > 0 ? req.notebookTitles.join(' + ') : req.store.region;
          if (rawChunks.length > 0) {
            const splitSources = buildVirtualSourcesFromArchiveChunks({
              chunks: deduped,
              storeId: req.store.id,
              notebookLabel: label,
              roundLabel,
            });
            if (splitSources.length > 0 || hadPriorChunks) {
              return splitSources;
            }
          }
          if (fallbackSummarySources.length === 0 && !hadPriorChunks) {
            const summaryTxt = extractResponseText(resJson);
            if (summaryTxt) {
              fallbackSummarySources = buildVirtualSourcesFromArchiveChunks({
                chunks: [],
                storeId: req.store.id,
                notebookLabel: label,
                roundLabel,
                fallbackSummaryText: summaryTxt,
              });
            }
          }
        } catch (err) {
          if (isAbortError(err) || signal?.aborted) throw err;
          // Try next retriever model
        }
      }
      return fallbackSummarySources;
    })
  );

  const proxyPromise: Promise<Source[]> =
    proxyTargets.length > 0 && proxyReady
      ? (async () => {
          const batches: Array<typeof proxyTargets> = [];
          for (let i = 0; i < proxyTargets.length; i += 12) {
            batches.push(proxyTargets.slice(i, i + 12));
          }
          const batchResults = await Promise.all(
            batches.map(async (batch, bIdx) => {
              throwIfAborted(signal);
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
                signal,
              });
              const json = await res.json().catch(() => ({}));
              if (!res.ok) {
                throw new Error(
                  json.error?.message ||
                    `Shared Archive Proxy error (HTTP ${res.status}). Check Worker URL and passcode.`
                );
              }
              const items: any[] = Array.isArray(json.results) ? json.results : [];
              return items.flatMap((item, idx): Source[] => {
                const target = batch[idx];
                if (!target) return [];
                const chunks: string[] = Array.isArray(item.chunks) ? item.chunks : [];
                const hadPriorChunks = seenChunkHashes.size > 0;
                const deduped = chunks.filter((txt) => {
                  const clean = txt.trim();
                  if (!clean) return false;
                  const h = simpleHash(clean);
                  if (seenChunkHashes.has(h)) return false;
                  seenChunkHashes.add(h);
                  if (collectRawChunks) collectRawChunks.push(clean);
                  return true;
                });
                const summaryTxt =
                  !hadPriorChunks && deduped.length === 0 ? String(item.summaryText || '') : '';
                const label =
                  target.notebookTitles.length > 0
                    ? target.notebookTitles.join(' + ')
                    : target.store.region;
                return buildVirtualSourcesFromArchiveChunks({
                  chunks: deduped,
                  storeId: target.store.id,
                  notebookLabel: label,
                  roundLabel: `${roundLabel}_${bIdx}_${idx}`,
                  fallbackSummaryText: summaryTxt,
                });
              });
            })
          );
          return batchResults.flat();
        })()
      : Promise.resolve([] as Source[]);

  const [localRes, proxyRes] = await Promise.all([localPromise, proxyPromise]);
  return [...localRes.flat(), ...proxyRes];
}

async function callGeminiWithModelFallback(params: {
  primaryModel: string;
  payload: Record<string, unknown>;
  thinkingLevel?: Exclude<ThinkingLevelOption, 'auto'>;
  useFileSearchPool?: boolean;
  forcedKey?: string;
  signal?: AbortSignal;
}): Promise<{ json: any; modelUsed: string }> {
  const {
    primaryModel,
    payload,
    thinkingLevel,
    useFileSearchPool = false,
    forcedKey,
    signal,
  } = params;
  const autoFallback = getAutoModelFallback();
  const pool = useFileSearchPool ? FILE_SEARCH_FALLBACK_MODELS : HYBRID_RAG_FALLBACK_MODELS;
  const candidates = autoFallback
    ? [primaryModel, ...pool.filter((m) => m !== primaryModel)]
    : [primaryModel];

  let lastErr: unknown;
  for (const candidateModel of candidates) {
    throwIfAborted(signal);
    const thinkingCfg = thinkingLevel
      ? buildThinkingConfigForModel(candidateModel, thinkingLevel)
      : undefined;
    const baseGenCfg =
      (payload.generationConfig as Record<string, unknown> | undefined) ?? {};
    const requestPayload = thinkingCfg
      ? { ...payload, generationConfig: { ...baseGenCfg, thinkingConfig: thinkingCfg } }
      : payload;

    const exec = (p: Record<string, unknown>) =>
      forcedKey
        ? callGeminiGenerate(forcedKey, candidateModel, p, signal)
        : executeWithKeyRotation((key) => callGeminiGenerate(key, candidateModel, p, signal), {
            signal,
          });

    try {
      const json = await exec(requestPayload);
      return { json, modelUsed: candidateModel };
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
      lastErr = err;
      const status = (err as GeminiApiError)?.status;
      const msg = err instanceof Error ? err.message : '';
      if (thinkingLevel === 'minimal' && /minimal is not supported/i.test(msg)) {
        try {
          const retryThinking = buildThinkingConfigForModel(candidateModel, 'low');
          const retryPayload = {
            ...payload,
            generationConfig: { ...baseGenCfg, thinkingConfig: retryThinking },
          };
          const json = await exec(retryPayload);
          return { json, modelUsed: candidateModel };
        } catch (retryErr) {
          if (isAbortError(retryErr) || signal?.aborted) throw retryErr;
          lastErr = retryErr;
        }
      }
      const retryStatus = (lastErr as GeminiApiError)?.status;
      const retryMsg = lastErr instanceof Error ? lastErr.message : '';
      const shouldFallback =
        autoFallback &&
        (retryStatus === 503 ||
          retryStatus === 429 ||
          retryStatus === 404 ||
          /UNAVAILABLE|high demand|quota|not found/i.test(retryMsg));
      if (!shouldFallback) {
        throw lastErr;
      }
    }
  }
  throw lastErr;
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
  onThoughtDelta?: (thoughts: string) => void;
  signal?: AbortSignal;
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
    onThoughtDelta,
    signal,
  } = params;
  throwIfAborted(signal);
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
  const contextualRetrievalQuestion = buildContextualArchiveRetrievalQuery({
    currentQuestion: question,
    history,
  });
  const tuningConfig = getRetrievalTuningConfig();
  const retrievalParams = resolveAdaptiveRetrievalParams({
    query: contextualRetrievalQuestion,
    draftingMode,
    config: tuningConfig,
  });
  const retrievalEngine = getRetrievalEngine();
  const streamingEnabled =
    getStreamingEnabled() &&
    (typeof onStreamDelta === 'function' || typeof onThoughtDelta === 'function');
  const fileSearchCitationsEnabled = getFileSearchCitationsEnabled();
  const styleModeCitationsEnabled = getStyleModeCitationsEnabled();

  const tryGenerateForModel = async (
    targetModel: string,
    basePayload: Record<string, unknown>,
    baseGenConfig: Record<string, unknown>,
    forcedKey?: string,
    streamJsonAnswerOnly = false
  ) => {
    throwIfAborted(signal);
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
    const handleStreamRaw =
      streamingEnabled && typeof onStreamDelta === 'function'
        ? (accumulatedRaw: string) => {
            const nextText = streamJsonAnswerOnly
              ? extractJsonAnswerFieldLive(accumulatedRaw)
              : accumulatedRaw;
            if (nextText && nextText !== lastEmitted) {
              lastEmitted = nextText;
              onStreamDelta(nextText);
            }
          }
        : undefined;

    const run = (p: Record<string, unknown>) => {
      if (streamingEnabled && (handleStreamRaw || onThoughtDelta)) {
        return forcedKey
          ? callGeminiStreamWithStallFallback({
              apiKey: forcedKey,
              model: targetModel,
              body: p,
              onTextDelta: handleStreamRaw,
              onThoughtDelta,
              signal,
            })
          : executeWithKeyRotation(
              (key) =>
                callGeminiStreamWithStallFallback({
                  apiKey: key,
                  model: targetModel,
                  body: p,
                  onTextDelta: handleStreamRaw,
                  onThoughtDelta,
                  signal,
                }),
              { signal }
            );
      }
      return forcedKey
        ? callGeminiGenerate(forcedKey, targetModel, p, signal)
        : executeWithKeyRotation((key) => callGeminiGenerate(key, targetModel, p, signal), {
            signal,
          });
    };

    try {
      return await run(payload);
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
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
      throwIfAborted(signal);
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
        if (isAbortError(err) || signal?.aborted) throw err;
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
    throwIfAborted(signal);
    if (hasKeys) {
      return await executeWithKeyRotation(
        (key) => callGeminiGenerate(key, targetModel, payload, signal),
        { signal }
      );
    }
    if (allowProxy) {
      return await callGeminiGenerate(PROXY_KEY_SENTINEL, targetModel, payload, signal);
    }
    throw new Error('No key available for agent model');
  };

  if (archiveEnabled && archiveMode) {
    const {
      keyPool,
      keyByMask,
      proxyCfg,
      hasPasscodeProxy,
      proxyReady,
      synthesisForcedKey: resolvedSynthesisKey,
    } = getArchiveExecutionContext();
    synthesisForcedKey = resolvedSynthesisKey;

    const distilled = extractRetrievalQuery(contextualRetrievalQuestion);
    const { planRequests, combinedNotebookCount } = resolveArchivePlanRequests({
      primaryNotebookId,
      archiveMode,
      distilledQuery: distilled,
    });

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

    const canDirectSingleStoreFs =
      !runAgenticLoop &&
      runnableRequests.length === 1 &&
      keyByMask.has(runnableRequests[0].store.keyMask) &&
      selectedSources.length === 0 &&
      (FILE_SEARCH_FALLBACK_MODELS.includes(primaryModel) ||
        primaryModel === 'gemini-2.5-flash' ||
        primaryModel === 'gemini-robotics-er-2-preview');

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
          contents: buildMultiTurnConversationContents({
            history,
            currentUserPrompt: question,
            maxTurns: 40,
          }),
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
      const fsThoughts = extractResponseThoughts(fsJson) || undefined;

      const gmChunks: any[] = Array.isArray(
        fsJson?.candidates?.[0]?.groundingMetadata?.groundingChunks
      )
        ? fsJson.candidates[0].groundingMetadata.groundingChunks
        : [];
      const retrievedChunkTexts = gmChunks
        .map((c: any) => (c?.retrievedContext?.text ?? '').trim())
        .filter(Boolean);
      const label = targetReq.notebookTitles.join(' + ');
      const splitVirtualSources = buildVirtualSourcesFromArchiveChunks({
        chunks: retrievedChunkTexts,
        storeId: targetReq.store.id,
        notebookLabel: label,
        roundLabel: 'FS',
      });

      const allowFsCitations =
        fileSearchCitationsEnabled && (!draftingMode || styleModeCitationsEnabled);
      const fsGrounding =
        allowFsCitations && splitVirtualSources.length > 0
          ? buildCitationsFromGroundingMetadata(
              fsText,
              fsJson?.candidates?.[0]?.groundingMetadata,
              splitVirtualSources
            )
          : { answer: fsText, citations: [] as Citation[] };

      return {
        answer: fsGrounding.answer,
        ...(fsThoughts ? { thoughtSummary: fsThoughts } : {}),
        insufficientContext: false,
        citations: fsGrounding.citations,
        usedSourceCount: Math.max(1, splitVirtualSources.length),
        retrievalMode: 'file-search',
        passagesUsed: gmChunks.length,
        totalPassages: targetReq.store.reportCount,
        modelUsed: fsModelUsed,
        retrievalNote: retrievalNoteParts.join(' · ') || undefined,
        retrievedSources: collectCitedSources(fsGrounding.citations, splitVirtualSources),
        referencedSources: splitVirtualSources.slice(0, 12),
        followUpQuestions: draftingMode ? buildDraftingFollowUpQuestions(fsGrounding.answer) : undefined,
      };
    }

    const graderModel =
      effectiveAgentic.agentModel === 'selected'
        ? primaryModel
        : effectiveAgentic.agentModel === 'auto'
          ? 'gemini-3-flash-preview'
          : effectiveAgentic.agentModel;
    const rawArchiveChunkPool: string[] = [];

    const executeArchiveRetrievalPass = (
      queryText: string,
      topK: number,
      roundLabel: string,
      seenChunkHashes: Set<string>,
      collectRawChunks?: string[]
    ): Promise<Source[]> =>
      executeArchiveFileSearchTargets({
        runnableRequests,
        keyByMask,
        proxyCfg,
        proxyReady,
        queryText,
        topK,
        roundLabel,
        seenChunkHashes,
        collectRawChunks,
        signal,
      });

    const decomposed = decomposeClinicalFindings(
      contextualRetrievalQuestion,
      retrievalParams.maxSubQueries
    );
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
          Math.min(50, Number(evalResult?.recommendedTopK) || 28)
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
    getTotalSelectedChars(selectedSources) > retrievalParams.longContextBypassChars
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
          contents: buildMultiTurnConversationContents({
            history,
            currentUserPrompt: question,
            maxTurns: 40,
          }),
          tools: [
            {
              fileSearch: {
                fileSearchStoreNames: [storeInfo.storeNames[0], ...storeInfo.storeNames.slice(1)],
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
      const fsThoughts = extractResponseThoughts(fsJson) || undefined;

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
        ...(fsThoughts ? { thoughtSummary: fsThoughts } : {}),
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
      query: contextualRetrievalQuestion,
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
        const allVectors = await embedTextsWithCacheClient(textsToEmbed, { signal });
        subQueryEmbeddings = allVectors.slice(0, multiPre.subQueries.length);
        for (let i = 0; i < multiPre.candidates.length; i++) {
          const vec = allVectors[multiPre.subQueries.length + i];
          if (vec) passageEmbeddings.set(multiPre.candidates[i].key, vec);
        }
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) throw err;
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
          query: contextualRetrievalQuestion,
          sources: combinedSources,
          maxCandidates: Math.max(retrievalParams.maxCandidates, forceHybridFusion ? 140 : 80),
        });
        const textsToEmbed = [
          distilledQuery,
          ...candidates.map((c) => `${c.sourceTitle}\n${c.passage.text}`),
        ];
        const allVectors = await embedTextsWithCacheClient(textsToEmbed, { signal });
        queryEmbedding = allVectors[0];
        for (let i = 0; i < candidates.length; i++) {
          const vec = allVectors[i + 1];
          if (vec) passageEmbeddings.set(candidates[i].key, vec);
        }
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) throw err;
        // Graceful fallback to lexical RRF
      }

      selection = selectGroundedPassages({
        query: contextualRetrievalQuestion,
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
      query: contextualRetrievalQuestion,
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
        `USER QUERY:\n${extractRetrievalQuery(contextualRetrievalQuestion).slice(0, 1400)}`,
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
  const referencedSourcesSample = selection.filteredSources.slice(0, 12);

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
      'USER REQUEST:',
      question,
      ...(styleModeCitationsEnabled
        ? [
            '',
            'Return a JSON object with "answer", "insufficientContext", "citations", and optional "followUpQuestions" (2-3 concise follow-up questions). Put your full formatted output in "answer" with [1], [2] markers and match exact sourceId, passageId, and verbatim exactQuote from RETRIEVED REFERENCE SAMPLES above.',
          ]
        : []),
    ].join('\n');

    const contentsPayload = buildMultiTurnConversationContents({
      history,
      currentUserPrompt: userPrompt,
      maxTurns: 40,
    });

    if (styleModeCitationsEnabled) {
      const { json: responseJson, modelUsed: actualModelUsed } = await generateWithResilience(
        {
          systemInstruction: { parts: [{ text: systemInstructionText }] },
          contents: contentsPayload,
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
              followUpQuestions: {
                type: 'ARRAY',
                items: { type: 'STRING' },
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
      const thoughtSummary = extractResponseThoughts(responseJson) || undefined;

      let parsed: {
        answer?: string;
        insufficientContext?: boolean;
        citations?: Citation[];
        followUpQuestions?: string[];
      };
      try {
        parsed = JSON.parse(rawCandidateText);
      } catch {
        throw new Error('Could not parse structured citation JSON from Gemini response.');
      }

      const verifiedCitations = Array.isArray(parsed.citations)
        ? verifyAndAlignCitations(parsed.citations, combinedSources)
        : [];
      const cleanAnswer = (parsed.answer ?? '').trim();
      const followUps =
        Array.isArray(parsed.followUpQuestions) && parsed.followUpQuestions.length > 0
          ? parsed.followUpQuestions
              .map((q) => String(q).trim())
              .filter(Boolean)
              .slice(0, 3)
          : buildDraftingFollowUpQuestions(cleanAnswer);

      return {
        answer: cleanAnswer,
        ...(thoughtSummary ? { thoughtSummary } : {}),
        insufficientContext: Boolean(parsed.insufficientContext),
        citations: verifiedCitations,
        usedSourceCount: combinedSources.length,
        retrievalMode: archiveVirtualSources.length > 0 ? 'file-search' : selection.mode,
        passagesUsed: selection.passagesUsed,
        totalPassages: selection.totalPassages,
        modelUsed: actualModelUsed,
        retrievalNote: retrievalNoteParts.join(' · ') || undefined,
        retrievedSources: collectCitedSources(verifiedCitations, combinedSources),
        referencedSources: referencedSourcesSample,
        followUpQuestions: followUps,
      };
    }

    const { json: responseJson, modelUsed: actualModelUsed } = await generateWithResilience(
      {
        systemInstruction: { parts: [{ text: systemInstructionText }] },
        contents: contentsPayload,
      },
      {},
      synthesisForcedKey
    );

    let answerText = extractResponseText(responseJson);
    if (!answerText) {
      throw new Error('Gemini returned an empty answer. Please try asking again.');
    }
    let thoughtSummary = extractResponseThoughts(responseJson) || undefined;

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
              contents: buildMultiTurnConversationContents({
                history,
                currentUserPrompt: `${userPrompt}\n\nPREVIOUS DRAFT HAD THIS GAP: ${parsedCheck.gapNote}\n\nRegenerate the complete polished response fixing this gap strictly.`,
                maxTurns: 40,
              }),
            },
            {},
            synthesisForcedKey
          );
          const repaired = extractResponseText(repairRes.json);
          if (repaired) {
            answerText = repaired;
            const repairedThoughts = extractResponseThoughts(repairRes.json);
            if (repairedThoughts) thoughtSummary = repairedThoughts;
            retrievalNoteParts.push(`Self-RAG polished (${parsedCheck.gapNote})`);
          }
        } else {
          retrievalNoteParts.push('Self-RAG verified');
        }
      } catch (err) {
        if (isAbortError(err) || signal?.aborted) throw err;
        // Non-fatal: return verified Round 1 draft
      }
    }

    return {
      answer: answerText,
      ...(thoughtSummary ? { thoughtSummary } : {}),
      insufficientContext: false,
      citations: [],
      usedSourceCount: combinedSources.length,
      retrievalMode: archiveVirtualSources.length > 0 ? 'file-search' : selection.mode,
      passagesUsed: selection.passagesUsed,
      totalPassages: selection.totalPassages,
      modelUsed: actualModelUsed,
      retrievalNote: retrievalNoteParts.join(' · ') || undefined,
      referencedSources: referencedSourcesSample,
      followUpQuestions: buildDraftingFollowUpQuestions(answerText),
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
    'CURRENT USER QUESTION:',
    question,
    '',
    'Return a JSON object with "answer", "insufficientContext", "citations", and optional "followUpQuestions" (2-3 short grounded follow-up questions). Cite every factual statement inline with [1], [2], etc., matching exact sourceId, passageId, and verbatim exactQuote from the SELECTED SOURCES above.',
  ].join('\n');

  const { json: responseJson, modelUsed: actualModelUsed } = await generateWithResilience(
    {
      systemInstruction: { parts: [{ text: systemInstructionText }] },
      contents: buildMultiTurnConversationContents({
        history,
        currentUserPrompt: userPrompt,
        maxTurns: 40,
      }),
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
          followUpQuestions: {
            type: 'ARRAY',
            description: '2 to 3 concise follow-up questions grounded in the sources.',
            items: { type: 'STRING' },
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
  const thoughtSummary = extractResponseThoughts(responseJson) || undefined;

  let parsed: {
    answer?: string;
    insufficientContext?: boolean;
    citations?: Citation[];
    followUpQuestions?: string[];
  };

  try {
    parsed = JSON.parse(rawCandidateText);
  } catch {
    throw new Error('Could not parse structured citation JSON from Gemini response.');
  }

  const verifiedCitations = Array.isArray(parsed.citations)
    ? verifyAndAlignCitations(parsed.citations, combinedSources)
    : [];

  const citedSourcesList = collectCitedSources(verifiedCitations, combinedSources);

  return {
    answer: (parsed.answer ?? '').trim(),
    ...(thoughtSummary ? { thoughtSummary } : {}),
    insufficientContext: Boolean(parsed.insufficientContext),
    citations: verifiedCitations,
    usedSourceCount: combinedSources.length,
    retrievalMode: archiveVirtualSources.length > 0 ? 'file-search' : selection.mode,
    passagesUsed: selection.passagesUsed,
    totalPassages: selection.totalPassages,
    modelUsed: actualModelUsed,
    retrievalNote: retrievalNoteParts.join(' · ') || undefined,
    retrievedSources: citedSourcesList,
    referencedSources:
      citedSourcesList.length > 0 ? citedSourcesList : referencedSourcesSample,
    followUpQuestions: Array.isArray(parsed.followUpQuestions)
      ? parsed.followUpQuestions
          .map((q) => String(q).trim())
          .filter(Boolean)
          .slice(0, 3)
      : undefined,
  };
}

function getArchiveExecutionContext() {
  const allStoredKeys = getStoredApiKeys();
  const usableKeys = allStoredKeys.filter((k) => k.status !== 'invalid');
  const keyPool = usableKeys.length > 0 ? usableKeys : allStoredKeys;
  const keyByMask = new Map(keyPool.map((k) => [maskApiKey(k.key), k.key]));
  const proxyCfg = getArchiveProxyConfig();
  const hasPasscodeProxy = isArchiveProxyConfigured();
  const hasWorkerUrl = /^https?:\/\/.+/i.test(proxyCfg.workerUrl);
  const hasKeyOnlyProxy = hasWorkerUrl && keyPool.length > 0;
  const proxyReady = hasPasscodeProxy || hasKeyOnlyProxy;
  const synthesisForcedKey =
    hasPasscodeProxy && (keyPool.length === 0 || !proxyCfg.preferOwnKeyForSynthesis)
      ? PROXY_KEY_SENTINEL
      : undefined;
  return {
    keyPool,
    keyByMask,
    proxyCfg,
    hasPasscodeProxy,
    proxyReady,
    synthesisForcedKey,
  };
}

const MAX_ARCHIVE_SEARCH_CACHE = 40;
const archiveSearchCache = new Map<string, ArchiveSearchHit[]>();

/**
 * Direct NotebookLM-style (`ASU5Oe`) archive chunk/report search for the Sources sidebar,
 * without running a full synthesis chat turn.
 */
export async function searchArchivePassagesClient(params: {
  query: string;
  primaryNotebookId: string;
  extraNotebookIds?: string[];
  archiveMode?: ArchiveModeConfig;
  topK?: number;
  signal?: AbortSignal;
}): Promise<ArchiveSearchHit[]> {
  const cleanQuery = params.query.trim();
  if (cleanQuery.length < 3) {
    return [];
  }
  throwIfAborted(params.signal);

  const extraIds = [...(params.extraNotebookIds ?? [])].sort();
  const cacheKey = `${params.primaryNotebookId}:${extraIds.join(',')}:${cleanQuery.toLowerCase()}`;
  const cached = archiveSearchCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const { keyByMask, proxyCfg, proxyReady } = getArchiveExecutionContext();
  const { planRequests } = resolveArchivePlanRequests({
    primaryNotebookId: params.primaryNotebookId,
    archiveMode: {
      enabled: true,
      modalityFilter: params.archiveMode?.modalityFilter ?? 'auto',
      storeIds: params.archiveMode?.storeIds,
      metadataFilter: params.archiveMode?.metadataFilter,
      extraNotebookIds: extraIds,
    },
    distilledQuery: cleanQuery,
  });

  const runnableRequests = planRequests.filter(
    (r) => keyByMask.has(r.store.keyMask) || proxyReady
  );
  if (runnableRequests.length === 0) {
    throw new Error(
      'Add a Gemini API key or connect the Shared Archive Proxy to search archive reports.'
    );
  }

  const sources = await executeArchiveFileSearchTargets({
    runnableRequests,
    keyByMask,
    proxyCfg,
    proxyReady,
    queryText: `Retrieve verbatim sample radiology reports matching: ${cleanQuery}`,
    topK: Math.max(4, Math.min(24, params.topK ?? 12)),
    roundLabel: 'Search',
    seenChunkHashes: new Set<string>(),
    signal: params.signal,
  });

  const hits: ArchiveSearchHit[] = sources.map((src) => {
    const storeId = src.id.split('_Search_')[0] || src.id;
    const bracketMatch = src.title.match(/\[([^\]]+)\]\s*$/);
    const notebookTitle = bracketMatch ? bracketMatch[1] : src.title;
    return {
      id: src.id,
      title: src.title,
      snippet: src.content.replace(/\s+/g, ' ').trim().slice(0, 220),
      fullText: src.content,
      storeId,
      notebookTitle,
      source: src,
    };
  });

  if (archiveSearchCache.size >= MAX_ARCHIVE_SEARCH_CACHE) {
    const oldest = archiveSearchCache.keys().next().value;
    if (oldest) archiveSearchCache.delete(oldest);
  }
  archiveSearchCache.set(cacheKey, hits);
  return hits;
}

/**
 * Builds Source Guide (2-sentence summary + 3-5 key topics) with model fallback resilience.
 */
export async function generateSourceGuideClient(
  source: Source,
  options?: { signal?: AbortSignal }
): Promise<{
  summary: string;
  keyTopics: string[];
}> {
  const modelToUse = getSelectedModel();
  const excerpt = source.content.slice(0, 45000);
  const { synthesisForcedKey } = getArchiveExecutionContext();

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

  const { json: responseJson } = await callGeminiWithModelFallback({
    primaryModel: modelToUse,
    payload,
    thinkingLevel: 'minimal',
    forcedKey: synthesisForcedKey,
    signal: options?.signal,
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
 * Builds Notebook Overview Summary and 3 suggested questions.
 * Supports both local selected sources and Archive File Search notebooks (sampling representative chunks).
 */
export async function generateNotebookSummaryClient(
  sources: Source[],
  options?: {
    archiveMode?: ArchiveModeConfig;
    primaryNotebookId?: string;
    notebookTitle?: string;
    signal?: AbortSignal;
  }
): Promise<{
  summary: string;
  suggestedQuestions: string[];
}> {
  const selectedSources = sources.filter((s) => s.selected);
  const archiveEnabled = Boolean(options?.archiveMode?.enabled);
  if (selectedSources.length === 0 && !archiveEnabled) {
    return { summary: '', suggestedQuestions: [] };
  }

  const { keyByMask, proxyCfg, proxyReady, synthesisForcedKey } =
    getArchiveExecutionContext();

  let effectiveSources = selectedSources;
  if (effectiveSources.length === 0 && archiveEnabled && options?.archiveMode) {
    const { planRequests } = resolveArchivePlanRequests({
      primaryNotebookId: options.primaryNotebookId,
      archiveMode: options.archiveMode,
      distilledQuery: options.notebookTitle || 'radiology report findings impression',
    });
    const runnableRequests = planRequests
      .filter((r) => keyByMask.has(r.store.keyMask) || proxyReady)
      .slice(0, 2);

    if (runnableRequests.length === 0) {
      return { summary: '', suggestedQuestions: [] };
    }

    effectiveSources = await executeArchiveFileSearchTargets({
      runnableRequests,
      keyByMask,
      proxyCfg,
      proxyReady,
      queryText: `Representative sample reports, common pathologies, anatomical structures, and standard report impressions for ${options.notebookTitle || 'this radiology archive'}`,
      topK: 10,
      roundLabel: 'Overview',
      seenChunkHashes: new Set<string>(),
      signal: options.signal,
    });
    if (effectiveSources.length === 0) {
      return { summary: '', suggestedQuestions: [] };
    }
  }

  const modelToUse = getSelectedModel();
  const contextBlock = buildSourceContextBlock(effectiveSources).slice(0, 60000);
  const isArchiveOverview = selectedSources.length === 0 && archiveEnabled;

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
              `Based strictly on the following ${isArchiveOverview ? `${options?.notebookTitle || 'archive'} sample reports` : 'sources'}, write:`,
              '1) A concise, factual 2-3 sentence notebook overview summarizing what these reports/sources cover.',
              isArchiveOverview
                ? '2) Exactly 3 concise clinical findings prompts (1 line each, mimicking a radiology resident entering raw findings for report drafting) grounded in the pathologies seen in these samples.'
                : '2) Exactly 3 specific, directly answerable questions a researcher would ask about these sources.',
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

  const { json: responseJson } = await callGeminiWithModelFallback({
    primaryModel: modelToUse,
    payload,
    thinkingLevel: 'minimal',
    forcedKey: synthesisForcedKey,
    signal: options?.signal,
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

// ============================================================================
// WAV PCM Header Helpers + Multi-Speaker Gemini TTS + Studio Artifacts
// ============================================================================

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Wraps raw signed 16-bit little-endian PCM bytes (default 24kHz mono) in a standard 44-byte RIFF WAV header.
 */
export function wrapPcm16ToWavBytes(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Uint8Array {
  const blockAlign = numChannels * (bitsPerSample / 8);
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmBytes.byteLength;
  const out = new Uint8Array(44 + dataSize);
  const view = new DataView(out.buffer);

  // RIFF chunk descriptor
  out.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
  view.setUint32(4, 36 + dataSize, true);
  out.set([0x57, 0x41, 0x56, 0x45], 8); // "WAVE"

  // fmt sub-chunk
  out.set([0x66, 0x6d, 0x74, 0x20], 12); // "fmt "
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data sub-chunk
  out.set([0x64, 0x61, 0x74, 0x61], 36); // "data"
  view.setUint32(40, dataSize, true);
  out.set(pcmBytes, 44);
  return out;
}

export function parseWavHeaderInfo(bytes: Uint8Array): {
  isValidWav: boolean;
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  dataByteLength: number;
  durationSec: number;
} {
  if (bytes.byteLength < 44) {
    return {
      isValidWav: false,
      sampleRate: 24000,
      numChannels: 1,
      bitsPerSample: 16,
      dataByteLength: 0,
      durationSec: 0,
    };
  }
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  const fmt = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  const data = String.fromCharCode(bytes[36], bytes[37], bytes[38], bytes[39]);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numChannels = view.getUint16(22, true) || 1;
  const sampleRate = view.getUint32(24, true) || 24000;
  const bitsPerSample = view.getUint16(34, true) || 16;
  const dataByteLength = view.getUint32(40, true);
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const durationSec = byteRate > 0 ? dataByteLength / byteRate : 0;

  return {
    isValidWav: riff === 'RIFF' && wave === 'WAVE' && fmt === 'fmt ' && data === 'data',
    sampleRate,
    numChannels,
    bitsPerSample,
    dataByteLength,
    durationSec,
  };
}

/**
 * Converts Gemini TTS inlineData (either `audio/wav` or raw `audio/L16` PCM) into a playable `data:audio/wav;base64,...` URL.
 */
export function pcmBase64ToWavDataUrl(
  base64Data: string,
  mimeType: string
): { dataUrl: string; durationSec: number } {
  const rawBytes = decodeBase64ToBytes(base64Data);
  const lowerMime = (mimeType || '').toLowerCase();
  const parsedExisting = parseWavHeaderInfo(rawBytes);

  if (parsedExisting.isValidWav || lowerMime.includes('audio/wav') || lowerMime.includes('audio/x-wav')) {
    const durationSec =
      parsedExisting.durationSec > 0
        ? parsedExisting.durationSec
        : Math.max(0, (rawBytes.byteLength - 44) / 48000);
    return {
      dataUrl: `data:audio/wav;base64,${base64Data.replace(/\s+/g, '')}`,
      durationSec,
    };
  }

  const rateMatch = lowerMime.match(/rate\s*=\s*(\d+)/);
  const chanMatch = lowerMime.match(/channels\s*=\s*(\d+)/);
  const sampleRate = rateMatch ? Number.parseInt(rateMatch[1], 10) || 24000 : 24000;
  const numChannels = chanMatch ? Number.parseInt(chanMatch[1], 10) || 1 : 1;

  const wavBytes = wrapPcm16ToWavBytes(rawBytes, sampleRate, numChannels, 16);
  const wavBase64 = encodeBytesToBase64(wavBytes);
  const durationSec = rawBytes.byteLength / (sampleRate * numChannels * 2);

  return {
    dataUrl: `data:audio/wav;base64,${wavBase64}`,
    durationSec,
  };
}

const TTS_MODEL_CHAIN = [
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-3.1-flash-tts-preview',
  'gemini-2.5-flash-preview-tts',
] as const;

export interface SynthesizeAudioOverviewParams {
  turns: StudioAudioTurn[];
  hostAVoice?: string;
  hostBVoice?: string;
  signal?: AbortSignal;
}

export interface SynthesizeAudioOverviewResult {
  audioDataUrl: string;
  mimeType: string;
  modelUsed: string;
  durationSec: number;
}

function normalizeAudioTurnsForTts(turns: StudioAudioTurn[]): StudioAudioTurn[] {
  const cleaned = turns
    .map((t) => ({
      speaker: /host\s*b|\bb\b|co-?host|guest|expert/i.test(String(t.speaker || ''))
        ? 'Host B'
        : 'Host A',
      text: String(t.text || '').trim(),
    }))
    .filter((t) => t.text.length > 0);

  // Stay comfortably under TTS 8192 input token cap
  const capped: StudioAudioTurn[] = [];
  let charTotal = 0;
  for (const turn of cleaned) {
    if (charTotal + turn.text.length > 14000 && capped.length >= 4) break;
    capped.push(turn);
    charTotal += turn.text.length;
  }
  return capped;
}

/**
 * Multi-speaker Gemini TTS synthesis:
 * - Primary: `gemini-3.8-flash-tts` / `gemini-3.8-flash-lite-tts` with per-part `speechMetadata: { speaker }` (`audio/wav`)
 * - Fallback: `gemini-3.1-flash-tts-preview` / `gemini-2.5-flash-preview-tts` wrapping raw `audio/L16` PCM into a 44-byte RIFF WAV header
 */
export async function synthesizeAudioOverviewSpeechClient(
  params: SynthesizeAudioOverviewParams
): Promise<SynthesizeAudioOverviewResult> {
  const {
    turns,
    hostAVoice = 'Kore',
    hostBVoice = 'Puck',
    signal,
  } = params;
  throwIfAborted(signal);

  const normalizedTurns = normalizeAudioTurnsForTts(turns);
  if (normalizedTurns.length === 0) {
    throw new Error('Cannot synthesize audio from an empty script.');
  }

  const { synthesisForcedKey } = getArchiveExecutionContext();
  let lastErr: unknown;

  for (const ttsModel of TTS_MODEL_CHAIN) {
    throwIfAborted(signal);
    const requiresPerPartMetadata = ttsModel.startsWith('gemini-3.8');
    const contents = requiresPerPartMetadata
      ? [
          {
            role: 'user',
            parts: normalizedTurns.map((t) => ({
              text: t.text,
              speechMetadata: { speaker: t.speaker },
            })),
          },
        ]
      : [
          {
            role: 'user',
            parts: [
              {
                text: normalizedTurns.map((t) => `${t.speaker}: ${t.text}`).join('\n'),
              },
            ],
          },
        ];

    const payload: Record<string, unknown> = {
      contents,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          multiSpeakerVoiceConfig: {
            speakerVoiceConfigs: [
              {
                speaker: 'Host A',
                voiceConfig: { prebuiltVoiceConfig: { voiceName: hostAVoice } },
              },
              {
                speaker: 'Host B',
                voiceConfig: { prebuiltVoiceConfig: { voiceName: hostBVoice } },
              },
            ],
          },
        },
      },
    };

    try {
      const responseJson = synthesisForcedKey
        ? await callGeminiGenerate(synthesisForcedKey, ttsModel, payload, signal)
        : await executeWithKeyRotation(
            (key) => callGeminiGenerate(key, ttsModel, payload, signal),
            { signal }
          );

      const parts = responseJson?.candidates?.[0]?.content?.parts;
      const audioPart = Array.isArray(parts)
        ? parts.find((p: any) => p?.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('audio/'))
        : null;

      if (!audioPart?.inlineData?.data) {
        throw new Error(`TTS model ${ttsModel} returned no inline audio data.`);
      }

      const { dataUrl, durationSec } = pcmBase64ToWavDataUrl(
        String(audioPart.inlineData.data),
        String(audioPart.inlineData.mimeType || 'audio/L16;codec=pcm;rate=24000')
      );

      return {
        audioDataUrl: dataUrl,
        mimeType: 'audio/wav',
        modelUsed: ttsModel,
        durationSec,
      };
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
      lastErr = err;
      console.warn(
        `[Gemini TTS Fallback] ${ttsModel} failed (${err instanceof Error ? err.message : 'unknown'}). Trying next TTS model...`
      );
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new Error('All Gemini TTS models failed to synthesize Audio Overview.');
}

function buildNoteVirtualSources(notes?: SavedNote[]): Source[] {
  if (!Array.isArray(notes) || notes.length === 0) return [];
  return notes
    .filter((n) => typeof n.content === 'string' && n.content.trim().length > 0)
    .map((n) => ({
      id: `note_${n.id}`,
      title: `Saved Note: ${n.title || 'Untitled Note'}`,
      type: 'text' as const,
      content: n.content,
      passages: segmentSourceText(n.content),
      customInstructions: '',
      selected: true,
      wordCount: n.content.split(/\s+/).filter(Boolean).length,
      addedAt: n.createdAt || new Date().toISOString(),
    }));
}

async function gatherStudioGroundingSources(params: {
  notebookId: string;
  notebookTitle: string;
  sources: Source[];
  notes?: SavedNote[];
  archiveMode?: ArchiveModeConfig;
  extraNotebookIds?: string[];
  retrievalHint: string;
  signal?: AbortSignal;
}): Promise<Source[]> {
  const {
    notebookId,
    notebookTitle,
    sources,
    notes,
    archiveMode,
    extraNotebookIds,
    retrievalHint,
    signal,
  } = params;
  throwIfAborted(signal);

  const selectedSources = sources.filter((s) => s.selected);
  const noteSources = buildNoteVirtualSources(notes);
  let archiveSources: Source[] = [];

  const mergedExtras = Array.from(
    new Set([...(archiveMode?.extraNotebookIds ?? []), ...(extraNotebookIds ?? [])])
  );
  const effectiveArchiveMode: ArchiveModeConfig | undefined = archiveMode
    ? { ...archiveMode, extraNotebookIds: mergedExtras }
    : undefined;

  if (effectiveArchiveMode?.enabled || notebookId) {
    const { keyByMask, proxyCfg, proxyReady } = getArchiveExecutionContext();
    const { planRequests } = resolveArchivePlanRequests({
      primaryNotebookId: notebookId,
      archiveMode: effectiveArchiveMode,
      distilledQuery: `${notebookTitle} ${retrievalHint}`.trim(),
    });
    const runnableRequests = planRequests.filter(
      (r) => keyByMask.has(r.store.keyMask) || proxyReady
    );
    if (runnableRequests.length > 0) {
      archiveSources = await executeArchiveFileSearchTargets({
        runnableRequests,
        keyByMask,
        proxyCfg,
        proxyReady,
        queryText: `Retrieve representative sample reports, clinical patterns, normal variants, diagnostic criteria, and key findings for ${notebookTitle}: ${retrievalHint}`,
        topK: 20,
        roundLabel: 'Studio',
        seenChunkHashes: new Set<string>(),
        signal,
      });
    }
  }

  return [...selectedSources, ...noteSources, ...archiveSources];
}

function normalizeMindMapNode(raw: any, prefix = 'mm'): StudioMindMapNode {
  const label = String(raw?.label || raw?.title || 'Topic').trim();
  const summary = typeof raw?.summary === 'string' && raw.summary.trim() ? raw.summary.trim() : undefined;
  const rawChildren = Array.isArray(raw?.children) ? raw.children : [];
  const children = rawChildren
    .slice(0, 8)
    .map((child: any, idx: number) => normalizeMindMapNode(child, `${prefix}_${idx + 1}`));
  return {
    id: typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim() : prefix,
    label,
    ...(summary ? { summary } : {}),
    ...(children.length > 0 ? { children } : {}),
  };
}

function distributeChapterTimings(
  chapters: StudioAudioChapter[],
  turns: StudioAudioTurn[],
  totalDurationSec: number
): StudioAudioChapter[] {
  if (chapters.length === 0) return [];
  const effectiveTotal =
    totalDurationSec > 0
      ? totalDurationSec
      : Math.max(30, Math.round(turns.reduce((acc, t) => acc + t.text.split(/\s+/).length, 0) / 2.5));
  const slice = effectiveTotal / chapters.length;
  return chapters.map((ch, idx) => ({
    ...ch,
    startSec: Math.round(idx * slice),
    endSec: Math.round((idx + 1) * slice),
  }));
}

export interface GenerateStudioArtifactParams {
  type: StudioArtifactType;
  notebookId: string;
  notebookTitle: string;
  sources: Source[];
  notes?: SavedNote[];
  archiveMode?: ArchiveModeConfig;
  extraNotebookIds?: string[];
  customPrompt?: string;
  audioFormat?: AudioOverviewFormat;
  audioLength?: AudioOverviewLength;
  quizDifficulty?: 'Easy' | 'Medium' | 'Hard';
  quizCount?: number;
  flashcardDifficulty?: 'Easy' | 'Medium' | 'Hard';
  flashcardCount?: number;
  tableDetailLevel?: 'Summary' | 'Comprehensive';
  synthesizeAudio?: boolean;
  overrideModel?: string;
  onStatusUpdate?: (status: string) => void;
  signal?: AbortSignal;
}

/**
 * Generates grounded Studio artifacts (`audio_overview`, `briefing_doc`, `study_guide`, `quiz`,
 * `flashcards`, `mind_map`, `data_table`) from File Search archive chunks, selected sources, and notes.
 */
export async function generateStudioArtifactClient(
  params: GenerateStudioArtifactParams
): Promise<StudioArtifact> {
  const {
    type,
    notebookId,
    notebookTitle,
    sources,
    notes,
    archiveMode,
    extraNotebookIds,
    customPrompt = '',
    audioFormat = 'Deep Dive',
    audioLength = 'Default',
    quizDifficulty = 'Medium',
    quizCount = 8,
    flashcardDifficulty = 'Medium',
    flashcardCount = 12,
    tableDetailLevel = 'Comprehensive',
    synthesizeAudio = true,
    overrideModel,
    onStatusUpdate,
    signal,
  } = params;
  throwIfAborted(signal);

  const retrievalHintMap: Record<StudioArtifactType, string> = {
    audio_overview: 'key findings clinical pearls imaging patterns differentials pitfalls',
    briefing_doc: 'executive summary common pathologies diagnostic criteria key patterns',
    study_guide: 'core concepts terminology checklist differential diagnosis review',
    quiz: 'diagnostic findings grading criteria classic signs pitfalls measurements',
    flashcards: 'key definitions normal negatives measurements classic signs',
    mind_map: 'anatomical compartments pathologies sequences diagnostic hierarchy',
    data_table: 'structured comparison pathologies imaging features differentials notes',
  };

  onStatusUpdate?.('Retrieving grounded context from sources and archive...');
  const combinedSources = await gatherStudioGroundingSources({
    notebookId,
    notebookTitle,
    sources,
    notes,
    archiveMode,
    extraNotebookIds,
    retrievalHint: `${retrievalHintMap[type]} ${customPrompt}`.trim(),
    signal,
  });

  if (combinedSources.length === 0) {
    throw new Error(
      'No grounded sources or archive chunks available. Select sources or connect an API key / Shared Proxy.'
    );
  }

  const contextBlock = buildSourceContextBlock(combinedSources).slice(0, 75_000);
  const { synthesisForcedKey } = getArchiveExecutionContext();
  const primaryModel = overrideModel || getSelectedModel();
  const artifactId = `studio_${type}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const createdAt = new Date().toISOString();
  const focusClause = customPrompt.trim()
    ? `\nUSER FOCUS / CUSTOM INSTRUCTIONS:\n${customPrompt.trim().slice(0, 5000)}\n`
    : '';

  const runStructuredStudioCall = async (
    systemText: string,
    userText: string,
    responseSchema: Record<string, unknown>
  ): Promise<any> => {
    const payload: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: systemText }] },
      contents: [{ role: 'user', parts: [{ text: userText }] }],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema,
      },
    };
    const { json } = await callGeminiWithModelFallback({
      primaryModel,
      payload,
      thinkingLevel: 'low',
      forcedKey: synthesisForcedKey,
      signal,
    });
    const rawText = extractResponseText(json);
    if (!rawText) {
      throw new Error(`Model returned empty Studio ${type} payload.`);
    }
    return JSON.parse(rawText);
  };

  if (type === 'briefing_doc' || type === 'study_guide') {
    onStatusUpdate?.(
      type === 'briefing_doc' ? 'Drafting Briefing Doc...' : 'Drafting Study Guide...'
    );
    const label = type === 'briefing_doc' ? 'Briefing Doc' : 'Study Guide';
    const parsed = await runStructuredStudioCall(
      'You are an expert clinical educator creating a strictly source-grounded NotebookLM Studio document. Never invent external facts or copy patient identifiers.',
      [
        `Create a comprehensive ${label} for "${notebookTitle}" strictly from the sources below.`,
        type === 'briefing_doc'
          ? 'Include clean markdown sections: ## Executive Summary, ## Core Themes & Patterns, ## Key Diagnostic Findings & Criteria, and ## Practical Takeaways.'
          : 'Include clean markdown sections: ## Core Concepts & Terminology, ## High-Yield Review Checklist, ## Short-Answer Practice Questions, ## Answer Key, and ## Glossary.',
        focusClause,
        'GROUNDING SOURCES:',
        contextBlock,
      ].join('\n'),
      {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          subtitle: { type: 'STRING' },
          markdownContent: { type: 'STRING' },
        },
        required: ['title', 'subtitle', 'markdownContent'],
      }
    );

    return {
      id: artifactId,
      notebookId,
      type,
      title: String(parsed.title || `${notebookTitle} — ${label}`).trim(),
      subtitle: String(parsed.subtitle || `${combinedSources.length} grounded sources`).trim(),
      createdAt,
      markdownContent: String(parsed.markdownContent || '').trim(),
    };
  }

  if (type === 'quiz') {
    onStatusUpdate?.('Generating grounded Quiz...');
    const count = Math.max(3, Math.min(20, quizCount));
    const parsed = await runStructuredStudioCall(
      'Create a strictly source-grounded multiple-choice quiz with 4 plausible options per question, exact correctIndex (0..3), hint, and grounded explanation.',
      [
        `Generate ${count} ${quizDifficulty}-difficulty multiple-choice questions for "${notebookTitle}" grounded strictly in the sources below.`,
        focusClause,
        'GROUNDING SOURCES:',
        contextBlock,
      ].join('\n'),
      {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          subtitle: { type: 'STRING' },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                question: { type: 'STRING' },
                options: { type: 'ARRAY', items: { type: 'STRING' } },
                correctIndex: { type: 'INTEGER' },
                explanation: { type: 'STRING' },
                hint: { type: 'STRING' },
              },
              required: ['question', 'options', 'correctIndex', 'explanation'],
            },
          },
        },
        required: ['title', 'subtitle', 'items'],
      }
    );

    const quizItems: StudioQuizItem[] = (Array.isArray(parsed.items) ? parsed.items : []).map(
      (item: any, idx: number) => {
        const opts = Array.isArray(item?.options)
          ? item.options.map((o: unknown) => String(o).trim()).filter(Boolean).slice(0, 4)
          : [];
        const rawCorrect = Number(item?.correctIndex);
        const correctIndex =
          Number.isInteger(rawCorrect) && rawCorrect >= 0 && rawCorrect < opts.length
            ? rawCorrect
            : 0;
        return {
          id: `quiz_${idx + 1}`,
          question: String(item?.question || '').trim(),
          options: opts,
          correctIndex,
          explanation: String(item?.explanation || '').trim(),
          ...(typeof item?.hint === 'string' && item.hint.trim()
            ? { hint: item.hint.trim() }
            : {}),
        };
      }
    ).filter((q: StudioQuizItem) => q.question && q.options.length >= 2);

    return {
      id: artifactId,
      notebookId,
      type,
      title: String(parsed.title || `${notebookTitle} Quiz`).trim(),
      subtitle: String(
        parsed.subtitle || `${quizItems.length} questions · ${quizDifficulty}`
      ).trim(),
      createdAt,
      quizItems,
    };
  }

  if (type === 'flashcards') {
    onStatusUpdate?.('Generating grounded Flashcards...');
    const count = Math.max(4, Math.min(30, flashcardCount));
    const parsed = await runStructuredStudioCall(
      'Create crisp, high-yield study flashcards grounded strictly in the provided sources. Never invent external facts.',
      [
        `Generate ${count} ${flashcardDifficulty}-difficulty flashcards for "${notebookTitle}" strictly from the sources below.`,
        focusClause,
        'GROUNDING SOURCES:',
        contextBlock,
      ].join('\n'),
      {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          subtitle: { type: 'STRING' },
          items: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                front: { type: 'STRING' },
                back: { type: 'STRING' },
                tag: { type: 'STRING' },
              },
              required: ['front', 'back'],
            },
          },
        },
        required: ['title', 'subtitle', 'items'],
      }
    );

    const flashcardItems: StudioFlashcardItem[] = (Array.isArray(parsed.items) ? parsed.items : [])
      .map((item: any, idx: number) => ({
        id: `fc_${idx + 1}`,
        front: String(item?.front || '').trim(),
        back: String(item?.back || '').trim(),
        ...(typeof item?.tag === 'string' && item.tag.trim() ? { tag: item.tag.trim() } : {}),
      }))
      .filter((c: StudioFlashcardItem) => c.front && c.back);

    return {
      id: artifactId,
      notebookId,
      type,
      title: String(parsed.title || `${notebookTitle} Flashcards`).trim(),
      subtitle: String(
        parsed.subtitle || `${flashcardItems.length} cards · ${flashcardDifficulty}`
      ).trim(),
      createdAt,
      flashcardItems,
    };
  }

  if (type === 'mind_map') {
    onStatusUpdate?.('Building Mind Map hierarchy...');
    const parsed = await runStructuredStudioCall(
      'Build a hierarchical concept Mind Map strictly grounded in the provided sources.',
      [
        `Create a structured Mind Map tree (root -> main branches -> sub-topics) for "${notebookTitle}" strictly from the sources below.`,
        focusClause,
        'GROUNDING SOURCES:',
        contextBlock,
      ].join('\n'),
      {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          subtitle: { type: 'STRING' },
          root: {
            type: 'OBJECT',
            properties: {
              label: { type: 'STRING' },
              summary: { type: 'STRING' },
              children: {
                type: 'ARRAY',
                items: {
                  type: 'OBJECT',
                  properties: {
                    label: { type: 'STRING' },
                    summary: { type: 'STRING' },
                    children: {
                      type: 'ARRAY',
                      items: {
                        type: 'OBJECT',
                        properties: {
                          label: { type: 'STRING' },
                          summary: { type: 'STRING' },
                        },
                        required: ['label'],
                      },
                    },
                  },
                  required: ['label'],
                },
              },
            },
            required: ['label', 'children'],
          },
        },
        required: ['title', 'subtitle', 'root'],
      }
    );

    const mindMapRoot = normalizeMindMapNode(parsed.root, 'mm_root');
    return {
      id: artifactId,
      notebookId,
      type,
      title: String(parsed.title || `${notebookTitle} Mind Map`).trim(),
      subtitle: String(parsed.subtitle || 'Interactive concept hierarchy').trim(),
      createdAt,
      mindMapRoot,
    };
  }

  if (type === 'data_table') {
    onStatusUpdate?.('Extracting structured Data Table...');
    const parsed = await runStructuredStudioCall(
      'Extract a clean, strictly source-grounded comparison Data Table where every row matches the column count exactly.',
      [
        `Create a ${tableDetailLevel} structured Data Table summarizing key entities, patterns, criteria, and findings in "${notebookTitle}" strictly from the sources below.`,
        focusClause,
        'GROUNDING SOURCES:',
        contextBlock,
      ].join('\n'),
      {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          subtitle: { type: 'STRING' },
          columns: { type: 'ARRAY', items: { type: 'STRING' } },
          rows: {
            type: 'ARRAY',
            items: { type: 'ARRAY', items: { type: 'STRING' } },
          },
        },
        required: ['title', 'subtitle', 'columns', 'rows'],
      }
    );

    const columns: string[] = Array.isArray(parsed.columns)
      ? parsed.columns.map((c: unknown) => String(c).trim()).filter(Boolean)
      : [];
    const rows: string[][] = Array.isArray(parsed.rows)
      ? parsed.rows.map((row: unknown) => {
          const cells = Array.isArray(row) ? row.map((cell) => String(cell ?? '').trim()) : [];
          while (cells.length < columns.length) cells.push('');
          return cells.slice(0, columns.length);
        })
      : [];
    const tableData: StudioDataTable = { columns, rows };

    return {
      id: artifactId,
      notebookId,
      type,
      title: String(parsed.title || `${notebookTitle} Data Table`).trim(),
      subtitle: String(
        parsed.subtitle || `${rows.length} rows · ${columns.length} columns`
      ).trim(),
      createdAt,
      tableData,
    };
  }

  // Audio Overview: 2-host dialogue [Host A / Host B] + chapters + Multi-Speaker Gemini TTS
  onStatusUpdate?.(`Writing ${audioFormat} Audio Overview script...`);
  const targetTurnCount =
    audioLength === 'Short' ? '8 to 10' : audioLength === 'Long' ? '18 to 22' : '12 to 16';
  const formatGuidance: Record<AudioOverviewFormat, string> = {
    'Deep Dive': 'Conversational, insightful exploration unpacking patterns, nuances, and clinical pearls.',
    Brief: 'Crisp, high-signal executive summary hitting only the most essential takeaways.',
    Critique: 'Constructive analytical review highlighting strengths, edge cases, pitfalls, and blind spots.',
    Debate: 'Respectful point-counterpoint discussion comparing competing interpretations or differentials.',
    Lecture: 'Structured teaching walkthrough led primarily by Host A with clarifying questions from Host B.',
  };

  const parsedAudio = await runStructuredStudioCall(
    [
      'You are writing a natural, engaging 2-host NotebookLM Audio Overview podcast script between "Host A" and "Host B".',
      'Ground every fact strictly in the provided sources. Never mention patient IDs or dates. Do not put speaker labels inside the "text" field.',
    ].join('\n'),
    [
      `FORMAT: ${audioFormat} (${formatGuidance[audioFormat]})`,
      `LENGTH: ${audioLength} (${targetTurnCount} alternating turns total).`,
      `TOPIC: "${notebookTitle}"`,
      focusClause,
      'Return JSON with "title", "subtitle", "chapters" (3-5 topical chapters), and "script" (array of {speaker: "Host A" | "Host B", text}).',
      'GROUNDING SOURCES:',
      contextBlock,
    ].join('\n'),
    {
      type: 'OBJECT',
      properties: {
        title: { type: 'STRING' },
        subtitle: { type: 'STRING' },
        chapters: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              title: { type: 'STRING' },
              summary: { type: 'STRING' },
            },
            required: ['title'],
          },
        },
        script: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {
              speaker: { type: 'STRING' },
              text: { type: 'STRING' },
            },
            required: ['speaker', 'text'],
          },
        },
      },
      required: ['title', 'subtitle', 'chapters', 'script'],
    }
  );

  const audioScript: StudioAudioTurn[] = (
    Array.isArray(parsedAudio.script) ? parsedAudio.script : []
  )
    .map((t: any) => ({
      speaker: /host\s*b|\bb\b/i.test(String(t?.speaker || '')) ? 'Host B' : 'Host A',
      text: String(t?.text || '').trim(),
    }))
    .filter((t: StudioAudioTurn) => t.text.length > 0);

  const audioTranscript = audioScript.map((t) => `${t.speaker}: ${t.text}`).join('\n\n');
  const rawChapters: StudioAudioChapter[] = (
    Array.isArray(parsedAudio.chapters) ? parsedAudio.chapters : []
  )
    .map((ch: any) => ({
      title: String(ch?.title || '').trim(),
      ...(typeof ch?.summary === 'string' && ch.summary.trim()
        ? { summary: ch.summary.trim() }
        : {}),
    }))
    .filter((ch: StudioAudioChapter) => ch.title.length > 0);

  let audioDataUrl: string | undefined;
  let audioDurationSec = 0;
  let ttsError: string | undefined;

  if (synthesizeAudio && audioScript.length > 0) {
    onStatusUpdate?.('Synthesizing multi-speaker WAV audio...');
    try {
      const ttsRes = await synthesizeAudioOverviewSpeechClient({
        turns: audioScript,
        signal,
      });
      audioDataUrl = ttsRes.audioDataUrl;
      audioDurationSec = ttsRes.durationSec;
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
      ttsError = err instanceof Error ? err.message : 'TTS audio synthesis failed.';
    }
  }

  const audioChapters = distributeChapterTimings(rawChapters, audioScript, audioDurationSec);

  return {
    id: artifactId,
    notebookId,
    type: 'audio_overview',
    title: String(parsedAudio.title || `${notebookTitle} — ${audioFormat}`).trim(),
    subtitle: String(
      parsedAudio.subtitle || `${audioFormat} · ${audioScript.length} dialogue turns`
    ).trim(),
    createdAt,
    audioFormat,
    audioScript,
    audioTranscript,
    audioChapters,
    ...(audioDataUrl ? { audioDataUrl } : {}),
    ...(audioDurationSec > 0 ? { audioDurationSec } : {}),
    ...(ttsError ? { error: ttsError } : {}),
  };
}

export interface AskAudioOverviewHostParams {
  question: string;
  artifact: StudioArtifact;
  sources: Source[];
  notes?: SavedNote[];
  archiveMode?: ArchiveModeConfig;
  synthesizeSpeech?: boolean;
  signal?: AbortSignal;
}

export interface AskAudioOverviewHostResult {
  replyTurns: StudioAudioTurn[];
  replyTranscript: string;
  audioDataUrl?: string;
  audioDurationSec?: number;
  modelUsed: string;
}

/**
 * Interactive Audio Overview Q&A ("Join" / interrupt):
 * Generates a short grounded Host A / Host B response to the listener's question and synthesizes WAV speech.
 */
export async function askAudioOverviewHostClient(
  params: AskAudioOverviewHostParams
): Promise<AskAudioOverviewHostResult> {
  const {
    question,
    artifact,
    sources,
    notes,
    archiveMode,
    synthesizeSpeech = true,
    signal,
  } = params;
  throwIfAborted(signal);

  const cleanQ = question.trim();
  if (!cleanQ) {
    throw new Error('Enter a question for the Audio Overview hosts.');
  }

  const combinedSources = await gatherStudioGroundingSources({
    notebookId: artifact.notebookId,
    notebookTitle: artifact.title,
    sources,
    notes,
    archiveMode,
    retrievalHint: cleanQ,
    signal,
  });

  const contextBlock = buildSourceContextBlock(combinedSources).slice(0, 45_000);
  const { synthesisForcedKey } = getArchiveExecutionContext();
  const primaryModel = getSelectedModel();

  const { json, modelUsed } = await callGeminiWithModelFallback({
    primaryModel,
    payload: {
      systemInstruction: {
        parts: [
          {
            text: 'You are Host A and Host B in an interactive NotebookLM Audio Overview. A listener just interrupted to ask a question. Respond naturally in 2-3 concise dialogue turns grounded strictly in the episode transcript and notebook sources.',
          },
        ],
      },
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: [
                `EPISODE TITLE: ${artifact.title}`,
                artifact.audioTranscript
                  ? `EPISODE TRANSCRIPT EXCERPT:\n${artifact.audioTranscript.slice(0, 10_000)}`
                  : '',
                contextBlock ? `GROUNDING SOURCES:\n${contextBlock}` : '',
                `LISTENER QUESTION:\n${cleanQ}`,
              ]
                .filter(Boolean)
                .join('\n\n'),
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            turns: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  speaker: { type: 'STRING' },
                  text: { type: 'STRING' },
                },
                required: ['speaker', 'text'],
              },
            },
          },
          required: ['turns'],
        },
      },
    },
    thinkingLevel: 'low',
    forcedKey: synthesisForcedKey,
    signal,
  });

  const parsed = JSON.parse(extractResponseText(json) || '{}');
  const replyTurns: StudioAudioTurn[] = (Array.isArray(parsed.turns) ? parsed.turns : [])
    .map((t: any) => ({
      speaker: /host\s*b|\bb\b/i.test(String(t?.speaker || '')) ? 'Host B' : 'Host A',
      text: String(t?.text || '').trim(),
    }))
    .filter((t: StudioAudioTurn) => t.text.length > 0);

  const replyTranscript = replyTurns.map((t) => `${t.speaker}: ${t.text}`).join('\n\n');
  let audioDataUrl: string | undefined;
  let audioDurationSec: number | undefined;

  if (synthesizeSpeech && replyTurns.length > 0) {
    try {
      const tts = await synthesizeAudioOverviewSpeechClient({
        turns: replyTurns,
        signal,
      });
      audioDataUrl = tts.audioDataUrl;
      audioDurationSec = tts.durationSec;
    } catch (err) {
      if (isAbortError(err) || signal?.aborted) throw err;
    }
  }

  return {
    replyTurns,
    replyTranscript,
    ...(audioDataUrl ? { audioDataUrl } : {}),
    ...(typeof audioDurationSec === 'number' ? { audioDurationSec } : {}),
    modelUsed,
  };
}
