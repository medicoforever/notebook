import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUp,
  Download,
  Headphones,
  ListOrdered,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type {
  ArchiveModeConfig,
  SavedNote,
  Source,
  StudioArtifact,
  StudioAudioTurn,
} from '../types/notebook';
import {
  askAudioOverviewHostClient,
  synthesizeAudioOverviewSpeechClient,
} from '../services/geminiClient';

const AUDIO_PLAYBACK_SPEEDS = [0.5, 0.8, 1.0, 1.2, 1.5, 1.8, 2.0] as const;

interface AudioOverviewPlayerProps {
  artifact: StudioArtifact;
  sources: Source[];
  notes?: SavedNote[];
  archiveMode?: ArchiveModeConfig;
  apiKeyCount: number;
  proxyConfigured: boolean;
  onOpenApiKeyModal: () => void;
  onUpdateArtifact?: (
    artifactId: string,
    updater: (prev: StudioArtifact) => StudioArtifact
  ) => void;
}

interface HostQaEntry {
  id: string;
  question: string;
  turns: StudioAudioTurn[];
  audioDataUrl?: string;
  durationSec?: number;
  modelUsed: string;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function downloadWavDataUrl(dataUrl: string, title: string): void {
  const slug =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'audio-overview';
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = `${slug}.wav`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function AudioOverviewPlayer({
  artifact,
  sources,
  notes,
  archiveMode,
  apiKeyCount,
  proxyConfigured,
  onOpenApiKeyModal,
  onUpdateArtifact,
}: AudioOverviewPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const qaAudioRef = useRef<HTMLAudioElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(artifact.audioDurationSec ?? 0);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1.0);
  const [activeSubTab, setActiveSubTab] = useState<'chapters' | 'transcript'>(
    (artifact.audioChapters?.length ?? 0) > 0 ? 'chapters' : 'transcript'
  );

  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [ttsLocalError, setTtsLocalError] = useState<string | null>(null);

  const [joinOpen, setJoinOpen] = useState(false);
  const [joinQuestion, setJoinQuestion] = useState('');
  const [isAskingHosts, setIsAskingHosts] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [qaHistory, setQaHistory] = useState<HostQaEntry[]>([]);
  const [playingQaId, setPlayingQaId] = useState<string | null>(null);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(artifact.audioDurationSec ?? 0);
    setTtsLocalError(null);
    setQaHistory([]);
    setPlayingQaId(null);
  }, [artifact.id, artifact.audioDurationSec]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed, artifact.audioDataUrl]);

  const chapters = artifact.audioChapters ?? [];
  const scriptTurns = artifact.audioScript ?? [];
  const effectiveDuration = duration > 0 ? duration : artifact.audioDurationSec ?? 0;

  // Estimate per-turn start times proportionally by word count for clickable transcript sync
  const turnTimings = useMemo(() => {
    if (scriptTurns.length === 0) return [];
    const wordCounts = scriptTurns.map((t) =>
      Math.max(1, t.text.split(/\s+/).filter(Boolean).length)
    );
    const totalWords = wordCounts.reduce((a, b) => a + b, 0) || 1;
    const totalDur = effectiveDuration > 0 ? effectiveDuration : totalWords / 2.5;
    let accWords = 0;
    return scriptTurns.map((turn, idx) => {
      const startSec = (accWords / totalWords) * totalDur;
      accWords += wordCounts[idx];
      const endSec = (accWords / totalWords) * totalDur;
      return { turn, idx, startSec, endSec };
    });
  }, [scriptTurns, effectiveDuration]);

  const activeChapterIdx = useMemo(() => {
    if (chapters.length === 0) return -1;
    for (let i = chapters.length - 1; i >= 0; i--) {
      if (currentTime >= (chapters[i].startSec ?? 0) - 0.5) {
        return i;
      }
    }
    return 0;
  }, [chapters, currentTime]);

  const activeTurnIdx = useMemo(() => {
    if (!isPlaying && currentTime === 0) return -1;
    const found = turnTimings.find(
      (t) => currentTime >= t.startSec && currentTime < t.endSec
    );
    return found ? found.idx : -1;
  }, [turnTimings, currentTime, isPlaying]);

  const seekTo = (sec: number, autoPlay = false) => {
    const el = audioRef.current;
    if (!el) return;
    const bounded = Math.max(
      0,
      Math.min(sec, effectiveDuration > 0 ? effectiveDuration : el.duration || sec)
    );
    el.currentTime = bounded;
    setCurrentTime(bounded);
    if (autoPlay && el.paused) {
      void el.play().catch(() => {});
    }
  };

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !artifact.audioDataUrl) return;
    if (el.paused) {
      if (qaAudioRef.current && !qaAudioRef.current.paused) {
        qaAudioRef.current.pause();
        setPlayingQaId(null);
      }
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
  };

  const handleSkipPrevChapter = () => {
    if (chapters.length === 0) {
      seekTo(Math.max(0, currentTime - 10));
      return;
    }
    const currIdx = Math.max(0, activeChapterIdx);
    const currStart = chapters[currIdx]?.startSec ?? 0;
    // Exact NotebookLM spec: >3s restarts current chapter, else goes to previous chapter
    if (currentTime - currStart > 3 || currIdx === 0) {
      seekTo(currStart, isPlaying);
    } else {
      seekTo(chapters[currIdx - 1]?.startSec ?? 0, isPlaying);
    }
  };

  const handleSkipNextChapter = () => {
    if (chapters.length === 0) {
      seekTo(currentTime + 10);
      return;
    }
    const currIdx = Math.max(0, activeChapterIdx);
    const nextIdx = Math.min(chapters.length - 1, currIdx + 1);
    seekTo(chapters[nextIdx]?.startSec ?? 0, isPlaying);
  };

  const handleSynthesizeTts = async () => {
    if (apiKeyCount === 0 && !proxyConfigured) {
      onOpenApiKeyModal();
      return;
    }
    if (scriptTurns.length === 0 || isSynthesizing) return;

    setIsSynthesizing(true);
    setTtsLocalError(null);
    try {
      const res = await synthesizeAudioOverviewSpeechClient({ turns: scriptTurns });
      onUpdateArtifact?.(artifact.id, (prev) => ({
        ...prev,
        audioDataUrl: res.audioDataUrl,
        audioDurationSec: res.durationSec,
        error: undefined,
      }));
    } catch (err) {
      setTtsLocalError(
        err instanceof Error ? err.message : 'Failed to synthesize WAV audio.'
      );
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleAskHosts = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = joinQuestion.trim();
    if (!clean || isAskingHosts) return;
    if (apiKeyCount === 0 && !proxyConfigured) {
      onOpenApiKeyModal();
      return;
    }

    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }

    setIsAskingHosts(true);
    setJoinError(null);
    try {
      const result = await askAudioOverviewHostClient({
        question: clean,
        artifact,
        sources,
        notes,
        archiveMode,
        synthesizeSpeech: true,
      });
      const entry: HostQaEntry = {
        id: `qa-${Date.now()}`,
        question: clean,
        turns: result.replyTurns,
        audioDataUrl: result.audioDataUrl,
        durationSec: result.audioDurationSec,
        modelUsed: result.modelUsed,
      };
      setQaHistory((prev) => [entry, ...prev]);
      setJoinQuestion('');
      if (result.audioDataUrl && qaAudioRef.current) {
        qaAudioRef.current.src = result.audioDataUrl;
        setPlayingQaId(entry.id);
        void qaAudioRef.current.play().catch(() => setPlayingQaId(null));
      }
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : 'Could not reach Audio Overview hosts.'
      );
    } finally {
      setIsAskingHosts(false);
    }
  };

  const togglePlayQa = (entry: HostQaEntry) => {
    const qaEl = qaAudioRef.current;
    if (!qaEl || !entry.audioDataUrl) return;
    if (playingQaId === entry.id && !qaEl.paused) {
      qaEl.pause();
      setPlayingQaId(null);
      return;
    }
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
    }
    if (qaEl.src !== entry.audioDataUrl) {
      qaEl.src = entry.audioDataUrl;
    }
    setPlayingQaId(entry.id);
    void qaEl.play().catch(() => setPlayingQaId(null));
  };

  const displayError = ttsLocalError || (!artifact.audioDataUrl ? artifact.error : undefined);

  return (
    <div className="space-y-3.5">
      <audio
        ref={audioRef}
        src={artifact.audioDataUrl}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          const dur = e.currentTarget.duration;
          if (Number.isFinite(dur) && dur > 0) setDuration(dur);
        }}
        className="hidden"
      />
      <audio
        ref={qaAudioRef}
        onEnded={() => setPlayingQaId(null)}
        onPause={() => setPlayingQaId(null)}
        className="hidden"
      />

      {/* Main Audio Player Card */}
      <div className="rounded-2xl border border-slate-200 bg-gradient-to-br from-[#F4F8FE] via-white to-[#F8FAFC] p-4 space-y-3.5 shadow-xs">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1A73E8] text-white flex items-center justify-center shrink-0">
              <Headphones className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0B57D0] uppercase tracking-wide">
                {artifact.audioFormat || 'Deep Dive'} Audio Overview
              </p>
              <p className="text-[11px] text-slate-500 tabular-nums">
                {scriptTurns.length} dialogue turns
                {effectiveDuration > 0 ? ` · ${formatSec(effectiveDuration)}` : ''}
              </p>
            </div>
          </div>

          {artifact.audioDataUrl && (
            <button
              type="button"
              onClick={() => downloadWavDataUrl(artifact.audioDataUrl!, artifact.title)}
              title="Download WAV audio"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-colors shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>WAV</span>
            </button>
          )}
        </div>

        {displayError && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-xs text-amber-900 flex items-start gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-amber-600 mt-0.5 shrink-0" />
            <span className="leading-snug">{displayError}</span>
          </div>
        )}

        {artifact.audioDataUrl ? (
          <>
            {/* Scrubber & Segmented Chapter Markers */}
            <div className="space-y-1.5">
              <input
                type="range"
                aria-label="Audio progress"
                min={0}
                max={effectiveDuration > 0 ? effectiveDuration : 100}
                step={0.1}
                value={Math.min(currentTime, effectiveDuration > 0 ? effectiveDuration : 100)}
                onChange={(e) => seekTo(Number(e.target.value))}
                className="w-full accent-[#1A73E8] cursor-pointer"
              />

              {chapters.length > 0 && effectiveDuration > 0 && (
                <div
                  className="flex gap-1 h-1.5 w-full"
                  aria-label="Chapter timeline segments"
                >
                  {chapters.map((ch, idx) => {
                    const start = ch.startSec ?? 0;
                    const end = ch.endSec ?? effectiveDuration;
                    const widthPct = Math.max(8, ((end - start) / effectiveDuration) * 100);
                    const isActive = idx === activeChapterIdx;
                    return (
                      <button
                        key={`${ch.title}-${idx}`}
                        type="button"
                        onClick={() => seekTo(start, true)}
                        title={`${ch.title} (${formatSec(start)})`}
                        style={{ width: `${widthPct}%` }}
                        className={`h-full rounded-full transition-colors ${
                          isActive ? 'bg-[#1A73E8]' : 'bg-slate-200 hover:bg-slate-300'
                        }`}
                      />
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                <span>{formatSec(currentTime)}</span>
                <span>{formatSec(effectiveDuration)}</span>
              </div>
            </div>

            {/* Transport Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {chapters.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSkipPrevChapter}
                    title="Previous chapter (or restart current)"
                    aria-label="Previous chapter"
                    className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => seekTo(Math.max(0, currentTime - 10))}
                  title="Rewind 10 seconds"
                  aria-label="Rewind 10 seconds"
                  className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors tabular-nums"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>10</span>
                </button>

                <button
                  type="button"
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause audio overview' : 'Play audio overview'}
                  className="w-10 h-10 rounded-full bg-[#1A73E8] hover:bg-[#1557B0] text-white flex items-center justify-center shadow-sm transition-colors"
                >
                  {isPlaying ? (
                    <Pause className="w-4.5 h-4.5 fill-current" />
                  ) : (
                    <Play className="w-4.5 h-4.5 fill-current ml-0.5" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => seekTo(currentTime + 10)}
                  title="Forward 10 seconds"
                  aria-label="Forward 10 seconds"
                  className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors tabular-nums"
                >
                  <span>10</span>
                  <RotateCw className="w-3.5 h-3.5" />
                </button>

                {chapters.length > 0 && (
                  <button
                    type="button"
                    onClick={handleSkipNextChapter}
                    title="Next chapter"
                    aria-label="Next chapter"
                    className="p-2 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 transition-colors"
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>
                )}
              </div>

              {/* Speed Picker [0.5, 0.8, 1.0, 1.2, 1.5, 1.8, 2.0] */}
              <div className="flex items-center gap-1.5">
                <label htmlFor={`speed-${artifact.id}`} className="sr-only">
                  Playback speed
                </label>
                <select
                  id={`speed-${artifact.id}`}
                  value={playbackSpeed}
                  onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                  aria-label="Playback speed"
                  className="h-8 px-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 tabular-nums focus:outline-none focus:border-[#1A73E8]"
                >
                  {AUDIO_PLAYBACK_SPEEDS.map((spd) => (
                    <option key={spd} value={spd}>
                      {spd.toFixed(1)}x
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </>
        ) : (
          <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <p className="text-xs text-slate-600">
              Dialogue script is ready. Synthesize multi-speaker Gemini WAV audio to listen.
            </p>
            <button
              type="button"
              disabled={isSynthesizing || scriptTurns.length === 0}
              onClick={() => void handleSynthesizeTts()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#1A73E8] hover:bg-[#1557B0] disabled:opacity-50 text-white transition-colors shrink-0"
            >
              {isSynthesizing ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Synthesizing WAV...</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>Generate TTS Audio</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Interactive Mode: Join / Ask Hosts */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <button
          type="button"
          onClick={() => setJoinOpen((prev) => !prev)}
          aria-expanded={joinOpen}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left bg-[#F8FAFC] hover:bg-[#F0F4FB] transition-colors"
        >
          <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800">
            <Sparkles className="w-3.5 h-3.5 text-[#1A73E8]" />
            <span>Join / Ask Hosts (Interactive Mode)</span>
          </span>
          <span className="text-[11px] font-medium text-[#1A73E8]">
            {joinOpen ? 'Hide' : 'Ask'}
          </span>
        </button>

        {joinOpen && (
          <div className="p-3.5 border-t border-slate-100 space-y-3">
            <p className="text-[11.5px] text-slate-500 leading-relaxed">
              Interrupt the Audio Overview to ask Host A &amp; Host B a follow-up question grounded in your notebook sources.
            </p>

            <form onSubmit={handleAskHosts} className="flex items-center gap-2">
              <input
                type="text"
                value={joinQuestion}
                onChange={(e) => setJoinQuestion(e.target.value)}
                disabled={isAskingHosts}
                placeholder="Ask the hosts a question about this episode..."
                aria-label="Ask Audio Overview hosts"
                className="flex-1 min-w-0 h-9 px-3 text-xs bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-[#1A73E8]"
              />
              <button
                type="submit"
                disabled={!joinQuestion.trim() || isAskingHosts}
                aria-label="Send question to hosts"
                className="h-9 px-3 rounded-xl bg-[#1A73E8] hover:bg-[#1557B0] disabled:bg-slate-200 disabled:text-slate-400 text-white inline-flex items-center gap-1.5 text-xs font-semibold transition-colors shrink-0"
              >
                {isAskingHosts ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowUp className="w-3.5 h-3.5" />
                )}
                <span>Ask</span>
              </button>
            </form>

            {joinError && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5">
                {joinError}
              </p>
            )}

            {qaHistory.length > 0 && (
              <div className="space-y-2.5 pt-1">
                {qaHistory.map((entry) => {
                  const qaPlaying = playingQaId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-slate-200/90 bg-[#F8FAFC] p-3 space-y-2"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900">
                          You: {entry.question}
                        </p>
                        <div className="flex items-center gap-1 shrink-0">
                          {entry.audioDataUrl && (
                            <>
                              <button
                                type="button"
                                onClick={() => togglePlayQa(entry)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-semibold bg-[#E8F0FE] text-[#1A73E8] hover:bg-[#D2E3FC] transition-colors"
                              >
                                {qaPlaying ? (
                                  <>
                                    <Pause className="w-3 h-3 fill-current" />
                                    <span>Pause</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3 h-3 fill-current" />
                                    <span>Play</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  downloadWavDataUrl(
                                    entry.audioDataUrl!,
                                    `${artifact.title}-qa`
                                  )
                                }
                                title="Download host reply WAV"
                                className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/60"
                              >
                                <Download className="w-3 h-3" />
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        {entry.turns.map((turn, idx) => (
                          <p key={idx} className="text-xs text-slate-700 leading-relaxed">
                            <span
                              className={`font-semibold mr-1.5 ${
                                turn.speaker === 'Host B'
                                  ? 'text-violet-700'
                                  : 'text-[#1A73E8]'
                              }`}
                            >
                              {turn.speaker}:
                            </span>
                            {turn.text}
                          </p>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Chapters | Transcript Switcher */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div
          role="tablist"
          aria-label="Audio overview details"
          className="grid grid-cols-2 p-1 bg-slate-100 border-b border-slate-200/80"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'chapters'}
            onClick={() => setActiveSubTab('chapters')}
            className={`py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors ${
              activeSubTab === 'chapters'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ListOrdered className="w-3.5 h-3.5" />
            <span>Chapters ({chapters.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeSubTab === 'transcript'}
            onClick={() => setActiveSubTab('transcript')}
            className={`py-1.5 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition-colors ${
              activeSubTab === 'transcript'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Transcript ({scriptTurns.length})</span>
          </button>
        </div>

        <div className="max-h-72 overflow-y-auto notebook-scroll divide-y divide-slate-100">
          {activeSubTab === 'chapters' ? (
            chapters.length === 0 ? (
              <p className="p-4 text-xs text-slate-500 text-center">
                No chapters generated for this episode.
              </p>
            ) : (
              chapters.map((ch, idx) => {
                const start = ch.startSec ?? 0;
                const isCurrent = idx === activeChapterIdx;
                return (
                  <button
                    key={`${ch.title}-${idx}`}
                    type="button"
                    onClick={() => seekTo(start, true)}
                    className={`w-full text-left px-3.5 py-2.5 flex items-start gap-2.5 transition-colors ${
                      isCurrent ? 'bg-[#E8F0FE]/60' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="font-mono text-[11px] font-semibold text-[#1A73E8] bg-[#E8F0FE] px-1.5 py-0.5 rounded tabular-nums shrink-0 mt-0.5">
                      {formatSec(start)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-semibold text-slate-900">
                        {ch.title}
                      </span>
                      {ch.summary && (
                        <span className="block text-[11px] text-slate-500 mt-0.5 leading-snug">
                          {ch.summary}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })
            )
          ) : turnTimings.length === 0 ? (
            <p className="p-4 text-xs text-slate-500 text-center">
              No transcript available.
            </p>
          ) : (
            turnTimings.map(({ turn, idx, startSec }) => {
              const isCurrent = idx === activeTurnIdx;
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => seekTo(startSec, Boolean(artifact.audioDataUrl))}
                  className={`w-full text-left px-3.5 py-2.5 space-y-1 transition-colors ${
                    isCurrent ? 'bg-[#E8F0FE]/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-semibold ${
                        turn.speaker === 'Host B' ? 'text-violet-700' : 'text-[#1A73E8]'
                      }`}
                    >
                      {turn.speaker}
                    </span>
                    {artifact.audioDataUrl && (
                      <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                        {formatSec(startSec)}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 leading-relaxed">{turn.text}</p>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
