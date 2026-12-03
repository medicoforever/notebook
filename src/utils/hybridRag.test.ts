import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeLexicalScore,
  cosineSimilarity,
  decomposeClinicalFindings,
  extractRetrievalQuery,
  resolveAdaptiveRetrievalParams,
  selectGroundedPassages,
  tokenizeForSearch,
  verifyAndAlignCitations,
} from './hybridRag';
import { DEFAULT_RETRIEVAL_TUNING } from '../services/geminiKeyManager';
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
