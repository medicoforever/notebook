import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Globe,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type { ActiveCitationFocus, Source } from '../types/notebook';
import { findQuoteRange } from '../utils/sourceChunking';

interface SourceViewerProps {
  source: Source;
  citationFocus: ActiveCitationFocus | null;
  isLoadingGuide?: boolean;
  onBack: () => void;
}

interface SearchMatch {
  globalIndex: number;
  passageId: string;
  start: number;
  end: number;
}

interface SegmentSpan {
  start: number;
  end: number;
  isCitation: boolean;
  searchMatchIndex: number | null;
}

function splitPassageSegments(
  textLength: number,
  quoteRange: { start: number; end: number } | null,
  passageMatches: SearchMatch[]
): SegmentSpan[] {
  const boundaries = new Set<number>([0, textLength]);
  if (quoteRange) {
    boundaries.add(Math.max(0, Math.min(textLength, quoteRange.start)));
    boundaries.add(Math.max(0, Math.min(textLength, quoteRange.end)));
  }
  for (const m of passageMatches) {
    boundaries.add(Math.max(0, Math.min(textLength, m.start)));
    boundaries.add(Math.max(0, Math.min(textLength, m.end)));
  }

  const sorted = Array.from(boundaries).sort((a, b) => a - b);
  const spans: SegmentSpan[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (start >= end) continue;
    const isCitation = Boolean(
      quoteRange && start >= quoteRange.start && end <= quoteRange.end
    );
    const matchedSearch = passageMatches.find((m) => start >= m.start && end <= m.end);
    spans.push({
      start,
      end,
      isCitation,
      searchMatchIndex: matchedSearch ? matchedSearch.globalIndex : null,
    });
  }
  return spans;
}

