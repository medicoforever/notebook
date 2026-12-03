import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  FilePlus2,
  Loader2,
  PanelRightClose,
  Pin,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AudioOverviewFormat,
  AudioOverviewLength,
  Notebook,
  SavedNote,
  StudioArtifact,
  StudioArtifactType,
} from '../types/notebook';
import {
  STUDIO_TYPE_META,
  StudioArtifactViewer,
  StudioTypeIcon,
} from './StudioArtifactViewer';

export interface StudioGenerateRequest {
  type: StudioArtifactType;
  customPrompt?: string;
  audioFormat?: AudioOverviewFormat;
  audioLength?: AudioOverviewLength;
  synthesizeAudio?: boolean;
  quizDifficulty?: 'Easy' | 'Medium' | 'Hard';
  quizCount?: number;
  flashcardDifficulty?: 'Easy' | 'Medium' | 'Hard';
  flashcardCount?: number;
  tableDetailLevel?: 'Summary' | 'Comprehensive';
}

interface StudioPanelProps {
  notebook: Notebook;
  notes: SavedNote[];
  artifacts: StudioArtifact[];
  selectedArtifactId: string | null;
  isGenerating: boolean;
  generatingType: StudioArtifactType | null;
  generationStatus: string;
  generationError: string | null;
  initialFocusPrompt?: string;
  onConsumeInitialFocusPrompt?: () => void;
  onSelectArtifact: (artifactId: string | null) => void;
  onGenerateArtifact: (request: StudioGenerateRequest) => void;
  onCancelGeneration: () => void;
  onDeleteArtifact: (artifactId: string) => void;
  onSaveArtifactToNote: (artifact: StudioArtifact) => void;
  onConvertArtifactToSource: (artifact: StudioArtifact) => void;
  onUpdateArtifact: (
    artifactId: string,
    updater: (prev: StudioArtifact) => StudioArtifact
  ) => void;
  onCollapsePanel?: () => void;
  apiKeyCount: number;
  proxyConfigured: boolean;
  onOpenApiKeyModal: () => void;
}

const STUDIO_TOOLS: Array<{
  type: StudioArtifactType;
  title: string;
  desc: string;
  accentBg: string;
  accentIcon: string;
}> = [
  {
    type: 'audio_overview',
    title: 'Audio Overview',
    desc: '2-host podcast + WAV TTS',
    accentBg: 'bg-blue-50/80 border-blue-200/80',
    accentIcon: 'text-blue-600 bg-blue-100/80',
  },
  {
    type: 'mind_map',
    title: 'Mind Map',
    desc: 'Interactive concept tree',
    accentBg: 'bg-emerald-50/70 border-emerald-200/80',
    accentIcon: 'text-emerald-600 bg-emerald-100/80',
  },
  {
    type: 'flashcards',
    title: 'Flashcards',
    desc: 'Flippable high-yield deck',
    accentBg: 'bg-amber-50/70 border-amber-200/80',
    accentIcon: 'text-amber-600 bg-amber-100/80',
  },
  {
    type: 'quiz',
    title: 'Quiz',
    desc: 'MCQ with explanations',
    accentBg: 'bg-violet-50/70 border-violet-200/80',
    accentIcon: 'text-violet-600 bg-violet-100/80',
  },
  {
    type: 'briefing_doc',
    title: 'Briefing Doc',
    desc: 'Executive synthesis',
    accentBg: 'bg-sky-50/70 border-sky-200/80',
    accentIcon: 'text-sky-600 bg-sky-100/80',
  },
  {
    type: 'study_guide',
    title: 'Study Guide',
    desc: 'Checklist & glossary',
    accentBg: 'bg-indigo-50/70 border-indigo-200/80',
    accentIcon: 'text-indigo-600 bg-indigo-100/80',
  },
  {
    type: 'data_table',
    title: 'Data Table',
    desc: 'Structured CSV / MD grid',
    accentBg: 'bg-teal-50/70 border-teal-200/80',
    accentIcon: 'text-teal-600 bg-teal-100/80',
  },
];

