import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLexicalScore,
  cosineSimilarity,
  decomposeClinicalFindings,
  extractRetrievalQuery,
  LONG_CONTEXT_CHAR_BUDGET,
  resolveAdaptiveRetrievalParams,
  resolveMarkdownCitationsFromRefs,
  selectGroundedPassages,
  tokenizeForSearch,
  verifyAndAlignCitations,
  type SourceRefEntry,
} from './hybridRag';
import {
  DEFAULT_AGENTIC_RETRIEVAL,
  DEFAULT_RETRIEVAL_TUNING,
  RETRIEVAL_SPECTRUM_PRESETS,
} from '../services/geminiKeyManager';
import { findQuoteRange } from './sourceChunking';
import { selectArchiveStoresForQuery } from '../data/archiveStores';
import { buildCombinedArchivePlan, BUILTIN_NOTEBOOK_CATALOG } from '../data/notebookCatalog';
import type { Source } from '../types/notebook';

function makeSource(id: string, title: string, texts: string[]): Source {
  return {
    id,
    title,
    type: 'text',
    content: texts.join('\n\n'),
    passages: texts.map((text, idx) => ({ id: `P${idx + 1}`, index: idx + 1, text })),
    customInstructions: '',
    selected: true,
    wordCount: texts.join(' ').split(/\s+/).length,
    addedAt: '2026-11-28T00:00:00.000Z',
  };
}

test('cosineSimilarity computes exact geometric similarity', () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.ok(Math.abs(cosineSimilarity([1, 1], [1, 1]) - 1) < 1e-9);
});

test('selectGroundedPassages uses lossless long-context when under budget', () => {
  const src = makeSource('s1', 'Spec', ['Alpha policy.', 'Beta policy.']);
  const result = selectGroundedPassages({
    query: 'What is Beta?',
    sources: [src],
    charBudget: 5000,
  });

  assert.equal(result.mode, 'long-context');
  assert.equal(result.passagesUsed, 2);
  assert.equal(result.totalPassages, 2);
});

test('selectGroundedPassages activates hybrid RAG above budget and expands neighbors', () => {
  const filler = 'General background prose unrelated to encryption or timeout limits. '.repeat(6);
  const src = makeSource('s1', 'Big Manual', [
    `P1 ${filler}`,
    `P2 ${filler}`,
    `P3 Context right before the target clause.`,
    `P4 Emergency key revocation propagates across all edge POPs within 12 seconds.`,
    `P5 Context right after the target clause.`,
    `P6 ${filler}`,
    `P7 ${filler}`,
  ]);

  const embeddings = new Map<string, number[]>();
  src.passages.forEach((p) => {
    embeddings.set(`s1::${p.id}`, p.id === 'P4' ? [1, 0, 0] : [0, 1, 0]);
  });

  const result = selectGroundedPassages({
    query: 'How fast does emergency key revocation propagate?',
    sources: [src],
    queryEmbedding: [1, 0, 0],
    passageEmbeddings: embeddings,
    charBudget: 650,
  });

  assert.equal(result.mode, 'hybrid-rag');
  assert.ok(result.passagesUsed < result.totalPassages);
  const selectedIds = result.filteredSources[0].passages.map((p) => p.id);
  assert.ok(selectedIds.includes('P4'));
  assert.ok(selectedIds.includes('P3') || selectedIds.includes('P5'));
});

test('verifyAndAlignCitations realigns off-by-one passageId to the passage containing exactQuote', () => {
  const src = makeSource('s1', 'SLA', [
    'Header overview.',
    'The p99 latency guarantee is 260 milliseconds.',
  ]);

  const aligned = verifyAndAlignCitations(
    [
      {
        index: 1,
        sourceId: 's1',
        passageId: 'P1', // intentionally wrong passageId
        exactQuote: 'p99 latency guarantee is 260 milliseconds',
        score: 0.82,
        chunkId: 'chunk-42',
        answerSpan: { start: 10, end: 45 },
      },
    ],
    [src]
  );

  assert.equal(aligned.length, 1);
  assert.equal(aligned[0].passageId, 'P2');
  assert.equal(aligned[0].sourceTitle, 'SLA');
  assert.equal(aligned[0].score, 0.82);
  assert.equal(aligned[0].chunkId, 'chunk-42');
  assert.deepEqual(aligned[0].answerSpan, { start: 10, end: 45 });
});

