import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Eye,
  FilePlus2,
  Lock,
  Pencil,
  Pin,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type { Citation, SavedNote, Source } from '../types/notebook';
import { MarkdownWithCitations } from './MarkdownWithCitations';

interface NotesPanelProps {
  notes: SavedNote[];
  onCreateNote: (title: string, content: string) => SavedNote;
  onUpdateNote: (
    noteId: string,
    updates: {
      title?: string;
      content?: string;
      isReadOnlyCited?: boolean;
      citations?: Citation[];
    }
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onConvertNoteToSource: (note: SavedNote) => void;
  onSelectCitation: (citation: Citation, extraSources?: Source[]) => void;
  onSendNoteToStudio?: (note: SavedNote) => void;
}

export function stripCitationBrackets(text: string): string {
  return text
    .replace(/[ \t]*\[(\d+(?:\s*,\s*\d+)*)\]/g, '')
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

export function NotesPanel({
  notes,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onConvertNoteToSource,
  onSelectCitation,
  onSendNoteToStudio,
}: NotesPanelProps) {
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [noteMode, setNoteMode] = useState<'preview' | 'edit'>('preview');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [convertedSourceId, setConvertedSourceId] = useState<string | null>(null);

  const selectedNote = selectedNoteId
    ? notes.find((n) => n.id === selectedNoteId) ?? null
    : null;

  useEffect(() => {
    if (selectedNoteId && !selectedNote) {
      setSelectedNoteId(null);
    }
  }, [selectedNoteId, selectedNote]);

  const openNote = (note: SavedNote, preferredMode?: 'preview' | 'edit') => {
    setSelectedNoteId(note.id);
    if (preferredMode) {
      setNoteMode(preferredMode);
    } else if (!note.isReadOnlyCited && note.content.trim().length === 0) {
      setNoteMode('edit');
    } else {
      setNoteMode('preview');
    }
  };

  const handleCopy = async (note: SavedNote) => {
    try {
      await navigator.clipboard.writeText(note.content);
      setCopiedId(note.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Clipboard may be unavailable.
    }
  };

  const handleConvertToEditable = (note: SavedNote) => {
    const cleaned = stripCitationBrackets(note.content);
    onUpdateNote(note.id, {
      content: cleaned,
      isReadOnlyCited: false,
      citations: undefined,
    });
    setNoteMode('edit');
  };

  const handleConvertToSource = (note: SavedNote) => {
    onConvertNoteToSource(note);
    setConvertedSourceId(note.id);
    window.setTimeout(() => setConvertedSourceId(null), 2000);
  };

  const handleCreateBlank = () => {
    const created = onCreateNote('Untitled Clinical Note', '');
    openNote(created, 'edit');
  };

  if (selectedNote) {
    return (
      <div className="flex-1 flex flex-col min-h-0">
        {/* Note Detail Header */}
        <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSelectedNoteId(null)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 px-1.5 py-1 -ml-1 rounded-lg hover:bg-slate-100 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Notes</span>
          </button>

          <div className="flex items-center gap-1.5">
            {selectedNote.isReadOnlyCited ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-blue-50 text-[#0B57D0] border border-blue-200/70">
                <Lock className="w-2.5 h-2.5" />
                Cited Snapshot
              </span>
            ) : (
              <div
                role="tablist"
                aria-label="Note view mode"
                className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200/80 text-[11px]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={noteMode === 'preview'}
                  onClick={() => setNoteMode('preview')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition-colors ${
                    noteMode === 'preview'
                      ? 'bg-white text-[#1A73E8] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  <span>Preview</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={noteMode === 'edit'}
                  onClick={() => setNoteMode('edit')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-medium transition-colors ${
                    noteMode === 'edit'
                      ? 'bg-white text-[#1A73E8] shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Pencil className="w-3 h-3" />
                  <span>Edit</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                onDeleteNote(selectedNote.id);
                setSelectedNoteId(null);
              }}
              aria-label="Delete note"
              className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Note Body */}
        <div className="flex-1 overflow-y-auto notebook-scroll p-3.5 space-y-3">
          {selectedNote.isReadOnlyCited ? (
            <>
              <div className="rounded-xl bg-[#F0F4FB] border border-[#D3E3FD]/80 p-2.5 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#0B57D0] leading-snug">
                  Read-only snapshot preserving interactive citations.
                </span>
                <button
                  type="button"
                  onClick={() => handleConvertToEditable(selectedNote)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-white text-[#1A73E8] border border-[#1A73E8]/30 hover:bg-[#E8F0FE] transition-colors whitespace-nowrap shrink-0"
                >
                  Convert to editable note
                </button>
              </div>

              <h3 className="text-sm font-semibold text-slate-900">
                {selectedNote.title}
              </h3>

              <div className="text-[13px] leading-relaxed text-slate-800">
                <MarkdownWithCitations
                  content={selectedNote.content}
                  citations={selectedNote.citations ?? []}
                  onSelectCitation={(cit) =>
                    onSelectCitation(cit, selectedNote.citedSources)
                  }
                />
              </div>
            </>
          ) : noteMode === 'preview' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {selectedNote.title || 'Untitled Clinical Note'}
                </h3>
                <button
                  type="button"
                  onClick={() => setNoteMode('edit')}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium text-[#1A73E8] hover:bg-[#E8F0FE]/70 transition-colors shrink-0"
                >
                  <Pencil className="w-3 h-3" />
                  <span>Edit</span>
                </button>
              </div>
              {selectedNote.content.trim() ? (
                <div className="text-[13px] leading-relaxed text-slate-800">
                  <MarkdownWithCitations
                    content={selectedNote.content}
                    citations={selectedNote.citations ?? []}
                    onSelectCitation={(cit) =>
                      onSelectCitation(cit, selectedNote.citedSources)
                    }
                  />
                </div>
              ) : (
                <p className="text-xs text-slate-400 italic">
                  Empty note — switch to Edit to write markdown or clinical notes.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 h-full flex flex-col">
              <input
                type="text"
                value={selectedNote.title}
                onChange={(e) =>
                  onUpdateNote(selectedNote.id, { title: e.target.value })
                }
                placeholder="Note title..."
                aria-label="Note title"
                className="w-full px-2.5 py-1.5 text-sm font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-[#1A73E8]"
              />
              <textarea
                value={selectedNote.content}
                onChange={(e) =>
                  onUpdateNote(selectedNote.id, { content: e.target.value })
                }
                placeholder="Write or refine clinical report notes here (Markdown supported)..."
                aria-label="Note content"
                rows={14}
                className="w-full flex-1 min-h-[260px] p-2.5 text-[13px] leading-relaxed text-slate-800 bg-slate-50 border border-slate-200 rounded-lg resize-none focus:outline-none focus:bg-white focus:border-[#1A73E8] notebook-scroll"
              />
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-3.5 py-2.5 border-t border-slate-100 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleCopy(selectedNote)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-colors"
            >
              {copiedId === selectedNote.id ? (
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

            {onSendNoteToStudio && (
              <button
                type="button"
                disabled={!selectedNote.content.trim()}
                onClick={() => onSendNoteToStudio(selectedNote)}
                title="Open Studio with this note as focus"
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-violet-700 bg-violet-50 border border-violet-200/80 hover:bg-violet-100 disabled:opacity-40 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Send to Studio</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={!selectedNote.content.trim()}
            onClick={() => handleConvertToSource(selectedNote)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#1A73E8] bg-[#E8F0FE]/70 hover:bg-[#E8F0FE] disabled:opacity-40 transition-colors"
          >
            {convertedSourceId === selectedNote.id ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600" />
                <span className="text-emerald-700">Added to Sources</span>
              </>
            ) : (
              <>
                <FilePlus2 className="w-3.5 h-3.5" />
                <span>Convert to source</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-3.5 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <span className="text-xs font-medium text-slate-600 tabular-nums">
          {notes.length} {notes.length === 1 ? 'saved note' : 'saved notes'}
        </span>
        <button
          type="button"
          onClick={handleCreateBlank}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-[#1A73E8] bg-[#E8F0FE]/70 hover:bg-[#E8F0FE] transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add note</span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto notebook-scroll p-3 space-y-2">
        {notes.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mb-3">
              <Pin className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-slate-800 mb-1">No saved notes yet</p>
            <p className="text-xs text-slate-500 leading-relaxed max-w-[230px]">
              Pin any drafted report from chat with &ldquo;Save to note&rdquo;, or create a custom note above.
            </p>
          </div>
        ) : (
          notes.map((note) => (
            <div
              key={note.id}
              className="group rounded-xl border border-slate-200/90 bg-white hover:border-[#1A73E8]/45 hover:bg-[#F8FAFF] transition-colors p-3 space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openNote(note)}
                  className="text-left min-w-0 flex-1 focus-visible:outline-none"
                >
                  <p className="text-[13px] font-semibold text-slate-900 truncate">
                    {note.title}
                  </p>
                </button>
                {onSendNoteToStudio && note.content.trim() && (
                  <button
                    type="button"
                    onClick={() => onSendNoteToStudio(note)}
                    title="Send note to Studio"
                    aria-label={`Send ${note.title} to Studio`}
                    className="p-1 rounded-md text-slate-400 hover:text-violet-600 hover:bg-violet-50 opacity-80 group-hover:opacity-100 transition-colors shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onDeleteNote(note.id)}
                  aria-label={`Delete ${note.title}`}
                  className="p-1 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 opacity-80 group-hover:opacity-100 transition-colors shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => openNote(note)}
                className="w-full text-left block space-y-1.5 focus-visible:outline-none"
              >
                <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">
                  {note.content || 'Empty note — click to edit'}
                </p>
                <div className="flex items-center justify-between text-[10.5px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    {note.isReadOnlyCited ? (
                      <>
                        <Lock className="w-2.5 h-2.5 text-[#1A73E8]" />
                        <span className="text-[#1A73E8] font-medium">
                          Cited snapshot
                        </span>
                      </>
                    ) : (
                      <span>Editable note</span>
                    )}
                  </span>
                  <span className="tabular-nums">
                    {new Date(note.updatedAt).toLocaleDateString()}
                  </span>
                </div>
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
