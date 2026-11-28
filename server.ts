import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { extractText } from 'unpdf';
import {
  buildGroundedSystemInstruction,
  buildSourceContextBlock,
  validateCustomInstructions,
} from './src/utils/promptBuilder';
import {
  getTotalSelectedChars,
  LONG_CONTEXT_CHAR_BUDGET,
  selectGroundedPassages,
  verifyAndAlignCitations,
} from './src/utils/hybridRag';
import { validatePublicHttpUrl } from './src/utils/urlValidation';
import type {
  CustomInstructionsConfig,
  Source,
} from './src/types/notebook';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';
const EMBEDDING_MODEL = 'gemini-embedding-2';
const MAX_EMBEDDING_CACHE = 5000;
const embeddingCache = new Map<string, number[]>();

function hashPassageText(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

async function embedTextsWithCache(
  ai: GoogleGenAI,
  texts: string[]
): Promise<Array<number[] | null>> {
  const results: Array<number[] | null> = new Array(texts.length).fill(null);
  const missingIndices: number[] = [];
  const missingHashes: string[] = [];
  const missingTexts: string[] = [];

  texts.forEach((text, idx) => {
    const hash = hashPassageText(text);
    const cached = embeddingCache.get(hash);
    if (cached) {
      results[idx] = cached;
    } else {
      missingIndices.push(idx);
      missingHashes.push(hash);
      missingTexts.push(text);
    }
  });

  const BATCH_SIZE = 50;
  for (let start = 0; start < missingTexts.length; start += BATCH_SIZE) {
    const batchTexts = missingTexts.slice(start, start + BATCH_SIZE);
    const embedRes = await withRetry(() =>
      ai.models.embedContent({
        model: EMBEDDING_MODEL,
        contents: batchTexts,
      })
    );
    const vectors = embedRes.embeddings ?? [];
    for (let j = 0; j < batchTexts.length; j++) {
      const values = vectors[j]?.values;
      if (Array.isArray(values) && values.length > 0) {
        const origIdx = missingIndices[start + j];
        const hash = missingHashes[start + j];
        results[origIdx] = values;
        if (embeddingCache.size >= MAX_EMBEDDING_CACHE) {
          const oldestKey = embeddingCache.keys().next().value;
          if (oldestKey) embeddingCache.delete(oldestKey);
        }
        embeddingCache.set(hash, values);
      }
    }
  }

  return results;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    const err = new Error(
      'GEMINI_API_KEY is not configured. Add your Gemini API key in Settings > Secrets to query your sources.'
    ) as Error & { status?: number };
    err.status = 400;
    throw err;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractReadableErrorMessage(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string };
        message?: string;
      };
      const inner = parsed.error?.message ?? parsed.message;
      if (typeof inner === 'string' && inner.trim()) {
        return inner.trim();
      }
    } catch {
      // Fall through to raw string.
    }
  }
  return trimmed;
}

function formatGeminiError(error: unknown): { status: number; message: string } {
  const rawMessage =
    error instanceof Error ? error.message : 'Unexpected server error occurred.';
  const cleanMessage = extractReadableErrorMessage(rawMessage);
  const statusProp =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;

  if (
    rawMessage.includes('API_KEY_INVALID') ||
    rawMessage.includes('PERMISSION_DENIED') ||
    statusProp === 403
  ) {
    return {
      status: 403,
      message:
        'Gemini API authentication failed. Please verify your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || statusProp === 429) {
    return {
      status: 429,
      message:
        'Gemini API rate limit or quota reached. Please wait a moment or check your billing-enabled key in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('NOT_FOUND') || statusProp === 404) {
    return {
      status: 404,
      message:
        'The requested Gemini model was not found. Please check your model access in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('503') || rawMessage.includes('UNAVAILABLE') || statusProp === 503) {
    return {
      status: 503,
      message:
        cleanMessage ||
        'Gemini is temporarily experiencing high demand. Please retry in a moment.',
    };
  }
  return {
    status: statusProp && statusProp >= 400 && statusProp < 600 ? statusProp : 500,
    message: cleanMessage,
  };
}

function isUnavailableError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : '';
  const statusProp =
    typeof error === 'object' && error !== null && 'status' in error
      ? Number((error as { status?: unknown }).status)
      : undefined;
  return statusProp === 503 || msg.includes('503') || msg.includes('UNAVAILABLE');
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : '';
      const isTransient =
        isUnavailableError(error) ||
        msg.includes('ECONNRESET') ||
        msg.includes('ETIMEDOUT') ||
        msg.includes('fetch failed');
      if (!isTransient || attempt === maxAttempts) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 450 * Math.pow(2, attempt - 1)));
    }
  }
  throw lastError;
}