test('decomposeClinicalFindings preserves Clinical profile clinical findings and strips boilerplate prefix', () => {
  const query = `Prompt wrapper {MRI SCAN OF RIGHT SHOULDER JOINT

Technique: PD fs in all planes, T1 sagittal and CT correlation

Clinical profile - Electric shock today morning, Increased signal changes in the PD sequence are noted involving the posterior and posterolateral aspect of the subscapularis muscle.

LHBT tendinosis is noted, and signal changes are also noted in the bicipital groove region.

A mildly displaced fracture is noted involving the inferior labrum.}`;

  const findings = decomposeClinicalFindings(query, 24);
  assert.equal(findings.length, 3);
  assert.ok(
    findings[0].startsWith('Electric shock today morning'),
    `Expected stripped clinical finding line, got: ${findings[0]}`
  );
  assert.ok(findings[0].includes('subscapularis muscle'));
});

test('resolveAdaptiveRetrievalParams scales up automatically for complex multi-finding MRI queries', () => {
  const simple = resolveAdaptiveRetrievalParams({
    query: '{MRI right ankle - plantar bursitis}',
    draftingMode: true,
    config: DEFAULT_RETRIEVAL_TUNING,
  });

  const complexLines = Array.from(
    { length: 11 },
    (_, i) => `Finding ${i + 1}: high-grade tear measuring ${i + 2}.4 mm at PD fs sequence.`
  ).join('\n\n');
  const complex = resolveAdaptiveRetrievalParams({
    query: `{${complexLines}}`,
    draftingMode: true,
    config: DEFAULT_RETRIEVAL_TUNING,
  });

  assert.equal(simple.maxCandidates, 75);
  assert.equal(simple.rrfBalance, 'semantic-heavy');
  assert.ok(complex.maxCandidates >= 110);
  assert.ok(complex.charBudget > simple.charBudget);
  assert.ok(complex.fileSearchTopK > simple.fileSearchTopK);
  assert.equal(complex.rrfBalance, 'keyword-heavy');
});

test('extractRetrievalQuery handles nested braces and unbraced semantic prompts uniformly', () => {
  const nested =
    '{I have the following raw findings of an MRI report {mri right ankle - plantar bursitis}. Draft a complete MRI report. Act as an expert attending radiologist.}';
  assert.equal(extractRetrievalQuery(nested), 'mri right ankle - plantar bursitis');

  const unbraced =
    'I have the following raw findings of an MRI report: mri right ankle - plantar bursitis. Draft a complete MRI report based on these findings. These are findings by my visual interpretation.';
  assert.equal(extractRetrievalQuery(unbraced), 'mri right ankle - plantar bursitis.');

  const semanticUnbraced =
    'Fluid swelling under the sole of the heel in right ankle scan, write consultant report';
  const extracted = extractRetrievalQuery(semanticUnbraced);
  assert.ok(extracted.includes('Fluid swelling under the sole of the heel in right ankle scan'));
  assert.ok(!extracted.toLowerCase().includes('consultant report'));
});

test('computeLexicalScore bridges clinical lay/morphological variants while favoring exact matches', () => {
  const tokens = tokenizeForSearch('fluid swelling sole heel ankle');
  const idfMap = new Map<string, number>([
    ['ankle', 2.5],
    ['plantar', 3.5],
    ['effusion', 3.0],
    ['bursitis', 4.0],
    ['edema', 3.0],
  ]);

  const ankleMatch = computeLexicalScore(
    tokens,
    'MRI right ankle demonstrates plantar bursitis with small calcaneal fluid effusion and marrow edema.',
    idfMap
  );
  const unrelatedKnee = computeLexicalScore(
    tokens,
    'MRI left knee shows intact ACL, PCL, and medial meniscus.',
    idfMap
  );

  assert.ok(ankleMatch > unrelatedKnee && ankleMatch > 5);
});

