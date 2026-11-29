import type {
  Citation,
  CustomInstructionsConfig,
  RetrievalMode,
  Source,
} from '../types/notebook';
import { extractText } from 'unpdf';
import {
  buildGroundedSystemInstruction,
  buildSourceContextBlock,
  validateCustomInstructions,
} from '../utils/promptBuilder';
import {
  getTotalSelectedChars,
  HybridSelectionResult,
  LONG_CONTEXT_CHAR_BUDGET,
  preFilterLexicalCandidates,
  preFilterMultiFindingCandidates,
  selectGroundedPassages,
  selectMultiFindingPassages,
  verifyAndAlignCitations,
} from '../utils/hybridRag';
import {
  ApiKeyRecord,
  getAutoModelFallback,
  getRetrievalEngine,
  getStoredApiKeys,
  getSelectedModel,
  getSelectedThinkingLevel,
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
}

export interface GeminiApiError extends Error {
  status?: number;
  details?: unknown;
}

/**
 * Execute any Gemini API REST request with multi-key random rotation & automatic retry fallback.
 * Caps 503 UNAVAILABLE retries at max503Attempts so globally overloaded models fail over quickly.
 */
export async function executeWithKeyRotation<T>(
  requestFn: (key: string, keyRecord: ApiKeyRecord) => Promise<T>,
  options?: { operationName?: string; max503Attempts?: number }
): Promise<T> {
  const allKeys = getStoredApiKeys();
  if (allKeys.length === 0) {
    const err = new Error(
      'No Gemini API key found. Please click "Add Gemini Key" in the top bar to configure your key.'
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
  const url = `${GEMINI_API_BASE}/models/${model}:generateContent?key=${apiKey}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Client': 'sourcenotebook-web/1.0',
    },
    body: JSON.stringify(body),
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
  overrideModel?: string;
}): Promise<GroundedChatResponse> {
  const { question, sources, customInstructions, history, overrideModel } = params;
  const selectedSources = sources.filter((s) => s.selected);

  if (selectedSources.length === 0) {
    throw new Error('Select at least one source before asking a question.');
  }

  const validationErr = validateCustomInstructions(customInstructions);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const primaryModel = overrideModel || getSelectedModel();
  const draftingMode = isStyleDraftingMode(customInstructions, question);
  const ragCharBudget = draftingMode ? 24_000 : LONG_CONTEXT_CHAR_BUDGET;
  const retrievalEngine = getRetrievalEngine();

  const tryGenerateForModel = async (
    targetModel: string,
    basePayload: Record<string, unknown>,
    baseGenConfig: Record<string, unknown>,
    forcedKey?: string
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

    const run = (p: Record<string, unknown>) =>
      forcedKey
        ? callGeminiGenerate(forcedKey, targetModel, p)
        : executeWithKeyRotation((key) => callGeminiGenerate(key, targetModel, p));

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
        return await run(retryPayload);
      }
      throw err;
    }
  };

  const generateWithResilience = async (
    basePayload: Record<string, unknown>,
    baseGenConfig: Record<string, unknown>,
    forcedKey?: string,
    useFileSearchPool = false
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
          forcedKey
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

  // Optional Gemini File Search API path (when user selects Gemini File Search Store & model supports it)
  if (
    retrievalEngine === 'file-search' &&
    getTotalSelectedChars(selectedSources) > LONG_CONTEXT_CHAR_BUDGET &&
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
          tools: [{ fileSearch: { fileSearchStoreNames: storeInfo.storeNames, topK: 12 } }],
        },
        {},
        storeInfo.ownerKey,
        true
      );

      const fsText = extractResponseText(fsJson);
      if (!fsText) {
        throw new Error('Gemini File Search returned an empty answer.');
      }

      return {
        answer: fsText,
        insufficientContext: false,
        citations: [],
        usedSourceCount: selectedSources.length,
        retrievalMode: 'file-search',
        modelUsed: fsModelUsed,
      };
    }
  }

  // 2-Stage Adaptive Multi-Finding Hybrid RAG (Default — works across ALL rotated API keys & models):
  // Under LONG_CONTEXT_CHAR_BUDGET: lossless full context
  // Over LONG_CONTEXT_CHAR_BUDGET: Interleaved per-finding BM25 pre-filter -> parallel gemini-embedding-2 (IndexedDB cached) -> RRF + expansion
  const totalSelectedChars = getTotalSelectedChars(selectedSources);
  let selection: HybridSelectionResult;

  if (totalSelectedChars > LONG_CONTEXT_CHAR_BUDGET) {
    const multiPre = preFilterMultiFindingCandidates({
      query: question,
      sources: selectedSources,
      maxCandidates: 65,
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
        sources: selectedSources,
        subQueryEmbeddings,
        passageEmbeddings,
        charBudget: draftingMode ? 28_000 : ragCharBudget,
      });
    } else {
      let queryEmbedding: number[] | null = null;
      const passageEmbeddings = new Map<string, number[]>();
      try {
        const { candidates, distilledQuery } = preFilterLexicalCandidates({
          query: question,
          sources: selectedSources,
          maxCandidates: 65,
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
        sources: selectedSources,
        queryEmbedding,
        passageEmbeddings,
        charBudget: ragCharBudget,
      });
    }
  } else {
    selection = selectGroundedPassages({
      query: question,
      sources: selectedSources,
      charBudget: ragCharBudget,
    });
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

    const systemInstructionText = [
      'You are an expert assistant following the user’s custom instructions and uploaded reference documents.',
      '',
      'MANDATORY USER CUSTOM INSTRUCTIONS (HIGHEST PRIORITY):',
      customInstructions.customText.trim(),
      '',
      'REFERENCE DOCUMENT & STYLE RULES:',
      '1. Use the SELECTED SOURCES below as your template database for report structure, section labels, medical terminology, lexicon, and phrasing.',
      '2. Preserve EVERY finding, measurement, quadrant, and clinical profile detail provided by the user while refining resident wording/typos into expert consultant phrasing.',
      '3. Do NOT copy patient dates, patient IDs, ages/genders, or doctor names/signatures from the sample reports.',
      '4. Do NOT add artificial markdown headings (#, ##), bold labels (**...**), or [1]/[2] citation brackets inside a drafted report unless present in the uploaded sample reports or explicitly requested.',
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
    ].join('\n');

    const { json: responseJson, modelUsed: actualModelUsed } = await generateWithResilience(
      {
        systemInstruction: { parts: [{ text: systemInstructionText }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      },
      {}
    );

    const answerText = extractResponseText(responseJson);
    if (!answerText) {
      throw new Error('Gemini returned an empty answer. Please try asking again.');
    }

    return {
      answer: answerText,
      insufficientContext: false,
      citations: [],
      usedSourceCount: selectedSources.length,
      retrievalMode: selection.mode,
      passagesUsed: selection.passagesUsed,
      totalPassages: selection.totalPassages,
      modelUsed: actualModelUsed,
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
    }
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
    ? verifyAndAlignCitations(parsed.citations, selectedSources)
    : [];

  return {
    answer: (parsed.answer ?? '').trim(),
    insufficientContext: Boolean(parsed.insufficientContext),
    citations: verifiedCitations,
    usedSourceCount: selectedSources.length,
    retrievalMode: selection.mode,
    passagesUsed: selection.passagesUsed,
    totalPassages: selection.totalPassages,
    modelUsed: actualModelUsed,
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
 * Extracts text from PDF locally using unpdf first, falling back to Gemini native multimodal OCR for scanned PDFs.
 */
export async function extractPdfTextClient(
  fileName: string,
  arrayBuffer: ArrayBuffer,
  base64Data: string
): Promise<{ title: string; content: string }> {
  let extractedText = '';

  try {
    const result = await extractText(new Uint8Array(arrayBuffer), { mergePages: false });
    const pages = Array.isArray(result.text) ? result.text : [String(result.text ?? '')];
    extractedText = pages
      .map((pageText, idx) => {
        const cleaned = pageText.trim();
        return cleaned ? `[Page ${idx + 1}]\n${cleaned}` : '';
      })
      .filter(Boolean)
      .join('\n\n');
  } catch (err) {
    console.warn('[PDF] Local unpdf extraction failed, falling back to Gemini OCR:', err);
  }

  if (extractedText.replace(/\s+/g, '').length < 40) {
    const modelToUse = getSelectedModel();

    const payload = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: base64Data,
              },
            },
            {
              text: 'Extract all readable text from this PDF document verbatim, preserving paragraph breaks, section headings, and table text. Do not summarize or add commentary.',
            },
          ],
        },
      ],
    };

    const responseJson = await executeWithKeyRotation(async (key) => {
      return await callGeminiGenerate(key, modelToUse, payload);
    });

    extractedText = extractResponseText(responseJson);
  }

  if (!extractedText) {
    throw new Error('No readable text could be extracted from this PDF.');
  }

  return {
    title: fileName.replace(/\.pdf$/i, ''),
    content: extractedText,
  };
}

/**
 * Cleans HTML to readable text
 */
function stripHtml(html: string): { title: string; content: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const decodeEntities = (str: string) =>
    str
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)));

  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

  const cleaned = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, '\n')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, '\n')
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, '\n')
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, '\n')
    .replace(/<(nav|footer|header)\b[^<]*(?:(?!<\/\1>)<[^<]*)*<\/\1>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|h5|h6|li|tr|article|section|blockquote|br)>/gi, '\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const lines = decodeEntities(cleaned)
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line) => line.length > 0);

  return {
    title,
    content: lines.join('\n\n'),
  };
}

/**
 * Client-side URL content fetcher using CORS proxies with graceful fallback.
 */
export async function fetchUrlContentClient(
  targetUrl: string
): Promise<{ title: string; content: string; url: string }> {
  let hostname = '';
  try {
    hostname = new URL(targetUrl).hostname;
  } catch {
    hostname = targetUrl;
  }

  let extractedTitle = '';
  let extractedContent = '';

  // Try direct fetch or CORS proxy
  const proxyEndpoints = [
    targetUrl,
    `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
    `https://corsproxy.io/?url=${encodeURIComponent(targetUrl)}`,
  ];

  for (const endpoint of proxyEndpoints) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(endpoint, {
        signal: controller.signal,
        headers: { Accept: 'text/html,text/plain;q=0.9,*/*;q=0.8' },
      });
      clearTimeout(timeout);

      if (res.ok) {
        const text = await res.text();
        if (text && text.length > 100) {
          const parsed = stripHtml(text);
          if (parsed.content.length > 80) {
            extractedTitle = parsed.title || hostname;
            extractedContent = parsed.content;
            break;
          }
        }
      }
    } catch {
      // Try next proxy
    }
  }

  // If extraction succeeded:
  if (extractedContent && extractedContent.length >= 50) {
    return {
      title: extractedTitle || hostname,
      content: extractedContent.slice(0, 200000),
      url: targetUrl,
    };
  }

  // Fallback: Ask Gemini to summarize or extract from URL
  try {
    const modelToUse = getSelectedModel();
    const payload = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `Please retrieve and summarize the main informational content and title from ${targetUrl}. Return the title on line 1 formatted as "TITLE: <title>", followed by the extracted content.`,
            },
          ],
        },
      ],
    };

    const responseJson = await executeWithKeyRotation(async (key) => {
      return await callGeminiGenerate(key, modelToUse, payload);
    });

    const geminiText = extractResponseText(responseJson);

    if (geminiText.length > 50) {
      const titleMatch = geminiText.match(/^TITLE:\s*(.+)\n+/i);
      if (titleMatch) {
        extractedTitle = titleMatch[1].trim();
        extractedContent = geminiText.slice(titleMatch[0].length).trim();
      } else {
        extractedTitle = hostname;
        extractedContent = geminiText;
      }

      return {
        title: extractedTitle,
        content: extractedContent,
        url: targetUrl,
      };
    }
  } catch {
    // If fallback also fails, report readable error
  }

  throw new Error(
    'Could not access or extract readable text from that URL due to cross-origin security restrictions. Please copy the text directly and add it via "Copied text".'
  );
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
