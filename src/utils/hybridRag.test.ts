import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cosineSimilarity,
  decomposeClinicalFindings,
  resolveAdaptiveRetrievalParams,
  selectGroundedPassages,
  verifyAndAlignCitations,
} from './hybridRag';
import { DEFAULT_RETRIEVAL_TUNING } from '../services/geminiKeyManager';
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
      },
    ],
    [src]
  );

  assert.equal(aligned.length, 1);
  assert.equal(aligned[0].passageId, 'P2');
  assert.equal(aligned[0].sourceTitle, 'SLA');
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

  assert.equal(simple.maxCandidates, 45);
  assert.ok(complex.maxCandidates >= 110);
  assert.ok(complex.charBudget > simple.charBudget);
  assert.ok(complex.fileSearchTopK > simple.fileSearchTopK);
  assert.equal(complex.rrfBalance, 'keyword-heavy');
});