test('selectArchiveStoresForQuery routes MRI, CT, and US queries to matching archive shards', () => {
  const mriShoulder = selectArchiveStoresForQuery(
    'MRI right shoulder supraspinatus tear and LHBT tendinosis',
    'auto',
    2
  );
  assert.equal(mriShoulder[0].id, 'k1_mri_msk_x');

  const ctChest = selectArchiveStoresForQuery(
    'HRCT thorax ground glass haziness bilateral lower lobes',
    'auto',
    2
  );
  assert.equal(ctChest[0].id, 'k4_ct_chest_angio_kub');

  const usPelvis = selectArchiveStoresForQuery(
    'TVS pelvis uterus thickened endometrium ovary',
    'US',
    2
  );
  assert.equal(usPelvis[0].id, 'k7_us_obs_pelvis');
});

test('buildCombinedArchivePlan merges multi-notebook selections and compacts >12 pairs via OR filters', () => {
  const pairPlan = buildCombinedArchivePlan('nb-mri-wrist', ['nb-mri-ankle']);
  assert.equal(pairPlan.combinedNotebooks.length, 2);
  assert.equal(pairPlan.requests.length, 2);
  assert.ok(pairPlan.combinedFilterDisplay.includes('OR'));

  const allExtras = BUILTIN_NOTEBOOK_CATALOG.slice(1).map((m) => m.id);
  const fullPlan = buildCombinedArchivePlan(BUILTIN_NOTEBOOK_CATALOG[0].id, allExtras);
  assert.equal(fullPlan.combinedNotebooks.length, BUILTIN_NOTEBOOK_CATALOG.length);
  assert.ok(fullPlan.requests.length <= 9);
  assert.ok(fullPlan.requests.some((r) => r.metadataFilter.includes(' OR ')));
});

test('Arch F retrieval budgets and adaptive tiers match expected thresholds with Agentic default OFF', () => {
  assert.equal(DEFAULT_AGENTIC_RETRIEVAL.enabled, false);
  assert.equal(LONG_CONTEXT_CHAR_BUDGET, 95_000);
  assert.equal(DEFAULT_RETRIEVAL_TUNING.charBudget, 90_000);
  assert.equal(DEFAULT_RETRIEVAL_TUNING.fileSearchTopK, 40);
  assert.equal(DEFAULT_RETRIEVAL_TUNING.longContextBypassChars, 95_000);

  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.auto.charBudget, 90_000);
  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.auto.fileSearchTopK, 40);
  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.focused.charBudget, 35_000);
  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.focused.fileSearchTopK, 20);
  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.balanced.charBudget, 65_000);
  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.balanced.fileSearchTopK, 30);
  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.exhaustive.charBudget, 105_000);
  assert.equal(RETRIEVAL_SPECTRUM_PRESETS.exhaustive.fileSearchTopK, 45);

  const simple = resolveAdaptiveRetrievalParams({
    query: '{CT brain left capsuloganglionic infarct}',
    draftingMode: true,
    config: DEFAULT_RETRIEVAL_TUNING,
  });
  assert.equal(simple.charBudget, 55_000);
  assert.equal(simple.fileSearchTopK, 28);

  const mediumLines = Array.from(
    { length: 4 },
    (_, i) => `Finding ${i + 1}: focal hypodensity in region ${i + 1} without shift.`
  ).join('\n');
  const medium = resolveAdaptiveRetrievalParams({
    query: `{${mediumLines}}`,
    draftingMode: true,
    config: DEFAULT_RETRIEVAL_TUNING,
  });
  assert.equal(medium.charBudget, 85_000);
  assert.equal(medium.fileSearchTopK, 36);

  const complexLines = Array.from(
    { length: 10 },
    (_, i) => `Finding ${i + 1}: high-grade tear measuring ${i + 2}.4 mm at PD fs sequence.`
  ).join('\n');
  const complex = resolveAdaptiveRetrievalParams({
    query: `{${complexLines}}`,
    draftingMode: true,
    config: DEFAULT_RETRIEVAL_TUNING,
  });
  assert.equal(complex.charBudget, 95_000);
  assert.equal(complex.fileSearchTopK, 40);
});

