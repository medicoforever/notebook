import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  BookMarked,
  Brain,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Copy,
  CornerDownRight,
  Download,
  FileText,
  Key,
  MessageSquarePlus,
  PanelLeftOpen,
  PanelRightOpen,
  Pin,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import { buildCombinedArchivePlan } from '../data/notebookCatalog';
import { getAgenticRetrievalConfig } from '../services/geminiKeyManager';
import type {
  ChatMessage,
  ChatSession,
  Citation,
  CustomInstructionsConfig,
  Notebook,
  Source,
} from '../types/notebook';
import type { NotebookSessionsState } from '../utils/storage';
import { MarkdownWithCitations } from './MarkdownWithCitations';

interface ChatPanelProps {
  notebook: Notebook;
  sessionsState?: NotebookSessionsState;
  isLoadingSources?: boolean;
  isSending: boolean;
  retrievalPhase?: string;
  streamingContent?: string;
  streamingThought?: string;
  isSummarizing: boolean;
  isSidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  isStudioCollapsed?: boolean;
  onExpandStudio?: () => void;
  onSendMessage: (question: string) => void;
  onStopGeneration?: () => void;
  onRetryLastError: (failedAssistantMsgId: string) => void;
  onRefineRetrieval?: (assistantMsgId: string) => void;
  onRateMessage?: (messageId: string, feedback: ChatMessage['feedback']) => void;
  onClearChat: () => void;
  onNewSession?: () => void;
  onSelectSession?: (sessionId: string) => void;
  onDeleteSession?: (sessionId: string) => void;
  onOpenConfigureChat: () => void;
  onSelectCitation: (citation: Citation) => void;
  onInspectArchiveSource?: (source: Source) => void;
  onSaveToNote?: (message: ChatMessage) => void;
  onRefreshSummary: () => void;
  apiKeyCount?: number;
  proxyConfigured?: boolean;
  onOpenApiKeyModal?: () => void;
}

function getInstructionsSummaryLabel(_config: CustomInstructionsConfig): string {
  // Custom instructions & response length are permanently locked (longer replies + automatic Turn-1 resident prompt);
  // return empty string so no editable instructions chip appears in the chat header/composer.
  return '';
}

/**
 * Strips "Attending Feedback & Teaching Points", inline [N] citation brackets,
 * and markdown formatting artifacts so the report is ready for direct PACS/RIS paste.
 */
