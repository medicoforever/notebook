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
  LONG_CONTEXT_CHAR_BUDGET,
  preFilterLexicalCandidates,
  selectGroundedPassages,
  verifyAndAlignCitations,
} from '../utils/hybridRag';
import {
  ApiKeyRecord,
  getStoredApiKeys,
  getSelectedModel,
  getSelectedThinkingLevel,
  maskApiKey,
  pickRandomKey,
  RAG_EMBEDDING_MODEL,
  ThinkingLevelOption,
  updateApiKeyStatus,
} from './geminiKeyManager';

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
 */
export async function executeWithKeyRotation<T>(
  requestFn: (key: string, keyRecord: ApiKeyRecord) => Promise<T>,
  options?: { operationName?: string }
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
        // Don't poison key status on request-level 400 validation errors (e.g. unsupported thinkingLevel)
        updateApiKeyStatus(candidate.id, 'error', message);
      }

      failureLog.push({ keyMask, status, message });
      console.warn(
        `[Gemini Rotation] Key ${keyMask} failed (${status}: ${message}). Rotating to another key...`
      );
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
 * Batch embed texts in parallel across active API keys with client-side cache and rotation.
 */
export async function embedTextsWithCacheClient(
  texts: string[]
): Promise<Array<number[] | null>> {
  const results: Array<number[] | null> = new Array(texts.length).fill(null);
  const missingIndices: number[] = [];
  const missingHashes: string[] = [];
  const missingTexts: string[] = [];

  texts.forEach((text, idx) => {
    const hash = simpleHash(text);
    const cached = embeddingCache.get(hash);
    if (cached) {
      results[idx] = cached;
    } else {
      missingIndices.push(idx);
      missingHashes.push(hash);
      missingTexts.push(text);
    }
  });

  if (missingTexts.length === 0) {
    return results;
  }

  const BATCH_SIZE = 45;
  const batches: Array<{ start: number; texts: string[] }> = [];
  for (let start = 0; start < missingTexts.length; start += BATCH_SIZE) {
    batches.push({ start, texts: missingTexts.slice(start, start + BATCH_SIZE) });
  }

  const activePool = getStoredApiKeys().filter((k) => k.status !== 'invalid');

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
            const origIdx = missingIndices[batch.start + j];
            const hash = missingHashes[batch.start + j];
            results[origIdx] = values;
            if (embeddingCache.size >= MAX_EMBEDDING_CACHE) {
              const oldestKey = embeddingCache.keys().next().value;
              if (oldestKey) embeddingCache.delete(oldestKey);
            }
            embeddingCache.set(hash, values);
          }
        }
      } catch {
        // If embedding fails across keys, lexical RRF is used as fallback.
      }
    })
  );

  return results;
}

function resolveEffectiveThinkingLevel(
  customInstructions: CustomInstructionsConfig,
  question: string
): Exclude<ThinkingLevelOption, 'auto'> {
  const configured = getSelectedThinkingLevel();
  if (configured !== 'auto') {
    return configured;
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

  const modelToUse = overrideModel || getSelectedModel();
  const draftingMode = isStyleDraftingMode(customInstructions, question);
  const thinkingLevel = resolveEffectiveThinkingLevel(customInstructions, question);
  const ragCharBudget = draftingMode ? 24_000 : LONG_CONTEXT_CHAR_BUDGET;

  // 2-Stage Adaptive Hybrid RAG:
  // Under LONG_CONTEXT_CHAR_BUDGET: lossless full context
  // Over LONG_CONTEXT_CHAR_BUDGET: Stage-1 BM25 pre-filter -> Stage-2 parallel gemini-embedding-2 -> RRF + expansion
  let queryEmbedding: number[] | null = null;
  const passageEmbeddings = new Map<string, number[]>();

  if (getTotalSelectedChars(selectedSources) > LONG_CONTEXT_CHAR_BUDGET) {
    try {
      const { candidates, distilledQuery } = preFilterLexicalCandidates({
        query: question,
        sources: selectedSources,
        maxCandidates: 120,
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
  }

  const selection = selectGroundedPassages({
    query: question,
    sources: selectedSources,
    queryEmbedding,
    passageEmbeddings,
    charBudget: ragCharBudget,
  });

  const sourceContextBlock = buildSourceContextBlock(selection.filteredSources);
  const historyText =
    history.length > 0
      ? history
          .slice(-8)
          .map((turn) => `${turn.role === 'user' ? 'USER' : 'ASSISTANT'}: ${turn.content}`)
          .join('\n\n')
      : 'None (start of conversation).';

  const generateWithThinkingFallback = async (
    basePayload: Record<string, unknown>,
    baseGenConfig: Record<string, unknown>
  ) => {
    const thinkingCfg = buildThinkingConfigForModel(modelToUse, thinkingLevel);
    const payload = {
      ...basePayload,
      generationConfig: {
        ...baseGenConfig,
        ...(thinkingCfg ? { thinkingConfig: thinkingCfg } : {}),
      },
    };

    try {
      return await executeWithKeyRotation((key) =>
        callGeminiGenerate(key, modelToUse, payload)
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (thinkingLevel === 'minimal' && /minimal is not supported/i.test(msg)) {
        const fallbackThinking = buildThinkingConfigForModel(modelToUse, 'low');
        const retryPayload = {
          ...basePayload,
          generationConfig: {
            ...baseGenConfig,
            ...(fallbackThinking ? { thinkingConfig: fallbackThinking } : {}),
          },
        };
        return await executeWithKeyRotation((key) =>
          callGeminiGenerate(key, modelToUse, retryPayload)
        );
      }
      throw err;
    }
  };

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
      '2. Do NOT add artificial markdown headings (#, ##), extra bullet wrappers, or [1]/[2] citation brackets inside a drafted report unless present in the uploaded sample reports or explicitly requested.',
      '3. If the user explicitly asks for an additional section (e.g., "Attending Feedback & Teaching Points"), include it cleanly after the main output.',
      `4. ${lengthInstruction}`,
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

    const responseJson = await generateWithThinkingFallback(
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
      modelUsed: modelToUse,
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

  const responseJson = await generateWithThinkingFallback(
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
    modelUsed: modelToUse,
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
