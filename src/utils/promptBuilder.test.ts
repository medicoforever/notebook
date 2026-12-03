import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContextualArchiveRetrievalQuery,
  buildDraftingFollowUpQuestions,
  buildGroundedSystemInstruction,
  buildIndexedSourceContextBlock,
  buildMultiTurnConversationContents,
  buildNotebookLmDraftingSystemInstruction,
  buildNotebookLmQaSystemInstruction,
  buildSourceContextBlock,
  parseInlineCitations,
  validateCustomInstructions,
} from './promptBuilder';
import type { CustomInstructionsConfig, Source } from '../types/notebook';

const sampleSources: Source[] = [
  {
    id: 'src-1',
    title: 'Alpha Spec',
    type: 'text',
    content: 'Latency target is 45ms p99.',
    passages: [{ id: 'P1', index: 1, text: 'Latency target is 45ms p99.' }],
    customInstructions: 'Always quote exact latency numbers verbatim.',
    selected: true,
    wordCount: 5,
    addedAt: '2026-11-28T00:00:00.000Z',
  },
  {
    id: 'src-2',
    title: 'Excluded Draft',
    type: 'text',
    content: 'Old draft info.',
    passages: [{ id: 'P1', index: 1, text: 'Old draft info.' }],
    customInstructions: '',
    selected: false,
    wordCount: 3,
    addedAt: '2026-11-28T00:00:00.000Z',
  },
];

test('buildSourceContextBlock only includes selected sources and preserves per-source instructions', () => {
  const block = buildSourceContextBlock(sampleSources);
  assert.ok(block.includes('SOURCE_ID: src-1'));
  assert.ok(block.includes('Always quote exact latency numbers verbatim.'));
  assert.ok(block.includes('[P1] Latency target is 45ms p99.'));
  assert.equal(block.includes('Excluded Draft'), false);
});

test('buildGroundedSystemInstruction applies custom instructions and response length', () => {
  const config: CustomInstructionsConfig = {
    goalPreset: 'custom',
    customText: 'Respond in strict numbered steps only.',
    responseLength: 'shorter',
  };
  const instruction = buildGroundedSystemInstruction(config, sampleSources);
  assert.ok(instruction.includes('Respond in strict numbered steps only.'));
  assert.ok(instruction.includes('Keep the response concise and tight'));
  assert.ok(instruction.includes('PER-SOURCE INSTRUCTIONS'));
});

test('validateCustomInstructions rejects empty custom goal and overly long text', () => {
  assert.ok(
    validateCustomInstructions({
      goalPreset: 'custom',
      customText: '   ',
      responseLength: 'default',
    })
  );
  assert.equal(
    validateCustomInstructions({
      goalPreset: 'default',
      customText: '',
      responseLength: 'default',
    }),
    null
  );
  assert.ok(
    validateCustomInstructions({
      goalPreset: 'custom',
      customText: 'a'.repeat(10001),
      responseLength: 'longer',
    })
  );
});

test('parseInlineCitations handles single and comma-separated citation markers', () => {
  const segments = parseInlineCitations('Target is 45ms [1] under load [2, 3].');
  assert.deepEqual(segments, [
    { type: 'text', value: 'Target is 45ms ' },
    { type: 'citation', index: 1 },
    { type: 'text', value: ' under load ' },
    { type: 'citation', index: 2 },
    { type: 'citation', index: 3 },
    { type: 'text', value: '.' },
  ]);
});

test('buildMultiTurnConversationContents constructs alternating user/model turns and merges adjacent roles', () => {
  const turns = buildMultiTurnConversationContents({
    history: [
      { role: 'assistant', content: 'Orphan assistant turn should be dropped' },
      { role: 'user', content: 'Turn 1 findings' },
      { role: 'user', content: 'Turn 1 addendum' },
      { role: 'assistant', content: 'Drafted MRI report' },
    ],
    currentUserPrompt: 'Follow-up grounded prompt',
  });

  assert.equal(turns.length, 3);
  assert.equal(turns[0].role, 'user');
  assert.ok(turns[0].parts[0].text.includes('Turn 1 findings'));
  assert.ok(turns[0].parts[0].text.includes('Turn 1 addendum'));
  assert.equal(turns[1].role, 'model');
  assert.equal(turns[1].parts[0].text, 'Drafted MRI report');
  assert.equal(turns[2].role, 'user');
  assert.equal(turns[2].parts[0].text, 'Follow-up grounded prompt');
});

test('buildContextualArchiveRetrievalQuery preserves Turn-1 verbatim and anchors Turn-2+ follow-ups', () => {
  const turn1 = buildContextualArchiveRetrievalQuery({
    currentQuestion: 'I have the following raw findings {right knee ACL complete tear}.',
    history: [],
  });
  assert.equal(turn1, 'I have the following raw findings {right knee ACL complete tear}.');

  const turn2 = buildContextualArchiveRetrievalQuery({
    currentQuestion: 'What pertinent negatives should I check?',
    history: [
      {
        role: 'user',
        content: 'right knee ACL complete tear with medial meniscus posterior horn tear',
      },
      { role: 'assistant', content: 'MRI RIGHT KNEE...' },
    ],
  });
  assert.ok(turn2.includes('Active case findings: right knee ACL complete tear'));
  assert.ok(turn2.includes('Follow-up focus: What pertinent negatives should I check?'));
});

