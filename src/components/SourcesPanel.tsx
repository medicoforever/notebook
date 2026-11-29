import React, { useState } from 'react';
import {
  Database,
  FileText,
  FileType2,
  Globe,
  Lock,
  PanelLeftClose,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  ActiveCitationFocus,
  ArchiveModalityFilter,
  ArchiveModeConfig,
  Source,
} from '../types/notebook';
import { ARCHIVE_SHARD_STORES } from '../data/archiveStores';
import { SourceViewer } from './SourceViewer';

interface SourcesPanelProps {
  sources: Source[];
  isLoadingSources?: boolean;
  inspectedSourceId: string | null;
  citationFocus: ActiveCitationFocus | null;
  loadingSourceGuideId?: string | null;
  archiveMode?: ArchiveModeConfig;
  showArchiveToggle?: boolean;
  onToggleArchiveEnabled?: (enabled: boolean) => void;
  onChangeArchiveModality?: (modality: ArchiveModalityFilter) => void;
  onInspectSource: (sourceId: string | null) => void;
  onToggleSource: (sourceId: string) => void;
  onToggleAllSources: (selected: boolean) => void;
  onCollapsePanel?: () => void;
}

function SourceTypeIcon({ type }: { type: Source['type'] }) {
  if (type === 'url') {
    return <Globe className="w-4 h-4 text-[#1A73E8] shrink-0" aria-hidden="true" />;
  }
  if (type === 'pdf') {
    return <FileType2 className="w-4 h-4 text-rose-600 shrink-0" aria-hidden="true" />;
  }
  return <FileText className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />;
}

