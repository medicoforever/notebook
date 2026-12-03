import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractWorkspaceV3,
  mergeCatalogWithWorkspace,
  sanitizeNotebookSessionsMap,
  sanitizeSavedNotesMap,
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