export function buildCleanReportForPacs(markdown: string): string {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const feedbackMatch = normalized.match(
    /(?:^|\n)(?:---\s*\n+)?(?:#{1,6}\s*|\*{1,2})?\s*Attending Feedback\s*&\s*Teaching Points\b[\s\S]*$/i
  );
  let body = feedbackMatch
    ? normalized.slice(0, feedbackMatch.index).trimEnd()
    : normalized;

  body = body
    .replace(/[ \t]*\[(\d+(?:\s*,\s*\d+)*)\]/g, '')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return body;
}

function exportMarkdownReport(notebookTitle: string, content: string): void {
  const slug =
    notebookTitle
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'radiology-report';
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slug}-${new Date().toISOString().slice(0, 10)}.md`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function printReportSafely(notebookTitle: string, cleanReport: string): void {
  const win = window.open('', '_blank', 'width=820,height=920');
  if (!win) {
    window.print();
    return;
  }
  const doc = win.document;
  doc.title = `${notebookTitle} — Report`;

  const style = doc.createElement('style');
  style.textContent =
    'body{font-family:system-ui,-apple-system,sans-serif;max-width:740px;margin:32px auto;padding:0 20px;color:#0f172a;line-height:1.6;}h1{font-size:18px;border-bottom:1px solid #cbd5e1;padding-bottom:8px;margin-bottom:16px;}pre{white-space:pre-wrap;font-family:inherit;font-size:14px;margin:0;}';
  doc.head.appendChild(style);

  const heading = doc.createElement('h1');
  heading.textContent = notebookTitle;
  const pre = doc.createElement('pre');
  pre.textContent = cleanReport;

  doc.body.appendChild(heading);
  doc.body.appendChild(pre);
  win.focus();
  win.print();
}

const POSITIVE_FEEDBACK_CHIPS = [
  'Factually correct',
  'Easy to understand',
  'Informative',
] as const;

const NEGATIVE_FEEDBACK_CHIPS = [
  'Made-up',
  'Irrelevant',
  'Missed findings',
  'Partially incorrect',
] as const;

function ThinkingTraceView({
  thought,
  isStreaming = false,
}: {
  thought: string;
  isStreaming?: boolean;
}) {
  // Matches NotebookLM <thinking-chain-view>: default collapsed (false)
  const [isExpanded, setIsExpanded] = useState(false);

  if (!thought.trim() && !isStreaming) return null;

  return (
    <div className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] overflow-hidden">
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1A73E8]"
      >
        <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
          <Brain
            className={`w-3.5 h-3.5 shrink-0 ${
              isStreaming ? 'text-[#1A73E8] animate-pulse' : 'text-slate-500'
            }`}
          />
          <span className={isStreaming ? 'text-[#0B57D0] animate-pulse' : 'text-slate-700'}>
            {isStreaming ? 'Thinking...' : 'Thoughts'}
          </span>
        </span>
        {isExpanded ? (
          <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {isExpanded && (
        <div className="px-3.5 pb-3 pt-1 border-t border-slate-200/70 max-h-72 overflow-y-auto notebook-scroll text-xs leading-relaxed text-slate-600">
          {thought.trim() ? (
            <div className="whitespace-pre-wrap break-words font-sans">{thought.trim()}</div>
          ) : (
            <p className="italic text-slate-400">Synthesizing reasoning steps...</p>
          )}
        </div>
      )}
    </div>
  );
}

interface AssistantMessageCardProps {
  notebookTitle: string;
  message: ChatMessage;
  isLatestAssistant: boolean;
  isSending?: boolean;
  hasAnyActiveGrounding: boolean;
  onSelectCitation: (citation: Citation) => void;
  onInspectArchiveSource?: (source: Source) => void;
  onSaveToNote?: (message: ChatMessage) => void;
  onRateMessage?: (messageId: string, feedback: ChatMessage['feedback']) => void;
  onSendFollowUp: (question: string) => void;
  onRetry: (id: string) => void;
  onRefineRetrieval?: (id: string) => void;
}

function AssistantMessageCard({
  notebookTitle,
  message,
  isLatestAssistant,
  isSending = false,
  hasAnyActiveGrounding,
  onSelectCitation,
  onInspectArchiveSource,
  onSaveToNote,
  onRateMessage,
  onSendFollowUp,
  onRetry,
  onRefineRetrieval,
}: AssistantMessageCardProps) {
  const citations = message.citations ?? [];
  const referencedSources = message.referencedSources ?? [];
  const followUpQuestions = message.followUpQuestions ?? [];

  const [copied, setCopied] = useState(false);
  const [copiedClean, setCopiedClean] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [showCitationsList, setShowCitationsList] = useState(false);
  const [showFeedbackChips, setShowFeedbackChips] = useState(false);
  const [showReferencedSources, setShowReferencedSources] = useState(
    citations.length === 0 && referencedSources.length > 0
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handleCopyClean = async () => {
    try {
      const clean = buildCleanReportForPacs(message.content);
      await navigator.clipboard.writeText(clean || message.content);
      setCopiedClean(true);
      window.setTimeout(() => setCopiedClean(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
  };

  const handlePinNote = () => {
    if (!onSaveToNote) return;
    onSaveToNote(message);
    setPinned(true);
    window.setTimeout(() => setPinned(false), 2000);
  };

  const handleThumbClick = (rating: 'up' | 'down') => {
    if (!onRateMessage) return;
    if (message.feedback?.rating === rating) {
      if (showFeedbackChips) {
        onRateMessage(message.id, undefined);
        setShowFeedbackChips(false);
      } else {
        setShowFeedbackChips(true);
      }
      return;
    }
    onRateMessage(message.id, { rating });
    setShowFeedbackChips(true);
  };

  const handleChipClick = (chip: string) => {
    if (!onRateMessage || !message.feedback) return;
    const nextReason = message.feedback.reason === chip ? undefined : chip;
    onRateMessage(message.id, {
      rating: message.feedback.rating,
      ...(nextReason ? { reason: nextReason } : {}),
    });
  };

  if (message.error) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-200 bg-red-50/70 p-4 text-sm text-red-900 space-y-3"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
          <div className="space-y-1 min-w-0 flex-1">
            <p className="font-medium text-red-900">Could not generate grounded answer</p>
            <p className="text-red-800/90 leading-relaxed">{message.error}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onRetry(message.id)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-800 bg-white border border-red-200 rounded-lg hover:bg-red-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Retry question
        </button>
      </div>
    );
  }

  const activeChips =
    message.feedback?.rating === 'up'
      ? POSITIVE_FEEDBACK_CHIPS
      : message.feedback?.rating === 'down'
        ? NEGATIVE_FEEDBACK_CHIPS
        : [];

  return (
    <div className="space-y-3">
      {message.insufficientContext && (
        <div className="rounded-lg bg-amber-50 border border-amber-200/80 px-3.5 py-2.5 text-xs text-amber-900 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            Limited source coverage: some or all details requested were not found in the
            selected sources.
          </span>
        </div>
      )}

      {message.thoughtSummary && (
        <ThinkingTraceView thought={message.thoughtSummary} isStreaming={false} />
      )}

      <MarkdownWithCitations
        content={message.content}
        citations={citations}
        onSelectCitation={onSelectCitation}
      />

      {/* Footer Actions & Provenance */}
      <div className="pt-1 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-slate-500">
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-2 py-1 -ml-2 rounded-md hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-emerald-700 font-medium">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handleCopyClean}
          title="Copy report without Attending Feedback, [N] citation markers, or markdown for PACS/RIS paste"
          className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
        >
          {copiedClean ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-emerald-700 font-medium">Copied Clean</span>
            </>
          ) : (
            <>
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>Copy Clean Report</span>
            </>
          )}
        </button>

        {onSaveToNote && (
          <button
            type="button"
            onClick={handlePinNote}
            title="Save this cited snapshot to Notes"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            {pinned ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700 font-medium">Saved to note</span>
              </>
            ) : (
              <>
                <Pin className="w-3.5 h-3.5" />
                <span>Save to note</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={() => exportMarkdownReport(notebookTitle, message.content)}
          title="Export as Markdown (.md)"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
        >
          <Download className="w-3.5 h-3.5" />
          <span>.md</span>
        </button>

        <button
          type="button"
          onClick={() => printReportSafely(notebookTitle, buildCleanReportForPacs(message.content))}
          title="Print clean report"
          className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>Print</span>
        </button>

        {citations.length > 0 && (
          <button
            type="button"
            onClick={() => setShowCitationsList((prev) => !prev)}
            aria-expanded={showCitationsList}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:text-slate-800 hover:bg-slate-100 transition-colors tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <span>
              {citations.length} {citations.length === 1 ? 'citation' : 'citations'}
            </span>
            {showCitationsList ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        )}

        {onRefineRetrieval && (
          <button
            type="button"
            disabled={isSending}
            onClick={() => onRefineRetrieval(message.id)}
            title="Re-run with agentic query expansion & deeper multi-round retrieval"
            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md text-[#1A73E8] hover:bg-[#E8F0FE]/70 disabled:opacity-40 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Refine retrieval</span>
          </button>
        )}

        {onRateMessage && (
          <div className="inline-flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => handleThumbClick('up')}
              aria-label="Good response"
              aria-pressed={message.feedback?.rating === 'up'}
              title="Good response"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                message.feedback?.rating === 'up'
                  ? 'bg-emerald-50 text-emerald-700 font-medium'
                  : 'hover:text-slate-800 hover:bg-slate-100'
              }`}
            >
              <ThumbsUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleThumbClick('down')}
              aria-label="Bad response"
              aria-pressed={message.feedback?.rating === 'down'}
              title="Bad response"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                message.feedback?.rating === 'down'
                  ? 'bg-rose-50 text-rose-700 font-medium'
                  : 'hover:text-slate-800 hover:bg-slate-100'
              }`}
            >
              <ThumbsDown className="w-3.5 h-3.5" />
            </button>
            {message.feedback?.reason && !showFeedbackChips && (
              <button
                type="button"
                onClick={() => setShowFeedbackChips(true)}
                className={`ml-0.5 px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                  message.feedback.rating === 'up'
                    ? 'bg-emerald-50/70 text-emerald-700 border-emerald-200'
                    : 'bg-rose-50/70 text-rose-700 border-rose-200'
                }`}
              >
                {message.feedback.reason}
              </button>
            )}
          </div>
        )}

        {typeof message.usedSourceCount === 'number' && (
          <span className="text-slate-400 tabular-nums">
            {message.retrievalMode === 'file-search'
              ? `Gemini File Search · ${message.usedSourceCount} ${message.usedSourceCount === 1 ? 'source' : 'sources'}`
              : message.retrievalMode === 'hybrid-rag' &&
                  typeof message.passagesUsed === 'number' &&
                  typeof message.totalPassages === 'number'
                ? `Retrieved ${message.passagesUsed} of ${message.totalPassages} passages · ${message.usedSourceCount} ${message.usedSourceCount === 1 ? 'source' : 'sources'}`
                : `Grounded in ${message.usedSourceCount} ${message.usedSourceCount === 1 ? 'source' : 'sources'}`}
            {message.modelUsed ? ` · ${message.modelUsed}` : ''}
            {message.retrievalNote ? ` · ${message.retrievalNote}` : ''}
          </span>
        )}
      </div>

      {/* Compact Feedback Rating Chips */}
      {onRateMessage && showFeedbackChips && message.feedback && (
        <div className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] px-3 py-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-500 mr-1">
            {message.feedback.rating === 'up' ? 'What worked well?' : 'What went wrong?'}
          </span>
          {activeChips.map((chip) => {
            const selected = message.feedback?.reason === chip;
            return (
              <button
                key={chip}
                type="button"
                onClick={() => handleChipClick(chip)}
                aria-pressed={selected}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors ${
                  selected
                    ? message.feedback?.rating === 'up'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-rose-600 text-white border-rose-600'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-100'
                }`}
              >
                {chip}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setShowFeedbackChips(false)}
            aria-label="Close rating chips"
            className="ml-auto p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200/60"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Collapsible Referenced Archive Templates (Turn-1 Provenance without [N] clutter) */}
      {referencedSources.length > 0 && (
        <div className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] px-3 py-2 space-y-2">
          <button
            type="button"
            onClick={() => setShowReferencedSources((prev) => !prev)}
            aria-expanded={showReferencedSources}
            className="w-full flex items-center justify-between gap-2 text-left text-xs font-medium text-slate-700 hover:text-[#1A73E8] transition-colors"
          >
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <FileText className="w-3.5 h-3.5 text-[#1A73E8]" />
              Referenced Archive Templates ({referencedSources.length})
            </span>
            {showReferencedSources ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>

          {showReferencedSources && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {referencedSources.map((src) => (
                <button
                  key={src.id}
                  type="button"
                  onClick={() => onInspectArchiveSource?.(src)}
                  title={`Open ${src.title} in Source Viewer`}
                  className="inline-flex items-center gap-1.5 max-w-[260px] px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-[#1A73E8]/50 hover:bg-[#E8F0FE]/50 text-[11.5px] font-medium text-slate-700 hover:text-[#0B57D0] transition-colors"
                >
                  <FileText className="w-3 h-3 text-[#1A73E8] shrink-0" />
                  <span className="truncate">{src.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {showCitationsList && citations.length > 0 && (
        <div className="rounded-xl bg-[#F8FAFC] border border-slate-200/90 divide-y divide-slate-200/70 overflow-hidden">
          {citations.map((cit) => (
            <button
              key={`${cit.index}-${cit.sourceId}-${cit.passageId}`}
              type="button"
              onClick={() => onSelectCitation(cit)}
              className="w-full text-left px-3.5 py-2.5 hover:bg-[#E8F0FE]/50 transition-colors flex items-start gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1A73E8]"
            >
              <span className="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 text-[11px] font-mono font-semibold text-[#1A73E8] bg-[#E8F0FE] rounded-full mt-0.5 shrink-0 tabular-nums">
                {cit.index}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold text-slate-800 truncate">
                  {cit.sourceTitle}{' '}
                  <span className="font-mono font-normal text-slate-400">
                    · {cit.passageId}
                  </span>
                </span>
                <span className="block text-xs text-slate-600 mt-0.5 leading-relaxed">
                  “{cit.exactQuote}”
                </span>
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Contextual Follow-Up Chips (shown under latest assistant reply) */}
      {isLatestAssistant && !isSending && followUpQuestions.length > 0 && (
        <div className="pt-1 space-y-1.5">
          <p className="text-[11px] font-medium text-slate-500">
            Suggested follow-ups
          </p>
          <div className="flex flex-wrap gap-1.5">
            {followUpQuestions.map((q, qIdx) => (
              <button
                key={`${message.id}-fu-${qIdx}`}
                type="button"
                disabled={isSending || !hasAnyActiveGrounding}
                onClick={() => onSendFollowUp(q)}
                className="inline-flex items-center gap-1.5 text-left px-3 py-1.5 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-[#E8F0FE]/60 hover:border-[#1A73E8]/40 text-xs font-medium text-slate-700 hover:text-[#0B57D0] transition-colors disabled:opacity-45"
              >
                <CornerDownRight className="w-3 h-3 text-[#1A73E8] shrink-0" />
                <span>{q}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ChatPanel({
  notebook,
  sessionsState,
  isLoadingSources = false,
  isSending,
  retrievalPhase = '',
  streamingContent = '',
  streamingThought = '',
  isSummarizing,
  isSidebarCollapsed,
  onExpandSidebar,
  isStudioCollapsed = false,
  onExpandStudio,
  onSendMessage,
  onStopGeneration,
  onRetryLastError,
  onRefineRetrieval,
  onRateMessage,
  onClearChat,
  onNewSession,
  onSelectSession,
  onDeleteSession,
  onOpenConfigureChat,
  onSelectCitation,
  onInspectArchiveSource,
  onSaveToNote,
  onRefreshSummary,
  apiKeyCount = 0,
  proxyConfigured = false,
  onOpenApiKeyModal,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sessionMenuRef = useRef<HTMLDivElement>(null);

  const selectedSources = notebook.sources.filter((s) => s.selected);
  const selectedCount = selectedSources.length;
  const totalSources = notebook.sources.length;
  const archiveEnabled = Boolean(notebook.archiveMode?.enabled);
  const combinedPlan = buildCombinedArchivePlan(
    notebook.id,
    notebook.archiveMode?.extraNotebookIds ?? []
  );
  const agenticEnabled = getAgenticRetrievalConfig().enabled;
  const hasAnyActiveGrounding = selectedCount > 0 || archiveEnabled;
  const instructionsSummary = getInstructionsSummaryLabel(notebook.customInstructions);
  const perSourceInstructionsCount = selectedSources.filter(
    (s) => s.customInstructions.trim().length > 0
  ).length;

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [notebook.messages.length, isSending, streamingContent, streamingThought, retrievalPhase]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

  useEffect(() => {
    if (!sessionMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (sessionMenuRef.current && !sessionMenuRef.current.contains(e.target as Node)) {
        setSessionMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [sessionMenuOpen]);

  const sendWithAuthCheck = (text: string) => {
    if (apiKeyCount === 0 && !proxyConfigured && onOpenApiKeyModal) {
      onOpenApiKeyModal();
      return;
    }
    const trimmed = text.trim();
    if (!trimmed || isSending || !hasAnyActiveGrounding) return;
    onSendMessage(trimmed);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (apiKeyCount === 0 && !proxyConfigured && onOpenApiKeyModal) {
      onOpenApiKeyModal();
      return;
    }
    const trimmed = input.trim();
    if (!trimmed || isSending || !hasAnyActiveGrounding) return;
    setInput('');
    onSendMessage(trimmed);
  };

  const sessions: ChatSession[] = sessionsState?.sessions ?? [];
  const activeSession = sessions.find(
    (s) => s.id === sessionsState?.activeSessionId
  ) ?? sessions[0];

  let latestAssistantIdx = -1;
  for (let i = notebook.messages.length - 1; i >= 0; i--) {
    if (notebook.messages[i].role === 'assistant') {
      latestAssistantIdx = i;
      break;
    }
  }

  return (
    <main
      aria-label="Chat"
      className="h-full bg-white border border-slate-200/90 rounded-2xl flex flex-col overflow-hidden min-w-0"
    >
      {/* Chat Panel Header */}
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {isSidebarCollapsed && (
            <button
              type="button"
              onClick={onExpandSidebar}
              aria-label="Expand sources panel"
              className="hidden lg:inline-flex p-1.5 -ml-1 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          )}
          <h2 className="text-[15px] font-semibold text-slate-900">Chat</h2>

          {/* Multi-Session Case Switcher */}
          {sessions.length > 0 && onSelectSession && (
            <div className="relative flex items-center gap-1" ref={sessionMenuRef}>
              <button
                type="button"
                onClick={() => setSessionMenuOpen((prev) => !prev)}
                aria-expanded={sessionMenuOpen}
                aria-label="Switch case session"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/70 text-xs font-medium text-slate-700 max-w-[180px] sm:max-w-[240px] transition-colors"
              >
                <span className="truncate">{activeSession?.title || 'Case 1'}</span>
                {sessions.length > 1 && (
                  <span className="text-[10px] font-semibold px-1 rounded bg-white text-slate-600 tabular-nums">
                    {sessions.length}
                  </span>
                )}
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              </button>

              {onNewSession && (
                <button
                  type="button"
                  disabled={isSending}
                  onClick={onNewSession}
                  title="Start a new case session"
                  aria-label="New case session"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-medium text-[#1A73E8] hover:bg-[#E8F0FE]/70 disabled:opacity-40 transition-colors"
                >
                  <MessageSquarePlus className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">New Case</span>
                </button>
              )}

              {sessionMenuOpen && (
                <div className="absolute left-0 top-full mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-xl py-1.5 z-40">
                  <div className="px-3 py-1.5 border-b border-slate-100 flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Case Sessions ({sessions.length})
                    </span>
                    {onNewSession && (
                      <button
                        type="button"
                        disabled={isSending}
                        onClick={() => {
                          onNewSession();
                          setSessionMenuOpen(false);
                        }}
                        className="text-[11px] font-semibold text-[#1A73E8] hover:underline disabled:opacity-40"
                      >
                        + New Case
                      </button>
                    )}
                  </div>
                  <div className="max-h-64 overflow-y-auto notebook-scroll py-1">
                    {sessions.map((sess) => {
                      const isCurrent = sess.id === activeSession?.id;
                      return (
                        <div
                          key={sess.id}
                          className={`mx-1 px-2.5 py-2 rounded-lg flex items-center gap-2 transition-colors ${
                            isCurrent ? 'bg-[#E8F0FE]/80' : 'hover:bg-slate-100/80'
                          }`}
                        >
                          <button
                            type="button"
                            disabled={isSending}
                            onClick={() => {
                              onSelectSession(sess.id);
                              setSessionMenuOpen(false);
                            }}
                            className="flex-1 min-w-0 text-left disabled:opacity-50"
                          >
                            <p className="text-xs font-medium text-slate-900 truncate">
                              {sess.title}
                            </p>
                            <p className="text-[10.5px] text-slate-500 tabular-nums">
                              {sess.messages.length}{' '}
                              {sess.messages.length === 1 ? 'message' : 'messages'}
                            </p>
                          </button>
                          {onDeleteSession && (
                            <button
                              type="button"
                              disabled={isSending}
                              onClick={(e) => {
                                e.stopPropagation();
                                onDeleteSession(sess.id);
                              }}
                              aria-label={`Delete ${sess.title}`}
                              className="p-1 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenConfigureChat}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Tuning &amp; Settings</span>
          </button>

          {notebook.messages.length > 0 && (
            <button
              type="button"
              disabled={isSending}
              onClick={onClearChat}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear chat</span>
            </button>
          )}

          {isStudioCollapsed && onExpandStudio && (
            <button
              type="button"
              onClick={onExpandStudio}
              aria-label="Expand Studio panel"
              title="Open Studio panel"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 hover:text-[#1A73E8] hover:bg-[#E8F0FE]/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
            >
              <PanelRightOpen className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Main Content Area */}
      {isLoadingSources && totalSources === 0 && !archiveEnabled ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12">
          <div className="w-12 h-12 rounded-2xl bg-[#E8F0FE] text-[#1A73E8] flex items-center justify-center mb-4 animate-pulse">
            <BookMarked className="w-6 h-6" />
          </div>
          <h1 className="text-lg font-semibold text-slate-900 mb-1">
            Loading {notebook.title}...
          </h1>
          <p className="text-sm text-slate-500">
            Fetching curated radiology templates and exemplar reports...
          </p>
        </div>
      ) : totalSources === 0 && !archiveEnabled ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-12">
          <div className="w-12 h-12 rounded-2xl bg-[#E8F0FE] text-[#1A73E8] flex items-center justify-center mb-4">
            <BookMarked className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900 mb-2">
            {notebook.title}
          </h1>
          <p className="text-sm text-slate-500 max-w-md leading-relaxed">
            This notebook has no active built-in sources. Select another curated specialty notebook from the top bar.
          </p>
        </div>
      ) : (
        <>
          <div className="flex-1 overflow-y-auto notebook-scroll px-5 sm:px-8 py-6">
            <div className="max-w-3xl mx-auto space-y-8">
              {/* Notebook Overview Header */}
              <section aria-label="Notebook overview" className="space-y-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-[#E8F0FE] text-[#1A73E8] flex items-center justify-center mb-3">
                      <BookMarked className="w-5 h-5" />
                    </div>
                    <h1 className="text-2xl font-semibold tracking-tight text-slate-900 text-balance">
                      {notebook.title}
                    </h1>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 tabular-nums">
                      <span>
                        {archiveEnabled
                          ? `All ${combinedPlan.totalReports.toLocaleString()} reports${
                              combinedPlan.combinedNotebooks.length > 1
                                ? ` (${combinedPlan.combinedNotebooks.length} notebooks)`
                                : ''
                            } · File Search${
                              totalSources > 0 ? ` + ${selectedCount}/${totalSources} sources` : ''
                            }`
                          : `${selectedCount} of ${totalSources} ${
                              totalSources === 1 ? 'source' : 'sources'
                            } selected`}
                      </span>
                      {agenticEnabled && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[#1A73E8] font-medium">
                            <Sparkles className="w-3 h-3" />
                            Agentic Inspector ON
                          </span>
                        </>
                      )}
                      {instructionsSummary && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#1A73E8] font-medium">
                            {instructionsSummary}
                          </span>
                        </>
                      )}
                      {perSourceInstructionsCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            {perSourceInstructionsCount}{' '}
                            {perSourceInstructionsCount === 1
                              ? 'source rule'
                              : 'source rules'}{' '}
                            active
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {isSummarizing ? (
                  <div className="space-y-2 py-2" aria-label="Updating notebook overview">
                    <div className="h-3.5 bg-slate-100 rounded w-full animate-pulse" />
                    <div className="h-3.5 bg-slate-100 rounded w-11/12 animate-pulse" />
                    <div className="h-3.5 bg-slate-100 rounded w-3/4 animate-pulse" />
                  </div>
                ) : notebook.summary ? (
                  <div className="space-y-2">
                    <p className="text-[15px] leading-[1.65] text-slate-700">
                      {notebook.summary}
                    </p>
                    <button
                      type="button"
                      onClick={onRefreshSummary}
                      disabled={!hasAnyActiveGrounding}
                      className="text-xs font-medium text-slate-500 hover:text-[#1A73E8] transition-colors disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] rounded"
                    >
                      Refresh source overview
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-3 text-sm text-slate-500">
                    <span>Ready to answer questions from your selected sources.</span>
                    <button
                      type="button"
                      onClick={onRefreshSummary}
                      disabled={!hasAnyActiveGrounding}
                      className="text-xs font-medium text-[#1A73E8] hover:underline disabled:opacity-40"
                    >
                      Generate overview
                    </button>
                  </div>
                )}

                {/* Suggested Starter Questions (shown when thread is empty) */}
                {notebook.messages.length === 0 &&
                  notebook.suggestedQuestions.length > 0 && (
                    <div className="pt-2 space-y-2">
                      <p className="text-xs font-medium text-slate-500">
                        Suggested questions from your sources
                      </p>
                      <div className="flex flex-col gap-2">
                        {notebook.suggestedQuestions.map((question, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={isSending || !hasAnyActiveGrounding}
                            onClick={() => sendWithAuthCheck(question)}
                            className="text-left px-4 py-2.5 rounded-xl border border-slate-200 bg-[#F8FAFC] hover:bg-[#E8F0FE]/50 hover:border-[#1A73E8]/40 text-sm text-slate-800 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
                          >
                            {question}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
              </section>

              {/* Divider when messages exist */}
              {notebook.messages.length > 0 && (
                <hr className="border-slate-100" aria-hidden="true" />
              )}

              {/* Message Feed */}
              <div className="space-y-6" data-testid="chat-messages">
                {notebook.messages.map((msg, msgIdx) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#EEF2F7] px-4 py-3 text-[15px] leading-relaxed text-slate-900 whitespace-pre-wrap break-words">
                        {msg.content}
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="max-w-full">
                      <AssistantMessageCard
                        notebookTitle={notebook.title}
                        message={msg}
                        isLatestAssistant={msgIdx === latestAssistantIdx}
                        isSending={isSending}
                        hasAnyActiveGrounding={hasAnyActiveGrounding}
                        onSelectCitation={onSelectCitation}
                        onInspectArchiveSource={onInspectArchiveSource}
                        onSaveToNote={onSaveToNote}
                        onRateMessage={onRateMessage}
                        onSendFollowUp={sendWithAuthCheck}
                        onRetry={onRetryLastError}
                        onRefineRetrieval={onRefineRetrieval}
                      />
                    </div>
                  )
                )}

                {isSending && (
                  <div role="status" aria-live="polite" className="space-y-2.5 py-1">
                    <div className="flex items-center justify-between gap-3">
                      <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#F0F4FB] border border-[#D3E3FD]/80 text-[11.5px] font-medium text-[#0B57D0]">
                        <span className="inline-block w-2 h-2 rounded-full bg-[#1A73E8] animate-pulse shrink-0" />
                        <span>
                          {retrievalPhase ||
                            (streamingContent
                              ? 'Streaming response...'
                              : streamingThought
                                ? 'Thinking...'
                                : 'Checking selected sources and verifying citations...')}
                        </span>
                      </div>

                      {onStopGeneration && (
                        <button
                          type="button"
                          onClick={onStopGeneration}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11.5px] font-medium text-slate-600 hover:text-red-700 hover:bg-red-50 border border-slate-200 transition-colors shrink-0"
                        >
                          <Square className="w-3 h-3 fill-current" />
                          <span>Stop</span>
                        </button>
                      )}
                    </div>

                    {streamingThought.trim().length > 0 && (
                      <ThinkingTraceView
                        thought={streamingThought}
                        isStreaming={!streamingContent}
                      />
                    )}

                    {streamingContent ? (
                      <MarkdownWithCitations
                        content={streamingContent}
                        citations={[]}
                        onSelectCitation={onSelectCitation}
                      />
                    ) : (
                      <div className="space-y-2.5 py-1 max-w-2xl">
                        <div className="h-3.5 bg-slate-100 rounded w-full animate-pulse" />
                        <div className="h-3.5 bg-slate-100 rounded w-5/6 animate-pulse" />
                        <div className="h-3.5 bg-slate-100 rounded w-2/3 animate-pulse" />
                      </div>
                    )}
                  </div>
                )}

                <div ref={scrollEndRef} />
              </div>
            </div>
          </div>

          {/* Grounded Chat Input Composer */}
          <div className="px-5 sm:px-8 pt-3 pb-4 border-t border-slate-100 bg-white shrink-0">
            <div className="max-w-3xl mx-auto">
              {apiKeyCount === 0 && !proxyConfigured && (
                <div className="mb-3 p-3 rounded-xl bg-amber-50 border border-amber-200/90 text-xs text-amber-900 flex items-center justify-between gap-3 shadow-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Key className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      <strong>API Key or Shared Proxy Required:</strong> Add your Gemini key(s) or enter a Shared Archive Proxy URL &amp; passcode.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenApiKeyModal}
                    className="px-3 py-1 bg-amber-600 hover:bg-amber-700 text-white rounded-lg font-medium text-xs whitespace-nowrap shadow-xs transition-colors"
                  >
                    Connect
                  </button>
                </div>
              )}

              <form
                onSubmit={handleSubmit}
                className="rounded-2xl border border-slate-300 bg-white focus-within:border-[#1A73E8] focus-within:ring-2 focus-within:ring-[#1A73E8]/15 transition-all"
              >
                <div className="px-4 pt-3 pb-2">
                  <label htmlFor="chat-question-input" className="sr-only">
                    Ask a question about your selected sources
                  </label>
                  <textarea
                    id="chat-question-input"
                    ref={textareaRef}
                    rows={1}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSubmit(e);
                      }
                    }}
                    disabled={!hasAnyActiveGrounding || isSending}
                    placeholder={
                      !hasAnyActiveGrounding
                        ? 'Archive notebook not ready...'
                        : notebook.messages.length === 0
                          ? `Enter your raw findings for ${notebook.title} (auto-formatted into attending report + teaching points)...`
                          : 'Ask a follow-up question (sent directly without template wrapper)...'
                    }
                    className="w-full resize-none bg-transparent text-[15px] text-slate-900 placeholder:text-slate-400 focus:outline-none leading-relaxed max-h-40 disabled:cursor-not-allowed"
                  />
                </div>

                <div className="px-3.5 pb-2.5 pt-1 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0 text-xs text-slate-500">
                    <span
                      className="tabular-nums font-medium whitespace-nowrap"
                      data-testid="active-source-count"
                    >
                      {archiveEnabled
                        ? `${combinedPlan.totalReports.toLocaleString()} reports${
                            combinedPlan.combinedNotebooks.length > 1
                              ? ` (${combinedPlan.combinedNotebooks.length} notebooks)`
                              : ''
                          } · File Search`
                        : `${selectedCount} ${selectedCount === 1 ? 'source' : 'sources'}`}
                    </span>

                    {instructionsSummary && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <button
                          type="button"
                          onClick={onOpenConfigureChat}
                          className="text-[#1A73E8] hover:underline font-medium truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] rounded"
                        >
                          {instructionsSummary}
                        </button>
                      </>
                    )}
                  </div>

                  {isSending && onStopGeneration ? (
                    <button
                      type="button"
                      onClick={onStopGeneration}
                      aria-label="Stop generating"
                      className="inline-flex items-center gap-1.5 px-3 h-9 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900 focus-visible:ring-offset-1"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Stop</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!input.trim() || !hasAnyActiveGrounding || isSending}
                      aria-label="Send question"
                      className="w-9 h-9 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
                    >
                      <ArrowUp className="w-4 h-4" strokeWidth={2.4} />
                    </button>
                  )}
                </div>
              </form>

              <p className="mt-2 text-center text-[11.5px] text-slate-400">
                Answers are strictly grounded in your selected sources. Click any inline
                citation to verify the exact passage.
              </p>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
