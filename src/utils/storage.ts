import type {
  ChatMessage,
  ChatSession,
  Notebook,
  SavedNote,
  Source,
  SourceGuide,
  StudioArtifact,
  StudioArtifactType,
} from '../types/notebook';
import {
  BUILTIN_NOTEBOOK_CATALOG,
  instantiateCatalogNotebooks,
  LOCKED_CUSTOM_INSTRUCTIONS,
} from '../data/notebookCatalog';

const WORKSPACE_STORAGE_KEY_V3 = 'sourcenotebook_workspace_v3';
const LEGACY_KEYS = ['sourcenotebook_state_v1', 'sourcenotebook_workspace_v2'];

const IDB_NAME = 'SourceNotebookDB';
const IDB_VERSION = 6;
const IDB_STORE = 'state';
const IDB_WORKSPACE_STORE = 'workspace';
const IDB_EMBEDDINGS_STORE = 'embeddings';
const IDB_PDF_BLOBS_STORE = 'pdfBlobs';
const IDB_NOTES_STORE = 'notes';
const IDB_SOURCE_GUIDES_STORE = 'sourceGuides';
const IDB_SESSIONS_STORE = 'sessions';
const IDB_STUDIO_ARTIFACTS_STORE = 'studioArtifacts';
const IDB_WORKSPACE_KEY = 'workspace_v3';

export interface NotebookSessionsState {
  activeSessionId: string;
  sessions: ChatSession[];
}

