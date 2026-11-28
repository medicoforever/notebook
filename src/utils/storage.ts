import type { Notebook } from '../types/notebook';
import { createSeedNotebooks } from '../data/seedNotebooks';

const STORAGE_KEY = 'sourcenotebook_state_v1';

interface PersistedState {
  notebooks: Notebook[];
  activeNotebookId: string;
}

export function loadNotebookState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedNotebooks();
      return { notebooks: seed, activeNotebookId: seed[0].id };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (Array.isArray(parsed.notebooks) && parsed.notebooks.length > 0) {
      const validActive = parsed.notebooks.some((n) => n.id === parsed.activeNotebookId)
        ? (parsed.activeNotebookId as string)
        : parsed.notebooks[0].id;
      return { notebooks: parsed.notebooks, activeNotebookId: validActive };
    }
  } catch {
    // Fall back to deterministic seed notebooks if storage is corrupted or unavailable.
  }
  const seed = createSeedNotebooks();
  return { notebooks: seed, activeNotebookId: seed[0].id };
}

export function saveNotebookState(state: PersistedState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota errors cleanly without crashing UI.
  }
}