export function SourceViewer({
  source,
  citationFocus,
  isLoadingGuide = false,
  onBack,
}: SourceViewerProps) {
  const [guideOpen, setGuideOpen] = useState(!citationFocus);
  const [inSourceQuery, setInSourceQuery] = useState('');
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);

  const passageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const citationMarkRef = useRef<HTMLElement | null>(null);
  const activeSearchMarkRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    setInSourceQuery('');
    setActiveMatchIdx(0);
    if (!citationFocus || citationFocus.sourceId !== source.id) {
      setGuideOpen(true);
    }
  }, [source.id]);

  // Compute all in-source search matches across passages
  const searchMatches = useMemo<SearchMatch[]>(() => {
    const needle = inSourceQuery.trim().toLowerCase();
    if (!needle) return [];
    const results: SearchMatch[] = [];
    for (const passage of source.passages) {
      const haystack = passage.text.toLowerCase();
      let from = 0;
      while (from < haystack.length) {
        const idx = haystack.indexOf(needle, from);
        if (idx === -1) break;
        results.push({
          globalIndex: results.length,
          passageId: passage.id,
          start: idx,
          end: idx + needle.length,
        });
        from = idx + Math.max(1, needle.length);
      }
    }
    return results;
  }, [inSourceQuery, source.passages]);

  useEffect(() => {
    if (searchMatches.length === 0) {
      setActiveMatchIdx(0);
    } else if (activeMatchIdx >= searchMatches.length) {
      setActiveMatchIdx(0);
    }
  }, [searchMatches.length, activeMatchIdx]);

  // Precision scroll directly to <mark> (or fallback to passage container) keyed by nonce
  useEffect(() => {
    if (citationFocus && citationFocus.sourceId === source.id) {
      setGuideOpen(false);
      const scrollToCitation = () => {
        const markEl = citationMarkRef.current;
        if (markEl) {
          markEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        const passageEl = passageRefs.current.get(citationFocus.passageId);
        if (passageEl) {
          passageEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      };
      scrollToCitation();
      const rafId = window.requestAnimationFrame(scrollToCitation);
      const timerId = window.setTimeout(scrollToCitation, 80);
      return () => {
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(timerId);
      };
    }
  }, [
    citationFocus?.nonce,
    citationFocus?.sourceId,
    citationFocus?.passageId,
    source.id,
  ]);

  // Scroll to active in-source search match
  useEffect(() => {
    if (searchMatches.length === 0) return;
    const scrollToMatch = () => {
      activeSearchMarkRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    };
    const rafId = window.requestAnimationFrame(scrollToMatch);
    return () => window.cancelAnimationFrame(rafId);
  }, [activeMatchIdx, searchMatches]);

  const focusedPassageId =
    citationFocus && citationFocus.sourceId === source.id ? citationFocus.passageId : null;
  const focusedQuote =
    citationFocus && citationFocus.sourceId === source.id ? citationFocus.exactQuote : '';
  const focusNonce =
    citationFocus && citationFocus.sourceId === source.id ? citationFocus.nonce : 0;

  const stepMatch = (delta: number) => {
    if (searchMatches.length === 0) return;
    setActiveMatchIdx(
      (prev) => (prev + delta + searchMatches.length) % searchMatches.length
    );
  };

  citationMarkRef.current = null;
  activeSearchMarkRef.current = null;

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

      {/* In-Source Find Bar */}
      <div className="px-4 py-2 border-b border-slate-100 bg-slate-50/70 flex items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-0">
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={inSourceQuery}
            onChange={(e) => {
              setInSourceQuery(e.target.value);
              setActiveMatchIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                stepMatch(e.shiftKey ? -1 : 1);
              } else if (e.key === 'Escape' && inSourceQuery) {
                e.stopPropagation();
                setInSourceQuery('');
              }
            }}
            placeholder="Find inside this source..."
            aria-label="Find inside this source"
            className="w-full h-7.5 pl-7.5 pr-7 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-[#1A73E8]"
          />
          {inSourceQuery && (
            <button
              type="button"
              onClick={() => setInSourceQuery('')}
              aria-label="Clear in-source search"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {inSourceQuery.trim().length > 0 && (
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[11px] font-medium text-slate-500 tabular-nums px-1">
              {searchMatches.length === 0
                ? '0 / 0'
                : `${activeMatchIdx + 1} / ${searchMatches.length}`}
            </span>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => stepMatch(-1)}
              aria-label="Previous match"
              className="p-1 rounded-md text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 transition-colors"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={searchMatches.length === 0}
              onClick={() => stepMatch(1)}
              aria-label="Next match"
              className="p-1 rounded-md text-slate-600 hover:bg-slate-200/70 disabled:opacity-35 transition-colors"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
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
              const passageMatches = searchMatches.filter(
                (m) => m.passageId === passage.id
              );
              const hasHighlights = Boolean(quoteRange) || passageMatches.length > 0;
              const segments = hasHighlights
                ? splitPassageSegments(passage.text.length, quoteRange, passageMatches)
                : null;

              let attachedCitationRefForPassage = false;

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
                    {segments
                      ? segments.map((seg) => {
                          const sliceText = passage.text.slice(seg.start, seg.end);
                          const isActiveSearch =
                            seg.searchMatchIndex !== null &&
                            seg.searchMatchIndex === activeMatchIdx;

                          if (seg.isCitation) {
                            const assignCitRef = !attachedCitationRefForPassage;
                            attachedCitationRefForPassage = true;
                            return (
                              <mark
                                key={`${passage.id}-${seg.start}-${focusNonce}`}
                                ref={(el) => {
                                  if (assignCitRef && el) {
                                    citationMarkRef.current = el;
                                  }
                                  if (isActiveSearch && el) {
                                    activeSearchMarkRef.current = el;
                                  }
                                }}
                                className={`passage-highlight bg-[#FEF08A] text-slate-950 rounded px-0.5 py-0.5 font-medium ring-1 ring-amber-400/70 ${
                                  isActiveSearch ? 'outline-2 outline-orange-500' : ''
                                }`}
                              >
                                {sliceText}
                              </mark>
                            );
                          }

                          if (seg.searchMatchIndex !== null) {
                            return (
                              <mark
                                key={`${passage.id}-s-${seg.start}`}
                                ref={(el) => {
                                  if (isActiveSearch && el) {
                                    activeSearchMarkRef.current = el;
                                  }
                                }}
                                className={
                                  isActiveSearch
                                    ? 'bg-orange-300 text-slate-950 rounded px-0.5 font-medium ring-2 ring-orange-500'
                                    : 'bg-yellow-200/80 text-slate-900 rounded px-0.5'
                                }
                              >
                                {sliceText}
                              </mark>
                            );
                          }

                          return (
                            <React.Fragment key={`${passage.id}-t-${seg.start}`}>
                              {sliceText}
                            </React.Fragment>
                          );
                        })
                      : passage.text}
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
