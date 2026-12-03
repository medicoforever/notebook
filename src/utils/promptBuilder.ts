import type { CustomInstructionsConfig, Source } from '../types/notebook';
import { extractRetrievalQuery } from './hybridRag';

export const MAX_CUSTOM_INSTRUCTIONS_LENGTH = 10000;

export type InlineSegment =
  | { type: 'text'; value: string }
  | { type: 'citation'; index: number };

/**
 * Validates notebook custom instructions before saving or sending to Gemini.
 */
export function validateCustomInstructions(
  config: CustomInstructionsConfig
): string | null {
  if (config.customText.length > MAX_CUSTOM_INSTRUCTIONS_LENGTH) {
    return `Custom instructions cannot exceed ${MAX_CUSTOM_INSTRUCTIONS_LENGTH.toLocaleString()} characters.`;
  }
  if (config.goalPreset === 'custom' && config.customText.trim().length === 0) {
    return 'Enter custom instructions when using the Custom goal, or choose Default or Learning Guide.';
  }
  return null;
}

/**
 * Serializes ONLY the currently selected sources into a clean, deterministically
 * indexed grounding context block, including any per-source custom instructions.
 */
export function buildSourceContextBlock(sources: Source[]): string {
  const activeSources = sources.filter((s) => s.selected);
  if (activeSources.length === 0) {
    return '';
  }

  return activeSources
    .map((source) => {
      const header = `=== SOURCE_ID: ${source.id} | TITLE: ${source.title} | TYPE: ${source.type.toUpperCase()} ===`;
      const sourceInstr = source.customInstructions.trim()
        ? `PER-SOURCE INSTRUCTIONS (MUST FOLLOW WHEN USING THIS SOURCE):\n${source.customInstructions.trim()}\n`
        : '';
      const passagesBlock = source.passages
        .map((p) => `[${p.id}] ${p.text}`)
        .join('\n\n');

      return `${header}\n${sourceInstr}PASSAGES:\n${passagesBlock}`;
    })
    .join('\n\n----------------------------------------\n\n');
}

/**
 * Builds the exact NotebookLM-faithful strict closed-book grounding system instruction.
 */
export function buildGroundedSystemInstruction(
  config: CustomInstructionsConfig,
  selectedSources: Source[]
): string {
  const lines: string[] = [
    'You are a strict source-grounded research notebook assistant modeled accurately on Gemini Notebooks (NotebookLM).',
    '',
    'CORE GROUNDING RULES (NON-NEGOTIABLE):',
    '1. Answer EXCLUSIVELY using the provided SELECTED SOURCES below. Never rely on outside knowledge, assumptions, or unverified facts.',
    '2. Provide the exact, precise answer to the user’s specific question directly from the sources. Preserve exact numbers, dates, terminology, formulas, and definitions verbatim where relevant.',
    '3. If the selected sources do not contain enough information to answer the question (or a part of it), explicitly state what is missing and set "insufficientContext" to true. Never fabricate or extrapolate.',
    '4. Every factual claim in your answer MUST carry inline numeric citation markers like [1], [2], etc. Place citation markers immediately after the supported sentence or clause.',
    '5. Every citation number used in "answer" MUST have a matching entry in the "citations" array with the exact "sourceId", exact "passageId" (e.g. "P1"), and a verbatim "exactQuote" copied directly from that passage.',
    '6. Keep citation numbering sequential starting at 1 (1, 2, 3...). Reuse a citation number if referring to the exact same source passage and quote.',
  ];

  const sourcesWithInstructions = selectedSources.filter(
    (s) => s.selected && s.customInstructions.trim().length > 0
  );
  if (sourcesWithInstructions.length > 0) {
    lines.push(
      '7. Respect every PER-SOURCE INSTRUCTIONS block attached to individual sources whenever you draw information from those sources.'
    );
  }

  lines.push('', 'CONVERSATIONAL GOAL & CUSTOM INSTRUCTIONS:');
  if (config.goalPreset === 'learning-guide') {
    lines.push(
      'Adopt the Learning Guide style: break down complex concepts from the sources step by step, clarify key definitions using exact source evidence, and structure explanations cleanly for deep comprehension.'
    );
  } else if (config.goalPreset === 'custom' && config.customText.trim()) {
    lines.push(
      'Strictly follow these user-defined custom instructions (while never violating source grounding):'
    );
    lines.push(config.customText.trim());
  } else {
    lines.push(
      'Best for general-purpose research and brainstorming: deliver clear, direct, structured, exact answers grounded in the selected sources.'
    );
  }

  lines.push('', 'RESPONSE LENGTH:');
  if (config.responseLength === 'shorter') {
    lines.push(
      'Keep the response concise and tight. Focus strictly on the exact answer with minimal extra prose.'
    );
  } else if (config.responseLength === 'longer') {
    lines.push(
      'Provide a thorough, comprehensive response covering all relevant nuances, edge cases, and supporting details present in the selected sources.'
    );
  } else {
    lines.push(
      'Use a balanced, well-structured length proportional to the complexity of the question.'
    );
  }

  return lines.join('\n');
}