export interface PersistedNotebookUserState {
  messages: ChatMessage[];
  extraNotebookIds?: string[];
  customSources?: Source[];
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
      if (!db.objectStoreNames.contains(IDB_NOTES_STORE)) {
        db.createObjectStore(IDB_NOTES_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_SOURCE_GUIDES_STORE)) {
        db.createObjectStore(IDB_SOURCE_GUIDES_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_SESSIONS_STORE)) {
        db.createObjectStore(IDB_SESSIONS_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_STUDIO_ARTIFACTS_STORE)) {
        db.createObjectStore(IDB_STUDIO_ARTIFACTS_STORE);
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
    const customSources = Array.isArray(nb.sources) ? nb.sources : [];
    if (nb.messages.length > 0 || extras.length > 0 || customSources.length > 0) {
      byNotebookId[nb.id] = {
        messages: nb.messages,
        ...(extras.length > 0 ? { extraNotebookIds: extras } : {}),
        ...(customSources.length > 0 ? { customSources } : {}),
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

function sanitizeCustomSources(raw: unknown): Source[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (s): s is Source =>
      Boolean(s) &&
      typeof s === 'object' &&
      typeof (s as Source).id === 'string' &&
      typeof (s as Source).title === 'string' &&
      typeof (s as Source).content === 'string' &&
      Array.isArray((s as Source).passages)
  );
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
    const savedCustomSources = sanitizeCustomSources(saved.customSources);
    return {
      ...nb,
      messages: Array.isArray(saved.messages) ? saved.messages : [],
      ...(savedCustomSources.length > 0 ? { sources: savedCustomSources } : {}),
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

/**
 * Pure sanitization helper for persisted notes keyed by notebook ID.
 */
export function sanitizeSavedNotesMap(raw: unknown): Record<string, SavedNote[]> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, SavedNote[]> = {};
  for (const [nbId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const valid = list.filter(
      (n): n is SavedNote =>
        Boolean(n) &&
        typeof n === 'object' &&
        typeof (n as SavedNote).id === 'string' &&
        typeof (n as SavedNote).content === 'string'
    );
    if (valid.length > 0) {
      out[nbId] = valid.map((n) => ({
        ...n,
        notebookId: n.notebookId || nbId,
        title: typeof n.title === 'string' && n.title.trim() ? n.title : 'Saved Note',
        isReadOnlyCited: Boolean(n.isReadOnlyCited),
      }));
    }
  }
  return out;
}

/**
 * Pure sanitization helper for persisted chat sessions keyed by notebook ID.
 */
export function sanitizeNotebookSessionsMap(
  raw: unknown
): Record<string, NotebookSessionsState> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, NotebookSessionsState> = {};
  for (const [nbId, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Partial<NotebookSessionsState>;
    const sessions = Array.isArray(obj.sessions)
      ? obj.sessions.filter(
          (s): s is ChatSession =>
            Boolean(s) &&
            typeof s === 'object' &&
            typeof s.id === 'string' &&
            Array.isArray(s.messages)
        )
      : [];
    if (sessions.length === 0) continue;
    const activeSessionId =
      typeof obj.activeSessionId === 'string' &&
      sessions.some((s) => s.id === obj.activeSessionId)
        ? obj.activeSessionId
        : sessions[0].id;
    out[nbId] = { activeSessionId, sessions };
  }
  return out;
}

async function readAllStoreEntries<T>(storeName: string): Promise<Record<string, T>> {
  const result: Record<string, T> = {};
  try {
    const db = await openDatabase();
    if (!db.objectStoreNames.contains(storeName)) return result;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          result[String(cursor.key)] = cursor.value as T;
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = () => resolve();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB read errors
  }
  return result;
}

async function putStoreEntry(storeName: string, key: string, value: unknown): Promise<void> {
  try {
    const db = await openDatabase();
    if (!db.objectStoreNames.contains(storeName)) return;
    await new Promise<void>((resolve) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB write errors
  }
}

export async function loadNotesByNotebookFromIDB(): Promise<Record<string, SavedNote[]>> {
  const raw = await readAllStoreEntries<SavedNote[]>(IDB_NOTES_STORE);
  return sanitizeSavedNotesMap(raw);
}

export async function saveNotesForNotebookToIDB(
  notebookId: string,
  notes: SavedNote[]
): Promise<void> {
  await putStoreEntry(IDB_NOTES_STORE, notebookId, notes);
}

export async function loadSourceGuidesFromIDB(): Promise<Record<string, SourceGuide>> {
  const raw = await readAllStoreEntries<SourceGuide>(IDB_SOURCE_GUIDES_STORE);
  const clean: Record<string, SourceGuide> = {};
  for (const [id, guide] of Object.entries(raw)) {
    if (guide && typeof guide.summary === 'string') {
      clean[id] = {
        summary: guide.summary,
        keyTopics: Array.isArray(guide.keyTopics) ? guide.keyTopics : [],
      };
    }
  }
  return clean;
}

export async function saveSourceGuideToIDB(
  sourceId: string,
  guide: SourceGuide
): Promise<void> {
  await putStoreEntry(IDB_SOURCE_GUIDES_STORE, sourceId, guide);
}

export async function loadSessionsByNotebookFromIDB(): Promise<
  Record<string, NotebookSessionsState>
> {
  const raw = await readAllStoreEntries<NotebookSessionsState>(IDB_SESSIONS_STORE);
  return sanitizeNotebookSessionsMap(raw);
}

export async function saveSessionsForNotebookToIDB(
  notebookId: string,
  sessionsState: NotebookSessionsState
): Promise<void> {
  await putStoreEntry(IDB_SESSIONS_STORE, notebookId, sessionsState);
}

const VALID_STUDIO_ARTIFACT_TYPES = new Set<StudioArtifactType>([
  'audio_overview',
  'briefing_doc',
  'study_guide',
  'quiz',
  'flashcards',
  'mind_map',
  'data_table',
]);

/**
 * Pure sanitization helper for persisted Studio artifacts keyed by notebook ID.
 */
export function sanitizeStudioArtifactsMap(
  raw: unknown
): Record<string, StudioArtifact[]> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, StudioArtifact[]> = {};
  for (const [nbId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(list)) continue;
    const valid = list.filter(
      (item): item is StudioArtifact =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as StudioArtifact).id === 'string' &&
        typeof (item as StudioArtifact).title === 'string' &&
        VALID_STUDIO_ARTIFACT_TYPES.has((item as StudioArtifact).type)
    );
    if (valid.length > 0) {
      out[nbId] = valid.map((item) => ({
        ...item,
        notebookId: item.notebookId || nbId,
        subtitle: typeof item.subtitle === 'string' ? item.subtitle : '',
        createdAt:
          typeof item.createdAt === 'string' && item.createdAt
            ? item.createdAt
            : new Date().toISOString(),
      }));
    }
  }
  return out;
}

export async function loadStudioArtifactsByNotebookFromIDB(): Promise<
  Record<string, StudioArtifact[]>
> {
  const raw = await readAllStoreEntries<StudioArtifact[]>(IDB_STUDIO_ARTIFACTS_STORE);
  return sanitizeStudioArtifactsMap(raw);
}

export async function saveStudioArtifactsForNotebookToIDB(
  notebookId: string,
  artifacts: StudioArtifact[]
): Promise<void> {
  await putStoreEntry(IDB_STUDIO_ARTIFACTS_STORE, notebookId, artifacts);
}
