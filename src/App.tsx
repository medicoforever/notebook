import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiKeyModal } from './components/ApiKeyModal';
import { ChatPanel } from './components/ChatPanel';
import { ConfigureChatModal } from './components/ConfigureChatModal';
import { SourcesPanel } from './components/SourcesPanel';
import { TopBar } from './components/TopBar';
import {
  buildCombinedArchivePlan,
  LOCKED_CUSTOM_INSTRUCTIONS,
} from './data/notebookCatalog';
import type {
  ActiveCitationFocus,
  ArchiveModalityFilter,
  ChatMessage,
  Citation,
  Notebook,
  Source,
} from './types/notebook';
import {
  loadWorkspaceState,
  loadWorkspaceStateAsync,
  saveWorkspaceState,
} from './utils/storage';
import {
  getStoredApiKeys,
  hydrateProxyUrlFromLocation,
  isArchiveProxyConfigured,
} from './services/geminiKeyManager';
import {
  generateNotebookSummaryClient,
  generateSourceGuideClient,
  queryGroundedChatClient,
} from './services/geminiClient';

function buildFirstTurnResidentDraftPrompt(rawFindings: string): string {
  return (
    `I have the following raw findings {${rawFindings.trim()}}. Draft a complete report based on these findings. These are findings by my visual interpretation. And be aware that my visual interpretation may be wrong since I am a radiology resident only. Do not simply copy my raw wording. Act as an expert attending radiologist refining a resident's draft. You must translate my descriptive findings into the polished, expert medical terminology, lexicon, and phrasing used in the uploaded sample reports. You MUST format it exactly like the style of sample reports in the uploaded document with an appropriate impression.\n\n` +
    `After the report, append a separate section titled 'Attending Feedback & Teaching Points'. In this section, analyze my raw findings against the uploaded database. Based on the pathologies I identified, point out any subtle associated findings, secondary signs, or critical 'pertinent negatives' that a resident typically misses in this specific type of case, so I know what else to look for on the images.`
  );
}

