export interface ApiKeyRecord {
  id: string;
  key: string;
  label?: string;
  status: 'active' | 'rate_limited' | 'invalid' | 'error';
  lastError?: string;
  lastUsed?: number;
  addedAt: number;
}

export interface ModelOption {
  id: string;
  name: string;
  description: string;
  badge?: string;
  recommended?: boolean;
}

export type ThinkingLevelOption = 'auto' | 'minimal' | 'low' | 'medium' | 'high';
export type RetrievalEngineOption = 'hybrid-rag' | 'file-search';

export const AVAILABLE_MODELS: ModelOption[] = [
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    description: '100/100 Obedience · ~15.2s · Best clinical & style fidelity (Default LOW)',
    badge: '#1 Accuracy',
    recommended: true,
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    description: '100/100* Obedience · ~13.5s · High quality (Auto-fallback on 503)',
    badge: '#1* Flash',
  },
  {
    id: 'gemini-robotics-er-2-preview',
    name: 'Gemini Robotics ER 2 Preview',
    description: '96/100 Obedience · ~4.98s · Fastest on complex queries (MINIMAL)',
    badge: '#2 Fastest',
  },
  {
    id: 'gemini-3-flash-preview',
    name: 'Gemini 3 Flash Preview',
    description: '96/100 Obedience · ~5.89s · Rapid preview with File Search support',
    badge: '#2 Rapid',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite',
    description: '94.7/100 Obedience · ~10.0s · Lightweight high-throughput (MINIMAL)',
    badge: '#4 Lite',
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    description: 'Balanced production Flash model (LOW)',
    badge: 'Stable',
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    description: 'Next-generation frontier reasoning (Requires paid tier quota)',
    badge: 'Next-Gen',
  },
  {
    id: 'gemini-3.7-flash',
    name: 'Gemini 3.7 Flash',
    description: 'Recent high-speed Flash release',
  },
  {
    id: 'gemini-3.5-flash',
    name: 'Gemini 3.5 Flash',
    description: 'Balanced Flash model',
  },
  {
    id: 'gemini-3.1-pro-preview',
    name: 'Gemini 3.1 Pro Preview',
    description: 'Deep analytical Pro reasoning preview',
  },
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    description: 'Gemini 4 generation model',
  },
  {
    id: 'gemini-4-argon',
    name: 'Gemini 4 Argon',
    description: 'Gemini 4 generation model',
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    description: 'Legacy production model (older projects only)',
  },
];

export const RAG_EMBEDDING_MODEL = 'gemini-embedding-2';
export const DEFAULT_MODEL = 'gemini-4-hydrogen';
export const DEFAULT_THINKING_LEVEL: ThinkingLevelOption = 'auto';

const STORAGE_KEYS = {
  API_KEYS: 'sourcenotebook_api_keys_v1',
  SELECTED_MODEL: 'sourcenotebook_selected_model_v1',
  THINKING_LEVEL: 'sourcenotebook_thinking_level_v1',
  RETRIEVAL_ENGINE: 'sourcenotebook_retrieval_engine_v1',
  AUTO_MODEL_FALLBACK: 'sourcenotebook_auto_model_fallback_v1',
  FILE_SEARCH_CITATIONS: 'sourcenotebook_file_search_citations_v1',
  STYLE_MODE_CITATIONS: 'sourcenotebook_style_mode_citations_v1',
  VISUAL_PDF_ENABLED: 'sourcenotebook_visual_pdf_enabled_v1',
  STREAMING_ENABLED: 'sourcenotebook_streaming_enabled_v1',
};

export function getStoredApiKeys(): ApiKeyRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.API_KEYS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => {
        if (typeof item === 'string') {
          return {
            id: 'key-' + Math.random().toString(36).substring(2, 9),
            key: item.trim(),
            status: 'active',
            addedAt: Date.now(),
          } as ApiKeyRecord;
        }
        return {
          id: item.id || 'key-' + Math.random().toString(36).substring(2, 9),
          key: String(item.key || '').trim(),
          label: item.label,
          status: item.status || 'active',
          lastError: item.lastError,
          lastUsed: item.lastUsed,
          addedAt: item.addedAt || Date.now(),
        } as ApiKeyRecord;
      }).filter((k) => Boolean(k.key));
    }
  } catch {
    // Ignore storage parse errors
  }
  return [];
}

export function saveStoredApiKeys(keys: ApiKeyRecord[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.API_KEYS, JSON.stringify(keys));
  } catch (err) {
    console.error('Failed to save API keys to localStorage:', err);
  }
}

/**
 * Add one or more keys from raw string (separated by newlines, commas, or spaces)
 */
export function addApiKeys(rawInput: string): { added: number; total: number } {
  const current = getStoredApiKeys();
  const existingSet = new Set(current.map((k) => k.key));
  
  // Split on comma, newline, carriage return, or whitespace
  const candidates = rawInput
    .split(/[\r\n,;\s]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10); // Gemini keys start with AIza... and are ~39 chars

  let addedCount = 0;
  for (const cand of candidates) {
    if (!existingSet.has(cand)) {
      existingSet.add(cand);
      current.push({
        id: 'key-' + Math.random().toString(36).substring(2, 9),
        key: cand,
        status: 'active',
        addedAt: Date.now(),
      });
      addedCount++;
    }
  }

  saveStoredApiKeys(current);
  return { added: addedCount, total: current.length };
}