test('buildDraftingFollowUpQuestions generates up to 3 concise follow-up chips', () => {
  const chips = buildDraftingFollowUpQuestions(
    'IMPRESSION:\n- ACL tear.\n\nAttending Feedback & Teaching Points:\nCheck Segond fracture.',
    'MRI Knee Joint'
  );
  assert.equal(chips.length, 3);
  assert.ok(chips[0].includes('MRI Knee Joint'));
});

test('buildIndexedSourceContextBlock numbers [Ref N] sequentially across selected passages and attaches source instructions once', () => {
  const multiPassageSources: Source[] = [
    {
      ...sampleSources[0],
      passages: [
        { id: 'P1', index: 1, text: 'First passage text.' },
        { id: 'P2', index: 2, text: 'Second passage text.' },
      ],
    },
    sampleSources[1], // unselected
    {
      id: 'src-3',
      title: 'Beta Template',
      type: 'text',
      content: 'Third passage text.',
      passages: [{ id: 'P1', index: 1, text: 'Third passage text.' }],
      customInstructions: '',
      selected: true,
      wordCount: 3,
      addedAt: '2026-11-28T00:00:00.000Z',
    },
  ];

  const { contextBlock, refEntries } = buildIndexedSourceContextBlock(multiPassageSources);
  assert.equal(refEntries.length, 3);
  assert.deepEqual(
    refEntries.map((r) => [r.refIndex, r.source.id, r.passage.id]),
    [
      [1, 'src-1', 'P1'],
      [2, 'src-1', 'P2'],
      [3, 'src-3', 'P1'],
    ]
  );

  assert.ok(contextBlock.includes('[Source 1] TITLE: Alpha Spec | PASSAGE: P1'));
  assert.ok(contextBlock.includes('[Source 2] TITLE: Alpha Spec | PASSAGE: P2'));
  assert.ok(contextBlock.includes('[Source 3] TITLE: Beta Template | PASSAGE: P1'));
  assert.equal(contextBlock.includes('Excluded Draft'), false);
  // Per-source instruction attached only once on first ref of src-1
  assert.equal(contextBlock.split('PER-SOURCE INSTRUCTIONS').length - 1, 1);
});

test('buildNotebookLmDraftingSystemInstruction enforces Arch F multi-template fusion, clean report body, and citation toggle', () => {
  const withCitations = buildNotebookLmDraftingSystemInstruction({
    config: { goalPreset: 'default', customText: '', responseLength: 'longer' },
    selectedSources: sampleSources,
    citationsEnabled: true,
  });

  assert.ok(withCitations.includes('NEVER wrap your reply in JSON'));
  assert.ok(withCitations.includes('ZERO ARTIFICIAL MARKDOWN POLLUTION'));
  assert.ok(withCitations.includes('STRICT MODALITY NORMAL & PERTINENT-NEGATIVES ALIGNMENT'));
  assert.ok(withCitations.includes('[Source N]'));
  assert.ok(withCitations.includes('dot-notation like [1.1]'));
  assert.ok(withCitations.includes('Attending Feedback & Teaching Points'));
  assert.ok(withCitations.includes('PER-SOURCE INSTRUCTIONS'));

  const withoutCitations = buildNotebookLmDraftingSystemInstruction({
    config: { goalPreset: 'custom', customText: 'Use UK spelling.', responseLength: 'shorter' },
    selectedSources: sampleSources,
    citationsEnabled: false,
  });
  assert.ok(withoutCitations.includes('CITATION BRACKETS OFF'));
  assert.ok(withoutCitations.includes('Use UK spelling.'));
  assert.ok(withoutCitations.includes('concise and tight'));
});

test('buildNotebookLmQaSystemInstruction uses plain Markdown grounding without JSON schema instructions', () => {
  const qaPrompt = buildNotebookLmQaSystemInstruction({
    config: { goalPreset: 'learning-guide', customText: '', responseLength: 'longer' },
    selectedSources: sampleSources,
    citationsEnabled: true,
  });

  assert.ok(qaPrompt.includes('NEVER emit JSON wrappers'));
  assert.ok(qaPrompt.includes('CLOSED-BOOK GROUNDING ON [Source N]'));
  assert.ok(qaPrompt.includes('EXHAUSTIVE CLAUSE-CITED PRECISION FOR FOLLOW-UPS'));
  assert.ok(qaPrompt.includes('LEARNING GUIDE'));
  assert.ok(qaPrompt.includes('INLINE CITATIONS ([N])'));
});
