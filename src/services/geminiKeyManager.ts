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
export type RetrievalSpectrumPreset = 'auto' | 'focused' | 'balanced' | 'exhaustive' | 'custom';
export type RrfBalanceMode = 'semantic-heavy' | 'balanced' | 'keyword-heavy';

export interface RetrievalTuningConfig {
  preset: RetrievalSpectrumPreset;
  maxCandidates: number;
  maxSubQueries: number;
  perFindingLexicalCap: number;
  charBudget: number;
  neighborWindow: 0 | 1 | 2;
  rrfBalance: RrfBalanceMode;
  fileSearchTopK: number;
  longContextBypassChars: number;
  passageChunkSize: 600 | 900 | 1200 | 1500;
}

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
    description: 'Gemini 4 generation model (Paid tier quota)',
  },
  {
    id: 'gemini-2.5-flash',
    name: 'Gemini 2.5 Flash',
    description: 'Reliable high-quota File Search retriever & balanced Flash',
    badge: 'FS Reliable',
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
  RETRIEVAL_TUNING: 'sourcenotebook_retrieval_tuning_v1',
  AGENTIC_RETRIEVAL: 'sourcenotebook_agentic_retrieval_v1',
  ARCHIVE_PROXY: 'sourcenotebook_archive_proxy_v1',
};

export interface AgenticRetrievalConfig {
  enabled: boolean; // Default OFF
  agentModel: string; // 'auto' | 'selected' | explicit Gemini model ID
  maxRefinementRounds: 1 | 2;
  enableHyDE: boolean; // Hypothetical consultant report + lexicon query expansion
  enableWholeReportContinuity: boolean; // Report boundary stitching + continuation re-fetch + wider 180k context
  enableHybridArchiveFusion: boolean; // Client BM25 + Synonym Bridge + gemini-embedding-2 + RRF over File Search pools
  enableLlmReranking: boolean; // Listwise RankGPT-style joint candidate screening
  enableCragLoop: boolean; // Pre-draft CRAG gap evaluation & corrective query loop
  enablePostDraftSelfRag: boolean; // Post-draft verification against findings + optional repair hop
}

export const DEFAULT_AGENTIC_RETRIEVAL: AgenticRetrievalConfig = {
  enabled: false,
  agentModel: 'auto',
  maxRefinementRounds: 1,
  enableHyDE: true,
  enableWholeReportContinuity: true,
  enableHybridArchiveFusion: true,
  enableLlmReranking: true,
  enableCragLoop: true,
  enablePostDraftSelfRag: false,
};

export const DEFAULT_ARCHIVE_PROXY_URL =
  'https://sourcenotebook-archive-proxy.medicoforever.workers.dev';

export interface ArchiveProxyConfig {
  workerUrl: string;
  passcode: string;
  preferOwnKeyForSynthesis: boolean;
}

export const DEFAULT_ARCHIVE_PROXY: ArchiveProxyConfig = {
  workerUrl: DEFAULT_ARCHIVE_PROXY_URL,
  passcode: '',
  preferOwnKeyForSynthesis: true,
};

export const RETRIEVAL_SPECTRUM_PRESETS: Record<
  Exclude<RetrievalSpectrumPreset, 'custom'>,
  Omit<RetrievalTuningConfig, 'preset' | 'longContextBypassChars' | 'passageChunkSize'> & {
    label: string;
    shortDesc: string;
    whenToUse: string;
    outputImpact: string;
  }
> = {
  auto: {
    label: 'Auto Adaptive',
    shortDesc: 'Auto-scales by query length & finding count',
    whenToUse:
      'Best default for mixed notebooks: keeps 1–2 finding queries fast while automatically widening search for 10+ finding MRI/CT reports.',
    outputImpact:
      'Inspects decomposed clinical findings and exact codes/measurements, scaling candidate pool, 55k–95k character budget, and File Search topK (28–40) on complex prompts.',
    maxCandidates: 80,
    maxSubQueries: 20,
    perFindingLexicalCap: 12,
    charBudget: 90_000,
    neighborWindow: 1,
    rrfBalance: 'balanced',
    fileSearchTopK: 40,
  },
  focused: {
    label: 'Focused · Simple',
    shortDesc: '1–3 findings · Tight & fast',
    whenToUse:
      'Short single-pathology lookups or simple Q&A where pulling too many unrelated templates would distract the model.',
    outputImpact:
      'Shortlists fewer candidates (45) for lower latency, pulls broader ±2 neighbors around top matches (35k char cap, topK 20), and favors semantic phrasing for rough resident descriptions.',
    maxCandidates: 45,
    maxSubQueries: 6,
    perFindingLexicalCap: 15,
    charBudget: 35_000,
    neighborWindow: 2,
    rrfBalance: 'semantic-heavy',
    fileSearchTopK: 20,
  },
  balanced: {
    label: 'Balanced',
    shortDesc: '4–9 findings · Standard mix',
    whenToUse:
      'Moderate multi-part reports or general multi-document questions needing equal weight between meaning and exact medical terms.',
    outputImpact:
      'Sends 75 shortlisted passages to gemini-embedding-2 across up to 14 finding lines with ±1 surrounding context chunks (65k char cap, topK 30).',
    maxCandidates: 75,
    maxSubQueries: 14,
    perFindingLexicalCap: 10,
    charBudget: 65_000,
    neighborWindow: 1,
    rrfBalance: 'balanced',
    fileSearchTopK: 30,
  },
  exhaustive: {
    label: 'Exhaustive · Complex',
    shortDesc: '10–25+ findings · 50 PDFs',
    whenToUse:
      'Dense multi-pathology reports (e.g., shoulder MRI + labrum + clinical history + AC joint measurements) or large multi-source notebooks.',
    outputImpact:
      'Widens Stage-1 shortlist to 150 candidates across up to 24 findings, prioritizes exact medical acronyms/measurements, and allocates 105k chars (topK 45) so rare findings are never starved.',
    maxCandidates: 150,
    maxSubQueries: 24,
    perFindingLexicalCap: 12,
    charBudget: 105_000,
    neighborWindow: 1,
    rrfBalance: 'keyword-heavy',
    fileSearchTopK: 45,
  },
};

