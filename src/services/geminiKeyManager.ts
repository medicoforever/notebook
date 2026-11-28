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

export const AVAILABLE_MODELS: ModelOption[] = [
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    description: 'Flagship reasoning & deep source comprehension (Default)',
    badge: 'Flagship',
    recommended: true,
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    description: 'Next-generation frontier reasoning & multimodal architecture',
    badge: 'Next-Gen',
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    description: 'Ultra-fast low-latency responses with strong grounding accuracy',
    badge: 'Fast',
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    description: 'High-speed synthesis and balanced source citations',
    badge: 'Stable',
  },
  {
    id: 'gemini-robotics-er-2-preview',
    name: 'Gemini Robotics ER 2 Preview',
    description: 'Embodied reasoning & specialized spatial/structural queries',
    badge: 'Specialized',
  },
  {
    id: 'gemini-3-flash-preview',
    name: 'Gemini 3 Flash Preview',
    description: 'Early-access high throughput research preview',
    badge: 'Preview',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite',
    description: 'Extremely lightweight, lowest latency, high throughput',
    badge: 'Lite',
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    description: 'Proven production workhorse model',
  },
  {
    id: 'gemini-2.5-pro',
    name: 'Gemini 2.5 Pro',
    description: 'Deep analytical research and long synthesis',
  },
];

export const RAG_EMBEDDING_MODEL = 'gemini-embedding-2';
export const DEFAULT_MODEL = 'gemini-4-hydrogen';

const STORAGE_KEYS = {
  API_KEYS: 'sourcenotebook_api_keys_v1',
  SELECTED_MODEL: 'sourcenotebook_selected_model_v1',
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

export function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 10) return key.slice(0, 3) + '...' + key.slice(-2);
  return key.slice(0, 6) + '...' + key.slice(-4);
}
