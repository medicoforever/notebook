import type { Notebook } from '../types/notebook';
import {
  createArchiveDefaultNotebook,
  createSeedNotebooks,
} from '../data/seedNotebooks';
import { DEFAULT_ARCHIVE_NOTEBOOK_ID } from '../data/archiveStores';

const STORAGE_KEY = 'sourcenotebook_state_v1';
const ARCHIVE_DELETED_FLAG = 'sourcenotebook_archive_deleted_v1';
const ARCHIVE_ACTIVE_MIGRATED_FLAG = 'sourcenotebook_archive_active_v2';

export function markArchiveNotebookDeleted(): void {
  try {
    window.localStorage.setItem(ARCHIVE_DELETED_FLAG, 'true');
  } catch {
    // Ignore storage errors
  }
}

function normalizeArchiveFields(notebooks: Notebook[]): Notebook[] {
  return notebooks.map((n) =>
    n.archiveMode
      ? n
      : {
          ...n,
          archiveMode: {
            enabled: n.id === DEFAULT_ARCHIVE_NOTEBOOK_ID,
            modalityFilter: 'auto',
          },
        }
  );
}

function ensureArchiveDefaultInState(state: PersistedState): PersistedState {
  try {
    const normalized = normalizeArchiveFields(state.notebooks);
    const userDeleted = window.localStorage.getItem(ARCHIVE_DELETED_FLAG) === 'true';
    const hasArchive = normalized.some((n) => n.id === DEFAULT_ARCHIVE_NOTEBOOK_ID);
    const activeMigrated = window.localStorage.getItem(ARCHIVE_ACTIVE_MIGRATED_FLAG) === 'true';

    if (hasArchive) {
      if (!activeMigrated) {
        window.localStorage.setItem(ARCHIVE_ACTIVE_MIGRATED_FLAG, 'true');
        if (state.activeNotebookId === 'nb-sample-apollo') {
          return {
            notebooks: normalized,
            activeNotebookId: DEFAULT_ARCHIVE_NOTEBOOK_ID,
          };
        }
      }
      return {
        notebooks: normalized,
        activeNotebookId: state.activeNotebookId,
      };
    }

    if (!userDeleted) {
      window.localStorage.setItem(ARCHIVE_ACTIVE_MIGRATED_FLAG, 'true');
      const archiveNb = createArchiveDefaultNotebook();
      return {
        notebooks: [archiveNb, ...normalized],
        activeNotebookId: archiveNb.id,
      };
    }
    return {
      notebooks: normalized,
      activeNotebookId: state.activeNotebookId,
    };
  } catch {
    // Ignore storage errors
  }
  return state;
}
const IDB_NAME = 'SourceNotebookDB';
const IDB_VERSION = 3;
const IDB_STORE = 'state';
const IDB_EMBEDDINGS_STORE = 'embeddings';
const IDB_PDF_BLOBS_STORE = 'pdfBlobs';
const IDB_KEY = 'notebook_state_v1';

export interface PersistedState {
  notebooks: Notebook[];
  activeNotebookId: string;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_EMBEDDINGS_STORE)) {
        db.createObjectStore(IDB_EMBEDDINGS_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_PDF_BLOBS_STORE)) {
        db.createObjectStore(IDB_PDF_BLOBS_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

export async function savePdfBlobToIDB(
  sourceId: string,
  buffer: ArrayBuffer
): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_PDF_BLOBS_STORE, 'readwrite');
      const store = tx.objectStore(IDB_PDF_BLOBS_STORE);
      store.put(buffer.slice(0), sourceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB write errors cleanly
  }
}

export async function loadPdfBlobFromIDB(
  sourceId: string
): Promise<ArrayBuffer | null> {
  try {
    const db = await openDatabase();
    return await new Promise<ArrayBuffer | null>((resolve) => {
      const tx = db.transaction(IDB_PDF_BLOBS_STORE, 'readonly');
      const store = tx.objectStore(IDB_PDF_BLOBS_STORE);
      const req = store.get(sourceId);
      req.onsuccess = () => {
        if (req.result instanceof ArrayBuffer) {
          resolve(req.result);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function deletePdfBlobFromIDB(sourceId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_PDF_BLOBS_STORE, 'readwrite');
      const store = tx.objectStore(IDB_PDF_BLOBS_STORE);
      store.delete(sourceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB delete errors
  }
}

export async function loadEmbeddingsBatchFromIDB(
  hashes: string[]
): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  if (hashes.length === 0) return result;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_EMBEDDINGS_STORE, 'readonly');
      const store = tx.objectStore(IDB_EMBEDDINGS_STORE);
      let pending = hashes.length;
      for (const h of hashes) {
        const req = store.get(h);
        req.onsuccess = () => {
          if (Array.isArray(req.result) && req.result.length > 0) {
            result.set(h, req.result as number[]);
          }
          if (--pending === 0) resolve();
        };
        req.onerror = () => {
          if (--pending === 0) resolve();
        };
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB read errors
  }
  return result;
}

export async function saveEmbeddingsBatchToIDB(
  entries: Array<{ hash: string; vector: number[] }>
): Promise<void> {
  if (entries.length === 0) return;
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_EMBEDDINGS_STORE, 'readwrite');
      const store = tx.objectStore(IDB_EMBEDDINGS_STORE);
      for (const { hash, vector } of entries) {
        store.put(vector, hash);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB write errors
  }
}

export async function loadNotebookStateAsync(): Promise<PersistedState | null> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const getReq = store.get(IDB_KEY);
      getReq.onsuccess = () => {
        const val = getReq.result as Partial<PersistedState> | undefined;
        if (val && Array.isArray(val.notebooks) && val.notebooks.length > 0) {
          const validActive = val.notebooks.some((n) => n.id === val.activeNotebookId)
            ? (val.activeNotebookId as string)
            : val.notebooks[0].id;
          resolve(ensureArchiveDefaultInState({ notebooks: val.notebooks, activeNotebookId: validActive }));
        } else {
          resolve(null);
        }
      };
      getReq.onerror = () => reject(getReq.error);
    });
  } catch {
    return null;
  }
}

export async function saveNotebookStateAsync(state: PersistedState): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const putReq = store.put(state, IDB_KEY);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
  } catch {
    // Fallback to localStorage if IndexedDB fails
  }

  // Also try localStorage for small states; silently skip if >5MB quota
  try {
    const serialized = JSON.stringify(state);
    if (serialized.length < 3_500_000) {
      window.localStorage.setItem(STORAGE_KEY, serialized);
    }
  } catch {
    // Ignore localStorage quota exceeded cleanly since IndexedDB holds large PDFs.
  }
}

export function loadNotebookState(): PersistedState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      if (Array.isArray(parsed.notebooks) && parsed.notebooks.length > 0) {
        const validActive = parsed.notebooks.some((n) => n.id === parsed.activeNotebookId)
          ? (parsed.activeNotebookId as string)
          : parsed.notebooks[0].id;
        return ensureArchiveDefaultInState({ notebooks: parsed.notebooks, activeNotebookId: validActive });
      }
    }
  } catch {
    // Fall back to deterministic seed notebooks if storage is corrupted or unavailable.
  }
  const seed = createSeedNotebooks();
  return { notebooks: seed, activeNotebookId: seed[0].id };
}

export function saveNotebookState(state: PersistedState): void {
  void saveNotebookStateAsync(state);
}
