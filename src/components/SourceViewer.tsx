import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Globe,
  SlidersHorizontal,
} from 'lucide-react';
import type { ActiveCitationFocus, Source } from '../types/notebook';
import { findQuoteRange } from '../utils/sourceChunking';

interface SourceViewerProps {
  source: Source;
  citationFocus: ActiveCitationFocus | null;
  isLoadingGuide?: boolean;
  onBack: () => void;
  onUpdateSourceInstructions: (sourceId: string, instructions: string) => void;
  onRenameSource: (sourceId: string, newTitle: string) => void;
}

export function SourceViewer({
  source,
  citationFocus,
  isLoadingGuide = false,
  onBack,
  onUpdateSourceInstructions,
  onRenameSource,
}: SourceViewerProps) {
  const [instructionsDraft, setInstructionsDraft] = useState(source.customInstructions);
  const [savedNotice, setSavedNotice] = useState(false);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(source.title);
  const [guideOpen, setGuideOpen] = useState(!citationFocus);
  const passageRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    setInstructionsDraft(source.customInstructions);
    setTitleDraft(source.title);
    setEditingTitle(false);
    setSavedNotice(false);
  }, [source.id, source.customInstructions, source.title]);

  useEffect(() => {
    if (citationFocus && citationFocus.sourceId === source.id) {
      setGuideOpen(false);
      const targetEl = passageRefs.current.get(citationFocus.passageId);
      if (targetEl) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
  }, [citationFocus, source.id]);

  const isDirty = instructionsDraft.trim() !== source.customInstructions.trim();

  const handleSaveInstructions = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSourceInstructions(source.id, instructionsDraft.trim());
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleCommitTitle = () => {
    const trimmed = titleDraft.trim();
    if (trimmed && trimmed !== source.title) {
      onRenameSource(source.id, trimmed);
    } else {
      setTitleDraft(source.title);
    }
    setEditingTitle(false);
  };

  const focusedPassageId =
    citationFocus && citationFocus.sourceId === source.id ? citationFocus.passageId : null;
  const focusedQuote =
    citationFocus && citationFocus.sourceId === source.id ? citationFocus.exactQuote : '';

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Source Viewer Header */}
      <div className="px-4 py-3 border-b border-slate-200/80 flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to sources list"
          className="p-1.5 -ml-1 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>

        <div className="min-w-0 flex-1">
          {editingTitle ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCommitTitle();
              }}
            >
              <label htmlFor="source-title-rename" className="sr-only">
                Source title
              </label>
              <input
                id="source-title-rename"
                type="text"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={handleCommitTitle}
                autoFocus
                className="w-full h-7 px-2 text-sm font-semibold text-slate-900 bg-white border border-[#1A73E8] rounded focus:outline-none"
              />
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              title="Click to rename source"
              className="text-left text-sm font-semibold text-slate-900 hover:text-[#1A73E8] transition-colors truncate block w-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] rounded"
            >
              {source.title}
            </button>
          )}

          <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 tabular-nums">
            <span>{source.type.toUpperCase()}</span>
            <span aria-hidden="true">·</span>
            <span>
              {source.wordCount.toLocaleString()}{' '}
              {source.wordCount === 1 ? 'word' : 'words'}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {source.passages.length}{' '}
              {source.passages.length === 1 ? 'passage' : 'passages'}
            </span>
          </div>
        </div>

        {source.url && (
          <a
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open original website URL"
            className="p-1.5 rounded-lg text-slate-500 hover:text-[#1A73E8] hover:bg-slate-100 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <ExternalLink className="w-4 h-4" />
          </a>
        )}
      </div>

      {/* Scrollable Body: Source Guide + Per-Source Instructions + Full Highlightable Source Text */}
      <div className="flex-1 overflow-y-auto notebook-scroll p-4 space-y-4">
        {/* Authentic NotebookLM Collapsible Source Guide */}
        {(source.sourceGuide || isLoadingGuide) && (
          <section
            aria-label="Source guide"
            className="rounded-xl bg-[#F0F4FB] border border-[#D3E3FD]/80 overflow-hidden"
          >
            <button
              type="button"
              onClick={() => setGuideOpen((prev) => !prev)}
              aria-expanded={guideOpen}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-[#E8F0FE]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1A73E8]"
            >
              <span className="flex items-center gap-1.5 text-xs font-semibold text-[#0B57D0]">
                <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                Source guide
              </span>
              {guideOpen ? (
                <ChevronUp className="w-3.5 h-3.5 text-[#0B57D0]" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5 text-[#0B57D0]" />
              )}
            </button>

            {guideOpen && (
              <div className="px-3.5 pb-3.5 pt-1 space-y-2.5">
                {isLoadingGuide && !source.sourceGuide ? (
                  <div className="space-y-1.5 py-1" aria-label="Generating source guide">
                    <div className="h-3 bg-white/80 rounded w-full animate-pulse" />
                    <div className="h-3 bg-white/80 rounded w-4/5 animate-pulse" />
                  </div>
                ) : source.sourceGuide ? (
                  <>
                    <p className="text-xs leading-relaxed text-slate-700">
                      {source.sourceGuide.summary}
                    </p>
                    {source.sourceGuide.keyTopics.length > 0 && (
                      <div className="text-[11.5px] text-slate-600 leading-relaxed">
                        <span className="font-semibold text-slate-800 mr-1.5">
                          Key topics:
                        </span>
                        {source.sourceGuide.keyTopics.join(' · ')}
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            )}
          </section>
        )}

        {/* Per-Source Custom Instructions */}
        <section
          aria-labelledby="source-instructions-heading"
          className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-3.5"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <label
              id="source-instructions-heading"
              htmlFor="per-source-instructions-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-slate-800"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#1A73E8]" />
              Source instructions
            </label>
            {savedNotice && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <Check className="w-3.5 h-3.5" />
                Saved
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mb-2.5 leading-relaxed">
            Specific rules Gemini must follow whenever answering from this source.
          </p>
          <form onSubmit={handleSaveInstructions} className="space-y-2.5">
            <textarea
              id="per-source-instructions-input"
              rows={3}
              value={instructionsDraft}
              onChange={(e) => setInstructionsDraft(e.target.value)}
              placeholder="e.g. Quote exact metrics verbatim, treat this as the authoritative spec over older notes..."
              className="w-full px-3 py-2 text-xs leading-relaxed text-slate-800 bg-white border border-slate-200 rounded-lg resize-y focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15"
            />
            <div className="flex items-center justify-between gap-2">
              {source.customInstructions && (
                <button
                  type="button"
                  onClick={() => {
                    setInstructionsDraft('');
                    onUpdateSourceInstructions(source.id, '');
                  }}
                  className="text-xs font-medium text-slate-500 hover:text-red-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] rounded px-1"
                >
                  Clear
                </button>
              )}
              <button
                type="submit"
                disabled={!isDirty}
                className="ml-auto px-3 py-1.5 text-xs font-medium rounded-lg bg-[#1A73E8] text-white hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-500 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
              >
                Save instructions
              </button>
            </div>
          </form>
        </section>

        {/* Source Passages */}
        <section aria-label="Source text content" className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5">
              {source.type === 'url' ? (
                <Globe className="w-3.5 h-3.5" />
              ) : (
                <FileText className="w-3.5 h-3.5" />
              )}
              Source text
            </h3>
            {focusedPassageId && citationFocus && (
              <span className="text-xs font-medium text-amber-800 tabular-nums">
                Showing citation [{citationFocus.citationIndex}] · {focusedPassageId}
              </span>
            )}
          </div>

          <div className="space-y-3">
            {source.passages.map((passage) => {
              const isFocused = focusedPassageId === passage.id;
              const quoteRange = isFocused
                ? findQuoteRange(passage.text, focusedQuote)
                : null;

              return (
                <div
                  key={passage.id}
                  ref={(el) => {
                    if (el) {
                      passageRefs.current.set(passage.id, el);
                    } else {
                      passageRefs.current.delete(passage.id);
                    }
                  }}
                  data-passage-id={passage.id}
                  className={`rounded-lg px-3 py-2.5 text-[13.5px] leading-[1.65] transition-colors ${
                    isFocused
                      ? 'passage-highlight text-slate-950 ring-1 ring-amber-300'
                      : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="text-[11px] font-mono text-slate-400 mb-1 tabular-nums">
                    {passage.id}
                  </div>
                  <p className="whitespace-pre-wrap break-words">
                    {quoteRange ? (
                      <>
                        {passage.text.slice(0, quoteRange.start)}
                        <mark className="bg-amber-300/90 text-slate-950 rounded px-0.5 font-medium">
                          {passage.text.slice(quoteRange.start, quoteRange.end)}
                        </mark>
                        {passage.text.slice(quoteRange.end)}
                      </>
                    ) : (
                      passage.text
                    )}
                  </p>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
