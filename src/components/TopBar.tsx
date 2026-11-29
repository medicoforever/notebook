import React, { useState, useRef, useEffect } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Key,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import type { Notebook } from '../types/notebook';
import { ModelSelector } from './ModelSelector';

interface TopBarProps {
  notebooks: Notebook[];
  activeNotebook: Notebook;
  onSelectNotebook: (id: string) => void;
  onCreateNotebook: () => void;
  onRenameNotebook: (title: string) => void;
  onDeleteNotebook: (id: string) => void;
  onOpenConfigureChat: () => void;
  hasCustomInstructions: boolean;
  apiKeyCount: number;
  proxyConfigured?: boolean;
  onOpenApiKeyModal: () => void;
  onModelChanged?: (modelId: string) => void;
}

export function TopBar({
  notebooks,
  activeNotebook,
  onSelectNotebook,
  onCreateNotebook,
  onRenameNotebook,
  onDeleteNotebook,
  onOpenConfigureChat,
  hasCustomInstructions,
  apiKeyCount,
  proxyConfigured = false,
  onOpenApiKeyModal,
  onModelChanged,
}: TopBarProps) {
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(activeNotebook.title);
  const [menuOpen, setMenuOpen] = useState(false);
  const titleInputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDraftTitle(activeNotebook.title);
    setIsEditingTitle(false);
  }, [activeNotebook.id, activeNotebook.title]);

  useEffect(() => {
    if (isEditingTitle) {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    }
  }, [isEditingTitle]);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    if (menuOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      return () => document.removeEventListener('mousedown', handleOutsideClick);
    }
  }, [menuOpen]);

  const commitTitle = () => {
    const trimmed = draftTitle.trim();
    if (trimmed && trimmed !== activeNotebook.title) {
      onRenameNotebook(trimmed);
    } else {
      setDraftTitle(activeNotebook.title);
    }
    setIsEditingTitle(false);
  };

  return (
    <header className="h-14 shrink-0 bg-[#F6F8FC] border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between gap-6">
      {/* Zone 1: Brand mark & active notebook title */}
      <div className="flex items-center gap-3 min-w-0">
        <div
          className="w-8 h-8 rounded-lg bg-[#1A73E8] text-white flex items-center justify-center shrink-0"
          aria-hidden="true"
        >
          <BookOpen className="w-4 h-4" strokeWidth={2.2} />
        </div>

        <span className="hidden sm:inline text-sm font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          SourceNotebook
        </span>

        <span className="hidden sm:inline text-slate-300 select-none" aria-hidden="true">
          /
        </span>

        <div className="relative flex items-center min-w-0" ref={menuRef}>
          {isEditingTitle ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                commitTitle();
              }}
              className="flex items-center gap-1.5"
            >
              <label htmlFor="notebook-title-input" className="sr-only">
                Notebook title
              </label>
              <input
                id="notebook-title-input"
                ref={titleInputRef}
                type="text"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setDraftTitle(activeNotebook.title);
                    setIsEditingTitle(false);
                  }
                }}
                maxLength={100}
                className="h-8 px-2.5 text-sm font-medium text-slate-900 bg-white border border-[#1A73E8] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1A73E8]/20 w-56 sm:w-72"
              />
            </form>
          ) : (
            <div className="flex items-center gap-1 min-w-0">
              <button
                type="button"
                onClick={() => setIsEditingTitle(true)}
                title="Click to rename notebook"
                className="text-sm font-medium text-slate-800 hover:text-slate-950 hover:bg-slate-200/60 px-2 py-1 rounded-md transition-colors truncate max-w-[180px] sm:max-w-[300px] lg:max-w-[420px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
              >
                {activeNotebook.title}
              </button>

              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label="Switch notebook"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="p-1.5 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}

          {menuOpen && (
            <div
              role="menu"
              aria-label="Notebooks"
              className="absolute left-0 top-full mt-1.5 w-72 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-40"
            >
              <div className="px-3 py-1.5 text-xs font-medium text-slate-500">
                Your notebooks ({notebooks.length})
              </div>
              <div className="max-h-64 overflow-y-auto notebook-scroll">
                {notebooks.map((nb) => {
                  const isActive = nb.id === activeNotebook.id;
                  return (
                    <div
                      key={nb.id}
                      className={`flex items-center justify-between gap-2 px-2 py-1 mx-1 rounded-lg ${
                        isActive ? 'bg-[#E8F0FE]/70' : 'hover:bg-slate-100'
                      }`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSelectNotebook(nb.id);
                          setMenuOpen(false);
                        }}
                        className="flex-1 min-w-0 text-left px-1.5 py-1 flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] rounded"
                      >
                        <span className="w-4 shrink-0 flex items-center justify-center text-[#1A73E8]">
                          {isActive ? <Check className="w-3.5 h-3.5" /> : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-slate-800 truncate">
                            {nb.title}
                          </span>
                          <span className="block text-xs text-slate-500 tabular-nums">
                            {nb.sources.length}{' '}
                            {nb.sources.length === 1 ? 'source' : 'sources'}
                          </span>
                        </span>
                      </button>
                      {notebooks.length > 1 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteNotebook(nb.id);
                          }}
                          aria-label={`Delete notebook ${nb.title}`}
                          className="p-1.5 rounded-md text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="border-t border-slate-100 mt-1.5 pt-1.5 px-2">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onCreateNotebook();
                    setMenuOpen(false);
                  }}
                  className="w-full flex items-center gap-2 px-2.5 py-2 text-sm font-medium text-[#1A73E8] hover:bg-[#E8F0FE]/60 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
                >
                  <Plus className="w-4 h-4" />
                  New notebook
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Zone 2 & 3: Model Selector, API Keys, Custom instructions & New notebook */}
      <div className="flex items-center gap-2 sm:gap-3 shrink-0">
        <ModelSelector onModelChanged={onModelChanged} />

        {apiKeyCount === 0 && !proxyConfigured ? (
          <button
            type="button"
            onClick={onOpenApiKeyModal}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100 transition-colors shadow-xs animate-pulse focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500"
          >
            <Key className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="hidden sm:inline">Add Gemini Key</span>
            <span className="sm:hidden">Add Key</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenApiKeyModal}
            title={
              proxyConfigured && apiKeyCount === 0
                ? 'Shared Archive Proxy connected via passcode.'
                : `${apiKeyCount} Gemini API key${apiKeyCount > 1 ? 's' : ''} configured${
                    proxyConfigured ? ' + Archive Proxy connected' : ''
                  }. Click to manage.`
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
              proxyConfigured && apiKeyCount === 0
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Key
              className={`w-3.5 h-3.5 shrink-0 ${
                proxyConfigured && apiKeyCount === 0 ? 'text-emerald-600' : 'text-[#1A73E8]'
              }`}
            />
            <span>
              {apiKeyCount === 0 && proxyConfigured
                ? 'Proxy Active'
                : `${apiKeyCount} ${apiKeyCount === 1 ? 'Key' : 'Keys'}${
                    proxyConfigured ? ' + Proxy' : ''
                  }`}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={onCreateNotebook}
          className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
        >
          <Plus className="w-4 h-4" />
          New notebook
        </button>

        <button
          type="button"
          onClick={onOpenConfigureChat}
          className={`inline-flex items-center gap-2 px-3 sm:px-4 py-2 text-xs sm:text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1 ${
            hasCustomInstructions
              ? 'bg-[#1A73E8] text-white hover:bg-[#1557B0]'
              : 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span className="hidden sm:inline">Custom instructions</span>
          <span className="sm:hidden">Instructions</span>
        </button>
      </div>
    </header>
  );
}
