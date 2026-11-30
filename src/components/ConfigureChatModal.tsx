import React, { useEffect, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { ModelSelector } from './ModelSelector';
import { RetrievalSpectrumSection } from './RetrievalSpectrumSection';
import {
  AVAILABLE_MODELS,
  AgenticRetrievalConfig,
  getAgenticRetrievalConfig,
  getAutoModelFallback,
  getFileSearchCitationsEnabled,
  getRetrievalEngine,
  getRetrievalTuningConfig,
  getStreamingEnabled,
  getStyleModeCitationsEnabled,
  getVisualPdfEnabled,
  RetrievalEngineOption,
  RetrievalTuningConfig,
  saveAgenticRetrievalConfig,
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
  onClose: () => void;
}

export function ConfigureChatModal({ isOpen, onClose }: ConfigureChatModalProps) {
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
  const [agenticCfg, setAgenticCfg] = useState<AgenticRetrievalConfig>(
    getAgenticRetrievalConfig()
  );

  useEffect(() => {
    if (!isOpen) return;
    setRetrievalEngine(getRetrievalEngine());
    setAutoFallback(getAutoModelFallback());
    setStreamingEnabled(getStreamingEnabled());
    setFileSearchCitations(getFileSearchCitationsEnabled());
    setStyleModeCitations(getStyleModeCitationsEnabled());
    setVisualPdfEnabled(getVisualPdfEnabled());
    setRetrievalTuning(getRetrievalTuningConfig());
    setAgenticCfg(getAgenticRetrievalConfig());

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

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
              Tuning &amp; Model Settings
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Adjust reasoning model, thinking depth, Retrieval Complexity Spectrum, streaming, and citation behavior.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tuning settings dialog"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto notebook-scroll space-y-5">
          <div className="space-y-3 p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#1A73E8]" />
                  Gemini Reasoning Model
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Select the reasoning model &amp; thinking level (response length is locked to longer detailed mode).
                </p>
              </div>
              <ModelSelector />
            </div>

            <div className="pt-2 border-t border-slate-200/70 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-medium text-slate-800">RAG Retrieval Engine</p>
                  <p className="text-[11px] text-slate-500">
                    Multi-Key Hybrid RAG ranks retrieved reports with gemini-embedding-2; File Search queries direct store chunks.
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

              {/* Optional Agentic Retrieval System */}
              <div className="p-3 rounded-xl border border-slate-200 bg-white space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-800">
                      Optional Agentic Retrieval Inspector (Default OFF)
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                      Evaluates Round 1 retrieved samples against your findings; if coverage or terminology looks weak, expands resident phrasing into consultant queries and runs corrective re-retrieval before answering.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Enable Agentic Retrieval Inspector"
                    checked={agenticCfg.enabled}
                    onChange={(e) => {
                      const next: AgenticRetrievalConfig = {
                        ...agenticCfg,
                        enabled: e.target.checked,
                      };
                      setAgenticCfg(next);
                      saveAgenticRetrievalConfig(next);
                    }}
                    className="w-4 h-4 mt-0.5 rounded border-slate-300 text-[#1A73E8] focus:ring-[#1A73E8] shrink-0 cursor-pointer"
                  />
                </div>

                {agenticCfg.enabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-slate-100">
                    <label className="block text-[11px] text-slate-700 space-y-1">
                      <span className="font-medium text-slate-600 block">
                        Inspector &amp; Query Agent Model
                      </span>
                      <select
                        value={agenticCfg.agentModel}
                        onChange={(e) => {
                          const next: AgenticRetrievalConfig = {
                            ...agenticCfg,
                            agentModel: e.target.value,
                          };
                          setAgenticCfg(next);
                          saveAgenticRetrievalConfig(next);
                        }}
                        className="w-full h-8 px-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#1A73E8]"
                      >
                        <option value="auto">Auto (Fast Flash Grader)</option>
                        <option value="selected">Match Active Reasoning Model</option>
                        {AVAILABLE_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    <div className="text-[11px] text-slate-700 space-y-1">
                      <span className="font-medium text-slate-600 block">
                        Max Corrective Rounds
                      </span>
                      <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 rounded-lg">
                        {([1, 2] as const).map((rounds) => (
                          <button
                            key={rounds}
                            type="button"
                            onClick={() => {
                              const next: AgenticRetrievalConfig = {
                                ...agenticCfg,
                                maxRefinementRounds: rounds,
                              };
                              setAgenticCfg(next);
                              saveAgenticRetrievalConfig(next);
                            }}
                            className={`py-1 rounded-md text-[11px] font-medium transition-colors ${
                              agenticCfg.maxRefinementRounds === rounds
                                ? 'bg-white text-[#1A73E8] shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {rounds === 1 ? '1 Extra Round' : '2 Deep Rounds'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="pt-2 border-t border-slate-200/70 space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">
                  Experience Settings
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
                  <span>Visual PDF page viewer preference</span>
                </label>
              </div>
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2 text-sm font-medium bg-[#1A73E8] hover:bg-[#1557B0] text-white rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
