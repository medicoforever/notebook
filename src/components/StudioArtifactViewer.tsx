import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Headphones,
  HelpCircle,
  Layers,
  Lightbulb,
  Network,
  Pin,
  RotateCcw,
  Shuffle,
  Table2,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  ArchiveModeConfig,
  SavedNote,
  Source,
  StudioArtifact,
  StudioArtifactType,
  StudioDataTable,
  StudioFlashcardItem,
  StudioMindMapNode,
  StudioQuizItem,
} from '../types/notebook';
import { AudioOverviewPlayer } from './AudioOverviewPlayer';
import { MarkdownWithCitations } from './MarkdownWithCitations';

export const STUDIO_TYPE_META: Record<
  StudioArtifactType,
  { label: string; colorClass: string; badgeClass: string }
> = {
  audio_overview: {
    label: 'Audio Overview',
    colorClass: 'text-blue-600',
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
  },
  mind_map: {
    label: 'Mind Map',
    colorClass: 'text-emerald-600',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  },
  flashcards: {
    label: 'Flashcards',
    colorClass: 'text-amber-600',
    badgeClass: 'bg-amber-50 text-amber-700 border-amber-200/80',
  },
  quiz: {
    label: 'Quiz',
    colorClass: 'text-violet-600',
    badgeClass: 'bg-violet-50 text-violet-700 border-violet-200/80',
  },
  briefing_doc: {
    label: 'Briefing Doc',
    colorClass: 'text-sky-600',
    badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
  },
  study_guide: {
    label: 'Study Guide',
    colorClass: 'text-indigo-600',
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
  },
  data_table: {
    label: 'Data Table',
    colorClass: 'text-teal-600',
    badgeClass: 'bg-teal-50 text-teal-700 border-teal-200/80',
  },
};

export function StudioTypeIcon({
  type,
  className = 'w-4 h-4',
}: {
  type: StudioArtifactType;
  className?: string;
}) {
  switch (type) {
    case 'audio_overview':
      return <Headphones className={className} />;
    case 'mind_map':
      return <Network className={className} />;
    case 'flashcards':
      return <Layers className={className} />;
    case 'quiz':
      return <HelpCircle className={className} />;
    case 'briefing_doc':
      return <FileText className={className} />;
    case 'study_guide':
      return <BookOpen className={className} />;
    case 'data_table':
      return <Table2 className={className} />;
  }
}

function downloadTextFile(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function toSlug(title: string, fallback: string): string {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || fallback
  );
}

