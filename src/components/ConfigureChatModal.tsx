import React, { useEffect, useState } from 'react';
import { AlertCircle, Check, Sparkles, X } from 'lucide-react';
import type {
  CustomInstructionsConfig,
  GoalPreset,
  ResponseLength,
} from '../types/notebook';
import {
  MAX_CUSTOM_INSTRUCTIONS_LENGTH,
  validateCustomInstructions,
} from '../utils/promptBuilder';
import { ModelSelector } from './ModelSelector';
import { RetrievalSpectrumSection } from './RetrievalSpectrumSection';
import {
  getAutoModelFallback,
  getFileSearchCitationsEnabled,
  getRetrievalEngine,
  getRetrievalTuningConfig,
  getStreamingEnabled,
  getStyleModeCitationsEnabled,
  getVisualPdfEnabled,
  RetrievalEngineOption,
  RetrievalTuningConfig,
  saveAutoModelFallback,
  saveFileSearchCitationsEnabled,
  saveRetrievalEngine,
  saveRetrievalTuningConfig,
  saveStreamingEnabled,
  saveStyleModeCitationsEnabled,
  saveVisualPdfEnabled,
} from '../services/geminiKeyManager';

interface ConfigureChatModalProps {
  isOpen: boolean;
  config: CustomInstructionsConfig;
  onClose: () => void;
  onSave: (nextConfig: CustomInstructionsConfig) => void;
}

const GOAL_OPTIONS: Array<{
  id: GoalPreset;
  label: string;
  description: string;
}> = [
  {
    id: 'default',
    label: 'Default',
    description: 'Best for general-purpose research and exact grounded answers.',
  },
  {
    id: 'learning-guide',
    label: 'Learning Guide',
    description: 'Best for educational content, breaking down concepts step by step.',
  },
  {
    id: 'custom',
    label: 'Custom',
    description: 'Define exact formatting, persona, rules, or extraction instructions.',
  },
];

const LENGTH_OPTIONS: Array<{ id: ResponseLength; label: string }> = [
  { id: 'default', label: 'Default' },
  { id: 'longer', label: 'Longer' },
  { id: 'shorter', label: 'Shorter' },
];

const INSTRUCTION_TEMPLATES = [
  {
    label: 'Exact direct answer',
    text: 'Provide the exact direct answer in the very first sentence using exact figures, terms, and dates from the sources. Follow with concise bullet points citing verbatim evidence. Never speculate.',
  },
  {
    label: 'Strict Q&A extractor',
    text: 'Answer strictly using verbatim facts from the selected sources. Output a short "Direct Answer" followed by "Supporting Evidence" quoting the exact source sentences. If any part is missing from the sources, state "Not stated in sources."',
  },
  {
    label: 'Technical analyst',
    text: 'Respond as a senior technical analyst. Prioritize exact thresholds, architecture names, root causes, and chronological dates. Present comparisons cleanly and flag any contradictions between sources.',
  },
];

