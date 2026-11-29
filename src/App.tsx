import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AddSourceModal } from './components/AddSourceModal';
import { ApiKeyModal } from './components/ApiKeyModal';
import { ChatPanel } from './components/ChatPanel';
import { ConfigureChatModal } from './components/ConfigureChatModal';
import { SourcesPanel } from './components/SourcesPanel';
import { TopBar } from './components/TopBar';
import { createBlankNotebook } from './data/seedNotebooks';
import type {
  ActiveCitationFocus,
  ArchiveModalityFilter,
  ChatMessage,
  Citation,
  CustomInstructionsConfig,
  Notebook,
  Source,
} from './types/notebook';
import { DEFAULT_ARCHIVE_NOTEBOOK_ID } from './data/archiveStores';
import {
  deletePdfBlobFromIDB,
  loadNotebookState,
  loadNotebookStateAsync,
  markArchiveNotebookDeleted,
  saveNotebookState,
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

export default function App() {
  const initialState = useMemo(() => loadNotebookState(), []);
  const [notebooks, setNotebooks] = useState<Notebook[]>(initialState.notebooks);
  const [activeNotebookId, setActiveNotebookId] = useState<string>(
    initialState.activeNotebookId
  );

  const [inspectedSourceId, setInspectedSourceId] = useState<string | null>(null);
  const [citationFocus, setCitationFocus] = useState<ActiveCitationFocus | null>(null);
  const [isAddSourceOpen, setIsAddSourceOpen] = useState(false);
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

  const activeNotebook =
    notebooks.find((n) => n.id === activeNotebookId) ?? notebooks[0];

  useEffect(() => {
    let cancelled = false;
    void loadNotebookStateAsync().then((idbState) => {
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
    saveNotebookState({ notebooks, activeNotebookId: activeNotebook.id });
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

  const handleCreateNotebook = () => {
    const nb = createBlankNotebook(`Untitled notebook ${notebooks.length + 1}`);
    setNotebooks((prev) => [nb, ...prev]);
    setActiveNotebookId(nb.id);
    setInspectedSourceId(null);
    setCitationFocus(null);
    setMobileView('chat');
  };

  const handleDeleteNotebook = (id: string) => {
    if (notebooks.length <= 1) return;
    if (id === DEFAULT_ARCHIVE_NOTEBOOK_ID) {
      markArchiveNotebookDeleted();
    }
    const doomed = notebooks.find((n) => n.id === id);
    if (doomed) {
      for (const s of doomed.sources) {
        if (s.type === 'pdf') {
          void deletePdfBlobFromIDB(s.id);
        }
      }
    }
    const remaining = notebooks.filter((n) => n.id !== id);
    setNotebooks(remaining);
    if (activeNotebookId === id) {
      setActiveNotebookId(remaining[0].id);
      setInspectedSourceId(null);
      setCitationFocus(null);
    }
  };

  const handleRenameNotebook = (title: string) => {
    updateActiveNotebook((nb) => ({ ...nb, title }));
  };

  const handleAddSources = (newSources: Source[]) => {
    const nextSources = [...activeNotebook.sources, ...newSources];
    const shouldAutoTitle =
      activeNotebook.sources.length === 0 &&
      activeNotebook.title.startsWith('Untitled notebook') &&
      newSources[0]?.title;

    updateActiveNotebook((nb) => ({
      ...nb,
      title: shouldAutoTitle ? newSources[0].title.slice(0, 80) : nb.title,
      sources: nextSources,
    }));

    void refreshNotebookSummary(activeNotebook.id, nextSources);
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

  const handleRemoveSource = (sourceId: string) => {
    void deletePdfBlobFromIDB(sourceId);
    updateActiveNotebook((nb) => ({
      ...nb,
      sources: nb.sources.filter((s) => s.id !== sourceId),
    }));
    if (inspectedSourceId === sourceId) {
      setInspectedSourceId(null);
      setCitationFocus(null);
    }
  };

  const handleUpdateSourceInstructions = (sourceId: string, instructions: string) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      sources: nb.sources.map((s) =>
        s.id === sourceId ? { ...s, customInstructions: instructions } : s
      ),
    }));
  };

  const handleRenameSource = (sourceId: string, newTitle: string) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      sources: nb.sources.map((s) =>
        s.id === sourceId ? { ...s, title: newTitle } : s
      ),
    }));
  };

  const handleSaveCustomInstructions = (nextConfig: CustomInstructionsConfig) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      customInstructions: nextConfig,
    }));
  };

  const executeGroundedQuery = async (
    question: string,
    priorMessages: ChatMessage[]
  ) => {
    const selectedSources = activeNotebook.sources.filter((s) => s.selected);
    const archiveEnabled = Boolean(activeNotebook.archiveMode?.enabled);
    if (selectedSources.length === 0 && !archiveEnabled) return;

    setIsSending(true);
    setStreamingContent('');
    try {
      const historyPayload = priorMessages
        .filter((m) => !m.error)
        .slice(-8)
        .map((m) => ({ role: m.role, content: m.content }));

      const data = await queryGroundedChatClient({
        question,
        sources: selectedSources,
        customInstructions: activeNotebook.customInstructions,
        history: historyPayload,
        archiveMode: activeNotebook.archiveMode,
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

  const handleClearChat = () => {
    updateActiveNotebook((nb) => ({ ...nb, messages: [] }));
  };

  const handleToggleArchiveEnabled = (enabled: boolean) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      archiveMode: {
        enabled,
        modalityFilter: nb.archiveMode?.modalityFilter ?? 'auto',
      },
    }));
  };

  const handleChangeArchiveModality = (modalityFilter: ArchiveModalityFilter) => {
    updateActiveNotebook((nb) => ({
      ...nb,
      archiveMode: {
        enabled: nb.archiveMode?.enabled ?? true,
        modalityFilter,
      },
    }));
  };

  const handleSelectCitation = (citation: Citation) => {
    const target = activeNotebook.sources.find((s) => s.id === citation.sourceId);
    if (!target) {
      return;
    }
    setIsSidebarCollapsed(false);
    setInspectedSourceId(citation.sourceId);
    setCitationFocus({
      sourceId: citation.sourceId,
      passageId: citation.passageId,
      exactQuote: citation.exactQuote,
      citationIndex: citation.index,
      nonce: Date.now(),
    });
    setMobileView('sources');
    if (!target.sourceGuide) {
      void ensureSourceGuide(activeNotebook.id, target);
    }
  };

  const hasCustomInstructions =
    activeNotebook.customInstructions.goalPreset !== 'default' ||
    activeNotebook.customInstructions.responseLength !== 'default';

  const selectedSourcesCount = activeNotebook.sources.filter((s) => s.selected).length;

  return (
    <div className="h-dvh flex flex-col bg-[#F6F8FC] overflow-hidden">
      <TopBar
        notebooks={notebooks}
        activeNotebook={activeNotebook}
        onSelectNotebook={handleSelectNotebook}
        onCreateNotebook={handleCreateNotebook}
        onRenameNotebook={handleRenameNotebook}
        onDeleteNotebook={handleDeleteNotebook}
        onOpenConfigureChat={() => setIsConfigureChatOpen(true)}
        hasCustomInstructions={hasCustomInstructions}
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
            Sources ({selectedSourcesCount}/{activeNotebook.sources.length})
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
        {/* Left Pane: Sources & Source Viewer */}
        {!isSidebarCollapsed && (
          <div
            className={`${
              mobileView === 'sources' ? 'block w-full' : 'hidden'
            } lg:block lg:w-[340px] xl:w-[370px] shrink-0 h-full min-h-0`}
          >
            <SourcesPanel
              sources={activeNotebook.sources}
              inspectedSourceId={inspectedSourceId}
              citationFocus={citationFocus}
              loadingSourceGuideId={loadingSourceGuideId}
              archiveMode={activeNotebook.archiveMode}
              onToggleArchiveEnabled={handleToggleArchiveEnabled}
              onChangeArchiveModality={handleChangeArchiveModality}
              onInspectSource={handleInspectSource}
              onToggleSource={handleToggleSource}
              onToggleAllSources={handleToggleAllSources}
              onRemoveSource={handleRemoveSource}
              onUpdateSourceInstructions={handleUpdateSourceInstructions}
              onRenameSource={handleRenameSource}
              onOpenAddSource={() => setIsAddSourceOpen(true)}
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
            onClearChat={handleClearChat}
            onOpenConfigureChat={() => setIsConfigureChatOpen(true)}
            onOpenAddSource={() => setIsAddSourceOpen(true)}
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

      <AddSourceModal
        isOpen={isAddSourceOpen}
        onClose={() => setIsAddSourceOpen(false)}
        onAddSources={handleAddSources}
      />

      <ConfigureChatModal
        isOpen={isConfigureChatOpen}
        config={activeNotebook.customInstructions}
        onClose={() => setIsConfigureChatOpen(false)}
        onSave={handleSaveCustomInstructions}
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