function escapeCsvCell(value: string): string {
  const normalized = String(value ?? '');
  if (/[",\r\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

function tableToCsv(table: StudioDataTable): string {
  const header = table.columns.map(escapeCsvCell).join(',');
  const rows = table.rows.map((row) =>
    table.columns.map((_, idx) => escapeCsvCell(row[idx] ?? '')).join(',')
  );
  return [header, ...rows].join('\r\n');
}

function tableToMarkdown(table: StudioDataTable): string {
  if (table.columns.length === 0) return '';
  const esc = (s: string) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n+/g, ' ');
  const header = `| ${table.columns.map(esc).join(' | ')} |`;
  const sep = `| ${table.columns.map(() => '---').join(' | ')} |`;
  const rows = table.rows.map(
    (row) => `| ${table.columns.map((_, idx) => esc(row[idx] ?? '')).join(' | ')} |`
  );
  return [header, sep, ...rows].join('\n');
}

export function studioArtifactToPlainText(artifact: StudioArtifact): string {
  if (artifact.markdownContent) return artifact.markdownContent;
  if (artifact.audioTranscript) {
    return `# ${artifact.title}\n\n${artifact.audioTranscript}`;
  }
  if (artifact.tableData) {
    return `# ${artifact.title}\n\n${tableToMarkdown(artifact.tableData)}`;
  }
  if (artifact.quizItems && artifact.quizItems.length > 0) {
    return artifact.quizItems
      .map(
        (q, i) =>
          `${i + 1}. ${q.question}\n${q.options
            .map((o, oi) => `   ${String.fromCharCode(65 + oi)}. ${o}`)
            .join('\n')}\n   Answer: ${q.options[q.correctIndex] ?? ''}\n   ${q.explanation}`
      )
      .join('\n\n');
  }
  if (artifact.flashcardItems && artifact.flashcardItems.length > 0) {
    return artifact.flashcardItems
      .map((c, i) => `Card ${i + 1}${c.tag ? ` (${c.tag})` : ''}\nQ: ${c.front}\nA: ${c.back}`)
      .join('\n\n');
  }
  if (artifact.mindMapRoot) {
    const walk = (node: StudioMindMapNode, depth: number): string[] => {
      const indent = '  '.repeat(depth);
      const line = `${indent}- ${node.label}${node.summary ? `: ${node.summary}` : ''}`;
      return [line, ...(node.children ?? []).flatMap((ch) => walk(ch, depth + 1))];
    };
    return `# ${artifact.title}\n\n${walk(artifact.mindMapRoot, 0).join('\n')}`;
  }
  return artifact.title;
}

/* ---------------- Mind Map Interactive Tree ---------------- */

function collectExpandableIds(node: StudioMindMapNode, maxDepth = 10, depth = 0): string[] {
  if (depth >= maxDepth || !node.children || node.children.length === 0) return [];
  return [
    node.id,
    ...node.children.flatMap((ch) => collectExpandableIds(ch, maxDepth, depth + 1)),
  ];
}

function MindMapNodeView({
  node,
  depth,
  expandedIds,
  onToggle,
}: {
  node: StudioMindMapNode;
  depth: number;
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
}) {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const isExpanded = expandedIds.has(node.id);
  const depthColors = [
    'border-[#1A73E8]/35 bg-[#F4F8FE]',
    'border-emerald-200 bg-emerald-50/45',
    'border-slate-200 bg-white',
    'border-slate-200/80 bg-slate-50/60',
  ];
  const cardColor = depthColors[Math.min(depth, depthColors.length - 1)];

  return (
    <div className={depth > 0 ? 'pl-3.5 border-l border-slate-200 ml-2 space-y-1.5' : 'space-y-2'}>
      <div className={`rounded-xl border px-3 py-2 transition-colors ${cardColor}`}>
        <div className="flex items-start gap-2">
          {hasChildren ? (
            <button
              type="button"
              onClick={() => onToggle(node.id)}
              aria-expanded={isExpanded}
              aria-label={isExpanded ? `Collapse ${node.label}` : `Expand ${node.label}`}
              className="mt-0.5 p-0.5 rounded text-slate-500 hover:text-slate-900 hover:bg-white/80 shrink-0"
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <span className="w-1.5 h-1.5 rounded-full bg-slate-400 mt-1.5 ml-1.5 mr-1 shrink-0" />
          )}

          <button
            type="button"
            onClick={() => hasChildren && onToggle(node.id)}
            className={`text-left min-w-0 flex-1 ${hasChildren ? 'cursor-pointer' : 'cursor-default'}`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-semibold ${
                  depth === 0 ? 'text-[#0B57D0] text-[13px]' : 'text-slate-900'
                }`}
              >
                {node.label}
              </span>
              {hasChildren && (
                <span className="text-[10px] font-medium px-1.5 py-0.2 rounded-full bg-white/90 border border-slate-200 text-slate-500 tabular-nums shrink-0">
                  {node.children!.length}
                </span>
              )}
            </div>
            {node.summary && (
              <p className="text-[11.5px] text-slate-600 mt-0.5 leading-snug">
                {node.summary}
              </p>
            )}
          </button>
        </div>
      </div>

      {hasChildren && isExpanded && (
        <div className="space-y-1.5">
          {node.children!.map((child) => (
            <MindMapNodeView
              key={child.id}
              node={child}
              depth={depth + 1}
              expandedIds={expandedIds}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function MindMapViewer({ root }: { root: StudioMindMapNode }) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(collectExpandableIds(root, 2))
  );

  useEffect(() => {
    setExpandedIds(new Set(collectExpandableIds(root, 2)));
  }, [root]);

  const allIds = useMemo(() => collectExpandableIds(root, 12), [root]);

  const toggleId = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-slate-500">
          Click nodes to expand or collapse branches
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpandedIds(new Set(allIds))}
            className="px-2 py-1 rounded-md text-[11px] font-medium text-[#1A73E8] hover:bg-[#E8F0FE]/70 transition-colors"
          >
            Expand all
          </button>
          <button
            type="button"
            onClick={() => setExpandedIds(new Set([root.id]))}
            className="px-2 py-1 rounded-md text-[11px] font-medium text-slate-600 hover:bg-slate-100 transition-colors"
          >
            Collapse all
          </button>
        </div>
      </div>

      <MindMapNodeView
        node={root}
        depth={0}
        expandedIds={expandedIds}
        onToggle={toggleId}
      />
    </div>
  );
}

/* ---------------- Flashcards Deck Viewer ---------------- */

function FlashcardsViewer({ items }: { items: StudioFlashcardItem[] }) {
  const [cards, setCards] = useState<StudioFlashcardItem[]>(items);
  const [index, setIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);

  useEffect(() => {
    setCards(items);
    setIndex(0);
    setIsFlipped(false);
  }, [items]);

  if (cards.length === 0) {
    return <p className="text-xs text-slate-500">No flashcards generated.</p>;
  }

  const current = cards[index] ?? cards[0];

  const goPrev = () => {
    setIsFlipped(false);
    setIndex((i) => (i - 1 + cards.length) % cards.length);
  };

  const goNext = () => {
    setIsFlipped(false);
    setIndex((i) => (i + 1) % cards.length);
  };

  const handleShuffle = () => {
    const copy = [...cards];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    setCards(copy);
    setIndex(0);
    setIsFlipped(false);
  };

  return (
    <div
      className="space-y-3"
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          goPrev();
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          goNext();
        } else if (e.key === ' ' && (e.target as HTMLElement)?.tagName !== 'BUTTON') {
          e.preventDefault();
          setIsFlipped((f) => !f);
        }
      }}
    >
      <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
        <span>
          Card <strong className="text-slate-800">{index + 1}</strong> of {cards.length}
        </span>
        {current.tag && (
          <span className="px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-amber-50 text-amber-800 border border-amber-200/80">
            {current.tag}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => setIsFlipped((prev) => !prev)}
        aria-label={isFlipped ? 'Show card front' : 'Flip card to show answer'}
        className={`w-full min-h-[210px] rounded-2xl border p-5 text-left flex flex-col justify-between transition-all shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
          isFlipped
            ? 'border-[#1A73E8]/40 bg-gradient-to-br from-[#F4F8FE] to-white'
            : 'border-slate-200 bg-white hover:border-slate-300'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            className={`text-[10.5px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full ${
              isFlipped
                ? 'bg-[#E8F0FE] text-[#1A73E8]'
                : 'bg-slate-100 text-slate-600'
            }`}
          >
            {isFlipped ? 'Answer' : 'Prompt'}
          </span>
          <span className="text-[11px] text-slate-400">Click to flip</span>
        </div>

        <p className="text-[14px] leading-relaxed font-medium text-slate-900 my-4 whitespace-pre-wrap">
          {isFlipped ? current.back : current.front}
        </p>

        <div className="h-1 w-full bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-[#1A73E8] transition-all"
            style={{ width: `${((index + 1) / cards.length) * 100}%` }}
          />
        </div>
      </button>

      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={goPrev}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Prev</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setIsFlipped((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-[#1A73E8] bg-[#E8F0FE]/80 hover:bg-[#E8F0FE] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Flip</span>
          </button>
          <button
            type="button"
            onClick={handleShuffle}
            title="Shuffle deck"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 transition-colors"
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>Shuffle</span>
          </button>
        </div>

        <button
          type="button"
          onClick={goNext}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

/* ---------------- Interactive Quiz Viewer ---------------- */

function QuizViewer({ items }: { items: StudioQuizItem[] }) {
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [revealedHints, setRevealedHints] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setAnswers({});
    setRevealedHints({});
  }, [items]);

  if (items.length === 0) {
    return <p className="text-xs text-slate-500">No quiz questions generated.</p>;
  }

  const answeredCount = Object.keys(answers).length;
  const correctCount = items.filter((q) => answers[q.id] === q.correctIndex).length;

  return (
    <div className="space-y-3.5">
      <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="text-xs text-slate-700 tabular-nums">
          Score:{' '}
          <strong className="text-slate-900">
            {correctCount} / {answeredCount}
          </strong>{' '}
          <span className="text-slate-500">({items.length} total)</span>
        </div>
        {answeredCount > 0 && (
          <button
            type="button"
            onClick={() => {
              setAnswers({});
              setRevealedHints({});
            }}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1A73E8] hover:underline"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      <div className="space-y-3">
        {items.map((q, qIdx) => {
          const picked = answers[q.id];
          const isAnswered = typeof picked === 'number';
          const isCorrect = isAnswered && picked === q.correctIndex;
          const hintOpen = Boolean(revealedHints[q.id]);

          return (
            <div
              key={q.id}
              className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 leading-relaxed">
                  <span className="text-[#1A73E8] mr-1.5 tabular-nums">{qIdx + 1}.</span>
                  {q.question}
                </p>
                {q.hint && !isAnswered && (
                  <button
                    type="button"
                    onClick={() =>
                      setRevealedHints((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10.5px] font-medium text-amber-700 bg-amber-50 hover:bg-amber-100 shrink-0"
                  >
                    <Lightbulb className="w-3 h-3" />
                    <span>Hint</span>
                  </button>
                )}
              </div>

              {hintOpen && q.hint && !isAnswered && (
                <p className="text-[11.5px] text-amber-900 bg-amber-50/70 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
                  <strong>Hint:</strong> {q.hint}
                </p>
              )}

              <div className="space-y-1.5">
                {q.options.map((opt, optIdx) => {
                  const chosen = picked === optIdx;
                  const rightOption = optIdx === q.correctIndex;
                  let btnClass =
                    'border-slate-200 bg-white text-slate-800 hover:bg-slate-50 hover:border-slate-300';
                  if (isAnswered) {
                    if (rightOption) {
                      btnClass = 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium';
                    } else if (chosen) {
                      btnClass = 'border-rose-300 bg-rose-50 text-rose-900';
                    } else {
                      btnClass = 'border-slate-200/70 bg-slate-50/50 text-slate-500';
                    }
                  }

                  return (
                    <button
                      key={optIdx}
                      type="button"
                      disabled={isAnswered}
                      onClick={() =>
                        setAnswers((prev) => ({ ...prev, [q.id]: optIdx }))
                      }
                      className={`w-full text-left px-3 py-2 rounded-lg border text-xs flex items-start gap-2 transition-colors ${btnClass}`}
                    >
                      <span className="font-mono font-semibold shrink-0">
                        {String.fromCharCode(65 + optIdx)}.
                      </span>
                      <span className="flex-1 leading-snug">{opt}</span>
                      {isAnswered && rightOption && (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      )}
                      {isAnswered && chosen && !rightOption && (
                        <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
                      )}
                    </button>
                  );
                })}
              </div>

              {isAnswered && (
                <div
                  className={`rounded-lg px-3 py-2 text-[11.5px] leading-relaxed border ${
                    isCorrect
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                      : 'bg-slate-50 border-slate-200 text-slate-700'
                  }`}
                >
                  <strong className="mr-1">
                    {isCorrect ? 'Correct:' : 'Explanation:'}
                  </strong>
                  {q.explanation}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- Data Table Viewer ---------------- */

function DataTableViewer({
  title,
  table,
}: {
  title: string;
  table: StudioDataTable;
}) {
  const [copiedMd, setCopiedMd] = useState(false);

  const handleCopyMd = async () => {
    try {
      await navigator.clipboard.writeText(tableToMarkdown(table));
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  const handleDownloadCsv = () => {
    downloadTextFile(`${toSlug(title, 'data-table')}.csv`, tableToCsv(table), 'text/csv;charset=utf-8');
  };

  if (table.columns.length === 0) {
    return <p className="text-xs text-slate-500">No table columns generated.</p>;
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={handleCopyMd}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors"
        >
          {copiedMd ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-emerald-700">Copied Markdown</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Markdown</span>
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleDownloadCsv}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-[#1A73E8] bg-[#E8F0FE]/70 hover:bg-[#E8F0FE] transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Download CSV</span>
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto notebook-scroll">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {table.columns.map((col, idx) => (
                <th
                  key={idx}
                  className="px-3 py-2 font-semibold text-slate-800 whitespace-nowrap"
                >
                  {col}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {table.rows.map((row, rIdx) => (
              <tr key={rIdx} className="hover:bg-slate-50/70">
                {table.columns.map((_, cIdx) => (
                  <td
                    key={cIdx}
                    className="px-3 py-2 text-slate-700 align-top leading-relaxed min-w-[110px]"
                  >
                    {row[cIdx] ?? ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ---------------- Main StudioArtifactViewer ---------------- */

interface StudioArtifactViewerProps {
  artifact: StudioArtifact;
  sources: Source[];
  notes?: SavedNote[];
  archiveMode?: ArchiveModeConfig;
  apiKeyCount: number;
  proxyConfigured: boolean;
  onOpenApiKeyModal: () => void;
  onBack: () => void;
  onDeleteArtifact: (artifactId: string) => void;
  onSaveArtifactToNote: (artifact: StudioArtifact) => void;
  onConvertArtifactToSource: (artifact: StudioArtifact) => void;
  onUpdateArtifact?: (
    artifactId: string,
    updater: (prev: StudioArtifact) => StudioArtifact
  ) => void;
}

export function StudioArtifactViewer({
  artifact,
  sources,
  notes,
  archiveMode,
  apiKeyCount,
  proxyConfigured,
  onOpenApiKeyModal,
  onBack,
  onDeleteArtifact,
  onSaveArtifactToNote,
  onConvertArtifactToSource,
  onUpdateArtifact,
}: StudioArtifactViewerProps) {
  const [savedNoteFeedback, setSavedNoteFeedback] = useState(false);
  const [addedSourceFeedback, setAddedSourceFeedback] = useState(false);
  const [copiedDoc, setCopiedDoc] = useState(false);

  const meta = STUDIO_TYPE_META[artifact.type];

  const handleSaveNote = () => {
    onSaveArtifactToNote(artifact);
    setSavedNoteFeedback(true);
    window.setTimeout(() => setSavedNoteFeedback(false), 1800);
  };

  const handleConvertSource = () => {
    onConvertArtifactToSource(artifact);
    setAddedSourceFeedback(true);
    window.setTimeout(() => setAddedSourceFeedback(false), 1800);
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(studioArtifactToPlainText(artifact));
      setCopiedDoc(true);
      window.setTimeout(() => setCopiedDoc(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Viewer Header */}
      <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 px-1.5 py-1 -ml-1 rounded-lg hover:bg-slate-100 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Studio</span>
        </button>

        <div className="flex items-center gap-1.5">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold border ${meta.badgeClass}`}
          >
            <StudioTypeIcon type={artifact.type} className="w-3 h-3" />
            <span>{meta.label}</span>
          </span>
          <button
            type="button"
            onClick={() => {
              onDeleteArtifact(artifact.id);
              onBack();
            }}
            aria-label={`Delete ${artifact.title}`}
            className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Viewer Body */}
      <div className="flex-1 overflow-y-auto notebook-scroll p-3.5 space-y-3.5">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 leading-snug">
            {artifact.title}
          </h3>
          {artifact.subtitle && (
            <p className="text-[11.5px] text-slate-500 mt-0.5">{artifact.subtitle}</p>
          )}
        </div>

        {artifact.type === 'audio_overview' && (
          <AudioOverviewPlayer
            artifact={artifact}
            sources={sources}
            notes={notes}
            archiveMode={archiveMode}
            apiKeyCount={apiKeyCount}
            proxyConfigured={proxyConfigured}
            onOpenApiKeyModal={onOpenApiKeyModal}
            onUpdateArtifact={onUpdateArtifact}
          />
        )}

        {artifact.type === 'mind_map' && artifact.mindMapRoot && (
          <MindMapViewer root={artifact.mindMapRoot} />
        )}

        {artifact.type === 'flashcards' && (
          <FlashcardsViewer items={artifact.flashcardItems ?? []} />
        )}

        {artifact.type === 'quiz' && (
          <QuizViewer items={artifact.quizItems ?? []} />
        )}

        {artifact.type === 'data_table' && artifact.tableData && (
          <DataTableViewer title={artifact.title} table={artifact.tableData} />
        )}

        {(artifact.type === 'briefing_doc' || artifact.type === 'study_guide') && (
          <div className="space-y-3">
            <div className="flex items-center justify-end gap-1.5">
              <button
                type="button"
                onClick={handleCopyMarkdown}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors"
              >
                {copiedDoc ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700">Copied</span>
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
                onClick={() =>
                  downloadTextFile(
                    `${toSlug(artifact.title, artifact.type)}.md`,
                    artifact.markdownContent || '',
                    'text/markdown;charset=utf-8'
                  )
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium text-[#1A73E8] bg-[#E8F0FE]/70 hover:bg-[#E8F0FE] transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .md</span>
              </button>
            </div>

            <div className="rounded-xl border border-slate-200/90 bg-white p-3.5 text-[13px] leading-relaxed text-slate-800">
              <MarkdownWithCitations
                content={artifact.markdownContent || ''}
                citations={[]}
                onSelectCitation={() => {}}
              />
            </div>
          </div>
        )}
      </div>

      {/* Viewer Footer Actions */}
      <div className="px-3.5 py-2.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={handleSaveNote}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-colors"
        >
          {savedNoteFeedback ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-emerald-700">Saved to Note</span>
            </>
          ) : (
            <>
              <Pin className="w-3.5 h-3.5" />
              <span>Save to Note</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={handleConvertSource}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#1A73E8] bg-[#E8F0FE]/70 hover:bg-[#E8F0FE] transition-colors"
        >
          {addedSourceFeedback ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-600" />
              <span className="text-emerald-700">Added to Sources</span>
            </>
          ) : (
            <>
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>Convert to Source</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