export function ConfigureChatModal({
  isOpen,
  config,
  onClose,
  onSave,
}: ConfigureChatModalProps) {
  const [goalPreset, setGoalPreset] = useState<GoalPreset>(config.goalPreset);
  const [customText, setCustomText] = useState<string>(config.customText);
  const [responseLength, setResponseLength] = useState<ResponseLength>(
    config.responseLength
  );
  const [retrievalEngine, setRetrievalEngine] = useState<RetrievalEngineOption>(
    getRetrievalEngine()
  );
  const [autoFallback, setAutoFallback] = useState<boolean>(getAutoModelFallback());
  const [streamingEnabled, setStreamingEnabled] = useState<boolean>(getStreamingEnabled());
  const [fileSearchCitations, setFileSearchCitations] = useState<boolean>(
    getFileSearchCitationsEnabled()
  );
  const [styleModeCitations, setStyleModeCitations] = useState<boolean>(
    getStyleModeCitationsEnabled()
  );
  const [visualPdfEnabled, setVisualPdfEnabled] = useState<boolean>(getVisualPdfEnabled());
  const [retrievalTuning, setRetrievalTuning] = useState<RetrievalTuningConfig>(
    getRetrievalTuningConfig()
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setGoalPreset(config.goalPreset);
    setCustomText(config.customText);
    setResponseLength(config.responseLength);
    setRetrievalEngine(getRetrievalEngine());
    setAutoFallback(getAutoModelFallback());
    setStreamingEnabled(getStreamingEnabled());
    setFileSearchCitations(getFileSearchCitationsEnabled());
    setStyleModeCitations(getStyleModeCitationsEnabled());
    setVisualPdfEnabled(getVisualPdfEnabled());
    setRetrievalTuning(getRetrievalTuningConfig());
    setError(null);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, config, onClose]);

  if (!isOpen) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const candidate: CustomInstructionsConfig = {
      goalPreset,
      customText: customText.trim(),
      responseLength,
    };
    const validationErr = validateCustomInstructions(candidate);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    onSave(candidate);
    onClose();
  };

  const handleReset = () => {
    setGoalPreset('default');
    setCustomText('');
    setResponseLength('default');
    setError(null);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="configure-chat-title"
        className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="configure-chat-title"
              className="text-lg font-semibold text-slate-900"
            >
              Configure chat
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Customize how Gemini reasons over your selected sources and formats exact
              answers.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close configure chat dialog"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form
          onSubmit={handleSave}
          className="p-6 overflow-y-auto notebook-scroll space-y-6"
        >
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Section 1: Conversational Goal / Custom Instructions */}
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-slate-900">
              Define your conversational goal, style, or role
            </legend>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {GOAL_OPTIONS.map((option) => {
                const selected = goalPreset === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setGoalPreset(option.id);
                      setError(null);
                    }}
                    className={`text-left p-3.5 rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                      selected
                        ? 'border-[#1A73E8] bg-[#E8F0FE]/60 text-slate-900'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-sm font-semibold">{option.label}</span>
                      {selected && (
                        <Check className="w-4 h-4 text-[#1A73E8] shrink-0" />
                      )}
                    </div>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      {option.description}
                    </p>
                  </button>
                );
              })}
            </div>

            {goalPreset === 'custom' && (
              <div className="pt-1 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="custom-instructions-textarea"
                    className="text-xs font-medium text-slate-700"
                  >
                    Custom instructions
                  </label>
                  <span className="text-xs text-slate-400 tabular-nums">
                    {customText.length.toLocaleString()} /{' '}
                    {MAX_CUSTOM_INSTRUCTIONS_LENGTH.toLocaleString()}
                  </span>
                </div>
                <textarea
                  id="custom-instructions-textarea"
                  rows={5}
                  value={customText}
                  onChange={(e) => {
                    setCustomText(e.target.value);
                    setError(null);
                  }}
                  placeholder="Describe how Gemini should answer from your sources (e.g. exact tone, answer format, required fields, strict citation behavior)..."
                  className="w-full p-3.5 text-sm leading-relaxed bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15 resize-y"
                />

                <div className="space-y-1.5">
                  <p className="text-[11.5px] text-slate-500">Quick templates</p>
                  <div className="flex flex-wrap gap-2">
                    {INSTRUCTION_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() => {
                          setCustomText(tpl.text);
                          setError(null);
                        }}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
                      >
                        {tpl.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </fieldset>

          {/* Section: Gemini Model & RAG Engine */}
          <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#1A73E8]" />
                  Gemini Reasoning Model
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Select the reasoning model & thinking level (RAG uses gemini-embedding-2).
                </p>
              </div>
              <ModelSelector />
            </div>

            <div className="pt-2 border-t border-slate-200/70 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-slate-800">RAG Retrieval Engine</p>
                  <p className="text-[11px] text-slate-500">
                    Multi-Key Hybrid RAG works across all rotated keys; File Search uses Google’s managed store (tied to 1 key).
                  </p>
                </div>
                <div className="inline-flex p-0.5 bg-slate-200/70 rounded-lg text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setRetrievalEngine('hybrid-rag');
                      saveRetrievalEngine('hybrid-rag');
                    }}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      retrievalEngine === 'hybrid-rag'
                        ? 'bg-white text-[#1A73E8] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Multi-Key Hybrid RAG
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRetrievalEngine('file-search');
                      saveRetrievalEngine('file-search');
                    }}
                    className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                      retrievalEngine === 'file-search'
                        ? 'bg-white text-[#1A73E8] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Gemini File Search API
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={autoFallback}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setAutoFallback(next);
                    saveAutoModelFallback(next);
                  }}
                  className="rounded border-slate-300 text-[#1A73E8] focus:ring-[#1A73E8]"
                />
                <span>
                  Auto-fallback to healthy Flash models if selected model returns 503/429
                </span>
              </label>

              <RetrievalSpectrumSection
                tuning={retrievalTuning}
                retrievalEngine={retrievalEngine}
                onChange={(next) => {
                  setRetrievalTuning(next);
                  saveRetrievalTuningConfig(next);
                }}
              />

              <div className="pt-2 border-t border-slate-200/70 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                  Optional Experience Settings
                </p>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={streamingEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setStreamingEnabled(next);
                      saveStreamingEnabled(next);
                    }}
                    className="rounded border-slate-300 text-[#1A73E8] focus:ring-[#1A73E8]"
                  />
                  <span>Stream responses token-by-token live</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={fileSearchCitations}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setFileSearchCitations(next);
                      saveFileSearchCitationsEnabled(next);
                    }}
                    className="rounded border-slate-300 text-[#1A73E8] focus:ring-[#1A73E8]"
                  />
                  <span>Clickable inline citations in Gemini File Search Mode</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={styleModeCitations}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setStyleModeCitations(next);
                      saveStyleModeCitationsEnabled(next);
                    }}
                    className="rounded border-slate-300 text-[#1A73E8] focus:ring-[#1A73E8]"
                  />
                  <span>Include inline [1], [2] citations in Style / Drafting Mode</span>
                </label>

                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={visualPdfEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setVisualPdfEnabled(next);
                      saveVisualPdfEnabled(next);
                    }}
                    className="rounded border-slate-300 text-[#1A73E8] focus:ring-[#1A73E8]"
                  />
                  <span>Visual PDF page viewer &amp; page-level citation scroll</span>
                </label>
              </div>
            </div>
          </div>

          {/* Section 2: Response Length */}
          <fieldset className="space-y-3">
            <legend className="text-sm font-semibold text-slate-900">
              Choose your response length
            </legend>

            <div className="inline-flex p-1 bg-slate-100 rounded-xl gap-1">
              {LENGTH_OPTIONS.map((opt) => {
                const selected = responseLength === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setResponseLength(opt.id)}
                    className={`px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                      selected
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Footer Actions */}
          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleReset}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] rounded px-1 py-0.5"
            >
              Reset to default
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-sm font-medium bg-[#1A73E8] hover:bg-[#1557B0] text-white rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
              >
                Save
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