/**
 * Splits prose containing inline citations like [1], [2], or [1, 2] into structured
 * text and citation segments for safe React rendering without HTML injection.
 */
export function parseInlineCitations(text: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  const regex = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }

    const numbers = match[1]
      .split(',')
      .map((part) => Number.parseInt(part.trim(), 10))
      .filter((num) => Number.isFinite(num) && num > 0);

    for (const num of numbers) {
      segments.push({ type: 'citation', index: num });
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}

export interface GeminiContentTurn {
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}

/**
 * Converts chat history and the grounded current user prompt into Gemini's native
 * alternating `contents` turn array, merging consecutive same-role entries safely.
 */
export function buildMultiTurnConversationContents(params: {
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  currentUserPrompt: string;
  maxTurns?: number;
}): GeminiContentTurn[] {
  const maxTurns = params.maxTurns ?? 8;
  const recent = params.history
    .slice(-maxTurns)
    .filter((t) => typeof t.content === 'string' && t.content.trim().length > 0);

  const turns: GeminiContentTurn[] = [];
  for (const item of recent) {
    const mappedRole: 'user' | 'model' = item.role === 'assistant' ? 'model' : 'user';
    const text = item.content.trim();
    const prev = turns[turns.length - 1];
    if (prev && prev.role === mappedRole) {
      prev.parts[0].text = `${prev.parts[0].text}\n\n${text}`;
    } else {
      turns.push({ role: mappedRole, parts: [{ text }] });
    }
  }

  // Gemini generateContent requires conversation history to start with a 'user' turn.
  while (turns.length > 0 && turns[0].role !== 'user') {
    turns.shift();
  }

  const finalPrompt = params.currentUserPrompt.trim();
  const last = turns[turns.length - 1];
  if (last && last.role === 'user') {
    last.parts[0].text = `${last.parts[0].text}\n\n${finalPrompt}`;
  } else {
    turns.push({ role: 'user', parts: [{ text: finalPrompt }] });
  }

  return turns;
}

/**
 * Anchors Turn-2+ follow-up retrieval queries with the Turn-1 clinical findings/exam context
 * so File Search and Hybrid RAG retain the active case even on short follow-up questions.
 */
export function buildContextualArchiveRetrievalQuery(params: {
  currentQuestion: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}): string {
  const current = params.currentQuestion.trim();
  const priorUsers = params.history.filter(
    (m) => m.role === 'user' && typeof m.content === 'string' && m.content.trim().length > 0
  );
  if (priorUsers.length === 0) {
    return current;
  }

  const firstCaseRaw = priorUsers[0].content;
  const firstCaseClinical = extractRetrievalQuery(firstCaseRaw).slice(0, 900).trim();
  const currentDistilled = extractRetrievalQuery(current).trim();

  if (!firstCaseClinical) {
    return current;
  }
  // Avoid duplicating if the follow-up already embeds the Turn-1 findings
  const prefixProbe = firstCaseClinical.slice(0, 40).toLowerCase();
  if (prefixProbe && currentDistilled.toLowerCase().includes(prefixProbe)) {
    return current;
  }

  return [
    `Active case findings: ${firstCaseClinical}`,
    `Follow-up focus: ${currentDistilled || current}`,
  ].join('\n');
}

/**
 * Generates concise, contextual Turn-2+ clinical follow-up chip prompts for drafted reports
 * without incurring an extra LLM call.
 */
export function buildDraftingFollowUpQuestions(
  answerText: string,
  notebookTitle?: string
): string[] {
  const lower = answerText.toLowerCase();
  const scope = notebookTitle ? ` for this ${notebookTitle} case` : '';
  const chips: string[] = [];

  if (lower.includes('attending feedback') || lower.includes('pertinent negative')) {
    chips.push(`Which pertinent negatives${scope} should I explicitly verify on the images?`);
  } else {
    chips.push(`List key pertinent negatives and secondary signs${scope} to verify.`);
  }

  if (lower.includes('impression')) {
    chips.push('Condense the IMPRESSION into crisp, high-yield consultant bullet points.');
  } else {
    chips.push(`Draft a concise IMPRESSION and differential diagnosis${scope}.`);
  }

  chips.push('What key measurements or grading criteria from the archive apply here?');
  return chips.slice(0, 3);
}
