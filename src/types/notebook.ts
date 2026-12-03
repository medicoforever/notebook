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
  score?: number;
  chunkId?: string;
  answerSpan?: {
    start: number;
    end: number;
  };
}

export type RetrievalMode = 'long-context' | 'hybrid-rag' | 'file-search';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  thoughtSummary?: string;
  feedback?: {
    rating: 'up' | 'down';
    reason?: string;
  };
  citations?: Citation[];
  insufficientContext?: boolean;
  usedSourceCount?: number;
  retrievalMode?: RetrievalMode;
  passagesUsed?: number;
  totalPassages?: number;
  modelUsed?: string;
  retrievalNote?: string;
  citedSources?: Source[];
  referencedSources?: Source[];
  followUpQuestions?: string[];
  createdAt: string;
  error?: string;
}

export interface SavedNote {
  id: string;
  notebookId: string;
  title: string;
  content: string;
  isReadOnlyCited: boolean;
  citations?: Citation[];
  citedSources?: Source[];
  createdAt: string;
  updatedAt: string;
}

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface ArchiveSearchHit {
  id: string;
  title: string;
  snippet: string;
  fullText: string;
  storeId: string;
  notebookTitle: string;
  score?: number;
  source: Source;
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

export type StudioArtifactType =
  | 'audio_overview'
  | 'briefing_doc'
  | 'study_guide'
  | 'quiz'
  | 'flashcards'
  | 'mind_map'
  | 'data_table';

export type AudioOverviewFormat = 'Deep Dive' | 'Brief' | 'Critique' | 'Debate' | 'Lecture';
export type AudioOverviewLength = 'Short' | 'Default' | 'Long';

export interface StudioQuizItem {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  hint?: string;
}

export interface StudioFlashcardItem {
  id: string;
  front: string;
  back: string;
  tag?: string;
}

export interface StudioMindMapNode {
  id: string;
  label: string;
  summary?: string;
  children?: StudioMindMapNode[];
}

export interface StudioDataTable {
  columns: string[];
  rows: string[][];
}

export interface StudioAudioTurn {
  speaker: 'Host A' | 'Host B' | string;
  text: string;
}

export interface StudioAudioChapter {
  title: string;
  summary?: string;
  startSec?: number;
  endSec?: number;
}

export interface StudioArtifact {
  id: string;
  notebookId: string;
  type: StudioArtifactType;
  title: string;
  subtitle: string;
  createdAt: string;
  markdownContent?: string;
  quizItems?: StudioQuizItem[];
  flashcardItems?: StudioFlashcardItem[];
  mindMapRoot?: StudioMindMapNode;
  tableData?: StudioDataTable;
  audioFormat?: AudioOverviewFormat;
  audioScript?: StudioAudioTurn[];
  audioTranscript?: string;
  audioChapters?: StudioAudioChapter[];
  audioDataUrl?: string;
  audioDurationSec?: number;
  error?: string;
}
