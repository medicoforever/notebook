import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  BookOpen,
  Check,
  ChevronDown,
  Key,
  LayoutPanelLeft,
  Search,
  Sparkles,
} from 'lucide-react';
import type { Notebook } from '../types/notebook';
import { ModelSelector } from './ModelSelector';

interface TopBarProps {
  notebooks: Notebook[];
  activeNotebook: Notebook;
  onSelectNotebook: (id: string) => void;
  apiKeyCount: number;
  proxyConfigured?: boolean;
  onOpenApiKeyModal: () => void;
  onModelChanged?: (modelId: string) => void;
  isStudioOpen?: boolean;
  onToggleStudio?: () => void;
  studioArtifactCount?: number;
}

const CATEGORY_TABS = ['All', 'MRI', 'CT', 'US', 'X-Ray', 'Other'] as const;

export function TopBar({
  notebooks,
  activeNotebook,
  onSelectNotebook,
  apiKeyCount,
  proxyConfigured = false,
  onOpenApiKeyModal,
  onModelChanged,
  isStudioOpen = true,
  onToggleStudio,
  studioArtifactCount = 0,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('All');
  const menuRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    if (menuOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      window.setTimeout(() => searchInputRef.current?.focus(), 30);
      return () => document.removeEventListener('mousedown', handleOutsideClick);
    }
  }, [menuOpen]);

  const filteredNotebooks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notebooks.filter((nb) => {
      const cat = nb.category || 'Other';
      if (activeCategory !== 'All' && cat !== activeCategory) return false;
      if (!q) return true;
      return (
        nb.title.toLowerCase().includes(q) ||
        nb.summary.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      );
    });
  }, [notebooks, searchQuery, activeCategory]);

  return (
    <header className="h-14 shrink-0 bg-[#F6F8FC] border-b border-slate-200/80 px-4 lg:px-6 flex items-center justify-between gap-4 sm:gap-6">
      {/* Zone 1: Brand mark & searchable notebook switcher */}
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
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            aria-label="Switch specialty notebook"
            aria-expanded={menuOpen}
            aria-haspopup="menu"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-800 hover:text-slate-950 hover:bg-slate-200/60 px-2.5 py-1.5 rounded-lg transition-colors max-w-[200px] sm:max-w-[340px] lg:max-w-[440px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
          >
            {activeNotebook.category && (
              <span className="hidden sm:inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-50 text-[#1A73E8] border border-blue-200/70 shrink-0">
                {activeNotebook.category}
              </span>
            )}
            <span className="truncate">{activeNotebook.title}</span>
            <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
          </button>

          {menuOpen && (
            <div
              role="menu"
              aria-label="Specialty Radiology Notebooks"
              className="absolute left-0 top-full mt-1.5 w-[330px] sm:w-[410px] bg-white border border-slate-200 rounded-xl shadow-xl py-2 z-50"
            >
              <div className="px-3 pb-2 space-y-2 border-b border-slate-100">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800">
                    Radiology Notebooks ({notebooks.length})
                  </span>
                  <span className="text-[11px] text-slate-500">All 1.81M reports indexed</span>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search study (e.g. wrist, ankle, knee, hrct, doppler)..."
                    className="w-full h-8 pl-8 pr-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1A73E8]"
                  />
                </div>

                <div className="flex flex-wrap gap-1">
                  {CATEGORY_TABS.map((cat) => {
                    const active = activeCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setActiveCategory(cat)}
                        className={`px-2 py-0.5 text-[10.5px] font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-[#E8F0FE] text-[#1A73E8] border-[#1A73E8]/40 font-semibold'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="max-h-80 overflow-y-auto notebook-scroll py-1">
                {filteredNotebooks.length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-slate-500">
                    No matching notebooks found.
                  </div>
                ) : (
                  filteredNotebooks.map((nb) => {
                    const isActive = nb.id === activeNotebook.id;
                    return (
                      <button
                        key={nb.id}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onSelectNotebook(nb.id);
                          setMenuOpen(false);
                        }}
                        className={`w-[calc(100%-8px)] mx-1 px-2.5 py-2 rounded-lg text-left flex items-center gap-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
                          isActive ? 'bg-[#E8F0FE]/80' : 'hover:bg-slate-100/80'
                        }`}
                      >
                        <span className="w-4 shrink-0 flex items-center justify-center text-[#1A73E8]">
                          {isActive ? <Check className="w-3.5 h-3.5" /> : null}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            {nb.category && (
                              <span className="px-1.5 py-0.2 rounded text-[9.5px] font-semibold bg-slate-100 text-slate-600 shrink-0">
                                {nb.category}
                              </span>
                            )}
                            <span className="text-[13px] font-medium text-slate-800 truncate">
                              {nb.title}
                            </span>
                          </span>
                          <span className="block text-[11px] text-slate-500 tabular-nums mt-0.5">
                            All {(nb.reportCount ?? 0).toLocaleString()} reports · File Search
                          </span>
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Zone 2 & 3: Studio Toggle, Model Selector & API Keys */}
      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
        {onToggleStudio && (
          <button
            type="button"
            onClick={onToggleStudio}
            aria-pressed={isStudioOpen}
            title={isStudioOpen ? 'Collapse Studio panel' : 'Open Studio panel'}
            className={`hidden lg:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] ${
              isStudioOpen
                ? 'bg-[#E8F0FE] text-[#1A73E8] border-[#1A73E8]/35'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {isStudioOpen ? (
              <Sparkles className="w-3.5 h-3.5 text-[#1A73E8] shrink-0" />
            ) : (
              <LayoutPanelLeft className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <span>Studio</span>
            {studioArtifactCount > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold tabular-nums bg-white/90 text-[#1A73E8] border border-[#1A73E8]/20">
                {studioArtifactCount}
              </span>
            )}
          </button>
        )}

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
      </div>
    </header>
  );
}