export const DEFAULT_RETRIEVAL_TUNING: RetrievalTuningConfig = {
  preset: 'auto',
  maxCandidates: 80,
  maxSubQueries: 20,
  perFindingLexicalCap: 12,
  charBudget: 90_000,
  neighborWindow: 1,
  rrfBalance: 'balanced',
  fileSearchTopK: 40,
  longContextBypassChars: 95_000,
  passageChunkSize: 900,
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
  return getBoolSetting(STORAGE_KEYS.STYLE_MODE_CITATIONS, true);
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

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? Math.round(val) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function getRetrievalTuningConfig(): RetrievalTuningConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.RETRIEVAL_TUNING);
    if (!raw) return { ...DEFAULT_RETRIEVAL_TUNING };
    const parsed = JSON.parse(raw) as Partial<RetrievalTuningConfig>;
    const preset: RetrievalSpectrumPreset =
      parsed.preset === 'auto' ||
      parsed.preset === 'focused' ||
      parsed.preset === 'balanced' ||
      parsed.preset === 'exhaustive' ||
      parsed.preset === 'custom'
        ? parsed.preset
        : 'auto';
    const neighborWindow: 0 | 1 | 2 =
      parsed.neighborWindow === 0 || parsed.neighborWindow === 1 || parsed.neighborWindow === 2
        ? parsed.neighborWindow
        : DEFAULT_RETRIEVAL_TUNING.neighborWindow;
    const rrfBalance: RrfBalanceMode =
      parsed.rrfBalance === 'semantic-heavy' ||
      parsed.rrfBalance === 'balanced' ||
      parsed.rrfBalance === 'keyword-heavy'
        ? parsed.rrfBalance
        : DEFAULT_RETRIEVAL_TUNING.rrfBalance;
    const passageChunkSize: 600 | 900 | 1200 | 1500 =
      parsed.passageChunkSize === 600 ||
      parsed.passageChunkSize === 900 ||
      parsed.passageChunkSize === 1200 ||
      parsed.passageChunkSize === 1500
        ? parsed.passageChunkSize
        : DEFAULT_RETRIEVAL_TUNING.passageChunkSize;

    return {
      preset,
      maxCandidates: clampInt(parsed.maxCandidates, 35, 180, DEFAULT_RETRIEVAL_TUNING.maxCandidates),
      maxSubQueries: clampInt(parsed.maxSubQueries, 4, 24, DEFAULT_RETRIEVAL_TUNING.maxSubQueries),
      perFindingLexicalCap: clampInt(
        parsed.perFindingLexicalCap,
        5,
        20,
        DEFAULT_RETRIEVAL_TUNING.perFindingLexicalCap
      ),
      charBudget: clampInt(parsed.charBudget, 12_000, 120_000, DEFAULT_RETRIEVAL_TUNING.charBudget),
      neighborWindow,
      rrfBalance,
      fileSearchTopK: clampInt(parsed.fileSearchTopK, 8, 50, DEFAULT_RETRIEVAL_TUNING.fileSearchTopK),
      longContextBypassChars: clampInt(
        parsed.longContextBypassChars,
        20_000,
        120_000,
        DEFAULT_RETRIEVAL_TUNING.longContextBypassChars
      ),
      passageChunkSize,
    };
  } catch {
    return { ...DEFAULT_RETRIEVAL_TUNING };
  }
}

export function saveRetrievalTuningConfig(config: RetrievalTuningConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEYS.RETRIEVAL_TUNING, JSON.stringify(config));
  } catch {
    // Ignore storage errors
  }
}