export function SourcesPanel({
  sources,
  isLoadingSources = false,
  inspectedSourceId,
  citationFocus,
  loadingSourceGuideId = null,
  archiveMode,
  showArchiveToggle = false,
  onToggleArchiveEnabled,
  onChangeArchiveModality,
  onInspectSource,
  onToggleSource,
  onToggleAllSources,
  onCollapsePanel,
}: SourcesPanelProps) {
  const [filterQuery, setFilterQuery] = useState('');

  const inspectedSource = inspectedSourceId
    ? sources.find((s) => s.id === inspectedSourceId) ?? null
    : null;

  if (inspectedSource) {
    return (
      <aside
        aria-label="Source viewer"
        className="h-full bg-white border border-slate-200/90 rounded-2xl flex flex-col overflow-hidden"
      >
        <SourceViewer
          source={inspectedSource}
          citationFocus={citationFocus}
          isLoadingGuide={loadingSourceGuideId === inspectedSource.id}
          onBack={() => onInspectSource(null)}
        />
      </aside>
    );
  }

  const allSelected = sources.length > 0 && sources.every((s) => s.selected);
  const selectedCount = sources.filter((s) => s.selected).length;
  const filteredSources = filterQuery.trim()
    ? sources.filter((s) =>
        s.title.toLowerCase().includes(filterQuery.trim().toLowerCase())
      )
    : sources;

  return (
    <aside
      aria-label="Sources"
      className="h-full bg-white border border-slate-200/90 rounded-2xl flex flex-col overflow-hidden"
    >
      {/* Panel Header */}
      <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="text-[15px] font-semibold text-slate-900">Sources</h2>
          {archiveMode?.enabled && sources.length === 0 ? (
            <span className="text-xs text-[#1A73E8] font-medium tabular-nums">
              {ARCHIVE_SHARD_STORES.length} cloud stores
            </span>
          ) : (
            sources.length > 0 && (
              <span className="text-xs text-slate-500 tabular-nums">
                {selectedCount}/{sources.length}
              </span>
            )
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span
            title="Curated read-only clinical sources"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-slate-100 text-slate-600"
          >
            <Lock className="w-2.5 h-2.5" />
            Curated
          </span>
          {onCollapsePanel && (
            <button
              type="button"
              onClick={onCollapsePanel}
              aria-label="Collapse sources panel"
              className="hidden lg:inline-flex p-1.5 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Optional Cloud Archive Boost / Search */}
      {(showArchiveToggle || sources.length >= 4) && (
        <div className="p-3.5 pb-2.5 space-y-2.5 shrink-0 border-b border-slate-100">
          {showArchiveToggle && archiveMode && (
            <div className="rounded-xl border border-[#1A73E8]/25 bg-[#F4F8FE] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Database className="w-3.5 h-3.5 text-[#1A73E8] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate">
                      Global archive.db Cloud Search
                    </p>
                    <p className="text-[10.5px] text-slate-500">
                      ~1.81M reports · 9 File Search buckets
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={archiveMode.enabled}
                  onChange={(e) => onToggleArchiveEnabled?.(e.target.checked)}
                  aria-label="Enable Global archive.db File Search source"
                  className="w-4 h-4 rounded border-slate-300 accent-[#1A73E8] cursor-pointer shrink-0"
                />
              </div>

              {archiveMode.enabled && (
                <div className="grid grid-cols-5 gap-1">
                  {(['auto', 'MRI', 'CT', 'US', 'ALL'] as ArchiveModalityFilter[]).map((mod) => {
                    const active = archiveMode.modalityFilter === mod;
                    return (
                      <button
                        key={mod}
                        type="button"
                        onClick={() => onChangeArchiveModality?.(mod)}
                        className={`py-1 text-[10.5px] font-medium rounded-md border transition-colors ${
                          active
                            ? 'border-[#1A73E8] bg-white text-[#1A73E8] shadow-xs font-semibold'
                            : 'border-transparent text-slate-600 hover:bg-white/70'
                        }`}
                      >
                        {mod === 'auto' ? 'Auto' : mod === 'ALL' ? 'All' : mod}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {sources.length >= 4 && (
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="filter-sources-input" className="sr-only">
                Filter sources
              </label>
              <input
                id="filter-sources-input"
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder="Filter sources..."
                className="w-full h-8 pl-8 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1A73E8]"
              />
            </div>
          )}
        </div>
      )}

      {/* Select All Row */}
      {sources.length > 0 && (
        <div className="px-4 py-2 border-b border-slate-100 flex items-center justify-between shrink-0">
          <label
            htmlFor="select-all-sources"
            className="text-xs font-medium text-slate-600 cursor-pointer select-none"
          >
            Select all sources
          </label>
          <input
            id="select-all-sources"
            type="checkbox"
            checked={allSelected}
            onChange={(e) => onToggleAllSources(e.target.checked)}
            className="w-4 h-4 rounded border-slate-300 accent-[#1A73E8] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] focus-visible:ring-offset-1"
          />
        </div>
      )}

      {/* Source List or Loading/Cloud State */}
      <div className="flex-1 overflow-y-auto notebook-scroll p-2.5 space-y-2.5">
        {isLoadingSources && sources.length === 0 ? (
          <div className="space-y-2 p-2" aria-label="Loading curated sources">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : sources.length === 0 ? (
          archiveMode?.enabled ? (
            <div className="space-y-1">
              <p className="px-2 pt-0.5 pb-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                archive.db Cloud Stores (~1.81M reports)
              </p>
              <ul className="space-y-1">
                {ARCHIVE_SHARD_STORES.map((st) => {
                  const modFilter = archiveMode.modalityFilter;
                  const included =
                    modFilter === 'auto' || modFilter === 'ALL' || st.modality === modFilter;
                  return (
                    <li
                      key={st.id}
                      className={`flex items-start gap-2.5 px-2.5 py-2 rounded-xl border transition-colors ${
                        included
                          ? 'bg-[#F8FAFE] border-[#1A73E8]/15'
                          : 'bg-slate-50/60 border-transparent opacity-50'
                      }`}
                    >
                      <Database
                        className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                          included ? 'text-[#1A73E8]' : 'text-slate-400'
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-[12.5px] font-medium text-slate-800 leading-snug truncate">
                          {st.region}
                        </p>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10.5px] text-slate-500 tabular-nums">
                          <span className="px-1.5 py-0.2 rounded bg-blue-50 text-[#1A73E8] font-semibold">
                            {st.modality}
                          </span>
                          <span>{st.reportCount.toLocaleString()} reports</span>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center px-5 py-10">
              <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mb-3">
                <FileText className="w-5 h-5" />
              </div>
              <p className="text-sm font-medium text-slate-800 mb-1">
                No sources in this notebook
              </p>
              <p className="text-xs text-slate-500 leading-relaxed max-w-[220px]">
                Select any curated specialty notebook from the top bar.
              </p>
            </div>
          )
        ) : filteredSources.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No sources match “{filterQuery}”.
          </div>
        ) : (
          <ul className="space-y-1" data-testid="sources-list">
            {filteredSources.map((source) => (
              <li
                key={source.id}
                className="group flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-slate-50 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onInspectSource(source.id)}
                  className="flex-1 min-w-0 flex items-start gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8] rounded-md py-0.5"
                >
                  <span className="mt-0.5">
                    <SourceTypeIcon type={source.type} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13.5px] font-medium text-slate-800 group-hover:text-slate-950 truncate">
                      {source.title}
                    </span>
                    <span className="flex items-center gap-1.5 text-[11.5px] text-slate-500 mt-0.5 tabular-nums">
                      <span>{source.wordCount.toLocaleString()} words</span>
                      {source.customInstructions.trim() && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 text-[#1A73E8] font-medium">
                            <SlidersHorizontal className="w-2.5 h-2.5" />
                            Instructions
                          </span>
                        </>
                      )}
                    </span>
                  </span>
                </button>

                <input
                  type="checkbox"
                  checked={source.selected}
                  onChange={() => onToggleSource(source.id)}
                  aria-label={`Include ${source.title}`}
                  className="w-4 h-4 rounded border-slate-300 accent-[#1A73E8] cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A73E8]"
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
