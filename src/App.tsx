import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiKeyModal } from './components/ApiKeyModal';
import { ChatPanel } from './components/ChatPanel';
import { ConfigureChatModal } from './components/ConfigureChatModal';
import { SourcesPanel } from './components/SourcesPanel';
import { studioArtifactToPlainText } from './components/StudioArtifactViewer';
import { StudioPanel, type StudioGenerateRequest } from './components/StudioPanel';
import { TopBar } from './components/TopBar';
import {
  buildCombinedArchivePlan,
  LOCKED_CUSTOM_INSTRUCTIONS,
} from './data/notebookCatalog';
import type {
  ActiveCitationFocus,
  ArchiveModalityFilter,
  ChatMessage,
  ChatSession,
  Citation,
  Notebook,
  SavedNote,
  Source,
  SourceGuide,
  StudioArtifact,
  StudioArtifactType,
} from './types/notebook';
import {
  loadNotesByNotebookFromIDB,
  loadSessionsByNotebookFromIDB,
  loadSourceGuidesFromIDB,
  loadStudioArtifactsByNotebookFromIDB,
  loadWorkspaceState,
  loadWorkspaceStateAsync,
  saveNotesForNotebookToIDB,
  saveSessionsForNotebookToIDB,
  saveSourceGuideToIDB,
  saveStudioArtifactsForNotebookToIDB,
  saveWorkspaceState,
  type NotebookSessionsState,
} from './utils/storage';
import { countWords, segmentSourceText } from './utils/sourceChunking';
import {
  getStoredApiKeys,
  hydrateProxyUrlFromLocation,
  isArchiveProxyConfigured,
} from './services/geminiKeyManager';
import {
  generateNotebookSummaryClient,
  generateSourceGuideClient,
  generateStudioArtifactClient,
  queryGroundedChatClient,
} from './services/geminiClient';

function buildFirstTurnResidentDraftPrompt(rawFindings: string): string {
  return (
    `I have the following raw findings {${rawFindings.trim()}}. Draft a complete report based on these findings. These are findings by my visual interpretation. And be aware that my visual interpretation may be wrong since I am a radiology resident only. Do not simply copy my raw wording. Act as an expert attending radiologist refining a resident's draft. You must translate my descriptive findings into the polished, expert medical terminology, lexicon, and phrasing used in the uploaded sample reports. You MUST format it exactly like the style of sample reports in the uploaded document with an appropriate impression.\n\n` +
    `After the report, append a separate section titled 'Attending Feedback & Teaching Points'. In this section, analyze my raw findings against the uploaded database. Based on the pathologies I identified, point out any subtle associated findings, secondary signs, or critical 'pertinent negatives' that a resident typically misses in this specific type of case, so I know what else to look for on the images.`
  );
}

function deriveSessionTitle(messages: ChatMessage[], fallbackTitle: string): string {
  const firstUser = messages.find((m) => m.role === 'user' && m.content.trim().length > 0);
  if (!firstUser) return fallbackTitle;
  const singleLine = firstUser.content.replace(/\s+/g, ' ').trim();
  return singleLine.length > 42 ? `${singleLine.slice(0, 42)}…` : singleLine;
}

