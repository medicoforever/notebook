import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ClipboardType,
  FileUp,
  Globe,
  Loader2,
  X,
} from 'lucide-react';
import type { Source } from '../types/notebook';
import { createSourceRecord } from '../data/seedNotebooks';
import { validatePublicHttpUrl } from '../utils/urlValidation';

type AddSourceTab = 'upload' | 'url' | 'text';

interface AddSourceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAddSources: (sources: Source[]) => void;
}

const ACCEPTED_TEXT_EXTENSIONS = ['.txt', '.md', '.markdown', '.csv', '.json'];

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIndex = result.indexOf(',');
      resolve(commaIndex !== -1 ? result.slice(commaIndex + 1) : result);
    };
    reader.onerror = () => reject(new Error(`Failed to read ${file.name}`));
    reader.readAsDataURL(file);
  });
}

export function AddSourceModal({
  isOpen,
  onClose,
  onAddSources,
}: AddSourceModalProps) {
  const [activeTab, setActiveTab] = useState<AddSourceTab>('upload');
  const [urlInput, setUrlInput] = useState('');
  const [urlInstructions, setUrlInstructions] = useState('');
  const [textTitle, setTextTitle] = useState('');
  const [textBody, setTextBody] = useState('');
  const [textInstructions, setTextInstructions] = useState('');
  const [uploadInstructions, setUploadInstructions] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const resetAndClose = () => {
    setUrlInput('');
    setUrlInstructions('');
    setTextTitle('');
    setTextBody('');
    setTextInstructions('');
    setUploadInstructions('');
    setError(null);
    onClose();
  };

  const processFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setError(null);
    setIsSubmitting(true);
    const created: Source[] = [];

    try {
      for (const file of files) {
        const lowerName = file.name.toLowerCase();
        if (file.size > 15 * 1024 * 1024) {
          throw new Error(`"${file.name}" exceeds the 15 MB file size limit.`);
        }

        if (lowerName.endsWith('.pdf')) {
          const base64Data = await readFileAsBase64(file);
          const res = await fetch('/api/sources/extract-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ fileName: file.name, base64Data }),
          });
          const data = (await res.json()) as {
            title?: string;
            content?: string;
            error?: string;
          };
          if (!res.ok) {
            throw new Error(data.error || `Failed to extract text from ${file.name}.`);
          }
          created.push(
            createSourceRecord({
              title: data.title || file.name.replace(/\.pdf$/i, ''),
              type: 'pdf',
              content: data.content || '',
              fileName: file.name,
              customInstructions: uploadInstructions,
            })
          );
        } else if (ACCEPTED_TEXT_EXTENSIONS.some((ext) => lowerName.endsWith(ext))) {
          const rawText = await file.text();
          if (!rawText.trim()) {
            throw new Error(`"${file.name}" is empty.`);
          }
          created.push(
            createSourceRecord({
              title: file.name.replace(/\.[^.]+$/, ''),
              type: 'file',
              content: rawText,
              fileName: file.name,
              customInstructions: uploadInstructions,
            })
          );
        } else {
          throw new Error(
            `Unsupported file "${file.name}". Supported formats: PDF, TXT, MD, CSV, JSON.`
          );
        }
      }

      if (created.length > 0) {
        onAddSources(created);
        resetAndClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process uploaded file.');
    } finally {
      setIsSubmitting(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleAddUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const check = validatePublicHttpUrl(urlInput);
    if (!check.ok) {
      setError(check.error);
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/sources/fetch-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: check.url.toString() }),
      });
      const data = (await res.json()) as {
        title?: string;
        content?: string;
        url?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not fetch website content.');
      }

      const source = createSourceRecord({
        title: data.title || check.url.hostname,
        type: 'url',
        content: data.content || '',
        url: data.url || check.url.toString(),
        customInstructions: urlInstructions,
      });

      onAddSources([source]);
      resetAndClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not fetch website URL.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAddCopiedText = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanedBody = textBody.trim();
    if (!cleanedBody) {
      setError('Paste or type source text before inserting.');
      return;
    }

    const derivedTitle =
      textTitle.trim() ||
      cleanedBody.split('\n')[0].trim().slice(0, 64) ||
      'Pasted text source';

    const source = createSourceRecord({
      title: derivedTitle,
      type: 'text',
      content: cleanedBody,
      customInstructions: textInstructions,
    });

    onAddSources([source]);
    resetAndClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-[1px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-sources-title"
        className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 id="add-sources-title" className="text-lg font-semibold text-slate-900">
              Add sources
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Sources let Gemini base every answer strictly on the information that
              matters to you.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            aria-label="Close add sources dialog"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Source Method Tabs */}
        <div className="px-6 pt-4 shrink-0">
          <div
            role="tablist"
            aria-label="Source input methods"
            className="inline-flex p-1 bg-slate-100 rounded-xl gap-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'upload'}
              onClick={() => {
                setActiveTab('upload');
                setError(null);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                activeTab === 'upload'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileUp className="w-3.5 h-3.5" />
              Upload files
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'url'}
              onClick={() => {
                setActiveTab('url');
                setError(null);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                activeTab === 'url'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              Website URL
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'text'}
              onClick={() => {
                setActiveTab('text');
                setError(null);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                activeTab === 'text'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardType className="w-3.5 h-3.5" />
              Copied text
            </button>
          </div>
        </div>

        {/* Tab Body */}
        <div className="p-6 overflow-y-auto notebook-scroll space-y-4">
          {error && (
            <div
              role="alert"
              className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {activeTab === 'upload' && (
            <div className="space-y-4">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  if (!isSubmitting && e.dataTransfer.files.length > 0) {
                    void processFiles(e.dataTransfer.files);
                  }
                }}
                className={`rounded-2xl border-2 border-dashed p-8 text-center transition-colors ${
                  isDragging
                    ? 'border-[#1A73E8] bg-[#E8F0FE]/40'
                    : 'border-slate-300 bg-[#F8FAFC]'
                }`}
              >
                <div className="w-11 h-11 rounded-xl bg-white border border-slate-200 text-[#1A73E8] flex items-center justify-center mx-auto mb-3">
                  {isSubmitting ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <FileUp className="w-5 h-5" />
                  )}
                </div>
                <p className="text-sm font-medium text-slate-800 mb-1">
                  {isSubmitting
                    ? 'Extracting source text...'
                    : 'Drag and drop files here, or choose from your device'}
                </p>
                <p className="text-xs text-slate-500 mb-4">
                  Supported file types: PDF, Markdown (.md), Plain text (.txt), CSV, JSON
                  (up to 15 MB)
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.txt,.md,.markdown,.csv,.json"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void processFiles(e.target.files);
                    }
                  }}
                  className="hidden"
                  id="upload-source-file-input"
                />
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 rounded-lg bg-[#1A73E8] hover:bg-[#1557B0] text-white text-xs font-medium transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-2"
                >
                  Choose files
                </button>
              </div>

              <div>
                <label
                  htmlFor="upload-source-instructions"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Optional source instructions
                </label>
                <input
                  id="upload-source-instructions"
                  type="text"
                  value={uploadInstructions}
                  onChange={(e) => setUploadInstructions(e.target.value)}
                  placeholder="e.g. Treat tables and figures in this file as authoritative."
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15"
                />
              </div>
            </div>
          )}

          {activeTab === 'url' && (
            <form onSubmit={handleAddUrl} className="space-y-4">
              <div>
                <label
                  htmlFor="website-url-input"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Website URL
                </label>
                <input
                  id="website-url-input"
                  type="text"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  placeholder="https://example.com/documentation"
                  disabled={isSubmitting}
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15"
                />
                <p className="mt-1.5 text-xs text-slate-500">
                  Only visible public text on the page will be imported and segmented for
                  exact citations.
                </p>
              </div>

              <div>
                <label
                  htmlFor="url-source-instructions"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Optional source instructions
                </label>
                <input
                  id="url-source-instructions"
                  type="text"
                  value={urlInstructions}
                  onChange={(e) => setUrlInstructions(e.target.value)}
                  disabled={isSubmitting}
                  placeholder="e.g. Focus on specifications and release dates from this page."
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={isSubmitting}
                  className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium bg-[#1A73E8] hover:bg-[#1557B0] text-white rounded-lg transition-colors disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isSubmitting ? 'Importing...' : 'Insert'}
                </button>
              </div>
            </form>
          )}

          {activeTab === 'text' && (
            <form onSubmit={handleAddCopiedText} className="space-y-4">
              <div>
                <label
                  htmlFor="copied-text-title"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Source title
                </label>
                <input
                  id="copied-text-title"
                  type="text"
                  value={textTitle}
                  onChange={(e) => setTextTitle(e.target.value)}
                  placeholder="e.g. Clinical Protocol Section 4"
                  className="w-full h-10 px-3.5 text-sm bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15"
                />
              </div>

              <div>
                <label
                  htmlFor="copied-text-body"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Source content
                </label>
                <textarea
                  id="copied-text-body"
                  rows={7}
                  value={textBody}
                  onChange={(e) => setTextBody(e.target.value)}
                  placeholder="Paste the exact document, notes, article, or transcript text here..."
                  className="w-full p-3.5 text-sm leading-relaxed bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15 resize-y"
                />
              </div>

              <div>
                <label
                  htmlFor="copied-text-instructions"
                  className="block text-xs font-medium text-slate-700 mb-1.5"
                >
                  Optional source instructions
                </label>
                <input
                  id="copied-text-instructions"
                  type="text"
                  value={textInstructions}
                  onChange={(e) => setTextInstructions(e.target.value)}
                  placeholder="e.g. Quote exact figures and definitions verbatim when answering from this source."
                  className="w-full h-9 px-3 text-xs bg-white border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-[#1A73E8] focus:ring-2 focus:ring-[#1A73E8]/15"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 text-sm font-medium bg-[#1A73E8] hover:bg-[#1557B0] text-white rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
                >
                  Insert
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