export default function App() {
  const initialState = useMemo(() => loadWorkspaceState(), []);
  const [notebooks, setNotebooks] = useState<Notebook[]>(initialState.notebooks);
  const [activeNotebookId, setActiveNotebookId] = useState<string>(
    initialState.activeNotebookId
  );

  const [inspectedSourceId, setInspectedSourceId] = useState<string | null>(null);
  const [citationFocus, setCitationFocus] = useState<ActiveCitationFocus | null>(null);
  const [isConfigureChatOpen, setIsConfigureChatOpen] = useState(false);
  const [isApiKeyModalOpen, setIsApiKeyModalOpen] = useState(false);
  const [apiKeyCount, setApiKeyCount] = useState(() => getStoredApiKeys().length);
  const [proxyConfigured, setProxyConfigured] = useState(() => {
    hydrateProxyUrlFromLocation();
    return isArchiveProxyConfigured();
  });
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [mobileView, setMobileView] = useState<'sources' | 'chat'>('chat');
  const [isSending, setIsSending] = useState(false);
  const [streamingContent, setStreamingContent] = useState('');
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [loadingSourceGuideId, setLoadingSourceGuideId] = useState<string | null>(null);
  const [hasHydratedIdb, setHasHydratedIdb] = useState(false);
  const [fallbackCitedSources, setFallbackCitedSources] = useState<Source[]>([]);

  const activeNotebook =
    notebooks.find((n) => n.id === activeNotebookId) ?? notebooks[0];

  useEffect(() => {
    let cancelled = false;
    void loadWorkspaceStateAsync().then((idbState) => {
      if (!cancelled && idbState) {
        setNotebooks(idbState.notebooks);
        setActiveNotebookId(idbState.activeNotebookId);
      }
      if (!cancelled) {
        setHasHydratedIdb(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hasHydratedIdb) return;
    saveWorkspaceState(notebooks, activeNotebook.id);
  }, [notebooks, activeNotebook.id, hasHydratedIdb]);

  const updateActiveNotebook = useCallback(
    (updater: (notebook: Notebook) => Notebook) => {
      setNotebooks((prev) =>
        prev.map((nb) =>
          nb.id === activeNotebook.id
            ? { ...updater(nb), updatedAt: new Date().toISOString() }
            : nb
        )
      );
    },
    [activeNotebook.id]
  );

  const refreshNotebookSummary = useCallback(
    async (targetNotebookId: string, sources: Source[]) => {
      const selected = sources.filter((s) => s.selected);
      if (selected.length === 0) return;

      setIsSummarizing(true);
      try {
        const data = await generateNotebookSummaryClient(selected);
        if (data.summary) {
          setNotebooks((prev) =>
            prev.map((nb) =>
              nb.id === targetNotebookId
                ? {
                    ...nb,
                    summary: data.summary ?? nb.summary,
                    suggestedQuestions:
                      data.suggestedQuestions && data.suggestedQuestions.length > 0
                        ? data.suggestedQuestions
                        : nb.suggestedQuestions,
                    updatedAt: new Date().toISOString(),
                  }
                : nb
            )
          );
        }
      } catch {
        // Non-blocking background summary refresh.
      } finally {
        setIsSummarizing(false);
      }
    },
    []
  );

  const ensureSourceGuide = useCallback(
    async (targetNotebookId: string, source: Source) => {
      if (source.sourceGuide) return;
      setLoadingSourceGuideId(source.id);
      try {
        const data = await generateSourceGuideClient(source);
        if (data.summary) {
          setNotebooks((prev) =>
            prev.map((nb) =>
              nb.id === targetNotebookId
                ? {
                    ...nb,
                    sources: nb.sources.map((s) =>
                      s.id === source.id
                        ? {
                            ...s,
                            sourceGuide: {
                              summary: data.summary ?? '',
                              keyTopics: Array.isArray(data.keyTopics)
                                ? data.keyTopics
                                : [],
                            },
                          }
                        : s
                    ),
                  }
                : nb
            )
          );
        }
      } catch {
        // Non-blocking Source Guide fetch.
      } finally {
        setLoadingSourceGuideId((curr) => (curr === source.id ? null : curr));
      }
    },
    []
  );

  const handleInspectSource = useCallback(
    (sourceId: string | null) => {
      setInspectedSourceId(sourceId);
      if (!sourceId) {
        setCitationFocus(null);
        return;
      }
      const target = activeNotebook.sources.find((s) => s.id === sourceId);
      if (target && !target.sourceGuide) {
        void ensureSourceGuide(activeNotebook.id, target);
      }
    },
    [activeNotebook.id, activeNotebook.sources, ensureSourceGuide]
  );

  const handleSelectNotebook = (id: string) => {
    setActiveNotebookId(id);
    setInspectedSourceId(null);
    setCitationFocus(null);
  };

  const handleToggleSource = (sourceId: string) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      sources: nb.sources.map((s) =>
        s.id === sourceId ? { ...s, selected: !s.selected } : s
      ),
    }));
  };

  const handleToggleAllSources = (selected: boolean) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      sources: nb.sources.map((s) => ({ ...s, selected })),
    }));
  };

  const executeGroundedQuery = async (
    rawUserQuestion: string,
    priorMessages: ChatMessage[],
    options?: {
      forceAgenticDeepen?: boolean;
      previousWeakAnswer?: string;
    }
  ) => {
    const selectedSources = activeNotebook.sources.filter((s) => s.selected);
    const archiveEnabled = Boolean(activeNotebook.archiveMode?.enabled);
    if (selectedSources.length === 0 && !archiveEnabled) return;

    // First message in conversation wraps user's raw findings into {REPORT} silently;
    // subsequent follow-up turns send exact user text without wrapping.
    const isFirstUserTurn = !priorMessages.some((m) => m.role === 'user');
    const promptForModel = isFirstUserTurn
      ? buildFirstTurnResidentDraftPrompt(rawUserQuestion)
      : rawUserQuestion;

    setIsSending(true);
    setStreamingContent('');
    try {
      const historyPayload = priorMessages
        .filter((m) => !m.error)
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      const data = await queryGroundedChatClient({
        question: promptForModel,
        sources: selectedSources,
        customInstructions: { ...LOCKED_CUSTOM_INSTRUCTIONS },
        history: historyPayload,
        archiveMode: activeNotebook.archiveMode,
        primaryNotebookId: activeNotebook.id,
        forceAgenticDeepen: options?.forceAgenticDeepen,
        previousWeakAnswer: options?.previousWeakAnswer,
        onStreamDelta: (partialText) => setStreamingContent(partialText),
      });

      const assistantMsg: ChatMessage = {
        id: `msg-ast-${Date.now()}`,
        role: 'assistant',
        content: data.answer || '',
        citations: Array.isArray(data.citations) ? data.citations : [],
        insufficientContext: Boolean(data.insufficientContext),
        usedSourceCount: data.usedSourceCount ?? selectedSources.length,
        retrievalMode: data.retrievalMode,
        passagesUsed: data.passagesUsed,
        totalPassages: data.totalPassages,
        modelUsed: data.modelUsed,
        retrievalNote: data.retrievalNote,
        citedSources: Array.isArray(data.retrievedSources) ? data.retrievedSources : undefined,
        createdAt: new Date().toISOString(),
      };

      updateActiveNotebook((nb) => ({
        ...nb,
        messages: [...nb.messages, assistantMsg],
      }));
    } catch (err) {
      const errorMsg: ChatMessage = {
        id: `msg-err-${Date.now()}`,
        role: 'assistant',
        content: '',
        error:
          err instanceof Error
            ? err.message
            : 'Error while getting an answer from Gemini.',
        createdAt: new Date().toISOString(),
      };
      updateActiveNotebook((nb) => ({
        ...nb,
        messages: [...nb.messages, errorMsg],
      }));
    } finally {
      setIsSending(false);
      setStreamingContent('');
    }
  };

  const handleSendMessage = (question: string) => {
    const userMsg: ChatMessage = {
      id: `msg-usr-${Date.now()}`,
      role: 'user',
      content: question,
      createdAt: new Date().toISOString(),
    };
    const prior = activeNotebook.messages;
    updateActiveNotebook((nb) => ({
      ...nb,
      messages: [...nb.messages, userMsg],
    }));
    void executeGroundedQuery(question, prior);
  };

  const handleRetryLastError = (failedAssistantMsgId: string) => {
    const idx = activeNotebook.messages.findIndex((m) => m.id === failedAssistantMsgId);
    if (idx <= 0) return;
    const precedingUserMsg = activeNotebook.messages[idx - 1];
    if (!precedingUserMsg || precedingUserMsg.role !== 'user') return;

    const priorWithoutError = activeNotebook.messages.filter(
      (m) => m.id !== failedAssistantMsgId
    );
    updateActiveNotebook((nb) => ({
      ...nb,
      messages: priorWithoutError,
    }));
    void executeGroundedQuery(
      precedingUserMsg.content,
      priorWithoutError.slice(0, -1)
    );
  };

  const handleRefineRetrieval = (assistantMsgId: string) => {
    if (isSending) return;
    const idx = activeNotebook.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx <= 0) return;
    const targetAssistantMsg = activeNotebook.messages[idx];
    const precedingUserMsg = activeNotebook.messages[idx - 1];
    if (!precedingUserMsg || precedingUserMsg.role !== 'user') return;

    const withoutOldAssistant = activeNotebook.messages.filter(
      (m) => m.id !== assistantMsgId
    );
    updateActiveNotebook((nb) => ({
      ...nb,
      messages: withoutOldAssistant,
    }));
    void executeGroundedQuery(precedingUserMsg.content, activeNotebook.messages.slice(0, idx - 1), {
      forceAgenticDeepen: true,
      previousWeakAnswer: targetAssistantMsg.content,
    });
  };

  const handleClearChat = () => {
    updateActiveNotebook((nb) => ({ ...nb, messages: [] }));
  };

  const handleToggleExtraNotebook = (extraNotebookId: string) => {
    if (extraNotebookId === activeNotebook.id) return;
    updateActiveNotebook((nb) => {
      const currentExtras = nb.archiveMode?.extraNotebookIds ?? [];
      const exists = currentExtras.includes(extraNotebookId);
      const nextExtras = exists
        ? currentExtras.filter((id) => id !== extraNotebookId)
        : [...currentExtras, extraNotebookId];
      return {
        ...nb,
        archiveMode: {
          ...nb.archiveMode,
          enabled: nb.archiveMode?.enabled ?? true,
          modalityFilter: nb.archiveMode?.modalityFilter ?? 'auto',
          extraNotebookIds: nextExtras,
        },
      };
    });
  };

  const handleClearExtraNotebooks = () => {
    updateActiveNotebook((nb) => ({
      ...nb,
      archiveMode: {
        ...nb.archiveMode,
        enabled: nb.archiveMode?.enabled ?? true,
        modalityFilter: nb.archiveMode?.modalityFilter ?? 'auto',
        extraNotebookIds: [],
      },
    }));
  };

  const handleToggleArchiveEnabled = (enabled: boolean) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      archiveMode: {
        ...nb.archiveMode,
        enabled,
        modalityFilter: nb.archiveMode?.modalityFilter ?? 'auto',
      },
    }));
  };

  const handleChangeArchiveModality = (modalityFilter: ArchiveModalityFilter) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      archiveMode: {
        ...nb.archiveMode,
        enabled: nb.archiveMode?.enabled ?? true,
        modalityFilter,
      },
    }));
  };

  const inspectableArchiveSources = useMemo(() => {
    const map = new Map<string, Source>();
    for (const msg of activeNotebook.messages) {
      for (const src of msg.citedSources ?? []) {
        map.set(src.id, src);
      }
    }
    for (const src of fallbackCitedSources) {
      if (!map.has(src.id)) {
        map.set(src.id, src);
      }
    }
    return Array.from(map.values());
  }, [activeNotebook.messages, fallbackCitedSources]);

  const handleSelectCitation = (citation: Citation) => {
    const allSources = [...activeNotebook.sources, ...inspectableArchiveSources];
    let target = allSources.find((s) => s.id === citation.sourceId);
    let resolvedSourceId = citation.sourceId;
    let resolvedPassageId = citation.passageId || 'P1';

    if (!target) {
      // Fallback for older saved citations lacking full retrievedSources payload
      const quote = citation.exactQuote?.trim();
      if (!quote) return;
      resolvedSourceId = citation.sourceId || `cit-fallback-${Date.now()}`;
      resolvedPassageId = citation.passageId || 'P1';
      target = {
        id: resolvedSourceId,
        title: citation.sourceTitle || 'Retrieved Archive Excerpt',
        type: 'text',
        content: quote,
        passages: [{ id: resolvedPassageId, index: 1, text: quote }],
        customInstructions: '',
        selected: true,
        wordCount: quote.split(/\s+/).filter(Boolean).length,
        addedAt: new Date().toISOString(),
      };
      setFallbackCitedSources((prev) => [
        ...prev.filter((s) => s.id !== target!.id),
        target!,
      ]);
    } else if (
      resolvedPassageId &&
      !target.passages.some((p) => p.id === resolvedPassageId) &&
      citation.exactQuote
    ) {
      const matched = target.passages.find((p) =>
        p.text.toLowerCase().includes(citation.exactQuote.slice(0, 40).toLowerCase())
      );
      if (matched) resolvedPassageId = matched.id;
      else if (target.passages[0]) resolvedPassageId = target.passages[0].id;
    }

    setIsSidebarCollapsed(false);
    setInspectedSourceId(resolvedSourceId);
    setCitationFocus({
      sourceId: resolvedSourceId,
      passageId: resolvedPassageId,
      exactQuote: citation.exactQuote,
      citationIndex: citation.index,
      nonce: Date.now(),
    });
    setMobileView('sources');
    if (
      activeNotebook.sources.some((s) => s.id === resolvedSourceId) &&
      !target.sourceGuide
    ) {
      void ensureSourceGuide(activeNotebook.id, target);
    }
  };

  const combinedPlan = buildCombinedArchivePlan(
    activeNotebook.id,
    activeNotebook.archiveMode?.extraNotebookIds ?? []
  );

  return (
    <div className="h-dvh flex flex-col bg-[#F6F8FC] overflow-hidden">
      <TopBar
        notebooks={notebooks}
        activeNotebook={activeNotebook}
        onSelectNotebook={handleSelectNotebook}
        apiKeyCount={apiKeyCount}
        proxyConfigured={proxyConfigured}
        onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
      />

      {/* Mobile Tab Switcher (hidden on desktop) */}
      <div className="lg:hidden px-4 pt-2.5 pb-1 shrink-0">
        <div
          role="tablist"
          aria-label="Workspace panels"
          className="grid grid-cols-2 p-1 bg-slate-200/70 rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === 'sources'}
            onClick={() => setMobileView('sources')}
            className={`py-2 text-xs font-semibold rounded-lg transition-colors tabular-nums ${
              mobileView === 'sources'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            Sources ({combinedPlan.totalReports.toLocaleString()})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === 'chat'}
            onClick={() => setMobileView('chat')}
            className={`py-2 text-xs font-semibold rounded-lg transition-colors ${
              mobileView === 'chat'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            Chat
          </button>
        </div>
      </div>

      {/* Main Two-Pane Notebook Workspace */}
      <div className="flex-1 min-h-0 p-3 lg:p-4 flex gap-4 overflow-hidden">
        {/* Left Pane: Sources & Archive Store */}
        {!isSidebarCollapsed && (
          <div
            className={`${
              mobileView === 'sources' ? 'block w-full' : 'hidden'
            } lg:block lg:w-[340px] xl:w-[370px] shrink-0 h-full min-h-0`}
          >
            <SourcesPanel
              activeNotebookId={activeNotebook.id}
              notebookTitle={activeNotebook.title}
              reportCount={activeNotebook.reportCount ?? 0}
              sources={activeNotebook.sources}
              extraInspectableSources={inspectableArchiveSources}
              inspectedSourceId={inspectedSourceId}
              citationFocus={citationFocus}
              loadingSourceGuideId={loadingSourceGuideId}
              archiveMode={activeNotebook.archiveMode}
              onToggleArchiveEnabled={handleToggleArchiveEnabled}
              onChangeArchiveModality={handleChangeArchiveModality}
              onToggleExtraNotebook={handleToggleExtraNotebook}
              onClearExtraNotebooks={handleClearExtraNotebooks}
              onInspectSource={handleInspectSource}
              onToggleSource={handleToggleSource}
              onToggleAllSources={handleToggleAllSources}
              onCollapsePanel={() => setIsSidebarCollapsed(true)}
            />
          </div>
        )}

        {/* Right / Main Pane: Grounded Chat */}
        <div
          className={`${
            mobileView === 'chat' ? 'block w-full' : 'hidden'
          } lg:block flex-1 min-w-0 h-full min-h-0`}
        >
          <ChatPanel
            notebook={activeNotebook}
            isSending={isSending}
            streamingContent={streamingContent}
            isSummarizing={isSummarizing}
            isSidebarCollapsed={isSidebarCollapsed}
            onExpandSidebar={() => setIsSidebarCollapsed(false)}
            onSendMessage={handleSendMessage}
            onRetryLastError={handleRetryLastError}
            onRefineRetrieval={handleRefineRetrieval}
            onClearChat={handleClearChat}
            onOpenConfigureChat={() => setIsConfigureChatOpen(true)}
            onSelectCitation={handleSelectCitation}
            onRefreshSummary={() =>
              void refreshNotebookSummary(activeNotebook.id, activeNotebook.sources)
            }
            apiKeyCount={apiKeyCount}
            proxyConfigured={proxyConfigured}
            onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
          />
        </div>
      </div>

      <ConfigureChatModal
        isOpen={isConfigureChatOpen}
        onClose={() => setIsConfigureChatOpen(false)}
      />

      <ApiKeyModal
        isOpen={isApiKeyModalOpen}
        onClose={() => setIsApiKeyModalOpen(false)}
        onKeysChanged={() => {
          setApiKeyCount(getStoredApiKeys().length);
          setProxyConfigured(isArchiveProxyConfigured());
        }}
      />
    </div>
  );
}