function deriveNoteTitle(content: string): string {
  const lines = content
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.replace(/^#{1,6}\s+/, '').replace(/\*\*/g, '').replace(/\[\d+(?:\s*,\s*\d+)*\]/g, '').trim())
    .filter(Boolean);
  const first = lines[0] ?? '';
  if (!first) return `Saved Note · ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  return first.length > 56 ? `${first.slice(0, 56)}…` : first;
}

function isDefaultSessionTitle(title: string): boolean {
  return /^Case \d+$/i.test(title.trim()) || title.trim() === 'New Case';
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
  const [isStudioCollapsed, setIsStudioCollapsed] = useState(false);
  const [mobileView, setMobileView] = useState<'sources' | 'chat' | 'studio'>('chat');
  const [isSending, setIsSending] = useState(false);
  const [retrievalPhase, setRetrievalPhase] = useState('');
  const [streamingContent, setStreamingContent] = useState('');
  const [streamingThought, setStreamingThought] = useState('');
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [loadingSourceGuideId, setLoadingSourceGuideId] = useState<string | null>(null);
  const [hasHydratedIdb, setHasHydratedIdb] = useState(false);
  const [fallbackCitedSources, setFallbackCitedSources] = useState<Source[]>([]);

  const [notesByNotebookId, setNotesByNotebookId] = useState<Record<string, SavedNote[]>>({});
  const [sourceGuidesById, setSourceGuidesById] = useState<Record<string, SourceGuide>>({});
  const [sessionsByNotebookId, setSessionsByNotebookId] = useState<
    Record<string, NotebookSessionsState>
  >({});
  const [studioArtifactsByNotebookId, setStudioArtifactsByNotebookId] = useState<
    Record<string, StudioArtifact[]>
  >({});
  const [selectedStudioArtifactId, setSelectedStudioArtifactId] = useState<string | null>(null);
  const [isGeneratingStudio, setIsGeneratingStudio] = useState(false);
  const [generatingStudioType, setGeneratingStudioType] = useState<StudioArtifactType | null>(
    null
  );
  const [studioStatus, setStudioStatus] = useState('');
  const [studioError, setStudioError] = useState<string | null>(null);
  const [studioInitialFocusPrompt, setStudioInitialFocusPrompt] = useState('');

  const activeAbortRef = useRef<AbortController | null>(null);
  const studioAbortRef = useRef<AbortController | null>(null);
  const streamingContentRef = useRef('');
  const streamingThoughtRef = useRef('');
  const notebooksRef = useRef(notebooks);
  notebooksRef.current = notebooks;
  const sessionsRef = useRef(sessionsByNotebookId);
  sessionsRef.current = sessionsByNotebookId;
  const sourceGuidesRef = useRef(sourceGuidesById);
  sourceGuidesRef.current = sourceGuidesById;

  const userSwitchedNotebookRef = useRef(false);
  const userModifiedNotebooksRef = useRef<Set<string>>(new Set());
  const userModifiedNotesRef = useRef<Set<string>>(new Set());
  const userModifiedSessionsRef = useRef<Set<string>>(new Set());
  const userModifiedStudioRef = useRef<Set<string>>(new Set());

  const activeNotebook =
    notebooks.find((n) => n.id === activeNotebookId) ?? notebooks[0];

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      loadWorkspaceStateAsync(),
      loadNotesByNotebookFromIDB(),
      loadSourceGuidesFromIDB(),
      loadSessionsByNotebookFromIDB(),
      loadStudioArtifactsByNotebookFromIDB(),
    ]).then(([idbState, loadedNotes, loadedGuides, loadedSessions, loadedStudio]) => {
      if (cancelled) return;

      setNotesByNotebookId((prev) => {
        const next: Record<string, SavedNote[]> = { ...loadedNotes };
        for (const nbId of userModifiedNotesRef.current) {
          if (prev[nbId] !== undefined) {
            next[nbId] = prev[nbId];
          }
        }
        return next;
      });
      setStudioArtifactsByNotebookId((prev) => {
        const next: Record<string, StudioArtifact[]> = { ...loadedStudio };
        for (const nbId of userModifiedStudioRef.current) {
          if (prev[nbId] !== undefined) {
            next[nbId] = prev[nbId];
          }
        }
        return next;
      });
      setSourceGuidesById((prev) => ({ ...loadedGuides, ...prev }));

      const baseNotebooks = idbState ? idbState.notebooks : notebooksRef.current;
      const inMemoryById = new Map(notebooksRef.current.map((n) => [n.id, n]));
      const hydratedSessions: Record<string, NotebookSessionsState> = {
        ...loadedSessions,
      };

      const syncedNotebooks = baseNotebooks.map((nb) => {
        if (userModifiedNotebooksRef.current.has(nb.id)) {
          const currentMem = inMemoryById.get(nb.id);
          if (currentMem) {
            const extraFromIdb = nb.sources.filter(
              (s) => !currentMem.sources.some((m) => m.id === s.id)
            );
            return extraFromIdb.length > 0
              ? { ...currentMem, sources: [...currentMem.sources, ...extraFromIdb] }
              : currentMem;
          }
        }
        const sessState = hydratedSessions[nb.id];
        if (sessState && sessState.sessions.length > 0) {
          const activeSess =
            sessState.sessions.find((s) => s.id === sessState.activeSessionId) ??
            sessState.sessions[0];
          return {
            ...nb,
            messages: activeSess.messages,
          };
        }
        if (nb.messages.length > 0) {
          const defaultSess: ChatSession = {
            id: `session-${nb.id}-1`,
            title: deriveSessionTitle(nb.messages, 'Case 1'),
            messages: nb.messages,
            updatedAt: nb.updatedAt,
          };
          hydratedSessions[nb.id] = {
            activeSessionId: defaultSess.id,
            sessions: [defaultSess],
          };
        }
        return nb;
      });

      setSessionsByNotebookId((prev) => {
        const next: Record<string, NotebookSessionsState> = { ...hydratedSessions };
        for (const nbId of userModifiedSessionsRef.current) {
          if (prev[nbId] !== undefined) {
            next[nbId] = prev[nbId];
          }
        }
        return next;
      });
      setNotebooks(syncedNotebooks);
      if (idbState && !userSwitchedNotebookRef.current) {
        setActiveNotebookId(idbState.activeNotebookId);
      }
      setHasHydratedIdb(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!hasHydratedIdb) return;
    saveWorkspaceState(notebooks, activeNotebook.id);
  }, [notebooks, activeNotebook.id, hasHydratedIdb]);

  const updateNotebookById = useCallback(
    (notebookId: string, updater: (notebook: Notebook) => Notebook) => {
      userModifiedNotebooksRef.current.add(notebookId);
      setNotebooks((prev) =>
        prev.map((nb) =>
          nb.id === notebookId
            ? { ...updater(nb), updatedAt: new Date().toISOString() }
            : nb
        )
      );
    },
    []
  );

  const updateActiveNotebook = useCallback(
    (updater: (notebook: Notebook) => Notebook) => {
      updateNotebookById(activeNotebook.id, updater);
    },
    [activeNotebook.id, updateNotebookById]
  );

  const syncNotebookMessagesAndSession = useCallback(
    (notebookId: string, nextMessages: ChatMessage[]) => {
      const now = new Date().toISOString();
      userModifiedSessionsRef.current.add(notebookId);
      updateNotebookById(notebookId, (nb) => ({
        ...nb,
        messages: nextMessages,
      }));

      setSessionsByNotebookId((prev) => {
        const current = prev[notebookId];
        let nextState: NotebookSessionsState;

        if (!current || current.sessions.length === 0) {
          const firstSess: ChatSession = {
            id: `session-${Date.now()}`,
            title: deriveSessionTitle(nextMessages, 'Case 1'),
            messages: nextMessages,
            updatedAt: now,
          };
          nextState = {
            activeSessionId: firstSess.id,
            sessions: [firstSess],
          };
        } else {
          const updatedSessions = current.sessions.map((sess) => {
            if (sess.id !== current.activeSessionId) return sess;
            const nextTitle =
              isDefaultSessionTitle(sess.title) &&
              nextMessages.some((m) => m.role === 'user')
                ? deriveSessionTitle(nextMessages, sess.title)
                : sess.title;
            return {
              ...sess,
              title: nextTitle,
              messages: nextMessages,
              updatedAt: now,
            };
          });
          nextState = {
            activeSessionId: current.activeSessionId,
            sessions: updatedSessions,
          };
        }

        void saveSessionsForNotebookToIDB(notebookId, nextState);
        return {
          ...prev,
          [notebookId]: nextState,
        };
      });
    },
    [updateNotebookById]
  );

  const refreshNotebookSummary = useCallback(
    async (targetNotebookId: string, sources: Source[]) => {
      const nb = notebooksRef.current.find((n) => n.id === targetNotebookId);
      const selected = sources.filter((s) => s.selected);
      const archiveEnabled = Boolean(nb?.archiveMode?.enabled);
      if (selected.length === 0 && !archiveEnabled) return;

      setIsSummarizing(true);
      try {
        const data = await generateNotebookSummaryClient(selected, {
          archiveMode: nb?.archiveMode,
          primaryNotebookId: targetNotebookId,
          notebookTitle: nb?.title,
        });
        if (data.summary) {
          setNotebooks((prev) =>
            prev.map((item) =>
              item.id === targetNotebookId
                ? {
                    ...item,
                    summary: data.summary ?? item.summary,
                    suggestedQuestions:
                      data.suggestedQuestions && data.suggestedQuestions.length > 0
                        ? data.suggestedQuestions
                        : item.suggestedQuestions,
                    updatedAt: new Date().toISOString(),
                  }
                : item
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
      if (source.sourceGuide || sourceGuidesRef.current[source.id]) return;
      if (source.wordCount < 15) return;

      setLoadingSourceGuideId(source.id);
      try {
        const data = await generateSourceGuideClient(source);
        if (data.summary) {
          const guide: SourceGuide = {
            summary: data.summary ?? '',
            keyTopics: Array.isArray(data.keyTopics) ? data.keyTopics : [],
          };
          setSourceGuidesById((prev) => ({
            ...prev,
            [source.id]: guide,
          }));
          void saveSourceGuideToIDB(source.id, guide);

          setNotebooks((prev) =>
            prev.map((nb) =>
              nb.id === targetNotebookId
                ? {
                    ...nb,
                    sources: nb.sources.map((s) =>
                      s.id === source.id ? { ...s, sourceGuide: guide } : s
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

  const inspectableArchiveSources = useMemo(() => {
    const map = new Map<string, Source>();
    const attachGuide = (src: Source): Source => {
      const cached = sourceGuidesById[src.id];
      return cached && !src.sourceGuide ? { ...src, sourceGuide: cached } : src;
    };

    for (const msg of activeNotebook.messages) {
      for (const src of msg.citedSources ?? []) {
        map.set(src.id, attachGuide(src));
      }
      for (const src of msg.referencedSources ?? []) {
        if (!map.has(src.id)) {
          map.set(src.id, attachGuide(src));
        }
      }
    }
    for (const note of notesByNotebookId[activeNotebook.id] ?? []) {
      for (const src of note.citedSources ?? []) {
        if (!map.has(src.id)) {
          map.set(src.id, attachGuide(src));
        }
      }
    }
    for (const src of fallbackCitedSources) {
      if (!map.has(src.id)) {
        map.set(src.id, attachGuide(src));
      }
    }
    return Array.from(map.values());
  }, [
    activeNotebook.id,
    activeNotebook.messages,
    fallbackCitedSources,
    notesByNotebookId,
    sourceGuidesById,
  ]);

  const activeSourcesWithGuides = useMemo(
    () =>
      activeNotebook.sources.map((s) => {
        const cached = sourceGuidesById[s.id];
        return cached && !s.sourceGuide ? { ...s, sourceGuide: cached } : s;
      }),
    [activeNotebook.sources, sourceGuidesById]
  );

  const handleInspectSource = useCallback(
    (sourceId: string | null) => {
      setInspectedSourceId(sourceId);
      if (!sourceId) {
        setCitationFocus(null);
        return;
      }
      const target =
        activeSourcesWithGuides.find((s) => s.id === sourceId) ??
        inspectableArchiveSources.find((s) => s.id === sourceId);
      if (target && !target.sourceGuide && !sourceGuidesRef.current[target.id]) {
        void ensureSourceGuide(activeNotebook.id, target);
      }
    },
    [
      activeNotebook.id,
      activeSourcesWithGuides,
      inspectableArchiveSources,
      ensureSourceGuide,
    ]
  );

  const handleInspectArchiveSource = useCallback(
    (source: Source) => {
      setFallbackCitedSources((prev) => [
        ...prev.filter((s) => s.id !== source.id),
        source,
      ]);
      setIsSidebarCollapsed(false);
      setInspectedSourceId(source.id);
      setCitationFocus(null);
      setMobileView('sources');
      if (!source.sourceGuide && !sourceGuidesRef.current[source.id]) {
        void ensureSourceGuide(activeNotebook.id, source);
      }
    },
    [activeNotebook.id, ensureSourceGuide]
  );

  const handleSelectNotebook = (id: string) => {
    userSwitchedNotebookRef.current = true;
    activeAbortRef.current?.abort();
    studioAbortRef.current?.abort();
    setActiveNotebookId(id);
    setInspectedSourceId(null);
    setCitationFocus(null);
    setSelectedStudioArtifactId(null);
    setStudioError(null);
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

  const handleStopGeneration = useCallback(() => {
    activeAbortRef.current?.abort();
  }, []);

  const executeGroundedQuery = async (
    rawUserQuestion: string,
    priorMessages: ChatMessage[],
    currentMessagesAfterUser: ChatMessage[],
    options?: {
      targetNotebookId?: string;
      forceAgenticDeepen?: boolean;
      previousWeakAnswer?: string;
    }
  ) => {
    const targetNbId = options?.targetNotebookId ?? activeNotebook.id;
    const targetNb =
      notebooksRef.current.find((n) => n.id === targetNbId) ?? activeNotebook;

    const selectedSources = targetNb.sources.filter((s) => s.selected);
    const archiveEnabled = Boolean(targetNb.archiveMode?.enabled);
    if (selectedSources.length === 0 && !archiveEnabled) return;

    // First message in conversation wraps user's raw findings into {REPORT} silently;
    // subsequent follow-up turns send exact user text without wrapping.
    const isFirstUserTurn = !priorMessages.some((m) => m.role === 'user');
    const promptForModel = isFirstUserTurn
      ? buildFirstTurnResidentDraftPrompt(rawUserQuestion)
      : rawUserQuestion;

    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;

    setIsSending(true);
    setRetrievalPhase(
      archiveEnabled
        ? 'Searching archive & retrieving matching reports...'
        : 'Checking selected sources and verifying citations...'
    );
    setStreamingContent('');
    setStreamingThought('');
    streamingContentRef.current = '';
    streamingThoughtRef.current = '';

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
        archiveMode: targetNb.archiveMode,
        primaryNotebookId: targetNb.id,
        forceAgenticDeepen: options?.forceAgenticDeepen,
        previousWeakAnswer: options?.previousWeakAnswer,
        signal: controller.signal,
        onThoughtDelta: (thoughts) => {
          if (controller.signal.aborted || activeAbortRef.current !== controller) {
            return;
          }
          streamingThoughtRef.current = thoughts;
          setStreamingThought(thoughts);
        },
        onStreamDelta: (partialText) => {
          if (controller.signal.aborted || activeAbortRef.current !== controller) {
            return;
          }
          const trimmed = partialText.trim();
          if (
            /^\*(?:Searching archive|Agentic|Whole-Report Continuity|RankGPT Reranker)[^*]*\*$/.test(
              trimmed
            )
          ) {
            setRetrievalPhase(trimmed.slice(1, -1));
            return;
          }
          const selfRagMatch = partialText.match(
            /\n\n---\n\*(Self-RAG Verification:[^*]+)\*$/
          );
          if (selfRagMatch && typeof selfRagMatch.index === 'number') {
            const draftOnly = partialText.slice(0, selfRagMatch.index).trimEnd();
            setRetrievalPhase(selfRagMatch[1]);
            streamingContentRef.current = draftOnly;
            setStreamingContent(draftOnly);
            return;
          }
          setRetrievalPhase('Streaming response...');
          streamingContentRef.current = partialText;
          setStreamingContent(partialText);
        },
      });

      if (controller.signal.aborted || activeAbortRef.current !== controller) {
        return;
      }

      const assistantMsg: ChatMessage = {
        id: `msg-ast-${Date.now()}`,
        role: 'assistant',
        content: data.answer || '',
        ...(data.thoughtSummary ? { thoughtSummary: data.thoughtSummary } : {}),
        citations: Array.isArray(data.citations) ? data.citations : [],
        insufficientContext: Boolean(data.insufficientContext),
        usedSourceCount: data.usedSourceCount ?? selectedSources.length,
        retrievalMode: data.retrievalMode,
        passagesUsed: data.passagesUsed,
        totalPassages: data.totalPassages,
        modelUsed: data.modelUsed,
        retrievalNote: data.retrievalNote,
        citedSources: Array.isArray(data.retrievedSources)
          ? data.retrievedSources
          : undefined,
        referencedSources: Array.isArray(data.referencedSources)
          ? data.referencedSources
          : undefined,
        followUpQuestions: Array.isArray(data.followUpQuestions)
          ? data.followUpQuestions
          : undefined,
        createdAt: new Date().toISOString(),
      };

      syncNotebookMessagesAndSession(targetNbId, [
        ...currentMessagesAfterUser,
        assistantMsg,
      ]);
    } catch (err) {
      if (activeAbortRef.current !== controller) {
        return;
      }
      const aborted =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');

      if (aborted) {
        const partial = streamingContentRef.current.trim();
        const partialThought = streamingThoughtRef.current.trim();
        if (partial.length > 0) {
          const stoppedMsg: ChatMessage = {
            id: `msg-ast-${Date.now()}`,
            role: 'assistant',
            content: partial,
            ...(partialThought ? { thoughtSummary: partialThought } : {}),
            citations: [],
            retrievalNote: 'Stopped by user',
            createdAt: new Date().toISOString(),
          };
          syncNotebookMessagesAndSession(targetNbId, [
            ...currentMessagesAfterUser,
            stoppedMsg,
          ]);
        }
        return;
      }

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
      syncNotebookMessagesAndSession(targetNbId, [
        ...currentMessagesAfterUser,
        errorMsg,
      ]);
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
        setIsSending(false);
        setRetrievalPhase('');
        setStreamingContent('');
        setStreamingThought('');
        streamingContentRef.current = '';
        streamingThoughtRef.current = '';
      }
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
    const nextWithUser = [...prior, userMsg];
    syncNotebookMessagesAndSession(activeNotebook.id, nextWithUser);
    void executeGroundedQuery(question, prior, nextWithUser);
  };

  const handleRetryLastError = (failedAssistantMsgId: string) => {
    const idx = activeNotebook.messages.findIndex((m) => m.id === failedAssistantMsgId);
    if (idx <= 0) return;
    const precedingUserMsg = activeNotebook.messages[idx - 1];
    if (!precedingUserMsg || precedingUserMsg.role !== 'user') return;

    const priorBeforeTurn = activeNotebook.messages.slice(0, idx - 1);
    const truncated = [...priorBeforeTurn, precedingUserMsg];
    syncNotebookMessagesAndSession(activeNotebook.id, truncated);
    void executeGroundedQuery(precedingUserMsg.content, priorBeforeTurn, truncated);
  };

  const handleRefineRetrieval = (assistantMsgId: string) => {
    if (isSending) return;
    const idx = activeNotebook.messages.findIndex((m) => m.id === assistantMsgId);
    if (idx <= 0) return;
    const targetAssistantMsg = activeNotebook.messages[idx];
    const precedingUserMsg = activeNotebook.messages[idx - 1];
    if (!precedingUserMsg || precedingUserMsg.role !== 'user') return;

    // Truncate cleanly from this turn onward so refined answer replaces in exact order
    const priorBeforeTurn = activeNotebook.messages.slice(0, idx - 1);
    const truncated = [...priorBeforeTurn, precedingUserMsg];
    syncNotebookMessagesAndSession(activeNotebook.id, truncated);
    void executeGroundedQuery(precedingUserMsg.content, priorBeforeTurn, truncated, {
      targetNotebookId: activeNotebook.id,
      forceAgenticDeepen: true,
      previousWeakAnswer: targetAssistantMsg.content,
    });
  };

  const handleClearChat = () => {
    if (isSending) return;
    syncNotebookMessagesAndSession(activeNotebook.id, []);
  };

  const handleRateMessage = useCallback(
    (messageId: string, feedback: ChatMessage['feedback']) => {
      const nb = notebooksRef.current.find((n) => n.id === activeNotebook.id);
      if (!nb) return;
      const nextMessages = nb.messages.map((m) =>
        m.id === messageId ? { ...m, feedback } : m
      );
      syncNotebookMessagesAndSession(nb.id, nextMessages);
    },
    [activeNotebook.id, syncNotebookMessagesAndSession]
  );

  const activeSessionsState = useMemo<NotebookSessionsState>(() => {
    const existing = sessionsByNotebookId[activeNotebook.id];
    if (existing && existing.sessions.length > 0) {
      return existing;
    }
    return {
      activeSessionId: `session-${activeNotebook.id}-1`,
      sessions: [
        {
          id: `session-${activeNotebook.id}-1`,
          title: deriveSessionTitle(activeNotebook.messages, 'Case 1'),
          messages: activeNotebook.messages,
          updatedAt: activeNotebook.updatedAt,
        },
      ],
    };
  }, [
    activeNotebook.id,
    activeNotebook.messages,
    activeNotebook.updatedAt,
    sessionsByNotebookId,
  ]);

  const handleNewSession = useCallback(() => {
    if (isSending) return;
    const nbId = activeNotebook.id;
    const now = new Date().toISOString();
    const current = sessionsRef.current[nbId] ?? activeSessionsState;
    const newSess: ChatSession = {
      id: `session-${Date.now()}`,
      title: `Case ${current.sessions.length + 1}`,
      messages: [],
      updatedAt: now,
    };
    const nextState: NotebookSessionsState = {
      activeSessionId: newSess.id,
      sessions: [...current.sessions, newSess],
    };
    userModifiedSessionsRef.current.add(nbId);
    setSessionsByNotebookId((prev) => ({ ...prev, [nbId]: nextState }));
    void saveSessionsForNotebookToIDB(nbId, nextState);
    updateNotebookById(nbId, (nb) => ({ ...nb, messages: [] }));
  }, [activeNotebook.id, activeSessionsState, isSending, updateNotebookById]);

  const handleSelectSession = useCallback(
    (sessionId: string) => {
      if (isSending) return;
      const nbId = activeNotebook.id;
      const current = sessionsRef.current[nbId] ?? activeSessionsState;
      const target = current.sessions.find((s) => s.id === sessionId);
      if (!target) return;
      const nextState: NotebookSessionsState = {
        ...current,
        activeSessionId: target.id,
      };
      userModifiedSessionsRef.current.add(nbId);
      setSessionsByNotebookId((prev) => ({ ...prev, [nbId]: nextState }));
      void saveSessionsForNotebookToIDB(nbId, nextState);
      updateNotebookById(nbId, (nb) => ({ ...nb, messages: target.messages }));
      setCitationFocus(null);
    },
    [activeNotebook.id, activeSessionsState, isSending, updateNotebookById]
  );

  const handleDeleteSession = useCallback(
    (sessionId: string) => {
      if (isSending) return;
      const nbId = activeNotebook.id;
      const current = sessionsRef.current[nbId] ?? activeSessionsState;
      const remaining = current.sessions.filter((s) => s.id !== sessionId);
      const nextSessions =
        remaining.length > 0
          ? remaining
          : [
              {
                id: `session-${Date.now()}`,
                title: 'Case 1',
                messages: [],
                updatedAt: new Date().toISOString(),
              },
            ];
      const nextActive =
        current.activeSessionId === sessionId ||
        !nextSessions.some((s) => s.id === current.activeSessionId)
          ? nextSessions[0]
          : nextSessions.find((s) => s.id === current.activeSessionId)!;

      const nextState: NotebookSessionsState = {
        activeSessionId: nextActive.id,
        sessions: nextSessions,
      };
      userModifiedSessionsRef.current.add(nbId);
      setSessionsByNotebookId((prev) => ({ ...prev, [nbId]: nextState }));
      void saveSessionsForNotebookToIDB(nbId, nextState);
      updateNotebookById(nbId, (nb) => ({ ...nb, messages: nextActive.messages }));
      setCitationFocus(null);
    },
    [activeNotebook.id, activeSessionsState, isSending, updateNotebookById]
  );

  const activeNotes = notesByNotebookId[activeNotebook.id] ?? [];

  const updateNotebookNotes = useCallback(
    (notebookId: string, updater: (prev: SavedNote[]) => SavedNote[]) => {
      userModifiedNotesRef.current.add(notebookId);
      setNotesByNotebookId((prev) => {
        const nextList = updater(prev[notebookId] ?? []);
        void saveNotesForNotebookToIDB(notebookId, nextList);
        return {
          ...prev,
          [notebookId]: nextList,
        };
      });
    },
    []
  );

  const handleSaveToNote = useCallback(
    (message: ChatMessage) => {
      const now = new Date().toISOString();
      const note: SavedNote = {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        notebookId: activeNotebook.id,
        title: deriveNoteTitle(message.content),
        content: message.content,
        isReadOnlyCited: true,
        citations: message.citations,
        citedSources: message.citedSources ?? message.referencedSources,
        createdAt: now,
        updatedAt: now,
      };
      updateNotebookNotes(activeNotebook.id, (prev) => [note, ...prev]);
    },
    [activeNotebook.id, updateNotebookNotes]
  );

  const handleCreateNote = useCallback(
    (title: string, content: string): SavedNote => {
      const now = new Date().toISOString();
      const note: SavedNote = {
        id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        notebookId: activeNotebook.id,
        title: title.trim() || 'Untitled Clinical Note',
        content,
        isReadOnlyCited: false,
        createdAt: now,
        updatedAt: now,
      };
      updateNotebookNotes(activeNotebook.id, (prev) => [note, ...prev]);
      return note;
    },
    [activeNotebook.id, updateNotebookNotes]
  );

  const handleUpdateNote = useCallback(
    (
      noteId: string,
      updates: {
        title?: string;
        content?: string;
        isReadOnlyCited?: boolean;
        citations?: Citation[];
      }
    ) => {
      const now = new Date().toISOString();
      updateNotebookNotes(activeNotebook.id, (prev) =>
        prev.map((n) =>
          n.id === noteId
            ? {
                ...n,
                ...updates,
                updatedAt: now,
              }
            : n
        )
      );
    },
    [activeNotebook.id, updateNotebookNotes]
  );

  const handleDeleteNote = useCallback(
    (noteId: string) => {
      updateNotebookNotes(activeNotebook.id, (prev) =>
        prev.filter((n) => n.id !== noteId)
      );
    },
    [activeNotebook.id, updateNotebookNotes]
  );

  const handleConvertNoteToSource = useCallback(
    (note: SavedNote) => {
      const cleanText = note.content.trim();
      if (!cleanText) return;
      const newSource: Source = {
        id: `note-src-${note.id}`,
        title: `Note: ${note.title}`,
        type: 'text',
        content: cleanText,
        passages: segmentSourceText(cleanText),
        customInstructions: '',
        selected: true,
        wordCount: countWords(cleanText),
        addedAt: new Date().toISOString(),
      };
      updateActiveNotebook((nb) => ({
        ...nb,
        sources: [
          newSource,
          ...nb.sources.filter((s) => s.id !== newSource.id),
        ],
      }));
    },
    [updateActiveNotebook]
  );

  const activeStudioArtifacts = studioArtifactsByNotebookId[activeNotebook.id] ?? [];

  const updateNotebookStudioArtifacts = useCallback(
    (notebookId: string, updater: (prev: StudioArtifact[]) => StudioArtifact[]) => {
      userModifiedStudioRef.current.add(notebookId);
      setStudioArtifactsByNotebookId((prev) => {
        const nextList = updater(prev[notebookId] ?? []);
        void saveStudioArtifactsForNotebookToIDB(notebookId, nextList);
        return {
          ...prev,
          [notebookId]: nextList,
        };
      });
    },
    []
  );

  const handleGenerateStudioArtifact = useCallback(
    async (req: StudioGenerateRequest) => {
      const targetNb = activeNotebook;
      const targetNotes = notesByNotebookId[targetNb.id] ?? [];
      studioAbortRef.current?.abort();
      const controller = new AbortController();
      studioAbortRef.current = controller;

      setIsGeneratingStudio(true);
      setGeneratingStudioType(req.type);
      setStudioStatus('Preparing Studio generation...');
      setStudioError(null);

      try {
        const artifact = await generateStudioArtifactClient({
          type: req.type,
          notebookId: targetNb.id,
          notebookTitle: targetNb.title,
          sources: targetNb.sources,
          notes: targetNotes,
          archiveMode: targetNb.archiveMode,
          customPrompt: req.customPrompt,
          audioFormat: req.audioFormat,
          audioLength: req.audioLength,
          synthesizeAudio: req.synthesizeAudio,
          quizDifficulty: req.quizDifficulty,
          quizCount: req.quizCount,
          flashcardDifficulty: req.flashcardDifficulty,
          flashcardCount: req.flashcardCount,
          tableDetailLevel: req.tableDetailLevel,
          onStatusUpdate: (status) => {
            if (!controller.signal.aborted && studioAbortRef.current === controller) {
              setStudioStatus(status);
            }
          },
          signal: controller.signal,
        });

        if (controller.signal.aborted || studioAbortRef.current !== controller) {
          return;
        }
        updateNotebookStudioArtifacts(targetNb.id, (prev) => [artifact, ...prev]);
        setSelectedStudioArtifactId(artifact.id);
      } catch (err) {
        if (studioAbortRef.current !== controller) return;
        const aborted =
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError') ||
          (err instanceof Error && err.name === 'AbortError');
        if (!aborted) {
          setStudioError(
            err instanceof Error ? err.message : 'Failed to generate Studio artifact.'
          );
        }
      } finally {
        if (studioAbortRef.current === controller) {
          studioAbortRef.current = null;
          setIsGeneratingStudio(false);
          setGeneratingStudioType(null);
          setStudioStatus('');
        }
      }
    },
    [activeNotebook, notesByNotebookId, updateNotebookStudioArtifacts]
  );

  const handleCancelStudioGeneration = useCallback(() => {
    studioAbortRef.current?.abort();
  }, []);

  const handleDeleteStudioArtifact = useCallback(
    (artifactId: string) => {
      updateNotebookStudioArtifacts(activeNotebook.id, (prev) =>
        prev.filter((a) => a.id !== artifactId)
      );
      setSelectedStudioArtifactId((curr) => (curr === artifactId ? null : curr));
    },
    [activeNotebook.id, updateNotebookStudioArtifacts]
  );

  const handleUpdateStudioArtifact = useCallback(
    (artifactId: string, updater: (prev: StudioArtifact) => StudioArtifact) => {
      updateNotebookStudioArtifacts(activeNotebook.id, (prev) =>
        prev.map((a) => (a.id === artifactId ? updater(a) : a))
      );
    },
    [activeNotebook.id, updateNotebookStudioArtifacts]
  );

  const handleSaveArtifactToNote = useCallback(
    (artifact: StudioArtifact) => {
      const content = studioArtifactToPlainText(artifact);
      handleCreateNote(artifact.title, content);
    },
    [handleCreateNote]
  );

  const handleConvertArtifactToSource = useCallback(
    (artifact: StudioArtifact) => {
      const cleanText = studioArtifactToPlainText(artifact).trim();
      if (!cleanText) return;
      const newSource: Source = {
        id: `studio-src-${artifact.id}`,
        title: `Studio: ${artifact.title}`,
        type: 'text',
        content: cleanText,
        passages: segmentSourceText(cleanText),
        customInstructions: '',
        selected: true,
        wordCount: countWords(cleanText),
        addedAt: new Date().toISOString(),
      };
      updateActiveNotebook((nb) => ({
        ...nb,
        sources: [
          newSource,
          ...nb.sources.filter((s) => s.id !== newSource.id),
        ],
      }));
    },
    [updateActiveNotebook]
  );

  const handleSendNoteToStudio = useCallback((note: SavedNote) => {
    const promptText = `Focus on note "${note.title}":\n${note.content.trim().slice(0, 4600)}`;
    setStudioInitialFocusPrompt(promptText);
    setSelectedStudioArtifactId(null);
    setIsStudioCollapsed(false);
    setMobileView('studio');
  }, []);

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

  const handleSelectCitation = (citation: Citation, extraSources?: Source[]) => {
    const allSources = [
      ...activeSourcesWithGuides,
      ...inspectableArchiveSources,
      ...(extraSources ?? []),
    ];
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
    } else {
      if (extraSources?.some((s) => s.id === target!.id)) {
        setFallbackCitedSources((prev) => [
          ...prev.filter((s) => s.id !== target!.id),
          target!,
        ]);
      }
      if (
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
    if (!target.sourceGuide && !sourceGuidesRef.current[target.id]) {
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
        isStudioOpen={!isStudioCollapsed}
        onToggleStudio={() => setIsStudioCollapsed((prev) => !prev)}
        studioArtifactCount={activeStudioArtifacts.length}
      />

      {/* Mobile Tab Switcher (hidden on desktop) */}
      <div className="lg:hidden px-4 pt-2.5 pb-1 shrink-0">
        <div
          role="tablist"
          aria-label="Workspace panels"
          className="grid grid-cols-3 p-1 bg-slate-200/70 rounded-xl"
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
          <button
            type="button"
            role="tab"
            aria-selected={mobileView === 'studio'}
            onClick={() => setMobileView('studio')}
            className={`py-2 text-xs font-semibold rounded-lg transition-colors tabular-nums ${
              mobileView === 'studio'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            Studio{activeStudioArtifacts.length > 0 ? ` (${activeStudioArtifacts.length})` : ''}
          </button>
        </div>
      </div>

      {/* Main Three-Pane Notebook Workspace */}
      <div className="flex-1 min-h-0 p-3 lg:p-4 flex gap-3.5 overflow-hidden">
        {/* Left Pane: Sources, Notes & Archive Store */}
        {!isSidebarCollapsed && (
          <div
            className={`${
              mobileView === 'sources' ? 'block w-full' : 'hidden'
            } lg:block lg:w-[300px] xl:w-[340px] shrink-0 h-full min-h-0`}
          >
            <SourcesPanel
              activeNotebookId={activeNotebook.id}
              notebookTitle={activeNotebook.title}
              reportCount={activeNotebook.reportCount ?? 0}
              sources={activeSourcesWithGuides}
              extraInspectableSources={inspectableArchiveSources}
              notes={activeNotes}
              inspectedSourceId={inspectedSourceId}
              citationFocus={citationFocus}
              loadingSourceGuideId={loadingSourceGuideId}
              archiveMode={activeNotebook.archiveMode}
              onToggleArchiveEnabled={handleToggleArchiveEnabled}
              onChangeArchiveModality={handleChangeArchiveModality}
              onToggleExtraNotebook={handleToggleExtraNotebook}
              onClearExtraNotebooks={handleClearExtraNotebooks}
              onInspectSource={handleInspectSource}
              onInspectArchiveSource={handleInspectArchiveSource}
              onToggleSource={handleToggleSource}
              onToggleAllSources={handleToggleAllSources}
              onCollapsePanel={() => setIsSidebarCollapsed(true)}
              onCreateNote={handleCreateNote}
              onUpdateNote={handleUpdateNote}
              onDeleteNote={handleDeleteNote}
              onConvertNoteToSource={handleConvertNoteToSource}
              onSelectCitation={handleSelectCitation}
              onSendNoteToStudio={handleSendNoteToStudio}
            />
          </div>
        )}

        {/* Center Pane: Grounded Chat */}
        <div
          className={`${
            mobileView === 'chat' ? 'block w-full' : 'hidden'
          } lg:block flex-1 min-w-0 lg:min-w-[285px] h-full min-h-0`}
        >
          <ChatPanel
            notebook={activeNotebook}
            sessionsState={activeSessionsState}
            isSending={isSending}
            retrievalPhase={retrievalPhase}
            streamingContent={streamingContent}
            streamingThought={streamingThought}
            isSummarizing={isSummarizing}
            isSidebarCollapsed={isSidebarCollapsed}
            onExpandSidebar={() => setIsSidebarCollapsed(false)}
            isStudioCollapsed={isStudioCollapsed}
            onExpandStudio={() => setIsStudioCollapsed(false)}
            onSendMessage={handleSendMessage}
            onStopGeneration={handleStopGeneration}
            onRetryLastError={handleRetryLastError}
            onRefineRetrieval={handleRefineRetrieval}
            onRateMessage={handleRateMessage}
            onClearChat={handleClearChat}
            onNewSession={handleNewSession}
            onSelectSession={handleSelectSession}
            onDeleteSession={handleDeleteSession}
            onOpenConfigureChat={() => setIsConfigureChatOpen(true)}
            onSelectCitation={handleSelectCitation}
            onInspectArchiveSource={handleInspectArchiveSource}
            onSaveToNote={handleSaveToNote}
            onRefreshSummary={() =>
              void refreshNotebookSummary(activeNotebook.id, activeNotebook.sources)
            }
            apiKeyCount={apiKeyCount}
            proxyConfigured={proxyConfigured}
            onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
          />
        </div>

        {/* Right Pane: Interactive Studio */}
        {!isStudioCollapsed && (
          <div
            className={`${
              mobileView === 'studio' ? 'block w-full' : 'hidden'
            } lg:block lg:w-[320px] xl:w-[375px] shrink-0 h-full min-h-0`}
          >
            <StudioPanel
              notebook={activeNotebook}
              notes={activeNotes}
              artifacts={activeStudioArtifacts}
              selectedArtifactId={selectedStudioArtifactId}
              isGenerating={isGeneratingStudio}
              generatingType={generatingStudioType}
              generationStatus={studioStatus}
              generationError={studioError}
              initialFocusPrompt={studioInitialFocusPrompt}
              onConsumeInitialFocusPrompt={() => setStudioInitialFocusPrompt('')}
              onSelectArtifact={setSelectedStudioArtifactId}
              onGenerateArtifact={(req) => void handleGenerateStudioArtifact(req)}
              onCancelGeneration={handleCancelStudioGeneration}
              onDeleteArtifact={handleDeleteStudioArtifact}
              onSaveArtifactToNote={handleSaveArtifactToNote}
              onConvertArtifactToSource={handleConvertArtifactToSource}
              onUpdateArtifact={handleUpdateStudioArtifact}
              onCollapsePanel={() => setIsStudioCollapsed(true)}
              apiKeyCount={apiKeyCount}
              proxyConfigured={proxyConfigured}
              onOpenApiKeyModal={() => setIsApiKeyModalOpen(true)}
            />
          </div>
        )}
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
