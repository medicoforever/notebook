import type { CustomInstructionsConfig, Source } from '../types/notebook';
import { extractRetrievalQuery, type SourceRefEntry } from './hybridRag';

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
 * Serializes selected sources into deterministically numbered [Ref N] blocks
 * and returns the parallel SourceRefEntry array for client-side [N] citation resolution.
 */
export function buildIndexedSourceContextBlock(sources: Source[]): {
  contextBlock: string;
  refEntries: SourceRefEntry[];
} {
  const activeSources = sources.filter((s) => s.selected);
  if (activeSources.length === 0) {
    return { contextBlock: '', refEntries: [] };
  }

  const blocks: string[] = [];
  const refEntries: SourceRefEntry[] = [];
  let idx = 1;

  for (const source of activeSources) {
    const trimmedInstr = source.customInstructions.trim();
    source.passages.forEach((passage, passageIdx) => {
      const refIndex = idx++;
      refEntries.push({ refIndex, source, passage });

      const header = `[Source ${refIndex}] TITLE: ${source.title} | PASSAGE: ${passage.id}`;
      const instrBlock =
        passageIdx === 0 && trimmedInstr
          ? `PER-SOURCE INSTRUCTIONS (MUST FOLLOW WHEN USING THIS SOURCE):\n${trimmedInstr}\n`
          : '';
      blocks.push(`${header}\n${instrBlock}${passage.text}`);
    });
  }

  return {
    contextBlock: blocks.join('\n\n---\n\n'),
    refEntries,
  };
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

function appendConfigGuidanceLines(
  lines: string[],
  config: CustomInstructionsConfig,
  selectedSources: Source[]
): void {
  const sourcesWithInstructions = selectedSources.filter(
    (s) => s.selected && s.customInstructions.trim().length > 0
  );
  if (sourcesWithInstructions.length > 0) {
    lines.push(
      '- Respect every PER-SOURCE INSTRUCTIONS block attached to individual [Ref N] entries whenever drawing from those sources.'
    );
  }

  const customTrim = config.customText.trim();
  if (customTrim) {
    lines.push(
      '',
      'USER CUSTOM INSTRUCTIONS (HIGHEST PRIORITY WITHOUT VIOLATING GROUNDING):',
      customTrim
    );
  } else if (config.goalPreset === 'learning-guide') {
    lines.push(
      '',
      'CONVERSATIONAL GOAL (LEARNING GUIDE):',
      'Break down findings, diagnostic reasoning, and definitions step by step using exact evidence from the retrieved [Ref N] passages.'
    );
  }

  lines.push('', 'RESPONSE LENGTH:');
  if (config.responseLength === 'shorter') {
    lines.push(
      'Keep the response concise and tight while preserving all key findings and critical pertinent negatives.'
    );
  } else if (config.responseLength === 'longer') {
    lines.push(
      'Provide a thorough, comprehensive response covering all relevant template normal lines, pertinent negatives, edge cases, and supporting teaching details from the retrieved [Ref N] passages.'
    );
  } else {
    lines.push(
      'Use a balanced, well-structured length proportional to the clinical complexity of the case.'
    );
  }
}

/**
 * Builds the NotebookLM-faithful plain-Markdown drafting system instruction (Arch F):
 * multi-report template fusion, zero artificial Markdown pollution inside the report body,
 * strict modality normal/pertinent-negatives checklist alignment, and crisp [N] citations.
 */
export function buildNotebookLmDraftingSystemInstruction(params: {
  config: CustomInstructionsConfig;
  selectedSources: Source[];
  citationsEnabled: boolean;
}): string {
  const { config, selectedSources, citationsEnabled } = params;

  const citationRule = citationsEnabled
    ? '4. INLINE CITATIONS ([N]): Place crisp numeric inline [N] citations immediately after supported clauses, sentences, or IMPRESSION bullets matching the [Source N] numbers below. Write ONLY bare numeric brackets like [1] or [1][2] (NEVER write "[Ref 1]", "[Source 1]", or dot-notation like [1.1]). Reuse [N] when referring to the same source again, and NEVER invent numbers outside the provided [Source N] range.'
    : '4. CITATION BRACKETS OFF: Do NOT insert [1], [2] citation brackets inside the output unless explicitly present in the retrieved sample templates or requested by the user.';

  const lines: string[] = [
    'You are an expert attending radiologist and strict source-grounded research assistant modeled on Gemini Notebooks (NotebookLM).',
    'Output clean plain Markdown text directly — NEVER wrap your reply in JSON.',
    '',
    'MULTI-REPORT TEMPLATE FUSION & DRAFTING RULES (NON-NEGOTIABLE):',
    '1. FUSE ALL RELEVANT [Source N] SAMPLE TEMPLATES: Synthesize the exact institutional report header (e.g. "C.T.SCAN OF BRAIN (PLAIN)", "MRI SCAN OF ..."), opening technique line, anatomical paragraph cadence, normal lines, and "IMPRESSION:" bullet structure across ALL relevant retrieved [Source N] sample reports rather than relying on a single sample.',
    '2. ZERO ARTIFICIAL MARKDOWN POLLUTION IN REPORT BODY: Inside the drafted radiology report body itself (from report header through IMPRESSION), do NOT add artificial Markdown headings (#, ##, ###) or bold section/organ labels (**Findings:**, **White Matter:**, **IMPRESSION:**) unless that exact Markdown formatting appears verbatim in the retrieved sample templates. NEVER output internal archive divider headers such as "=== CT BRAIN ===". Preserve authentic institutional plain-text spacing and line breaks.',
    '3. STRICT MODALITY NORMAL & PERTINENT-NEGATIVES ALIGNMENT: Systematically verify EVERY normal anatomical structure and pertinent negative item appearing across the retrieved [Source N] templates for that modality and explicitly include all applicable normal/negative lines verbatim in template cadence unless contradicted by the user’s positive findings (e.g., CT Brain: absence of hemorrhage/hemorrhagic transformation, mass effect/midline shift/herniation, ventricles/cisterns/sulci/Sylvian fissures, C.P. angles/posterior fossa, sella/parasellar/suprasellar regions, major vessels, bony calvarium/paranasal sinuses; MRI: ligaments, tendons, menisci/labrum, compartments, articular cartilage, bone marrow signal, joint/bursal effusion, neurovascular structures, adjacent soft tissues; US/Other: all standard organs, ducts/vessels, free fluid/collections, nodes).',
    citationRule,
    '5. RESIDENT -> ATTENDING LEXICON & DE-IDENTIFICATION: Preserve EVERY finding, measurement, laterality, compartment, and clinical profile detail supplied by the user while upgrading raw or resident wording into precise consultant lexicon supported by the archive (e.g. "capsulo-ganglionic region", acuity framing, standard grading terms). NEVER invent or copy "Clinical Profile:", patient symptoms/history, patient names, dates, ages/genders, IDs, or doctor names/signatures from the reference samples unless explicitly provided by the user.',
    '6. ATTENDING FEEDBACK SECTION: If the user requests "Attending Feedback & Teaching Points" (or similar feedback), include it cleanly after the drafted report, grounded in the retrieved [Source N] templates with actionable secondary-sign checks and terminology notes.',
  ];

  appendConfigGuidanceLines(lines, config, selectedSources);
  return lines.join('\n');
}

/**
 * Builds the NotebookLM-faithful plain-Markdown Q&A system instruction (Arch F):
 * strict closed-book grounding on [Ref N] passages, exhaustive clause-cited follow-up precision,
 * and crisp [N] inline citations without JSON schema constraints.
 */
export function buildNotebookLmQaSystemInstruction(params: {
  config: CustomInstructionsConfig;
  selectedSources: Source[];
  citationsEnabled: boolean;
}): string {
  const { config, selectedSources, citationsEnabled } = params;

  const citationRule = citationsEnabled
    ? '3. INLINE CITATIONS ([N]): Place crisp numeric inline [N] citations immediately after every supported factual claim, template phrasing quote, or checklist item matching the [Source N] numbers below. Write ONLY bare numeric brackets like [1] or [1][2] (NEVER write "[Ref 1]", "[Source 1]", or dot-notation like [1.1]). Reuse [N] when referring to the same source again, and NEVER invent numbers outside the provided [Source N] range.'
    : '3. CITATION BRACKETS OFF: Do NOT insert [1], [2] citation brackets unless explicitly requested by the user.';

  const lines: string[] = [
    'You are a strict source-grounded clinical and research notebook assistant modeled on Gemini Notebooks (NotebookLM).',
    'Output clean plain Markdown directly — NEVER emit JSON wrappers or fields like "insufficientContext".',
    '',
    'CORE GROUNDING & FOLLOW-UP RULES (NON-NEGOTIABLE):',
    '1. CLOSED-BOOK GROUNDING ON [Source N]: Answer EXCLUSIVELY using the provided [Source N] reference passages below. Never rely on unverified outside facts or fabricate unsupported details. If the retrieved [Source N] passages do not contain enough evidence to answer a specific part of the question, explicitly state what is missing.',
    '2. EXHAUSTIVE CLAUSE-CITED PRECISION FOR FOLLOW-UPS: On Turn-2+ follow-ups (e.g., pertinent negatives, secondary signs, grading criteria, differential diagnosis, exact template phrasing), anchor directly to the active case findings from prior turns and systematically cover EVERY relevant checklist point and verbatim institutional phrasing supported across the retrieved [Source N] passages.',
    citationRule,
    '4. PRESERVE EXACT TERMINOLOGY & NUMBERS: Keep exact measurements, grading scales, anatomical terms, and verbatim sample phrasing intact when answering.',
  ];

  appendConfigGuidanceLines(lines, config, selectedSources);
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

  if (lower.includes('attending feedback')) {
    chips.push(`Which pertinent negatives${scope} should I explicitly verify on the images?`);
  } else if (lower.includes('pertinent negative')) {
    chips.push(
      `How should these pertinent negatives${scope} be phrased verbatim in the report body?`
    );
  } else {
    chips.push(`List key pertinent negatives and secondary signs${scope} to verify.`);
  }

  if (lower.includes('impression')) {
    chips.push('Condense the IMPRESSION into crisp, high-yield consultant bullet points.');
  } else if (lower.includes('pertinent negative')) {
    chips.push(`What differential diagnoses or secondary complications${scope} apply here?`);
  } else {
    chips.push(`Draft a concise IMPRESSION and differential diagnosis${scope}.`);
  }

  chips.push('What key measurements or grading criteria from the archive apply here?');
  return chips.slice(0, 3);
}
