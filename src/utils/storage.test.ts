import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractWorkspaceV3,
  mergeCatalogWithWorkspace,
  sanitizeNotebookSessionsMap,
  sanitizeSavedNotesMap,
  sanitizeStudioArtifactsMap,
} from './storage';
import { LOCKED_CUSTOM_INSTRUCTIONS } from '../data/notebookCatalog';

test('mergeCatalogWithWorkspace restores saved messages and enforces LOCKED_CUSTOM_INSTRUCTIONS', () => {
  const initial = mergeCatalogWithWorkspace(null);
  assert.equal(initial.notebooks.length, 40);

  const nb = initial.notebooks[0];
  const updatedNotebooks = initial.notebooks.map((item, idx) =>
    idx === 0
      ? {
          ...item,
          messages: [
            {
              id: 'm1',
              role: 'user' as const,
              content: 'test findings',
              createdAt: '2026-12-03T00:00:00.000Z',
            },
          ],
          sources: [
            {
              id: 'note-src-1',
              title: 'Note: Key ACL Findings',
              type: 'text' as const,
              content: 'Complete ACL tear with Segond fracture.',
              passages: [
                { id: 'P1', index: 1, text: 'Complete ACL tear with Segond fracture.' },
              ],
              customInstructions: '',
              selected: true,
              wordCount: 6,
              addedAt: '2026-12-03T00:00:00.000Z',
            },
          ],
          archiveMode: item.archiveMode
            ? { ...item.archiveMode, extraNotebookIds: ['nb-mri-ankle'] }
            : undefined,
        }
      : item
  );

  const extracted = extractWorkspaceV3(updatedNotebooks, nb.id);
  const rehydrated = mergeCatalogWithWorkspace(extracted);

  assert.equal(rehydrated.activeNotebookId, nb.id);
  assert.equal(rehydrated.notebooks[0].messages.length, 1);
  assert.equal(rehydrated.notebooks[0].sources.length, 1);
  assert.equal(rehydrated.notebooks[0].sources[0].id, 'note-src-1');
  assert.equal(rehydrated.notebooks[0].sources[0].selected, true);
  assert.deepEqual(rehydrated.notebooks[0].customInstructions, LOCKED_CUSTOM_INSTRUCTIONS);
  assert.deepEqual(rehydrated.notebooks[0].archiveMode?.extraNotebookIds, ['nb-mri-ankle']);
});

test('sanitizeSavedNotesMap filters malformed entries and preserves cited/editable flags', () => {
  const sanitized = sanitizeSavedNotesMap({
    'nb-mri-knee': [
      {
        id: 'note-1',
        notebookId: 'nb-mri-knee',
        title: 'ACL Tear Note',
        content: 'Complete ACL tear [1]',
        isReadOnlyCited: true,
        createdAt: '2026-12-03T00:00:00.000Z',
        updatedAt: '2026-12-03T00:00:00.000Z',
      },
      { bad: true },
    ],
    empty: 'invalid',
  });

  assert.equal(Object.keys(sanitized).length, 1);
  assert.equal(sanitized['nb-mri-knee'].length, 1);
  assert.equal(sanitized['nb-mri-knee'][0].isReadOnlyCited, true);
});

test('sanitizeNotebookSessionsMap validates sessions and repairs invalid activeSessionId', () => {
  const sanitized = sanitizeNotebookSessionsMap({
    'nb-mri-knee': {
      activeSessionId: 'missing-id',
      sessions: [
        {
          id: 'sess-1',
          title: 'Case 1',
          messages: [],
          updatedAt: '2026-12-03T00:00:00.000Z',
        },
      ],
    },
  });

  assert.equal(sanitized['nb-mri-knee'].activeSessionId, 'sess-1');
  assert.equal(sanitized['nb-mri-knee'].sessions.length, 1);
});

test('sanitizeStudioArtifactsMap validates artifact types and preserves Studio payloads', () => {
  const sanitized = sanitizeStudioArtifactsMap({
    'nb-mri-knee': [
      {
        id: 'art-audio-1',
        type: 'audio_overview',
        title: 'Knee MRI Deep Dive',
        audioFormat: 'Deep Dive',
        audioScript: [
          { speaker: 'Host A', text: 'Let us examine ACL tear patterns.' },
          { speaker: 'Host B', text: 'Key secondary sign is pivot shift edema.' },
        ],
        audioTranscript: 'Host A: Let us examine ACL tear patterns.',
        audioChapters: [{ title: 'ACL Findings', startSec: 0, endSec: 30 }],
        audioDataUrl: 'data:audio/wav;base64,UklGRg==',
        createdAt: '2026-12-03T00:00:00.000Z',
      },
      {
        id: 'art-quiz-1',
        notebookId: 'nb-mri-knee',
        type: 'quiz',
        title: 'Knee Quiz',
        subtitle: '1 question',
        quizItems: [
          {
            id: 'q1',
            question: 'Which sign indicates ACL tear?',
            options: ['Segond fracture', 'Normal PCL', 'No effusion', 'None'],
            correctIndex: 0,
            explanation: 'Segond fracture is avulsion of lateral tibial plateau.',
          },
        ],
        createdAt: '2026-12-03T00:00:00.000Z',
      },
      {
        id: 'bad-type',
        type: 'invalid_type',
        title: 'Should be dropped',
      },
      { bad: true },
    ],
  });

  assert.equal(Object.keys(sanitized).length, 1);
  assert.equal(sanitized['nb-mri-knee'].length, 2);
  assert.equal(sanitized['nb-mri-knee'][0].notebookId, 'nb-mri-knee');
  assert.equal(sanitized['nb-mri-knee'][0].audioScript?.length, 2);
  assert.equal(sanitized['nb-mri-knee'][1].quizItems?.[0].correctIndex, 0);
});

test('mergeCatalogWithWorkspace preserves ChatMessage thoughtSummary and feedback fields', () => {
  const initial = mergeCatalogWithWorkspace(null);
  const nb = initial.notebooks[0];
  const updated = initial.notebooks.map((item, idx) =>
    idx === 0
      ? {
          ...item,
          messages: [
            {
              id: 'm-user',
              role: 'user' as const,
              content: 'Draft report',
              createdAt: '2026-12-03T00:00:00.000Z',
            },
            {
              id: 'm-asst',
              role: 'assistant' as const,
              content: 'IMPRESSION: Normal knee.',
              thoughtSummary: 'Checked ACL, PCL, menisci.',
              feedback: { rating: 'up' as const, reason: 'Factually correct' },
              createdAt: '2026-12-03T00:00:01.000Z',
            },
          ],
        }
      : item
  );

  const extracted = extractWorkspaceV3(updated, nb.id);
  const rehydrated = mergeCatalogWithWorkspace(extracted);
  const restoredMsg = rehydrated.notebooks[0].messages[1];
  assert.equal(restoredMsg.thoughtSummary, 'Checked ACL, PCL, menisci.');
  assert.deepEqual(restoredMsg.feedback, { rating: 'up', reason: 'Factually correct' });
});
