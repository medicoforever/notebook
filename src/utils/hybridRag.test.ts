import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cosineSimilarity,
  selectGroundedPassages,
  verifyAndAlignCitations,
} from './hybridRag';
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
