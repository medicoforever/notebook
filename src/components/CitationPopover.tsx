import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Check, Copy } from 'lucide-react';
import type { Citation } from '../types/notebook';

interface CitationPopoverProps {
  index: number;
  citation?: Citation;
  onSelectCitation: (citation: Citation) => void;
}

interface PopoverCoords {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
}

function formatScoreBadge(score?: number): string | null {
  if (typeof score !== 'number' || !Number.isFinite(score)) return null;
  if (score >= 0 && score <= 1) {
    return `${Math.round(score * 100)}% match`;
  }
  return `Score ${score.toFixed(2)}`;
}

/**
 * Interactive NotebookLM-style citation pill and hover/focus card.
 * Supports 50ms open / 100ms close timers, pointer entry into the card,
 * viewport edge-collision flipping, and Escape dismissal.
 */
export function CitationPopover({
  index,
  citation,
  onSelectCitation,
}: CitationPopoverProps) {
  const [open, setOpen] = useState(false);
  const [copiedQuote, setCopiedQuote] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords>({
    top: 0,
    left: 0,
    placement: 'top',
  });

  const triggerRef = useRef<HTMLButtonElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  const scheduleOpen = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open) return;
    if (openTimerRef.current !== null) return;
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      setOpen(true);
    }, 50);
  }, [open]);

  const scheduleClose = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, 100);
  }, []);

  const updatePosition = useCallback(() => {
    const triggerEl = triggerRef.current;
    if (!triggerEl) return;
    const rect = triggerEl.getBoundingClientRect();
    const cardEl = cardRef.current;
    const cardWidth = cardEl ? cardEl.offsetWidth : 320;
    const cardHeight = cardEl ? cardEl.offsetHeight : 210;
    const margin = 10;
    const gap = 8;

    const spaceAbove = rect.top - margin;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const placement: 'top' | 'bottom' =
      spaceAbove >= cardHeight + gap || spaceAbove >= spaceBelow ? 'top' : 'bottom';

    const top =
      placement === 'top'
        ? Math.max(margin, rect.top - cardHeight - gap)
        : Math.min(window.innerHeight - cardHeight - margin, rect.bottom + gap);

    const idealLeft = rect.left + rect.width / 2 - cardWidth / 2;
    const left = Math.max(
      margin,
      Math.min(window.innerWidth - cardWidth - margin, idealLeft)
    );

    setCoords({ top, left, placement });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const handleReposition = () => updatePosition();
    window.addEventListener('scroll', handleReposition, true);
    window.addEventListener('resize', handleReposition);
    return () => {
      window.removeEventListener('scroll', handleReposition, true);
      window.removeEventListener('resize', handleReposition);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearTimers();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, clearTimers]);

  if (!citation) {
    return (
      <span className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 mx-0.5 text-[11px] font-mono font-medium text-slate-500 bg-slate-100 rounded-full align-baseline tabular-nums">
        {index}
      </span>
    );
  }

  const scoreLabel = formatScoreBadge(citation.score);

  const handleCopyQuote = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(citation.exactQuote);
      setCopiedQuote(true);
      window.setTimeout(() => setCopiedQuote(false), 1600);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handleJump = () => {
    clearTimers();
    setOpen(false);
    onSelectCitation(citation);
  };

  return (
    <span className="relative inline-block align-baseline mx-0.5">
      <button
        ref={triggerRef}
        type="button"
        onClick={handleJump}
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onFocus={scheduleOpen}
        onBlur={(e) => {
          const next = e.relatedTarget as Node | null;
          if (next && cardRef.current?.contains(next)) return;
          scheduleClose();
        }}
        aria-label={`View citation ${index} from ${citation.sourceTitle}`}
        aria-expanded={open}
        className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1.5 text-[11px] font-mono font-semibold text-[#1A73E8] bg-[#E8F0FE] hover:bg-[#1A73E8] hover:text-white rounded-full transition-colors cursor-pointer tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
      >
        {index}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={cardRef}
            role="dialog"
            aria-label={`Citation ${index} details`}
            data-placement={coords.placement}
            style={{ top: `${coords.top}px`, left: `${coords.left}px` }}
            onMouseEnter={scheduleOpen}
            onMouseLeave={scheduleClose}
            onFocusCapture={() => {
              if (closeTimerRef.current !== null) {
                window.clearTimeout(closeTimerRef.current);
                closeTimerRef.current = null;
              }
            }}
            onBlurCapture={(e) => {
              const next = e.relatedTarget as Node | null;
              if (
                next &&
                (cardRef.current?.contains(next) || triggerRef.current?.contains(next))
              ) {
                return;
              }
              scheduleClose();
            }}
            className="fixed z-50 w-80 max-w-[calc(100vw-20px)] rounded-xl bg-white border border-slate-200/95 shadow-2xl p-3.5 text-xs text-slate-800 space-y-2.5"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1.5 text-[11px] font-mono font-semibold text-[#1A73E8] bg-[#E8F0FE] rounded-full shrink-0 tabular-nums">
                    {index}
                  </span>
                  <span className="font-semibold text-slate-900 truncate">
                    {citation.sourceTitle}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-slate-500">
                  <span className="font-mono bg-slate-100 px-1.5 py-0.5 rounded">
                    {citation.passageId}
                  </span>
                  {scoreLabel && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-medium tabular-nums">
                      {scoreLabel}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Explanation (when present) */}
            {citation.explanation && citation.explanation.trim().length > 0 && (
              <p className="text-[11.5px] leading-snug text-[#0B57D0] bg-[#F0F4FB] border border-[#D3E3FD]/80 rounded-lg px-2.5 py-1.5">
                {citation.explanation}
              </p>
            )}

            {/* Quoted Excerpt */}
            <blockquote className="text-[12px] leading-relaxed text-slate-700 bg-slate-50 border-l-2 border-[#1A73E8]/50 pl-2.5 pr-2 py-1.5 rounded-r-md max-h-28 overflow-y-auto notebook-scroll">
              “{citation.exactQuote}”
            </blockquote>

            {/* Footer Actions */}
            <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleCopyQuote}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
              >
                {copiedQuote ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" />
                    <span className="text-emerald-700">Copied quote</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    <span>Copy quote</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleJump}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold text-white bg-[#1A73E8] hover:bg-[#1557B0] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
              >
                <BookOpen className="w-3 h-3" />
                <span>Open in Source Viewer</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </span>
  );
}