test('resolveMarkdownCitationsFromRefs strips dot-notation, drops out-of-range, remaps sequentially, and aligns verbatim quotes', () => {
  const srcA = makeSource('src-a', 'CT Brain Template A', [
    'C.T.SCAN OF BRAIN (PLAIN)\nSerial axial sections of the brain were studied from the base to the vertex.\nBony calvarium and visualised paranasal sinuses appear normal.',
    'An ill-defined hypodensity measuring 3.5 cm is noted in the left capsulo-ganglionic region and left corona radiata - likely acute to early subacute infarct.',
  ]);
  const srcB = makeSource('src-b', 'CT Brain Template B', [
    'No evidence of hemorrhagic transformation or acute intraparenchymal hemorrhage is noted in the parenchyma.\nThere is no midline shift or ventricular effacement seen.',
  ]);

  const refEntries: SourceRefEntry[] = [
    { refIndex: 1, source: srcA, passage: srcA.passages[0] },
    { refIndex: 2, source: srcA, passage: srcA.passages[1] },
    { refIndex: 3, source: srcB, passage: srcB.passages[0] },
  ];

  const rawAnswer = [
    'Ill-defined hypodensity measuring 3.5 cm is noted in the left capsulo-ganglionic region [3, 1.12][99].',
    'No evidence of hemorrhagic transformation is noted [1.13, 1.20] and no midline shift seen [3][1].',
    'Repeat mention of capsulo-ganglionic infarct [3] and bogus [0].',
  ].join('\n');

  const resolved = resolveMarkdownCitationsFromRefs(rawAnswer, refEntries);

  // Prose decimal "3.5 cm" preserved, bracketed floats [1.12] / [1.13, 1.20] and bogus [99] / [0] stripped
  assert.ok(resolved.answer.includes('3.5 cm'));
  assert.equal(resolved.answer.includes('[1.12]'), false);
  assert.equal(resolved.answer.includes('[1.13'), false);
  assert.equal(resolved.answer.includes('[99]'), false);
  assert.equal(resolved.answer.includes('[0]'), false);

  // Ref 3 appeared first -> [1]; Ref 1 appeared second -> [2]; reuse [1] on repeat ref 3
  assert.ok(resolved.answer.includes('left capsulo-ganglionic region [1].'));
  assert.ok(resolved.answer.includes('no midline shift seen [1][2].'));
  assert.ok(resolved.answer.includes('capsulo-ganglionic infarct [1] and bogus.'));

  assert.equal(resolved.citations.length, 2);
  assert.equal(resolved.citations[0].index, 1);
  assert.equal(resolved.citations[0].sourceId, 'src-b');
  assert.equal(resolved.citations[0].passageId, 'P1');
  assert.ok(resolved.citations[0].exactQuote.length >= 60);
  assert.ok(resolved.citations[0].exactQuote.length <= 240);
  assert.ok(findQuoteRange(srcB.passages[0].text, resolved.citations[0].exactQuote) !== null);

  assert.equal(resolved.citations[1].index, 2);
  assert.equal(resolved.citations[1].sourceId, 'src-a');
  assert.equal(resolved.citations[1].passageId, 'P1');
  assert.ok(findQuoteRange(srcA.passages[0].text, resolved.citations[1].exactQuote) !== null);

  const prefixed = resolveMarkdownCitationsFromRefs(
    'Left infarct [Ref 3, Source 1] and sinus normal [Source 2].',
    refEntries
  );
  assert.equal(prefixed.answer, 'Left infarct [1][2] and sinus normal [3].');
  assert.equal(prefixed.citations.length, 3);
  assert.equal(prefixed.citations[0].sourceId, 'src-b');
  assert.equal(prefixed.citations[1].sourceId, 'src-a');
  assert.equal(prefixed.citations[2].passageId, 'P2');
});