export function resetRetrievalTuningConfig(): RetrievalTuningConfig {
  const fresh = { ...DEFAULT_RETRIEVAL_TUNING };
  saveRetrievalTuningConfig(fresh);
  return fresh;
}

export function getAgenticRetrievalConfig(): AgenticRetrievalConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.AGENTIC_RETRIEVAL);
    if (!raw) return { ...DEFAULT_AGENTIC_RETRIEVAL };
    const parsed = JSON.parse(raw) as Partial<AgenticRetrievalConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      agentModel:
        typeof parsed.agentModel === 'string' && parsed.agentModel.trim()
          ? parsed.agentModel.trim()
          : 'auto',
      maxRefinementRounds: parsed.maxRefinementRounds === 2 ? 2 : 1,
      enableHyDE: parsed.enableHyDE !== false,
      enableWholeReportContinuity: parsed.enableWholeReportContinuity !== false,
      enableHybridArchiveFusion: parsed.enableHybridArchiveFusion !== false,
      enableLlmReranking: parsed.enableLlmReranking !== false,
      enableCragLoop: parsed.enableCragLoop !== false,
      enablePostDraftSelfRag: Boolean(parsed.enablePostDraftSelfRag),
    };
  } catch {
    return { ...DEFAULT_AGENTIC_RETRIEVAL };
  }
}

export function saveAgenticRetrievalConfig(config: AgenticRetrievalConfig): void {
  try {
    window.localStorage.setItem(
      STORAGE_KEYS.AGENTIC_RETRIEVAL,
      JSON.stringify({
        enabled: Boolean(config.enabled),
        agentModel: config.agentModel.trim() || 'auto',
        maxRefinementRounds: config.maxRefinementRounds === 2 ? 2 : 1,
        enableHyDE: Boolean(config.enableHyDE),
        enableWholeReportContinuity: Boolean(config.enableWholeReportContinuity),
        enableHybridArchiveFusion: Boolean(config.enableHybridArchiveFusion),
        enableLlmReranking: Boolean(config.enableLlmReranking),
        enableCragLoop: Boolean(config.enableCragLoop),
        enablePostDraftSelfRag: Boolean(config.enablePostDraftSelfRag),
      })
    );
  } catch {
    // Ignore storage errors
  }
}

export function getArchiveProxyConfig(): ArchiveProxyConfig {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.ARCHIVE_PROXY);
    if (!raw) return { ...DEFAULT_ARCHIVE_PROXY };
    const parsed = JSON.parse(raw) as Partial<ArchiveProxyConfig>;
    const savedUrl =
      typeof parsed.workerUrl === 'string' ? parsed.workerUrl.trim().replace(/\/+$/, '') : '';
    return {
      workerUrl: savedUrl || DEFAULT_ARCHIVE_PROXY_URL,
      passcode: typeof parsed.passcode === 'string' ? parsed.passcode : '',
      preferOwnKeyForSynthesis: parsed.preferOwnKeyForSynthesis !== false,
    };
  } catch {
    return { ...DEFAULT_ARCHIVE_PROXY };
  }
}

export function saveArchiveProxyConfig(config: ArchiveProxyConfig): void {
  try {
    const cleanUrl = config.workerUrl.trim().replace(/\/+$/, '') || DEFAULT_ARCHIVE_PROXY_URL;
    const clean: ArchiveProxyConfig = {
      workerUrl: cleanUrl,
      passcode: config.passcode.trim(),
      preferOwnKeyForSynthesis: config.preferOwnKeyForSynthesis,
    };
    window.localStorage.setItem(STORAGE_KEYS.ARCHIVE_PROXY, JSON.stringify(clean));
  } catch {
    // Ignore storage errors
  }
}

export function clearArchiveProxyConfig(): void {
  saveArchiveProxyConfig({ ...DEFAULT_ARCHIVE_PROXY });
}

export function isArchiveProxyConfigured(): boolean {
  const cfg = getArchiveProxyConfig();
  return /^https?:\/\/.+/i.test(cfg.workerUrl) && cfg.passcode.length > 0;
}

export function hydrateProxyUrlFromLocation(): void {
  try {
    const params = new URLSearchParams(window.location.search);
    const proxyParam = params.get('proxy')?.trim().replace(/\/+$/, '');
    if (proxyParam && /^https?:\/\/.+/i.test(proxyParam)) {
      const existing = getArchiveProxyConfig();
      if (existing.workerUrl !== proxyParam) {
        saveArchiveProxyConfig({ ...existing, workerUrl: proxyParam });
      }
    }
  } catch {
    // Ignore URL parse errors
  }
}

export function maskApiKey(key: string): string {
  if (!key) return '';
  if (key.length <= 10) return key.slice(0, 3) + '...' + key.slice(-2);
  return key.slice(0, 6) + '...' + key.slice(-4);
}