export function removeApiKey(id: string): ApiKeyRecord[] {
  const current = getStoredApiKeys().filter((k) => k.id !== id);
  saveStoredApiKeys(current);
  return current;
}

export function updateApiKeyStatus(
  id: string,
  status: ApiKeyRecord['status'],
  lastError?: string
): void {
  const current = getStoredApiKeys().map((k) => {
    if (k.id === id) {
      return {
        ...k,
        status,
        lastError,
        lastUsed: Date.now(),
      };
    }
    return k;
  });
  saveStoredApiKeys(current);
}

export function resetAllKeyStatuses(): ApiKeyRecord[] {
  const current = getStoredApiKeys().map((k) => ({
    ...k,
    status: 'active' as const,
    lastError: undefined,
  }));
  saveStoredApiKeys(current);
  return current;
}

/**
 * Picks a random key among available active keys.
 * If excludedIds are provided, avoids them to allow sequential random fallback.
 */
export function pickRandomKey(excludedIds?: Set<string>): ApiKeyRecord | null {
  const allKeys = getStoredApiKeys();
  if (allKeys.length === 0) return null;

  // Prefer active keys not yet attempted in this request
  const candidates = allKeys.filter(
    (k) => (!excludedIds || !excludedIds.has(k.id)) && k.status !== 'invalid'
  );

  if (candidates.length > 0) {
    const randomIndex = Math.floor(Math.random() * candidates.length);
    return candidates[randomIndex];
  }

  // If all non-invalid keys were attempted or rate-limited, fallback to any key not excluded
  const fallbackCandidates = allKeys.filter(
    (k) => !excludedIds || !excludedIds.has(k.id)
  );
  if (fallbackCandidates.length > 0) {
    const randomIndex = Math.floor(Math.random() * fallbackCandidates.length);
    return fallbackCandidates[randomIndex];
  }

  return null;
}

export function getSelectedModel(): string {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEYS.SELECTED_MODEL);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // Ignore storage parse errors
  }
  return DEFAULT_MODEL;
}

export function saveSelectedModel(modelId: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.SELECTED_MODEL, modelId);
  } catch (err) {
    console.error('Failed to save selected model:', err);
  }
}

export function getSelectedThinkingLevel(): ThinkingLevelOption {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEYS.THINKING_LEVEL);
    if (
      saved === 'auto' ||
      saved === 'minimal' ||
      saved === 'low' ||
      saved === 'medium' ||
      saved === 'high'
    ) {
      return saved;
    }
  } catch {
    // Ignore storage parse errors
  }
  return DEFAULT_THINKING_LEVEL;
}

export function saveSelectedThinkingLevel(level: ThinkingLevelOption): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.THINKING_LEVEL, level);
  } catch (err) {
    console.error('Failed to save thinking level:', err);
  }
}

export function getRetrievalEngine(): RetrievalEngineOption {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEYS.RETRIEVAL_ENGINE);
    if (saved === 'hybrid-rag' || saved === 'file-search') return saved;
  } catch {
    // Ignore storage errors
  }
  return 'hybrid-rag';
}

export function saveRetrievalEngine(engine: RetrievalEngineOption): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.RETRIEVAL_ENGINE, engine);
  } catch {
    // Ignore storage errors
  }
}

export function getAutoModelFallback(): boolean {
  try {
    const saved = window.localStorage.getItem(STORAGE_KEYS.AUTO_MODEL_FALLBACK);
    if (saved === 'false') return false;
  } catch {
    // Ignore storage errors
  }
  return true;
}

export function saveAutoModelFallback(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.AUTO_MODEL_FALLBACK, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

function getBoolSetting(key: string, defaultValue: boolean): boolean {
  try {
    const val = window.localStorage.getItem(key);
    if (val === 'true') return true;
    if (val === 'false') return false;
  } catch {
    // Ignore storage errors
  }
  return defaultValue;
}

function saveBoolSetting(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? 'true' : 'false');
  } catch {
    // Ignore storage errors
  }
}

export function getFileSearchCitationsEnabled(): boolean {
  return getBoolSetting(STORAGE_KEYS.FILE_SEARCH_CITATIONS, true);
}

export function saveFileSearchCitationsEnabled(enabled: boolean): void {
  saveBoolSetting(STORAGE_KEYS.FILE_SEARCH_CITATIONS, enabled);
}

export function getStyleModeCitationsEnabled(): boolean {
  return getBoolSetting(STORAGE_KEYS.STYLE_MODE_CITATIONS, false);
}

export function saveStyleModeCitationsEnabled(enabled: boolean): void {
  saveBoolSetting(STORAGE_KEYS.STYLE_MODE_CITATIONS, enabled);
}

export function getVisualPdfEnabled(): boolean {
  return getBoolSetting(STORAGE_KEYS.VISUAL_PDF_ENABLED, true);
}

export function saveVisualPdfEnabled(enabled: boolean): void {
  saveBoolSetting(STORAGE_KEYS.VISUAL_PDF_ENABLED, enabled);
}

export function getStreamingEnabled(): boolean {
  return getBoolSetting(STORAGE_KEYS.STREAMING_ENABLED, true);
}

export function saveStreamingEnabled(enabled: boolean): void {
  saveBoolSetting(STORAGE_KEYS.STREAMING_ENABLED, enabled);
}

export function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 10) return key.slice(0, 3) + '...' + key.slice(-2);
  return key.slice(0, 6) + '...' + key.slice(-4);
}