async function generateWithFallback(
  ai: GoogleGenAI,
  params: {
    contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents'];
    config?: Parameters<GoogleGenAI['models']['generateContent']>[0]['config'];
    primaryThinkingLevel?: ThinkingLevel;
  }
) {
  const primaryConfig = params.primaryThinkingLevel
    ? {
        ...params.config,
        thinkingConfig: { thinkingLevel: params.primaryThinkingLevel },
      }
    : params.config;

  try {
    return await withRetry(() =>
      ai.models.generateContent({
        model: PRIMARY_MODEL,
        contents: params.contents,
        config: primaryConfig,
      })
    );
  } catch (error) {
    if (!isUnavailableError(error)) {
      throw error;
    }
    return await withRetry(() =>
      ai.models.generateContent({
        model: FALLBACK_MODEL,
        contents: params.contents,
        config: params.config,
      })
    );
  }
}

function stripHtmlToReadableText(html: string): { title: string; content: string } {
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

interface ChatRequestBody {
  question?: string;
  sources?: Source[];
  customInstructions?: CustomInstructionsConfig;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
}

interface GeminiGroundedAnswer {
  answer: string;
  insufficientContext: boolean;
  citations: Array<{
    index: number;
    sourceId: string;
    passageId: string;
    exactQuote: string;
    explanation?: string;
  }>;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/notebook/chat', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as ChatRequestBody;
      const question = typeof body.question === 'string' ? body.question.trim() : '';
      const sources = Array.isArray(body.sources) ? body.sources : [];
      const selectedSources = sources.filter((s) => s && s.selected);
      const customInstructions: CustomInstructionsConfig = body.customInstructions ?? {
        goalPreset: 'default',
        customText: '',
        responseLength: 'default',
      };
      const history = Array.isArray(body.history) ? body.history.slice(-8) : [];

      if (!question) {
        res.status(400).json({ error: 'Please enter a question to ask your sources.' });
        return;
      }

      if (selectedSources.length === 0) {
        res.status(400).json({
          error: 'Select at least one source in the Sources panel before asking a question.',
        });
        return;
      }

      const validationErr = validateCustomInstructions(customInstructions);
      if (validationErr) {
        res.status(400).json({ error: validationErr });
        return;
      }

      const ai = getGeminiClient();

      // Adaptive NotebookLM-style grounding:
      // - Under 60k chars: lossless full long-context grounding
      // - Over 60k chars: hybrid semantic (gemini-embedding-2) + lexical RRF retrieval with neighbor expansion
      let queryEmbedding: number[] | null = null;
      const passageEmbeddings = new Map<string, number[]>();

      if (getTotalSelectedChars(selectedSources) > LONG_CONTEXT_CHAR_BUDGET) {
        try {
          const passageKeys: string[] = [];
          const passageTexts: string[] = [];
          for (const src of selectedSources) {
            for (const p of src.passages) {
              passageKeys.push(`${src.id}::${p.id}`);
              passageTexts.push(`${src.title}\n${p.text}`);
            }
          }
          const allVectors = await embedTextsWithCache(ai, [question, ...passageTexts]);
          queryEmbedding = allVectors[0];
          for (let i = 0; i < passageKeys.length; i++) {
            const vec = allVectors[i + 1];
            if (vec) passageEmbeddings.set(passageKeys[i], vec);
          }
        } catch {
          // If embedding service is transiently unavailable, lexical RRF still retrieves exact passages.
        }
      }

      const selection = selectGroundedPassages({
        query: question,
        sources: selectedSources,
        queryEmbedding,
        passageEmbeddings,
        charBudget: LONG_CONTEXT_CHAR_BUDGET,
      });

      const systemInstruction = buildGroundedSystemInstruction(
        customInstructions,
        selection.filteredSources
      );
      const sourceContextBlock = buildSourceContextBlock(selection.filteredSources);

      const historyText =
        history.length > 0
          ? history
              .map((turn) =>
                `${turn.role === 'user' ? 'USER' : 'ASSISTANT'}: ${turn.content}`
              )
              .join('\n\n')
          : 'None (start of conversation).';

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

      const response = await generateWithFallback(ai, {
        contents: userPrompt,
        primaryThinkingLevel: ThinkingLevel.MEDIUM,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: {
                type: Type.STRING,
                description:
                  'Exact grounded markdown answer containing inline citation markers like [1], [2].',
              },
              insufficientContext: {
                type: Type.BOOLEAN,
                description:
                  'True if the selected sources do not contain enough information to answer the question.',
              },
              citations: {
                type: Type.ARRAY,
                description:
                  'List of verbatim citations corresponding to each [N] marker in the answer.',
                items: {
                  type: Type.OBJECT,
                  properties: {
                    index: {
                      type: Type.INTEGER,
                      description: '1-based citation number matching [index] in answer.',
                    },
                    sourceId: {
                      type: Type.STRING,
                      description: 'Exact SOURCE_ID from the selected sources.',
                    },
                    passageId: {
                      type: Type.STRING,
                      description: 'Exact passage identifier like P1, P2, etc.',
                    },
                    exactQuote: {
                      type: Type.STRING,
                      description:
                        'Verbatim substring copied directly from that passage supporting the claim.',
                    },
                    explanation: {
                      type: Type.STRING,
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
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        res.status(502).json({
          error: 'Gemini returned an empty response. Please try asking again.',
        });
        return;
      }

      let parsed: GeminiGroundedAnswer;
      try {
        parsed = JSON.parse(rawText) as GeminiGroundedAnswer;
      } catch {
        res.status(502).json({
          error: 'Could not parse structured grounded answer from Gemini. Please try again.',
        });
        return;
      }

      const verifiedCitations = Array.isArray(parsed.citations)
        ? verifyAndAlignCitations(parsed.citations, selectedSources)
        : [];

      res.json({
        answer: (parsed.answer ?? '').trim(),
        insufficientContext: Boolean(parsed.insufficientContext),
        citations: verifiedCitations,
        usedSourceCount: selectedSources.length,
        retrievalMode: selection.mode,
        passagesUsed: selection.passagesUsed,
        totalPassages: selection.totalPassages,
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sources/guide', async (req: Request, res: Response) => {
    try {
      const source = req.body?.source as Source | undefined;
      if (!source || typeof source.content !== 'string' || !source.content.trim()) {
        res.status(400).json({ error: 'Source content is required to build a Source Guide.' });
        return;
      }

      const ai = getGeminiClient();
      const excerpt = source.content.slice(0, 45000);
      const response = await generateWithFallback(ai, {
        contents: [
          `SOURCE TITLE: ${source.title}`,
          '',
          'SOURCE CONTENT:',
          excerpt,
          '',
          'Create a concise NotebookLM Source Guide strictly from this source: a 2-sentence factual summary and 3 to 5 concise key topic labels (2-4 words each).',
        ].join('\n'),
        primaryThinkingLevel: ThinkingLevel.LOW,
        config: {
          systemInstruction:
            'Summarize strictly from the provided source text with zero outside knowledge.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              keyTopics: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['summary', 'keyTopics'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        summary?: string;
        keyTopics?: string[];
      };

      res.json({
        summary: parsed.summary?.trim() ?? '',
        keyTopics: Array.isArray(parsed.keyTopics)
          ? parsed.keyTopics.slice(0, 5).map((t) => t.trim()).filter(Boolean)
          : [],
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/notebook/summarize', async (req: Request, res: Response) => {
    try {
      const sources = Array.isArray(req.body?.sources) ? (req.body.sources as Source[]) : [];
      const selectedSources = sources.filter((s) => s && s.selected);

      if (selectedSources.length === 0) {
        res.json({ summary: '', suggestedQuestions: [] });
        return;
      }

      const ai = getGeminiClient();
      const contextBlock = buildSourceContextBlock(selectedSources).slice(0, 60000);

      const response = await generateWithFallback(ai, {
        contents: [
          'Based strictly on the following sources, write:',
          '1) A concise, factual 2-3 sentence notebook overview summarizing what these sources cover.',
          '2) Exactly 3 specific, directly answerable questions a researcher would ask about these sources.',
          '',
          contextBlock,
        ].join('\n'),
        primaryThinkingLevel: ThinkingLevel.LOW,
        config: {
          systemInstruction:
            'Summarize strictly from the provided sources with zero outside assumptions.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              suggestedQuestions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['summary', 'suggestedQuestions'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as {
        summary?: string;
        suggestedQuestions?: string[];
      };

      res.json({
        summary: parsed.summary?.trim() ?? '',
        suggestedQuestions: Array.isArray(parsed.suggestedQuestions)
          ? parsed.suggestedQuestions.slice(0, 3).map((q) => q.trim()).filter(Boolean)
          : [],
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sources/fetch-url', async (req: Request, res: Response) => {
    try {
      const rawUrl = typeof req.body?.url === 'string' ? req.body.url : '';
      const validated = validatePublicHttpUrl(rawUrl);
      if (!validated.ok) {
        res.status(400).json({ error: validated.error });
        return;
      }

      const targetUrl = validated.url.toString();
      let extractedTitle = '';
      let extractedContent = '';

      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        const fetchRes = await fetch(targetUrl, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'Mozilla/5.0 (compatible; SourceNotebook/1.0)',
            Accept: 'text/html,text/plain;q=0.9,*/*;q=0.8',
          },
        });
        clearTimeout(timeout);

        if (fetchRes.ok) {
          const contentType = fetchRes.headers.get('content-type') ?? '';
          const rawBody = (await fetchRes.text()).slice(0, 2_000_000);

          if (contentType.includes('text/plain') || contentType.includes('text/markdown')) {
            extractedTitle = validated.url.hostname + validated.url.pathname;
            extractedContent = rawBody.trim();
          } else {
            const parsed = stripHtmlToReadableText(rawBody);
            extractedTitle = parsed.title || validated.url.hostname;
            extractedContent = parsed.content;
          }
        }
      } catch {
        // Fall through to Gemini URL context fallback if available.
      }

      if (extractedContent.length < 80) {
        try {
          const ai = getGeminiClient();
          const fallbackRes = await generateWithFallback(ai, {
            contents: `Extract the main readable article text and title verbatim from ${targetUrl}. Return plain text starting with "TITLE: <page title>" on line 1, followed by a blank line and the extracted paragraphs. Do not invent content.`,
            config: {
              tools: [{ urlContext: {} }],
            },
          });
          const text = (fallbackRes.text ?? '').trim();
          if (text.length >= 60) {
            const titleLineMatch = text.match(/^TITLE:\s*(.+)\n+/i);
            if (titleLineMatch) {
              extractedTitle = titleLineMatch[1].trim();
              extractedContent = text.slice(titleLineMatch[0].length).trim();
            } else {
              extractedTitle = extractedTitle || validated.url.hostname;
              extractedContent = text;
            }
          }
        } catch {
          // If Gemini fallback also fails, report honest error below.
        }
      }

      if (!extractedContent || extractedContent.length < 30) {
        res.status(422).json({
          error:
            'Could not extract readable text from that URL. Try copying the page text and adding it via Copied text instead.',
        });
        return;
      }

      res.json({
        title: extractedTitle || validated.url.hostname,
        content: extractedContent.slice(0, 200_000),
        url: targetUrl,
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/sources/extract-pdf', async (req: Request, res: Response) => {
    try {
      const fileName =
        typeof req.body?.fileName === 'string' ? req.body.fileName.trim() : 'document.pdf';
      const base64Data =
        typeof req.body?.base64Data === 'string' ? req.body.base64Data.trim() : '';

      if (!base64Data) {
        res.status(400).json({ error: 'PDF file content is required.' });
        return;
      }

      const buffer = Buffer.from(base64Data, 'base64');
      if (buffer.byteLength > 15 * 1024 * 1024) {
        res.status(413).json({ error: 'PDF file exceeds the 15 MB limit.' });
        return;
      }

      let extractedText = '';
      try {
        const result = await extractText(new Uint8Array(buffer), { mergePages: false });
        extractedText = result.text
          .map((pageText, idx) => {
            const cleaned = pageText.trim();
            return cleaned ? `[Page ${idx + 1}]\n${cleaned}` : '';
          })
          .filter(Boolean)
          .join('\n\n');
      } catch {
        // Fallback to Gemini native PDF reading below.
      }

      if (extractedText.replace(/\s+/g, '').length < 40) {
        const ai = getGeminiClient();
        const ocrRes = await generateWithFallback(ai, {
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: 'application/pdf',
                  data: base64Data,
                },
              },
              {
                text: 'Extract all readable text from this PDF document verbatim, preserving paragraph breaks and section headings. Do not summarize or add commentary.',
              },
            ],
          },
        });
        extractedText = (ocrRes.text ?? '').trim();
      }

      if (!extractedText) {
        res.status(422).json({
          error: 'No readable text could be extracted from this PDF.',
        });
        return;
      }

      res.json({
        title: fileName.replace(/\.pdf$/i, ''),
        content: extractedText,
      });
    } catch (error) {
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SourceNotebook server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
