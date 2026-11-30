import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  BookMarked,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Key,
  PanelLeftOpen,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { buildCombinedArchivePlan } from '../data/notebookCatalog';
import { getAgenticRetrievalConfig } from '../services/geminiKeyManager';
import type {
  ChatMessage,
  Citation,
  CustomInstructionsConfig,
  Notebook,
} from '../types/notebook';
import { MarkdownWithCitations } from './MarkdownWithCitations';

interface ChatPanelProps {
  notebook: Notebook;
  isLoadingSources?: boolean;
  isSending: boolean;
  streamingContent?: string;
  isSummarizing: boolean;
  isSidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onSendMessage: (question: string) => void;
  onRetryLastError: (failedAssistantMsgId: string) => void;
  onRefineRetrieval?: (assistantMsgId: string) => void;
  onClearChat: () => void;
  onOpenConfigureChat: () => void;
  onSelectCitation: (citation: Citation) => void;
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

interface AssistantMessageCardProps {
  message: ChatMessage;
  isSending?: boolean;
  onSelectCitation: (citation: Citation) => void;
  onRetry: (id: string) => void;
  onRefineRetrieval?: (id: string) => void;
}

function AssistantMessageCard({
  message,
  isSending = false,
  onSelectCitation,
  onRetry,
  onRefineRetrieval,
}: AssistantMessageCardProps) {
  const [copied, setCopied] = useState(false);
  const [showCitationsList, setShowCitationsList] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in restricted contexts.
    }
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

  const citations = message.citations ?? [];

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

      <MarkdownWithCitations
        content={message.content}
        citations={citations}
        onSelectCitation={onSelectCitation}
      />

      {/* Footer Actions & Expandable Exact Passages */}
      <div className="pt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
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
    </div>
  );
}

export function ChatPanel({
  notebook,
  isLoadingSources = false,
  isSending,
  streamingContent = '',
  isSummarizing,
  isSidebarCollapsed,
  onExpandSidebar,
  onSendMessage,
  onRetryLastError,
  onRefineRetrieval,
  onClearChat,
  onOpenConfigureChat,
  onSelectCitation,
  onRefreshSummary,
  apiKeyCount = 0,
  proxyConfigured = false,
  onOpenApiKeyModal,
}: ChatPanelProps) {
  const [input, setInput] = useState('');
  const scrollEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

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
  }, [notebook.messages.length, isSending, streamingContent]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [input]);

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

  return (
    <main
      aria-label="Chat"
      className="h-full bg-white border border-slate-200/90 rounded-2xl flex flex-col overflow-hidden min-w-0"
    >
      {/* Chat Panel Header */}
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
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
              onClick={onClearChat}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear chat</span>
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
                            onClick={() => onSendMessage(question)}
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
                {notebook.messages.map((msg) =>
                  msg.role === 'user' ? (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[85%] rounded-2xl rounded-tr-sm bg-[#EEF2F7] px-4 py-3 text-[15px] leading-relaxed text-slate-900 whitespace-pre-wrap break-words">
                        {msg.content}
                      </div>
                    </div>
                  ) : (
                    <div key={msg.id} className="max-w-full">
                      <AssistantMessageCard
                        message={msg}
                        isSending={isSending}
                        onSelectCitation={onSelectCitation}
                        onRetry={onRetryLastError}
                        onRefineRetrieval={onRefineRetrieval}
                      />
                    </div>
                  )
                )}

                {isSending && (
                  streamingContent ? (
                    <div role="status" aria-live="polite" className="space-y-2 py-1">
                      <div className="flex items-center gap-2 text-[11px] font-medium text-[#1A73E8]">
                        <span className="inline-block w-2 h-2 rounded-full bg-[#1A73E8] animate-pulse" />
                        Streaming response...
                      </div>
                      <MarkdownWithCitations
                        content={streamingContent}
                        citations={[]}
                        onSelectCitation={onSelectCitation}
                      />
                    </div>
                  ) : (
                    <div
                      role="status"
                      aria-live="polite"
                      className="space-y-2.5 py-2 max-w-2xl"
                    >
                      <p className="text-xs font-medium text-slate-500">
                        Checking selected sources and verifying citations...
                      </p>
                      <div className="h-3.5 bg-slate-100 rounded w-full animate-pulse" />
                      <div className="h-3.5 bg-slate-100 rounded w-5/6 animate-pulse" />
                      <div className="h-3.5 bg-slate-100 rounded w-2/3 animate-pulse" />
                    </div>
                  )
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

                  <button
                    type="submit"
                    disabled={!input.trim() || !hasAnyActiveGrounding || isSending}
                    aria-label="Send question"
                    className="w-9 h-9 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-400 text-white flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
                  >
                    <ArrowUp className="w-4 h-4" strokeWidth={2.4} />
                  </button>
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
