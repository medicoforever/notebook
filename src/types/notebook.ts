export type SourceType = 'text' | 'file' | 'pdf' | 'url';

export interface SourcePassage {
  id: string;
  index: number;
  text: string;
}

export interface SourceGuide {
  summary: string;
  keyTopics: string[];
}

export interface Source {
  id: string;
  title: string;
  type: SourceType;
  content: string;
  passages: SourcePassage[];
  url?: string;
  fileName?: string;
  customInstructions: string;
  sourceGuide?: SourceGuide;
  selected: boolean;
  wordCount: number;
  addedAt: string;
  fileSearchStore?: {
    storeName: string;
    ownerKeyId: string;
    indexedAt: string;
  };
}

export type GoalPreset = 'default' | 'learning-guide' | 'custom';
export type ResponseLength = 'default' | 'longer' | 'shorter';

export interface CustomInstructionsConfig {
  goalPreset: GoalPreset;
  customText: string;
  responseLength: ResponseLength;
}

export interface Citation {
  index: number;
  sourceId: string;
  sourceTitle: string;
  passageId: string;
  exactQuote: string;
  explanation?: string;
}

export type RetrievalMode = 'long-context' | 'hybrid-rag' | 'file-search';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations?: Citation[];
  insufficientContext?: boolean;
  usedSourceCount?: number;
  retrievalMode?: RetrievalMode;
  passagesUsed?: number;
  totalPassages?: number;
  modelUsed?: string;
  retrievalNote?: string;
  citedSources?: Source[];
  createdAt: string;
  error?: string;
}

export type ArchiveModalityFilter = 'auto' | 'MRI' | 'CT' | 'US' | 'ALL';

export interface ArchiveModeConfig {
  enabled: boolean;
  modalityFilter: ArchiveModalityFilter;
  storeIds?: string[];
  metadataFilter?: string;
  extraNotebookIds?: string[];
}

export interface Notebook {
  id: string;
  title: string;
  category?: string;
  sourceCount?: number;
  reportCount?: number;
  charCount?: number;
  dataPath?: string;
  summary: string;
  suggestedQuestions: string[];
  sources: Source[];
  messages: ChatMessage[];
  customInstructions: CustomInstructionsConfig;
  archiveMode?: ArchiveModeConfig;
  createdAt: string;
  updatedAt: string;
}

export interface ActiveCitationFocus {
  sourceId: string;
  passageId: string;
  exactQuote: string;
  citationIndex: number;
  nonce: number;
}
