import type { ChatMessage, Notebook } from '../types/notebook';
import {
  BUILTIN_NOTEBOOK_CATALOG,
  instantiateCatalogNotebooks,
  LOCKED_CUSTOM_INSTRUCTIONS,
} from '../data/notebookCatalog';

const WORKSPACE_STORAGE_KEY_V3 = 'sourcenotebook_workspace_v3';
const LEGACY_KEYS = ['sourcenotebook_state_v1', 'sourcenotebook_workspace_v2'];

const IDB_NAME = 'SourceNotebookDB';
const IDB_VERSION = 4;
const IDB_STORE = 'state';
const IDB_WORKSPACE_STORE = 'workspace';
const IDB_EMBEDDINGS_STORE = 'embeddings';
const IDB_PDF_BLOBS_STORE = 'pdfBlobs';
const IDB_WORKSPACE_KEY = 'workspace_v3';

export interface PersistedNotebookUserState {
  messages: ChatMessage[];
  extraNotebookIds?: string[];
  updatedAt?: string;
}

export interface PersistedWorkspaceV3 {
  version: 3;
  activeNotebookId: string;
  byNotebookId: Record<string, PersistedNotebookUserState>;
}

export interface PersistedState {
  notebooks: Notebook[];
  activeNotebookId: string;
}

function defaultActiveNotebookId(): string {
  return BUILTIN_NOTEBOOK_CATALOG[0]?.id ?? 'nb-mri-knee';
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
      if (!db.objectStoreNames.contains(IDB_WORKSPACE_STORE)) {
        db.createObjectStore(IDB_WORKSPACE_STORE);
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

export function extractWorkspaceV3(
  notebooks: Notebook[],
  activeNotebookId: string
): PersistedWorkspaceV3 {
  const byNotebookId: Record<string, PersistedNotebookUserState> = {};
  for (const nb of notebooks) {
    const extras = nb.archiveMode?.extraNotebookIds ?? [];
    if (nb.messages.length > 0 || extras.length > 0) {
      byNotebookId[nb.id] = {
        messages: nb.messages,
        ...(extras.length > 0 ? { extraNotebookIds: extras } : {}),
        updatedAt: nb.updatedAt,
      };
    }
  }
  return {
    version: 3,
    activeNotebookId,
    byNotebookId,
  };
}

export function mergeCatalogWithWorkspace(
  workspace: Partial<PersistedWorkspaceV3> | null | undefined
): PersistedState & { deselectedByNotebookId: Record<string, string[]> } {
  const baseNotebooks = instantiateCatalogNotebooks();
  const validIds = new Set(baseNotebooks.map((n) => n.id));
  const byId = workspace?.byNotebookId ?? {};

  const merged = baseNotebooks.map((nb) => {
    const saved = byId[nb.id];
    if (!saved) return nb;
    const savedExtras = Array.isArray(saved.extraNotebookIds)
      ? saved.extraNotebookIds.filter((eid) => typeof eid === 'string' && eid !== nb.id && validIds.has(eid))
      : [];
    return {
      ...nb,
      messages: Array.isArray(saved.messages) ? saved.messages : [],
      customInstructions: { ...LOCKED_CUSTOM_INSTRUCTIONS },
      archiveMode: nb.archiveMode
        ? {
            ...nb.archiveMode,
            ...(savedExtras.length > 0 ? { extraNotebookIds: savedExtras } : {}),
          }
        : undefined,
      updatedAt: saved.updatedAt ?? nb.updatedAt,
    };
  });

  const activeNotebookId =
    workspace?.activeNotebookId && validIds.has(workspace.activeNotebookId)
      ? workspace.activeNotebookId
      : defaultActiveNotebookId();

  return {
    notebooks: merged,
    activeNotebookId,
    deselectedByNotebookId: {},
  };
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

export async function loadWorkspaceStateAsync(): Promise<
  (PersistedState & { deselectedByNotebookId: Record<string, string[]> }) | null
> {
  try {
    const db = await openDatabase();
    const raw = await new Promise<Partial<PersistedWorkspaceV3> | null>((resolve) => {
      if (!db.objectStoreNames.contains(IDB_WORKSPACE_STORE)) {
        resolve(null);
        return;
      }
      const tx = db.transaction(IDB_WORKSPACE_STORE, 'readonly');
      const store = tx.objectStore(IDB_WORKSPACE_STORE);
      const req = store.get(IDB_WORKSPACE_KEY);
      req.onsuccess = () => {
        resolve((req.result as Partial<PersistedWorkspaceV3> | undefined) ?? null);
      };
      req.onerror = () => resolve(null);
    });
    if (raw && raw.version === 3) {
      return mergeCatalogWithWorkspace(raw);
    }
  } catch {
    // Ignore IDB read errors
  }
  return null;
}

export async function saveWorkspaceStateAsync(
  notebooks: Notebook[],
  activeNotebookId: string
): Promise<void> {
  const payload = extractWorkspaceV3(notebooks, activeNotebookId);
  try {
    const serialized = JSON.stringify(payload);
    if (serialized.length < 3_500_000) {
      window.localStorage.setItem(WORKSPACE_STORAGE_KEY_V3, serialized);
    }
  } catch {
    // Ignore localStorage quota errors
  }

  try {
    const db = await openDatabase();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_WORKSPACE_STORE, 'readwrite');
      const store = tx.objectStore(IDB_WORKSPACE_STORE);
      store.put(payload, IDB_WORKSPACE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB write errors
  }
}

export function loadWorkspaceState(): PersistedState & {
  deselectedByNotebookId: Record<string, string[]>;
} {
  try {
    for (const oldKey of LEGACY_KEYS) {
      if (window.localStorage.getItem(oldKey)) {
        window.localStorage.removeItem(oldKey);
      }
    }
    const rawV3 = window.localStorage.getItem(WORKSPACE_STORAGE_KEY_V3);
    if (rawV3) {
      const parsed = JSON.parse(rawV3) as Partial<PersistedWorkspaceV3>;
      if (parsed && parsed.version === 3) {
        return mergeCatalogWithWorkspace(parsed);
      }
    }
  } catch {
    // Fall back to fresh catalog
  }
  return mergeCatalogWithWorkspace(null);
}

export function saveWorkspaceState(notebooks: Notebook[], activeNotebookId: string): void {
  void saveWorkspaceStateAsync(notebooks, activeNotebookId);
}
