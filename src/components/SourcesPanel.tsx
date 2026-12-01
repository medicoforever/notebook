import React, { useState } from 'react';
import {
  Database,
  FileText,
  FileType2,
  Globe,
  Lock,
  PanelLeftClose,
  Search,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  ActiveCitationFocus,
  ArchiveModalityFilter,
  ArchiveModeConfig,
  Source,
} from '../types/notebook';
import { ARCHIVE_SHARD_STORES } from '../data/archiveStores';
import {
  BUILTIN_NOTEBOOK_CATALOG,
  buildCombinedArchivePlan,
  type NotebookCategory,
} from '../data/notebookCatalog';
import { SourceViewer } from './SourceViewer';

interface SourcesPanelProps {
  activeNotebookId?: string;
  notebookTitle?: string;
  reportCount?: number;
  sources: Source[];
  extraInspectableSources?: Source[];
  isLoadingSources?: boolean;
  inspectedSourceId: string | null;
  citationFocus: ActiveCitationFocus | null;
  loadingSourceGuideId?: string | null;
  archiveMode?: ArchiveModeConfig;
  showArchiveToggle?: boolean;
  onToggleArchiveEnabled?: (enabled: boolean) => void;
  onChangeArchiveModality?: (modality: ArchiveModalityFilter) => void;
  onToggleExtraNotebook?: (notebookId: string) => void;
  onClearExtraNotebooks?: () => void;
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
  activeNotebookId = 'nb-mri-knee',
  notebookTitle = 'Specialty Archive',
  reportCount = 0,
  sources,
  extraInspectableSources = [],
  isLoadingSources = false,
  inspectedSourceId,
  citationFocus,
  loadingSourceGuideId = null,
  archiveMode,
  showArchiveToggle = false,
  onToggleArchiveEnabled,
  onChangeArchiveModality,
  onToggleExtraNotebook,
  onClearExtraNotebooks,
  onInspectSource,
  onToggleSource,
  onToggleAllSources,
  onCollapsePanel,
}: SourcesPanelProps) {
  const [filterQuery, setFilterQuery] = useState('');
  const [extraSearch, setExtraSearch] = useState('');
  const [extraCategory, setExtraCategory] = useState<'ALL' | NotebookCategory>('ALL');

  const allInspectableSources = [...sources, ...extraInspectableSources];
  const inspectedSource = inspectedSourceId
    ? allInspectableSources.find((s) => s.id === inspectedSourceId) ?? null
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

  const extraIds = archiveMode?.extraNotebookIds ?? [];
  const combinedPlan = buildCombinedArchivePlan(activeNotebookId, extraIds);
  const displayReportCount =
    archiveMode?.enabled ? combinedPlan.totalReports : reportCount;
  const matchedStores = archiveMode?.enabled
    ? ARCHIVE_SHARD_STORES.filter((s) => combinedPlan.allStoreIds.includes(s.id))
    : archiveMode?.storeIds?.length
      ? ARCHIVE_SHARD_STORES.filter((s) => archiveMode.storeIds?.includes(s.id))
      : ARCHIVE_SHARD_STORES;

  const extraSelectedSet = new Set(extraIds);
  const primaryCat =
    BUILTIN_NOTEBOOK_CATALOG.find((n) => n.id === activeNotebookId)?.category ?? 'MRI';
  const availableExtraNotebooks = BUILTIN_NOTEBOOK_CATALOG.filter(
    (n) => n.id !== activeNotebookId
  )
    .filter((n) => (extraCategory === 'ALL' ? true : n.category === extraCategory))
    .filter((n) => {
      const q = extraSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.category.toLowerCase().includes(q) ||
        n.summary.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aChecked = extraSelectedSet.has(a.id) ? 0 : 1;
      const bChecked = extraSelectedSet.has(b.id) ? 0 : 1;
      if (aChecked !== bChecked) return aChecked - bChecked;
      const aSameCat = a.category === primaryCat ? 0 : 1;
      const bSameCat = b.category === primaryCat ? 0 : 1;
      if (aSameCat !== bSameCat) return aSameCat - bSameCat;
      return 0;
    });

  return (
    <aside
      aria-label="Sources"
      className="h-full bg-white border border-slate-200/90 rounded-2xl flex flex-col overflow-hidden"
    >
      {/* Panel Header */}
      <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="text-[15px] font-semibold text-slate-900">Sources</h2>
          {displayReportCount > 0 && (
            <span className="text-xs text-[#1A73E8] font-medium tabular-nums truncate">
              {displayReportCount.toLocaleString()} reports
              {combinedPlan.combinedNotebooks.length > 1
                ? ` (${combinedPlan.combinedNotebooks.length} notebooks)`
                : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span
            title="100% complete read-only archive sources"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium bg-slate-100 text-slate-600"
          >
            <Lock className="w-2.5 h-2.5" />
            Locked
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

      {/* Optional Search */}
      {(showArchiveToggle || sources.length >= 4) && (
        <div className="p-3.5 pb-2.5 space-y-2.5 shrink-0 border-b border-slate-100">
          {showArchiveToggle && archiveMode && (
            <div className="rounded-xl border border-[#1A73E8]/25 bg-[#F4F8FE] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Database className="w-3.5 h-3.5 text-[#1A73E8] shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 truncate">
                      Cloud File Search Active
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={archiveMode.enabled}
                  onChange={(e) => onToggleArchiveEnabled?.(e.target.checked)}
                  aria-label="Enable Cloud File Search"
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
            className="w-4 h-4 rounded border-slate-300 accent-[#1A73E8] cursor-pointer"
          />
        </div>
      )}

      {/* Full Cloud Study Archive Info */}
      <div className="flex-1 overflow-y-auto notebook-scroll p-3 space-y-3">
        {isLoadingSources && sources.length === 0 ? (
          <div className="space-y-2 p-2" aria-label="Loading sources">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : archiveMode?.enabled ? (
          <div className="space-y-3">
            <div className="rounded-xl border border-[#1A73E8]/25 bg-[#F4F8FE] p-3.5 space-y-2">
              <div className="flex items-start gap-2.5">
                <Database className="w-4 h-4 text-[#1A73E8] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-slate-900">
                    {combinedPlan.combinedNotebooks.length > 1
                      ? `${notebookTitle} + ${combinedPlan.combinedNotebooks.length - 1} combined`
                      : notebookTitle}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                    <strong>All {displayReportCount.toLocaleString()} reports</strong> across{' '}
                    {combinedPlan.combinedNotebooks.length === 1
                      ? 'this complete archive.db study'
                      : `${combinedPlan.combinedNotebooks.length} combined specialty notebooks`}{' '}
                    are indexed and scoped strictly — nothing excluded or sampled.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-1.5 text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200/80 rounded-lg px-2.5 py-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                <span className="break-all">
                  Scoped via File Search{' '}
                  <code className="font-mono text-[10.5px]">
                    {combinedPlan.combinedFilterDisplay}
                  </code>
                </span>
              </div>
            </div>

            {/* Combine Extra Notebooks Selector */}
            {onToggleExtraNotebook && (
              <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-800">
                      Combine Extra Notebooks
                    </p>
                    <p className="text-[10.5px] text-slate-500">
                      Check any additional notebooks to search together
                    </p>
                  </div>
                  {extraIds.length > 0 && onClearExtraNotebooks && (
                    <button
                      type="button"
                      onClick={onClearExtraNotebooks}
                      className="text-[11px] font-medium text-[#1A73E8] hover:underline shrink-0"
                    >
                      Clear ({extraIds.length})
                    </button>
                  )}
                </div>

                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={extraSearch}
                    onChange={(e) => setExtraSearch(e.target.value)}
                    placeholder="Filter 39 other notebooks..."
                    aria-label="Filter extra notebooks to combine"
                    className="w-full h-7.5 pl-7.5 pr-2.5 text-[11.5px] bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1A73E8]"
                  />
                </div>

                <div className="flex flex-wrap gap-1">
                  {(['ALL', 'MRI', 'CT', 'US', 'X-Ray', 'Other'] as const).map((cat) => {
                    const active = extraCategory === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setExtraCategory(cat)}
                        className={`px-2 py-0.5 text-[10px] font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-[#E8F0FE] text-[#1A73E8] border-[#1A73E8]/40 font-semibold'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {cat === 'ALL' ? 'All' : cat}
                      </button>
                    );
                  })}
                </div>

                <ul className="max-h-56 overflow-y-auto notebook-scroll divide-y divide-slate-100 border border-slate-100 rounded-lg">
                  {availableExtraNotebooks.map((nb) => {
                    const checked = extraSelectedSet.has(nb.id);
                    return (
                      <li key={nb.id}>
                        <label
                          className={`flex items-center gap-2 px-2.5 py-2 cursor-pointer transition-colors ${
                            checked ? 'bg-[#F4F8FE]' : 'hover:bg-slate-50'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => onToggleExtraNotebook(nb.id)}
                            className="w-3.5 h-3.5 rounded border-slate-300 accent-[#1A73E8] shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-[12px] font-medium text-slate-800 truncate">
                              {nb.title}
                            </p>
                            <p className="text-[10px] text-slate-500 tabular-nums">
                              {nb.category} · {nb.reportCount.toLocaleString()} reports
                            </p>
                          </div>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="px-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                Dedicated File Search Store{matchedStores.length > 1 ? 's' : ''} ({matchedStores.length})
              </p>
              <ul className="space-y-1.5">
                {matchedStores.map((st) => (
                  <li
                    key={st.id}
                    className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl border bg-slate-50/70 border-slate-200/80"
                  >
                    <Database className="w-3.5 h-3.5 text-[#1A73E8] mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[12.5px] font-medium text-slate-800 truncate">
                        {st.region}
                      </p>
                      <p className="text-[10.5px] text-slate-500 mt-0.5 font-mono truncate">
                        Project {st.keyLabel} ({st.keyMask})
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            {extraInspectableSources.length > 0 && (
              <div className="space-y-1.5">
                <p className="px-1 text-[10.5px] font-semibold uppercase tracking-wide text-slate-500">
                  Cited Reports in This Chat ({extraInspectableSources.length})
                </p>
                <ul className="space-y-1">
                  {extraInspectableSources.map((src) => (
                    <li key={src.id}>
                      <button
                        type="button"
                        onClick={() => onInspectSource(src.id)}
                        className="w-full text-left flex items-start gap-2 px-3 py-2 rounded-xl border border-slate-200/80 bg-white hover:bg-[#F4F8FE] hover:border-[#1A73E8]/40 transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5 text-[#1A73E8] mt-0.5 shrink-0" />
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-medium text-slate-800 truncate">
                            {src.title}
                          </span>
                          <span className="block text-[10.5px] text-slate-500 tabular-nums">
                            {src.passages.length}{' '}
                            {src.passages.length === 1 ? 'passage' : 'passages'}
                          </span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {sources.length > 0 && (
              <ul className="space-y-1 pt-2 border-t border-slate-100">
                {filteredSources.map((source) => (
                  <li
                    key={source.id}
                    className="group flex items-center gap-2 px-2.5 py-2 rounded-xl hover:bg-slate-50 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onInspectSource(source.id)}
                      className="flex-1 min-w-0 flex items-start gap-2.5 text-left rounded-md py-0.5"
                    >
                      <span className="mt-0.5">
                        <SourceTypeIcon type={source.type} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-[13.5px] font-medium text-slate-800 truncate">
                          {source.title}
                        </span>
                        <span className="flex items-center gap-1.5 text-[11.5px] text-slate-500 mt-0.5 tabular-nums">
                          <span>{source.wordCount.toLocaleString()} words</span>
                          {source.customInstructions.trim() && (
                            <SlidersHorizontal className="w-2.5 h-2.5 text-[#1A73E8]" />
                          )}
                        </span>
                      </span>
                    </button>
                    <input
                      type="checkbox"
                      checked={source.selected}
                      onChange={() => onToggleSource(source.id)}
                      aria-label={`Include ${source.title}`}
                      className="w-4 h-4 rounded border-slate-300 accent-[#1A73E8] cursor-pointer shrink-0"
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center px-5 py-10">
            <div className="w-11 h-11 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mb-3">
              <FileText className="w-5 h-5" />
            </div>
            <p className="text-sm font-medium text-slate-800 mb-1">
              {selectedCount} / {sources.length} sources active
            </p>
            <p className="text-xs text-slate-500 leading-relaxed max-w-[220px]">
              Select any curated specialty notebook from the top bar.
            </p>
          </div>
        )}
      </div>
    </aside>
  );
}
