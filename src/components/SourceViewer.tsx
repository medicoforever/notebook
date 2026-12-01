import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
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
}

export function SourceViewer({
  source,
  citationFocus,
  isLoadingGuide = false,
  onBack,
}: SourceViewerProps) {
  const [guideOpen, setGuideOpen] = useState(!citationFocus);
  const passageRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    if (citationFocus && citationFocus.sourceId === source.id) {
      setGuideOpen(false);
      const scrollToTarget = () => {
        const targetEl = passageRefs.current.get(citationFocus.passageId);
        if (targetEl) {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      };
      scrollToTarget();
      const rafId = window.requestAnimationFrame(scrollToTarget);
      const timerId = window.setTimeout(scrollToTarget, 60);
      return () => {
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(timerId);
      };
    }
  }, [citationFocus, source.id]);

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
          <h2 className="text-sm font-semibold text-slate-900 truncate">
            {source.title}
          </h2>

          <div className="flex items-center gap-2 text-xs text-slate-500 mt-0.5 tabular-nums">
            <span>
              {source.id.startsWith('k') ||
              source.id.startsWith('stitched_') ||
              source.id.startsWith('cit-fallback-') ||
              source.title.startsWith('Archive') ||
              source.title.startsWith('Report:')
                ? 'RETRIEVED ARCHIVE REPORT'
                : 'CURATED REPORT GROUP'}
            </span>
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

      {/* Scrollable Body: Source Guide + Highlightable Source Text */}
      <div className="flex-1 overflow-y-auto notebook-scroll p-4 space-y-4">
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

        {source.customInstructions.trim() && (
          <section
            aria-label="Source rules"
            className="rounded-xl bg-[#F8FAFC] border border-slate-200 p-3.5"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 mb-1.5">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#1A73E8]" />
              Source instructions
            </div>
            <p className="text-xs leading-relaxed text-slate-700">
              {source.customInstructions}
            </p>
          </section>
        )}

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
                      ? 'bg-[#FEF3C7]/45 ring-1 ring-amber-300/80'
                      : 'hover:bg-slate-50/80'
                  }`}
                >
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[11px] font-mono font-medium text-slate-400 tabular-nums">
                      {passage.id}
                    </span>
                  </div>
                  <p className="text-slate-800 whitespace-pre-wrap break-words">
                    {quoteRange ? (
                      <>
                        {passage.text.slice(0, quoteRange.start)}
                        <mark className="bg-[#FEF08A] text-slate-950 rounded px-0.5 py-0.5 font-medium">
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