const AUDIO_FORMATS: AudioOverviewFormat[] = [
  'Deep Dive',
  'Brief',
  'Critique',
  'Debate',
  'Lecture',
];
const AUDIO_LENGTHS: AudioOverviewLength[] = ['Short', 'Default', 'Long'];
const DIFFICULTIES = ['Easy', 'Medium', 'Hard'] as const;
const QUANTITY_OPTIONS = [
  { label: 'Fewer', quizCount: 5, flashcardCount: 6 },
  { label: 'Standard', quizCount: 8, flashcardCount: 12 },
  { label: 'More', quizCount: 15, flashcardCount: 20 },
] as const;

export function StudioPanel({
  notebook,
  notes,
  artifacts,
  selectedArtifactId,
  isGenerating,
  generatingType,
  generationStatus,
  generationError,
  initialFocusPrompt,
  onConsumeInitialFocusPrompt,
  onSelectArtifact,
  onGenerateArtifact,
  onCancelGeneration,
  onDeleteArtifact,
  onSaveArtifactToNote,
  onConvertArtifactToSource,
  onUpdateArtifact,
  onCollapsePanel,
  apiKeyCount,
  proxyConfigured,
  onOpenApiKeyModal,
}: StudioPanelProps) {
  const [selectedTool, setSelectedTool] = useState<StudioArtifactType>('audio_overview');
  const [showCustomize, setShowCustomize] = useState(false);
  const [focusPrompt, setFocusPrompt] = useState('');

  // Per-tool customization state
  const [audioFormat, setAudioFormat] = useState<AudioOverviewFormat>('Deep Dive');
  const [audioLength, setAudioLength] = useState<AudioOverviewLength>('Default');
  const [synthesizeAudio, setSynthesizeAudio] = useState(true);
  const [quizQuantityIdx, setQuizQuantityIdx] = useState<number>(1);
  const [quizDifficulty, setQuizDifficulty] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');
  const [flashcardQuantityIdx, setFlashcardQuantityIdx] = useState<number>(1);
  const [flashcardDifficulty, setFlashcardDifficulty] = useState<'Easy' | 'Medium' | 'Hard'>('Medium');
  const [tableDetailLevel, setTableDetailLevel] = useState<'Summary' | 'Comprehensive'>('Comprehensive');

  const [libraryFilter, setLibraryFilter] = useState<'all' | StudioArtifactType>('all');
  const [savedNoteId, setSavedNoteId] = useState<string | null>(null);
  const [convertedSourceId, setConvertedSourceId] = useState<string | null>(null);

  useEffect(() => {
    if (initialFocusPrompt && initialFocusPrompt.trim()) {
      setFocusPrompt(initialFocusPrompt.slice(0, 5000));
      setShowCustomize(true);
      onSelectArtifact(null);
      onConsumeInitialFocusPrompt?.();
    }
  }, [initialFocusPrompt, onConsumeInitialFocusPrompt, onSelectArtifact]);

  const selectedArtifact = selectedArtifactId
    ? artifacts.find((a) => a.id === selectedArtifactId) ?? null
    : null;

  const availableFilterTypes = useMemo(() => {
    const present = new Set(artifacts.map((a) => a.type));
    return STUDIO_TOOLS.map((t) => t.type).filter((t) => present.has(t));
  }, [artifacts]);

  const filteredArtifacts = useMemo(() => {
    if (libraryFilter === 'all') return artifacts;
    return artifacts.filter((a) => a.type === libraryFilter);
  }, [artifacts, libraryFilter]);

  useEffect(() => {
    if (libraryFilter !== 'all' && !availableFilterTypes.includes(libraryFilter)) {
      setLibraryFilter('all');
    }
  }, [libraryFilter, availableFilterTypes]);

  const triggerGenerate = (typeOverride?: StudioArtifactType) => {
    if (apiKeyCount === 0 && !proxyConfigured) {
      onOpenApiKeyModal();
      return;
    }
    const targetType = typeOverride ?? selectedTool;
    const trimmedFocus = focusPrompt.trim().slice(0, 5000);
    onGenerateArtifact({
      type: targetType,
      ...(trimmedFocus ? { customPrompt: trimmedFocus } : {}),
      ...(targetType === 'audio_overview'
        ? { audioFormat, audioLength, synthesizeAudio }
        : {}),
      ...(targetType === 'quiz'
        ? {
            quizDifficulty,
            quizCount: QUANTITY_OPTIONS[quizQuantityIdx]?.quizCount ?? 8,
          }
        : {}),
      ...(targetType === 'flashcards'
        ? {
            flashcardDifficulty,
            flashcardCount: QUANTITY_OPTIONS[flashcardQuantityIdx]?.flashcardCount ?? 12,
          }
        : {}),
      ...(targetType === 'data_table' ? { tableDetailLevel } : {}),
    });
  };

  if (selectedArtifact) {
    return (
      <aside
        aria-label="Studio artifact viewer"
        className="h-full bg-white border border-slate-200/90 rounded-2xl flex flex-col overflow-hidden"
      >
        <StudioArtifactViewer
          artifact={selectedArtifact}
          sources={notebook.sources}
          notes={notes}
          archiveMode={notebook.archiveMode}
          apiKeyCount={apiKeyCount}
          proxyConfigured={proxyConfigured}
          onOpenApiKeyModal={onOpenApiKeyModal}
          onBack={() => onSelectArtifact(null)}
          onDeleteArtifact={onDeleteArtifact}
          onSaveArtifactToNote={onSaveArtifactToNote}
          onConvertArtifactToSource={onConvertArtifactToSource}
          onUpdateArtifact={onUpdateArtifact}
        />
      </aside>
    );
  }

  const activeToolMeta = STUDIO_TOOLS.find((t) => t.type === selectedTool) ?? STUDIO_TOOLS[0];

  return (
    <aside
      aria-label="Studio"
      className="h-full bg-white border border-slate-200/90 rounded-2xl flex flex-col overflow-hidden"
    >
      {/* Studio Header */}
      <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#1A73E8] shrink-0" />
          <h2 className="text-[15px] font-semibold text-slate-900">Studio</h2>
          {artifacts.length > 0 && (
            <span className="px-1.5 py-0.5 rounded-full text-[10.5px] font-semibold bg-slate-100 text-slate-600 tabular-nums">
              {artifacts.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setShowCustomize((prev) => !prev)}
            aria-expanded={showCustomize}
            title="Customize focus prompt & format options"
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11.5px] font-medium transition-colors ${
              showCustomize
                ? 'bg-[#E8F0FE] text-[#1A73E8]'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Customize</span>
          </button>

          {onCollapsePanel && (
            <button
              type="button"
              onClick={onCollapsePanel}
              aria-label="Collapse Studio panel"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
            >
              <PanelRightClose className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Scrollable Studio Body */}
      <div className="flex-1 overflow-y-auto notebook-scroll p-3.5 space-y-4">
        {/* 2-Column Tool Launcher Grid */}
        <section aria-label="Create Studio artifacts" className="space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            {STUDIO_TOOLS.map((tool) => {
              const isSelected = selectedTool === tool.type;
              const isToolBusy = isGenerating && generatingType === tool.type;
              return (
                <div
                  key={tool.type}
                  className={`rounded-xl border p-2.5 transition-all flex flex-col justify-between gap-2 ${
                    isSelected
                      ? 'border-[#1A73E8] bg-[#F4F8FE] ring-1 ring-[#1A73E8]/25'
                      : 'border-slate-200/90 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTool(tool.type);
                        setShowCustomize(true);
                      }}
                      aria-label={`Customize ${tool.title}`}
                      className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${tool.accentIcon}`}
                    >
                      {isToolBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <StudioTypeIcon type={tool.type} className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => {
                        setSelectedTool(tool.type);
                        triggerGenerate(tool.type);
                      }}
                      title={`Generate ${tool.title}`}
                      className="px-2 py-0.5 rounded-md text-[10.5px] font-semibold bg-white border border-slate-200 text-slate-700 hover:border-[#1A73E8] hover:text-[#1A73E8] disabled:opacity-45 transition-colors"
                    >
                      {isToolBusy ? 'Running' : 'Generate'}
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTool(tool.type);
                      setShowCustomize(true);
                    }}
                    className="text-left w-full focus-visible:outline-none"
                  >
                    <p className="text-xs font-semibold text-slate-900 leading-tight">
                      {tool.title}
                    </p>
                    <p className="text-[10.5px] text-slate-500 mt-0.5 leading-snug line-clamp-1">
                      {tool.desc}
                    </p>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Customize Drawer for Active Studio Tool */}
          {showCustomize && (
            <div className="rounded-xl border border-[#1A73E8]/30 bg-[#F8FAFC] p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <StudioTypeIcon type={selectedTool} className="w-3.5 h-3.5 text-[#1A73E8]" />
                  <span>{activeToolMeta.title} Options</span>
                </span>
                <button
                  type="button"
                  onClick={() => setShowCustomize(false)}
                  aria-label="Close customize options"
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {selectedTool === 'audio_overview' && (
                <div className="space-y-2.5">
                  <div>
                    <p className="text-[11px] font-medium text-slate-600 mb-1">Format</p>
                    <div className="flex flex-wrap gap-1">
                      {AUDIO_FORMATS.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          onClick={() => setAudioFormat(fmt)}
                          className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                            audioFormat === fmt
                              ? 'bg-white border-[#1A73E8] text-[#1A73E8] shadow-xs font-semibold'
                              : 'bg-white/70 border-slate-200 text-slate-600 hover:bg-white'
                          }`}
                        >
                          {fmt}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="text-[11px] font-medium text-slate-600 mb-1">Length</p>
                    <div className="grid grid-cols-3 gap-1">
                      {AUDIO_LENGTHS.map((len) => (
                        <button
                          key={len}
                          type="button"
                          onClick={() => setAudioLength(len)}
                          className={`py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                            audioLength === len
                              ? 'bg-white border-[#1A73E8] text-[#1A73E8] shadow-xs font-semibold'
                              : 'bg-white/70 border-slate-200 text-slate-600 hover:bg-white'
                          }`}
                        >
                          {len}
                        </button>
                      ))}
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-[11.5px] text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={synthesizeAudio}
                      onChange={(e) => setSynthesizeAudio(e.target.checked)}
                      className="rounded border-slate-300 accent-[#1A73E8]"
                    />
                    <span>Synthesize multi-speaker WAV audio (TTS)</span>
                  </label>
                </div>
              )}

              {(selectedTool === 'quiz' || selectedTool === 'flashcards') && (
                <div className="space-y-2.5">
                  <div>
                    <p className="text-[11px] font-medium text-slate-600 mb-1">
                      Number of {selectedTool === 'quiz' ? 'questions' : 'cards'}
                    </p>
                    <div className="grid grid-cols-3 gap-1">
                      {QUANTITY_OPTIONS.map((opt, idx) => {
                        const active =
                          (selectedTool === 'quiz'
                            ? quizQuantityIdx
                            : flashcardQuantityIdx) === idx;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() =>
                              selectedTool === 'quiz'
                                ? setQuizQuantityIdx(idx)
                                : setFlashcardQuantityIdx(idx)
                            }
                            className={`py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                              active
                                ? 'bg-white border-[#1A73E8] text-[#1A73E8] shadow-xs font-semibold'
                                : 'bg-white/70 border-slate-200 text-slate-600 hover:bg-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <p className="text-[11px] font-medium text-slate-600 mb-1">Difficulty</p>
                    <div className="grid grid-cols-3 gap-1">
                      {DIFFICULTIES.map((diff) => {
                        const active =
                          (selectedTool === 'quiz'
                            ? quizDifficulty
                            : flashcardDifficulty) === diff;
                        return (
                          <button
                            key={diff}
                            type="button"
                            onClick={() =>
                              selectedTool === 'quiz'
                                ? setQuizDifficulty(diff)
                                : setFlashcardDifficulty(diff)
                            }
                            className={`py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                              active
                                ? 'bg-white border-[#1A73E8] text-[#1A73E8] shadow-xs font-semibold'
                                : 'bg-white/70 border-slate-200 text-slate-600 hover:bg-white'
                            }`}
                          >
                            {diff}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {selectedTool === 'data_table' && (
                <div>
                  <p className="text-[11px] font-medium text-slate-600 mb-1">Detail Level</p>
                  <div className="grid grid-cols-2 gap-1">
                    {(['Summary', 'Comprehensive'] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => setTableDetailLevel(lvl)}
                        className={`py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                          tableDetailLevel === lvl
                            ? 'bg-white border-[#1A73E8] text-[#1A73E8] shadow-xs font-semibold'
                            : 'bg-white/70 border-slate-200 text-slate-600 hover:bg-white'
                        }`}
                      >
                        {lvl}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Focus Prompt (max 5000 chars) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <label htmlFor="studio-focus-prompt" className="font-medium text-slate-600">
                    Focus prompt (optional)
                  </label>
                  <span className="text-slate-400 tabular-nums">
                    {focusPrompt.length.toLocaleString()} / 5,000
                  </span>
                </div>
                <textarea
                  id="studio-focus-prompt"
                  rows={3}
                  maxLength={5000}
                  value={focusPrompt}
                  onChange={(e) => setFocusPrompt(e.target.value)}
                  placeholder="Optional: specify focus topics, differential pairs, or clinical pitfalls..."
                  className="w-full p-2 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 resize-none focus:outline-none focus:border-[#1A73E8]"
                />
              </div>

              <button
                type="button"
                disabled={isGenerating}
                onClick={() => triggerGenerate()}
                className="w-full py-2 px-3 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {isGenerating ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Generating...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate {activeToolMeta.title}</span>
                  </>
                )}
              </button>
            </div>
          )}

          {/* Generation Status Banner */}
          {isGenerating && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-[#1A73E8]/30 bg-[#F0F4FB] px-3 py-2.5 flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Loader2 className="w-4 h-4 text-[#1A73E8] animate-spin shrink-0" />
                <span className="text-xs font-medium text-[#0B57D0] truncate">
                  {generationStatus || 'Generating Studio artifact...'}
                </span>
              </div>
              <button
                type="button"
                onClick={onCancelGeneration}
                className="px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 shrink-0"
              >
                Cancel
              </button>
            </div>
          )}

          {generationError && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50/80 px-3 py-2.5 text-xs text-red-900 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
              <span className="leading-snug">{generationError}</span>
            </div>
          )}
        </section>

        {/* Artifact Library */}
        <section aria-label="Generated Studio artifacts" className="space-y-2.5 pt-1 border-t border-slate-100">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Saved Artifacts ({artifacts.length})
            </h3>
          </div>

          {availableFilterTypes.length > 1 && (
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setLibraryFilter('all')}
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium border transition-colors ${
                  libraryFilter === 'all'
                    ? 'bg-[#E8F0FE] text-[#1A73E8] border-[#1A73E8]/35 font-semibold'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                All
              </button>
              {availableFilterTypes.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setLibraryFilter(t)}
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium border transition-colors ${
                    libraryFilter === t
                      ? 'bg-[#E8F0FE] text-[#1A73E8] border-[#1A73E8]/35 font-semibold'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {STUDIO_TYPE_META[t].label}
                </button>
              ))}
            </div>
          )}

          {filteredArtifacts.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-5 text-center space-y-1.5">
              <p className="text-xs font-medium text-slate-700">
                No Studio outputs yet for {notebook.title}
              </p>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Generate an Audio Overview, Mind Map, Flashcards, Quiz, Briefing Doc, Study Guide, or Data Table grounded in your sources &amp; notes.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredArtifacts.map((artifact) => {
                const meta = STUDIO_TYPE_META[artifact.type];
                return (
                  <div
                    key={artifact.id}
                    className="group rounded-xl border border-slate-200/90 bg-white hover:border-[#1A73E8]/45 hover:bg-[#F8FAFF] transition-colors p-3 space-y-2"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectArtifact(artifact.id)}
                      className="w-full text-left flex items-start gap-2.5 focus-visible:outline-none"
                    >
                      <span
                        className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${meta.badgeClass}`}
                      >
                        <StudioTypeIcon type={artifact.type} className="w-3.5 h-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] font-semibold text-slate-900 truncate">
                          {artifact.title}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate mt-0.5">
                          {artifact.subtitle || meta.label}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {new Date(artifact.createdAt).toLocaleDateString()}
                      </span>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            onSaveArtifactToNote(artifact);
                            setSavedNoteId(artifact.id);
                            window.setTimeout(() => setSavedNoteId(null), 1600);
                          }}
                          title="Save to Note"
                          aria-label={`Save ${artifact.title} to Note`}
                          className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                        >
                          {savedNoteId === artifact.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Pin className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onConvertArtifactToSource(artifact);
                            setConvertedSourceId(artifact.id);
                            window.setTimeout(() => setConvertedSourceId(null), 1600);
                          }}
                          title="Convert to Source"
                          aria-label={`Convert ${artifact.title} to Source`}
                          className="p-1 rounded-md text-slate-400 hover:text-[#1A73E8] hover:bg-[#E8F0FE]/70 transition-colors"
                        >
                          {convertedSourceId === artifact.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <FilePlus2 className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => onDeleteArtifact(artifact.id)}
                          title="Delete artifact"
                          aria-label={`Delete ${artifact.title}`}
                          className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
