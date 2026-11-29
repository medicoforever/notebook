import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Info, RotateCcw, Sliders } from 'lucide-react';
import {
  DEFAULT_RETRIEVAL_TUNING,
  RETRIEVAL_SPECTRUM_PRESETS,
  RetrievalEngineOption,
  RetrievalSpectrumPreset,
  RetrievalTuningConfig,
  RrfBalanceMode,
} from '../services/geminiKeyManager';

interface RetrievalSpectrumSectionProps {
  tuning: RetrievalTuningConfig;
  retrievalEngine: RetrievalEngineOption;
  onChange: (next: RetrievalTuningConfig) => void;
}

const PRESET_ORDER: RetrievalSpectrumPreset[] = [
  'auto',
  'focused',
  'balanced',
  'exhaustive',
  'custom',
];

const RRF_LABELS: Record<
  RrfBalanceMode,
  { label: string; hint: string }
> = {
  'semantic-heavy': {
    label: 'Semantic-Heavy',
    hint: 'Favors conceptual similarity (best for rough resident wording / synonyms)',
  },
  balanced: {
    label: 'Balanced',
    hint: 'Equal mix of meaning + exact medical terms',
  },
  'keyword-heavy': {
    label: 'Keyword-Heavy',
    hint: 'Boosts exact acronyms, measurements (7.4 mm, PD fs, LHBT), and grades',
  },
};

export function RetrievalSpectrumSection({
  tuning,
  retrievalEngine,
  onChange,
}: RetrievalSpectrumSectionProps) {
  const [showDetails, setShowDetails] = useState(tuning.preset === 'custom');

  const selectPreset = (preset: RetrievalSpectrumPreset) => {
    if (preset === 'custom') {
      setShowDetails(true);
      onChange({ ...tuning, preset: 'custom' });
      return;
    }
    const spec = RETRIEVAL_SPECTRUM_PRESETS[preset];
    onChange({
      ...tuning,
      preset,
      maxCandidates: spec.maxCandidates,
      maxSubQueries: spec.maxSubQueries,
      perFindingLexicalCap: spec.perFindingLexicalCap,
      charBudget: spec.charBudget,
      neighborWindow: spec.neighborWindow,
      rrfBalance: spec.rrfBalance,
      fileSearchTopK: spec.fileSearchTopK,
    });
  };

  const updateCustomField = <K extends keyof RetrievalTuningConfig>(
    key: K,
    value: RetrievalTuningConfig[K]
  ) => {
    onChange({
      ...tuning,
      preset: 'custom',
      [key]: value,
    });
  };

  const activePresetInfo =
    tuning.preset === 'custom'
      ? {
          label: 'Custom Manual Tuning',
          whenToUse:
            'Use manual values when you want explicit control over Stage-1 shortlist size, finding cap, context budget, neighbor continuity, or RRF balance.',
          outputImpact:
            'Every knob below takes effect immediately on your next query (Chunk Size applies to newly uploaded sources).',
        }
      : RETRIEVAL_SPECTRUM_PRESETS[tuning.preset];

  return (
    <div className="pt-2.5 border-t border-slate-200/70 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-medium text-slate-800 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-[#1A73E8]" />
            Retrieval Complexity Spectrum
          </p>
          <p className="text-[11px] text-slate-500">
            Tune how widely &amp; deeply sources are searched across simple 1-line queries vs. 10+ finding cases.
          </p>
        </div>

        <button
          type="button"
          onClick={() =>
            onChange({
              ...DEFAULT_RETRIEVAL_TUNING,
            })
          }
          title="Reset retrieval spectrum to Auto Adaptive"
          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 rounded-md transition-colors shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          Auto
        </button>
      </div>

      {/* 5-level Spectrum Selector */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5">
        {PRESET_ORDER.map((presetId) => {
          const isSelected = tuning.preset === presetId;
          const title =
            presetId === 'custom'
              ? 'Custom'
              : RETRIEVAL_SPECTRUM_PRESETS[presetId].label;
          const sub =
            presetId === 'custom'
              ? 'Manual knobs'
              : RETRIEVAL_SPECTRUM_PRESETS[presetId].shortDesc;

          return (
            <button
              key={presetId}
              type="button"
              aria-pressed={isSelected}
              onClick={() => selectPreset(presetId)}
              className={`text-left px-2.5 py-2 rounded-lg border transition-colors ${
                isSelected
                  ? 'border-[#1A73E8] bg-white text-[#1A73E8] shadow-xs ring-1 ring-[#1A73E8]/30'
                  : 'border-slate-200 bg-white/70 hover:bg-white text-slate-700'
              }`}
            >
              <div className="text-[11.5px] font-semibold leading-tight truncate">
                {title}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5 leading-snug line-clamp-2">
                {sub}
              </div>
            </button>
          );
        })}
      </div>

      {/* Live Impact Summary */}
      <div className="rounded-lg bg-white border border-slate-200/80 p-2.5 text-[11px] text-slate-600 space-y-1.5">
        <div className="flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 text-[#1A73E8] shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <p className="text-slate-800">
              <strong>When to use ({activePresetInfo.label}):</strong>{' '}
              {activePresetInfo.whenToUse}
            </p>
            <p>
              <strong>Output effect:</strong> {activePresetInfo.outputImpact}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1 text-[10.5px] text-slate-600 tabular-nums">
          <span className="px-2 py-0.5 rounded-full bg-slate-100">
            Shortlist: <strong>{tuning.preset === 'auto' ? 'Auto (45–160)' : tuning.maxCandidates}</strong>
          </span>
          <span className="px-2 py-0.5 rounded-full bg-slate-100">
            Max Findings: <strong>{tuning.preset === 'auto' ? 'Auto (6–24)' : tuning.maxSubQueries}</strong>
          </span>
          <span className="px-2 py-0.5 rounded-full bg-slate-100">
            Context Cap:{' '}
            <strong>
              {tuning.preset === 'auto'
                ? 'Auto (18k–58k)'
                : `${(tuning.charBudget / 1000).toFixed(0)}k chars`}
            </strong>
          </span>
          <span className="px-2 py-0.5 rounded-full bg-slate-100">
            Neighbors: <strong>±{tuning.neighborWindow}</strong>
          </span>
          {retrievalEngine === 'file-search' && (
            <span className="px-2 py-0.5 rounded-full bg-slate-100">
              File Search topK:{' '}
              <strong>{tuning.preset === 'auto' ? 'Auto (12–28)' : tuning.fileSearchTopK}</strong>
            </span>
          )}
        </div>
      </div>

      {/* Toggle Detailed Sliders */}
      <button
        type="button"
        onClick={() => setShowDetails((prev) => !prev)}
        className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium text-slate-700 hover:bg-slate-200/60 transition-colors"
      >
        <span>Fine-tune individual parameters &amp; learn what each knob changes</span>
        {showDetails ? (
          <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
        )}
      </button>

      {showDetails && (
        <div className="space-y-3 pt-1">
          {/* Clinical guidance tip */}
          <div className="rounded-lg bg-[#E8F0FE]/70 border border-[#1A73E8]/25 p-2.5 text-[11px] text-slate-700 leading-relaxed">
            <strong className="text-[#1557B0]">
              Complex Radiology Case Tip (e.g., 10+ findings + “Clinical profile - Electric shock...”):
            </strong>{' '}
            Use <strong>Auto Adaptive</strong> or <strong>Exhaustive · Complex</strong> (
            <code>maxCandidates 120–150</code>, Max Findings <code>20–24</code>, Context Cap{' '}
            <code>45k–50k</code>, <strong>Keyword-Heavy</strong> or <strong>Balanced</strong> RRF,{' '}
            <code>±1</code> neighbors, and <strong>Low</strong> thinking on Gemini 4 Hydrogen / 3.8
            Flash). Narrative prefixes like <em>“Clinical profile -”</em> are automatically stripped
            so findings on that line still retrieve matching cases.
          </div>

          {/* 1. maxCandidates */}
          <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                1. Stage-1 Shortlist Size (<code>maxCandidates</code>)
              </span>
              <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                {tuning.maxCandidates} passages
              </span>
            </div>
            <input
              type="range"
              min={35}
              max={180}
              step={5}
              value={tuning.maxCandidates}
              onChange={(e) => updateCustomField('maxCandidates', Number(e.target.value))}
              className="w-full accent-[#1A73E8]"
            />
            <div className="flex justify-between text-[10px] text-slate-400">
              <span>35 (Fast · Fewer API batches)</span>
              <span>180 (Wide · Max recall across 50 PDFs)</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-snug pt-0.5">
              <strong>Effect:</strong> Controls how many keyword-matched passages enter Stage-2{' '}
              <code>gemini-embedding-2</code> semantic ranking. Raise above 100 for 10+ finding queries so rare late findings aren’t squeezed out; lower to 40–50 for fast 1-topic lookups.
            </p>
          </div>

          {/* 2. maxSubQueries */}
          <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                2. Max Decomposed Findings (<code>maxSubQueries</code>)
              </span>
              <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                Up to {tuning.maxSubQueries} lines
              </span>
            </div>
            <input
              type="range"
              min={4}
              max={24}
              step={2}
              value={tuning.maxSubQueries}
              onChange={(e) => updateCustomField('maxSubQueries', Number(e.target.value))}
              className="w-full accent-[#1A73E8]"
            />
            <div className="flex justify-between text-[10px] text-slate-400">
              <span>4 (Short queries)</span>
              <span>24 (Dense full-body / complex scans)</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-snug pt-0.5">
              <strong>Effect:</strong> Caps how many separate finding lines are searched round-robin. Keep at 16–24 for multi-section MRI/CT reports so findings near the bottom (labrum, marrow, nodes) still receive dedicated sample templates.
            </p>
          </div>

          {/* 3. perFindingLexicalCap */}
          <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                3. Candidate Depth per Finding
              </span>
              <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                Top {tuning.perFindingLexicalCap} / finding
              </span>
            </div>
            <input
              type="range"
              min={5}
              max={20}
              step={1}
              value={tuning.perFindingLexicalCap}
              onChange={(e) => updateCustomField('perFindingLexicalCap', Number(e.target.value))}
              className="w-full accent-[#1A73E8]"
            />
            <div className="flex justify-between text-[10px] text-slate-400">
              <span>5 (Breadth across many findings)</span>
              <span>20 (Deeper wording variants per line)</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-snug pt-0.5">
              <strong>Effect:</strong> Max BM25 hits each individual finding contributes before round-robin interleaving. Higher values catch alternative synonyms; lower values ensure all findings get slots faster.
            </p>
          </div>

          {/* 4. charBudget */}
          <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                4. Retrieved Reference Context Budget
              </span>
              <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                {tuning.charBudget.toLocaleString()} chars
              </span>
            </div>
            <input
              type="range"
              min={12_000}
              max={60_000}
              step={2_000}
              value={tuning.charBudget}
              onChange={(e) => updateCustomField('charBudget', Number(e.target.value))}
              className="w-full accent-[#1A73E8]"
            />
            <div className="flex justify-between text-[10px] text-slate-400">
              <span>12k (Lean &amp; rapid)</span>
              <span>60k (Full sample templates &amp; teaching detail)</span>
            </div>
            <p className="text-[11px] text-slate-600 leading-snug pt-0.5">
              <strong>Effect:</strong> Maximum characters of matched sample text sent to Gemini. Raise to 42k–55k for complex multi-pathology drafts + Teaching Points so every finding has complete reference examples; lower to 14k–20k for single-finding speed.
            </p>
          </div>

          {/* 5. neighborWindow */}
          <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                5. Neighbor Context Window
              </span>
              <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                ±{tuning.neighborWindow} passages
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {([0, 1, 2] as const).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => updateCustomField('neighborWindow', w)}
                  className={`py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                    tuning.neighborWindow === w
                      ? 'border-[#1A73E8] bg-[#E8F0FE] text-[#1A73E8]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {w === 0 ? '±0 (Exact hit only)' : w === 1 ? '±1 (Prev + Next)' : '±2 (Full case)'}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-600 leading-snug">
              <strong>Effect:</strong> Pulls surrounding paragraphs before/after the match. Use <strong>±1</strong> for complex drafts (captures report Impression &amp; Technique), <strong>±2</strong> for simple queries where you want full case context, or <strong>±0</strong> for strict fact lookup.
            </p>
          </div>

          {/* 6. rrfBalance */}
          <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                6. Meaning vs. Exact Term Balance (RRF)
              </span>
              <span className="font-semibold text-[#1A73E8]">
                {RRF_LABELS[tuning.rrfBalance].label}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(['semantic-heavy', 'balanced', 'keyword-heavy'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updateCustomField('rrfBalance', mode)}
                  className={`py-1.5 px-2 rounded-md border text-[11px] font-medium transition-colors ${
                    tuning.rrfBalance === mode
                      ? 'border-[#1A73E8] bg-[#E8F0FE] text-[#1A73E8]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {RRF_LABELS[mode].label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-600 leading-snug">
              <strong>Effect:</strong> {RRF_LABELS[tuning.rrfBalance].hint}. Choose{' '}
              <strong>Keyword-Heavy</strong> when exact terms/grades/mm appear (<code>7.4 mm</code>, <code>PD fs</code>, <code>LHBT</code>); choose <strong>Semantic-Heavy</strong> for casual/synonym descriptions.
            </p>
          </div>

          {/* 7. fileSearchTopK & Long-Context Bypass */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-800">7. File Search topK</span>
                <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                  {tuning.fileSearchTopK} chunks
                </span>
              </div>
              <input
                type="range"
                min={8}
                max={36}
                step={2}
                value={tuning.fileSearchTopK}
                onChange={(e) => updateCustomField('fileSearchTopK', Number(e.target.value))}
                className="w-full accent-[#1A73E8]"
              />
              <p className="text-[10.5px] text-slate-600 leading-snug">
                Used only in <strong>Gemini File Search API</strong> mode. Set 24–32 for multi-finding cases.
              </p>
            </div>

            <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-slate-800">8. Lossless Full-Source Cutoff</span>
                <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                  {(tuning.longContextBypassChars / 1000).toFixed(0)}k chars
                </span>
              </div>
              <input
                type="range"
                min={30_000}
                max={150_000}
                step={10_000}
                value={tuning.longContextBypassChars}
                onChange={(e) =>
                  updateCustomField('longContextBypassChars', Number(e.target.value))
                }
                className="w-full accent-[#1A73E8]"
              />
              <p className="text-[10.5px] text-slate-600 leading-snug">
                Below this total character count, RAG is bypassed and 100% of selected text is sent verbatim.
              </p>
            </div>
          </div>

          {/* 9. Passage Chunk Size (for new uploads) */}
          <div className="rounded-lg bg-white border border-slate-200 p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-slate-800">
                9. Upload Chunk Size (New Sources Only)
              </span>
              <span className="font-mono font-semibold text-[#1A73E8] tabular-nums">
                {tuning.passageChunkSize} chars/chunk
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {([600, 900, 1200, 1500] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => updateCustomField('passageChunkSize', sz)}
                  className={`py-1 px-2 rounded-md border text-[11px] font-medium tabular-nums transition-colors ${
                    tuning.passageChunkSize === sz
                      ? 'border-[#1A73E8] bg-[#E8F0FE] text-[#1A73E8]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-slate-600 leading-snug">
              <strong>Effect:</strong> Controls paragraph split length when uploading new PDFs/files. <strong>900</strong> highlights tight citations cleanly; <strong>1200–1500</strong> keeps whole report templates together and reduces API embedding calls for 50+ PDF notebooks.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
