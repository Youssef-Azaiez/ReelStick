import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Hash,
  Heart,
  Image as ImageIcon,
  Languages,
  Loader2,
  MessageCircle,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { CANVAS_H, CANVAS_W } from '../engine/environments';
import { buildTimeline, renderFrame, subscribeBackdropLoads } from '../engine/renderer';
import {
  BackdropMode,
  CinemaGrade,
  SubtitlePosition,
  SubtitleStyle,
  TransitionStyle,
  VideoLanguage,
  VideoProject,
  VideoSegment,
} from '../types/video';

interface VideoPreviewProps {
  project: VideoProject;
  parts: VideoSegment[];
  activePartIndex: number | null;
  fullDurationSec: number;
  currentTime: number;
  isPlaying: boolean;
  showSubtitles: boolean;
  showTikTokOverlay: boolean;
  voiceVol: number;
  musicVol: number;
  sfxVol: number;
  isExporting: boolean;
  exportLabel: string;
  exportProgress: number;
  isTranslating: boolean;
  isGeneratingArt: boolean;
  isGeneratingTts: boolean;
  isGeneratingTrends: boolean;
  onSwitchLanguage: (lang: VideoLanguage) => void;
  onChangeBackdropMode: (mode: BackdropMode) => void;
  onChangeSubtitleStyle: (style: SubtitleStyle) => void;
  onChangeSubtitlePosition: (pos: SubtitlePosition) => void;
  onChangeTransitionStyle: (style: TransitionStyle) => void;
  onChangeCinemaGrade: (grade: CinemaGrade) => void;
  onToggleAutoDucking: () => void;
  onGenerateAllBackdrops: () => void;
  onGenerateVoiceForCurrentLang: () => void;
  onSelectPart: (partIndex: number | null) => void;
  onAutoSliceMinute: () => void;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (timeSec: number) => void;
  onToggleSubtitles: () => void;
  onToggleTikTokOverlay: () => void;
  onChangeVolumes: (voice: number, music: number, sfx: number) => void;
  onCancelExport: () => void;
  onUpdateCaption: (caption: string) => void;
  onRegenerateTrends: () => void;
}

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function formatShortMin(sec: number): string {
  const total = Math.round(Math.max(0, sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const VideoPreview: React.FC<VideoPreviewProps> = ({
  project,
  parts,
  activePartIndex,
  fullDurationSec,
  currentTime,
  isPlaying,
  showSubtitles,
  showTikTokOverlay,
  voiceVol,
  musicVol,
  sfxVol,
  isExporting,
  exportLabel,
  exportProgress,
  isTranslating,
  isGeneratingArt,
  isGeneratingTts,
  isGeneratingTrends,
  onSwitchLanguage,
  onChangeBackdropMode,
  onChangeSubtitleStyle,
  onChangeSubtitlePosition,
  onChangeTransitionStyle,
  onChangeCinemaGrade,
  onToggleAutoDucking,
  onGenerateAllBackdrops,
  onGenerateVoiceForCurrentLang,
  onSelectPart,
  onAutoSliceMinute,
  onTogglePlay,
  onRestart,
  onSeek,
  onToggleSubtitles,
  onToggleTikTokOverlay,
  onChangeVolumes,
  onCancelExport,
  onUpdateCaption,
  onRegenerateTrends,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [assetTick, setAssetTick] = useState(0);
  const [copiedFull, setCopiedFull] = useState(false);
  const [copiedTags, setCopiedTags] = useState(false);
  const [showStyleDrawer, setShowStyleDrawer] = useState(false);

  const { entries, totalDurationSec } = useMemo(() => buildTimeline(project), [project]);

  const activeEntry = useMemo(
    () => entries.find((e) => currentTime >= e.startSec && currentTime < e.endSec) || entries[entries.length - 1],
    [entries, currentTime],
  );

  useEffect(() => {
    return subscribeBackdropLoads(() => {
      setAssetTick((n) => n + 1);
    });
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderFrame(ctx, project, currentTime, showSubtitles);
  }, [project, currentTime, showSubtitles, assetTick]);

  // Synchronize real AI-generated video clip (<video>) when active scene has videoUrl
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !activeEntry?.scene.videoUrl) return;
    const localT = Math.max(0, currentTime - activeEntry.startSec);
    if (isPlaying) {
      if (vid.paused) {
        void vid.play().catch(() => {});
      }
      if (Math.abs(vid.currentTime - (localT % Math.max(1, vid.duration || 10))) > 0.45) {
        vid.currentTime = localT % Math.max(1, vid.duration || 10);
      }
    } else {
      if (!vid.paused) vid.pause();
      if (Number.isFinite(vid.duration) && vid.duration > 0) {
        vid.currentTime = localT % vid.duration;
      }
    }
  }, [activeEntry, currentTime, isPlaying]);

  const voiceCount = project.scenes.filter((s) => Boolean(s.audioUrl || s.audioBase64)).length;
  const svgCount = project.scenes.filter((s) => Boolean(s.customSvgUrl)).length;
  const realImgCount = project.scenes.filter((s) => Boolean(s.imageUrl)).length;
  const isStickmanMode = !project.visualStyle || project.visualStyle === 'stickman_2_5d';
  const activeMode: BackdropMode = project.backdropMode || 'ai_svg';
  const subStyle: SubtitleStyle = project.subtitleStyle || 'karaoke_gold';
  const subPos: SubtitlePosition = project.subtitlePosition || 'bottom';
  const transStyle: TransitionStyle = project.transitionStyle || 'whip_pan';
  const duckOn = project.autoDucking !== false;

  const formattedHashtags = project.hashtags.map((h) => `#${h.replace(/^#+/, '')}`).join(' ');
  const fullPostText = `${project.caption}\n\n${formattedHashtags}`.trim();

  const handleCopyPost = () => {
    void navigator.clipboard.writeText(fullPostText);
    setCopiedFull(true);
    setTimeout(() => setCopiedFull(false), 1800);
  };

  const handleCopyTagsOnly = () => {
    void navigator.clipboard.writeText(formattedHashtags);
    setCopiedTags(true);
    setTimeout(() => setCopiedTags(false), 1800);
  };

  return (
    <div className="flex flex-col items-center w-full">
      {/* Dual Language Switcher (FR / EN) + Visual Backdrop Mode Switcher */}
      <div className="w-full max-w-[360px] mb-3 flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1 p-0.5 bg-[#131722] border border-white/8 rounded-lg">
            <button
              type="button"
              disabled={isTranslating || isExporting}
              onClick={() => onSwitchLanguage('fr')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                project.language === 'fr'
                  ? 'bg-[#FF4D3D] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {isTranslating && project.language !== 'fr' ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Languages className="w-3 h-3" />
              )}
              Version FR
            </button>
            <button
              type="button"
              disabled={isTranslating || isExporting}
              onClick={() => onSwitchLanguage('en')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                project.language === 'en'
                  ? 'bg-[#FF4D3D] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {isTranslating && project.language !== 'en' ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Languages className="w-3 h-3" />
              )}
              Version EN
            </button>
          </div>

          {voiceCount < project.scenes.length && (
            <button
              type="button"
              disabled={isGeneratingTts || isExporting}
              onClick={onGenerateVoiceForCurrentLang}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FF4D3D] hover:text-[#FF7063] disabled:opacity-50 whitespace-nowrap shrink-0"
              title="Générer la voix off IA pour cette version linguistique"
            >
              {isGeneratingTts ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Mic className="w-3 h-3" />
              )}
              Voix {project.language.toUpperCase()}
            </button>
          )}
        </div>

        {/* Visual Mode Bar */}
        {isStickmanMode ? (
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#131722] border border-white/8 rounded-lg">
              {(
                [
                  { id: 'ai_svg', label: 'IA 2.5D' },
                  { id: 'openverse_toon', label: 'Photo-Toon' },
                  { id: 'procedural', label: '3D' },
                ] as { id: BackdropMode; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isExporting}
                  onClick={() => onChangeBackdropMode(opt.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    activeMode === opt.id
                      ? 'bg-[#1D2333] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {activeMode === 'ai_svg' && (
              <button
                type="button"
                disabled={isGeneratingArt || isExporting}
                onClick={onGenerateAllBackdrops}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
                title="Générer des décors vectoriels 2.5D sur mesure pour chaque scène du texte"
              >
                {isGeneratingArt ? (
                  <Loader2 className="w-3 h-3 animate-spin text-[#FF4D3D]" />
                ) : (
                  <ImageIcon className="w-3 h-3 text-[#FF4D3D]" />
                )}
                {svgCount > 0 ? `Décors ${svgCount}/${project.scenes.length}` : 'Générer décors IA'}
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 px-1">
            <span className="font-medium capitalize">
              Style : {(project.visualStyle || 'cinematic_realism').replace(/_/g, ' ')}
            </span>
            <span className="font-mono tabular-nums">
              Images IA : {realImgCount}/{project.scenes.length}
            </span>
          </div>
        )}
      </div>

      {/* 1-Minute Part Slicer Bar */}
      {(parts.length > 1 || fullDurationSec >= 75) && (
        <div className="w-full max-w-[360px] mb-3">
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-[11px] font-medium text-slate-400">
              Découpage par minute ({parts.length} {parts.length > 1 ? 'parties' : 'partie'})
            </span>
            <button
              type="button"
              onClick={onAutoSliceMinute}
              disabled={isExporting}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Scissors className="w-3 h-3" />
              Auto 1 min
            </button>
          </div>
          <div className="flex items-center gap-1 p-1 bg-[#131722] border border-white/8 rounded-lg overflow-x-auto">
            <button
              type="button"
              onClick={() => onSelectPart(null)}
              className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                activePartIndex === null
                  ? 'bg-[#FF4D3D] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Tout · {formatShortMin(fullDurationSec)}
            </button>
            {parts.map((part, idx) => (
              <button
                key={part.partNumber}
                type="button"
                onClick={() => onSelectPart(idx)}
                className={`px-2.5 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                  activePartIndex === idx
                    ? 'bg-[#FF4D3D] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Part {part.partNumber} · {formatShortMin(part.durationSec)}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Metadata line above player */}
      <div className="w-full max-w-[360px] flex items-center justify-between text-xs text-slate-400 mb-2">
        <div className="flex items-center gap-2 truncate">
          <span className="text-slate-200 font-medium truncate">
            {activeEntry ? `${String(activeEntry.index + 1).padStart(2, '0')}. ${activeEntry.scene.beatLabel}` : project.title}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums shrink-0">{project.language.toUpperCase()}</span>
        </div>
        <span className="font-mono tabular-nums text-slate-300 shrink-0">
          {formatTime(currentTime)} / {formatTime(totalDurationSec)}
        </span>
      </div>

      {/* 9:16 HD Canvas Viewport (with optional synchronized AI Video Clip layer) */}
      <div className="relative w-full max-w-[360px] aspect-[9/16] rounded-xl overflow-hidden border border-slate-200 dark:border-white/12 bg-[#090B10] shadow-xl">
        {activeEntry?.scene.videoUrl && (
          <video
            ref={videoRef}
            key={activeEntry.scene.videoUrl}
            src={activeEntry.scene.videoUrl}
            muted
            loop
            playsInline
            onClick={onTogglePlay}
            className="absolute inset-0 w-full h-full object-cover cursor-pointer"
          />
        )}
        <canvas
          ref={canvasRef}
          width={CANVAS_W}
          height={CANVAS_H}
          onClick={onTogglePlay}
          className={`relative w-full h-full object-contain cursor-pointer block ${
            activeEntry?.scene.videoUrl ? 'opacity-0' : 'opacity-100'
          }`}
        />

        {showTikTokOverlay && (
          <div className="pointer-events-none absolute inset-0 flex flex-col justify-between p-4">
            <div className="flex justify-center pt-1">
              <span className="text-[11px] font-medium text-white/75 tracking-wide drop-shadow">
                {project.language === 'fr' ? 'Suivis  |  Pour toi' : 'Following  |  For You'}
              </span>
            </div>
            <div className="flex items-end justify-between pb-2">
              <div className="max-w-[76%] text-left drop-shadow">
                <p className="text-xs font-semibold text-white">@votre_compte</p>
                <p className="text-[11px] text-white/90 line-clamp-2 mt-0.5">{project.caption}</p>
              </div>
              <div className="flex flex-col items-center gap-3.5 text-white/90 drop-shadow">
                <div className="flex flex-col items-center">
                  <Heart className="w-6 h-6" />
                  <span className="text-[10px] font-mono tabular-nums">1.7M</span>
                </div>
                <div className="flex flex-col items-center">
                  <MessageCircle className="w-6 h-6" />
                  <span className="text-[10px] font-mono tabular-nums">3.4K</span>
                </div>
                <div className="flex flex-col items-center">
                  <Share2 className="w-6 h-6" />
                  <span className="text-[10px] font-mono tabular-nums">60K</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {isExporting && (
          <div className="absolute inset-0 bg-[#0B0D12]/88 flex flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-semibold text-white">{exportLabel || 'Encodage vidéo 9:16'}</p>
            <p className="text-xs text-slate-400 mt-1">
              Capture synchronisée des animations, karaoké, transitions et audio
            </p>
            <div className="w-full max-w-[240px] h-2 bg-white/10 rounded-full overflow-hidden mt-5">
              <div
                className="h-full bg-[#FF4D3D] transition-all duration-150"
                style={{ width: `${Math.round(exportProgress * 100)}%` }}
              />
            </div>
            <p className="font-mono tabular-nums text-xs text-slate-200 mt-2">
              {Math.round(exportProgress * 100)}%
            </p>
            <button
              type="button"
              onClick={onCancelExport}
              className="mt-5 inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-200 bg-white/10 hover:bg-white/15 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <X className="w-3.5 h-3.5" />
              Annuler
            </button>
          </div>
        )}
      </div>

      {/* Timeline Scrubber */}
      <div className="w-full max-w-[360px] mt-4">
        <div className="relative h-6 flex items-center">
          <div className="absolute inset-x-0 h-1.5 bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#FF4D3D]"
              style={{ width: `${(currentTime / Math.max(0.1, totalDurationSec)) * 100}%` }}
            />
          </div>
          {entries.map((e) => (
            <div
              key={e.scene.id}
              className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-[2px] h-2.5 bg-[#0B0D12]"
              style={{ left: `${(e.startSec / totalDurationSec) * 100}%` }}
            />
          ))}
          {activePartIndex === null &&
            parts.slice(1).map((p) => (
              <div
                key={`cut_${p.partNumber}`}
                className="pointer-events-none absolute top-1/2 -translate-y-1/2 w-[3px] h-4 bg-amber-400 rounded-full"
                style={{ left: `${(p.startSec / totalDurationSec) * 100}%` }}
              />
            ))}
          <input
            type="range"
            min={0}
            max={totalDurationSec}
            step={0.05}
            value={Math.min(currentTime, totalDurationSec)}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Position dans la vidéo"
            className="relative z-10 w-full opacity-0 cursor-pointer h-6"
          />
        </div>

        {/* Transport & Preview Toggles */}
        <div className="flex items-center justify-between gap-2 mt-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onTogglePlay}
              disabled={isExporting}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {isPlaying ? 'Pause' : 'Lire'}
            </button>
            <button
              type="button"
              onClick={onRestart}
              disabled={isExporting}
              aria-label="Recommencer au début"
              className="p-2 text-slate-300 hover:text-white bg-white/6 hover:bg-white/12 rounded-lg transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleSubtitles}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                showSubtitles
                  ? 'bg-white/14 text-white'
                  : 'bg-white/5 text-slate-400 hover:text-slate-200'
              }`}
              title="Afficher ou masquer les sous-titres"
            >
              <Captions className="w-3.5 h-3.5" />
              Karaoké
            </button>
            <button
              type="button"
              onClick={onToggleTikTokOverlay}
              className={`inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                showTikTokOverlay
                  ? 'bg-white/14 text-white'
                  : 'bg-white/5 text-slate-400 hover:text-slate-200'
              }`}
              title="Aperçu des marges TikTok"
            >
              <Smartphone className="w-3.5 h-3.5" />
              Cadre
            </button>
          </div>
        </div>

        {/* Audio Mixer Strip */}
        <div className="mt-4 pt-3.5 border-t border-white/8 grid grid-cols-3 gap-3 text-[11px] text-slate-400">
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-slate-300">
                <Volume2 className="w-3 h-3" /> Voix
              </span>
              <span className="font-mono tabular-nums">{Math.round(voiceVol * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={voiceVol}
              onChange={(e) => onChangeVolumes(Number(e.target.value), musicVol, sfxVol)}
              className="accent-[#FF4D3D] h-1 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between">
              <span className="text-slate-300">Musique</span>
              <span className="font-mono tabular-nums">{Math.round(musicVol * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={0.5}
              step={0.02}
              value={musicVol}
              onChange={(e) => onChangeVolumes(voiceVol, Number(e.target.value), sfxVol)}
              className="accent-[#FF4D3D] h-1 cursor-pointer"
            />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="flex items-center justify-between">
              <span className="text-slate-300">SFX</span>
              <span className="font-mono tabular-nums">{Math.round(sfxVol * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={sfxVol}
              onChange={(e) => onChangeVolumes(voiceVol, musicVol, Number(e.target.value))}
              className="accent-[#FF4D3D] h-1 cursor-pointer"
            />
          </label>
        </div>

        {/* Collapsible Retention Style & Transitions Drawer (Karaoke + Transitions + Auto-Ducking) */}
        <div className="mt-3 pt-3 border-t border-white/8">
          <button
            type="button"
            onClick={() => setShowStyleDrawer((prev) => !prev)}
            className="w-full flex items-center justify-between text-xs text-slate-300 hover:text-white transition-colors"
          >
            <span className="inline-flex items-center gap-1.5 font-medium">
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#FF4D3D]" />
              Karaoké, étalonnage cinéma & transitions
            </span>
            {showStyleDrawer ? (
              <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            )}
          </button>

          {showStyleDrawer && (
            <div className="mt-3 p-3 bg-[#131722] border border-white/8 rounded-xl flex flex-col gap-3">
              <div>
                <span className="block text-[11px] text-slate-400 mb-1.5">Style des sous-titres</span>
                <div className="grid grid-cols-4 gap-1 p-0.5 bg-[#0B0D12] border border-white/8 rounded-lg">
                  {(
                    [
                      { id: 'karaoke_gold', label: 'Or' },
                      { id: 'karaoke_coral', label: 'Corail' },
                      { id: 'karaoke_cyan', label: 'Cyan' },
                      { id: 'classic_white', label: 'Blanc' },
                    ] as { id: SubtitleStyle; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeSubtitleStyle(opt.id)}
                      className={`py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        subStyle === opt.id
                          ? 'bg-[#1D2333] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-[11px] text-slate-400 mb-1.5">Hauteur sous-titres</span>
                <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0B0D12] border border-white/8 rounded-lg">
                  {(
                    [
                      { id: 'bottom', label: 'Bas' },
                      { id: 'lower_mid', label: 'Centre-bas' },
                      { id: 'top', label: 'Haut' },
                    ] as { id: SubtitlePosition; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeSubtitlePosition(opt.id)}
                      className={`py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        subPos === opt.id
                          ? 'bg-[#1D2333] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-[11px] text-slate-400 mb-1.5">Transition entre plans</span>
                <div className="grid grid-cols-5 gap-1 p-0.5 bg-[#0B0D12] border border-white/8 rounded-lg">
                  {(
                    [
                      { id: 'whip_pan', label: 'Whip' },
                      { id: 'zoom_punch', label: 'Zoom' },
                      { id: 'comic_wipe', label: 'BD' },
                      { id: 'flash', label: 'Flash' },
                      { id: 'cut', label: 'Cut' },
                    ] as { id: TransitionStyle; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeTransitionStyle(opt.id)}
                      className={`py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        transStyle === opt.id
                          ? 'bg-[#1D2333] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="block text-[11px] text-slate-400 mb-1.5">Étalonnage cinéma 2.5D</span>
                <div className="grid grid-cols-4 gap-1 p-0.5 bg-[#0B0D12] border border-white/8 rounded-lg">
                  {(
                    [
                      { id: 'comic_vibrant', label: 'Studio' },
                      { id: 'cinematic_warm', label: 'Doré' },
                      { id: 'noir_thriller', label: 'Polar' },
                      { id: 'clean', label: 'Neutre' },
                    ] as { id: CinemaGrade; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangeCinemaGrade(opt.id)}
                      className={`py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        (project.cinemaGrade || 'comic_vibrant') === opt.id
                          ? 'bg-[#1D2333] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 pt-1 cursor-pointer select-none">
                <span className="text-[11px] text-slate-300">
                  Auto-ducking (baisse musique pendant la voix)
                </span>
                <input
                  type="checkbox"
                  checked={duckOn}
                  onChange={onToggleAutoDucking}
                  className="accent-[#FF4D3D] cursor-pointer"
                />
              </label>
            </div>
          )}
        </div>

        {/* Quiet audio sync summary line */}
        <p className="mt-3 text-[11px] text-slate-400 text-center">
          Voix off {project.language.toUpperCase()} :{' '}
          <span className="font-mono tabular-nums text-slate-200">
            {voiceCount}/{project.scenes.length}
          </span>{' '}
          plans synchronisés · {duckOn ? 'Auto-ducking actif' : 'Mixage manuel'}
        </p>

        {/* Dedicated TikTok Publication Pack DIRECTLY BELOW THE VIDEO */}
        <div className="mt-4 bg-[#131722] border border-white/8 rounded-xl p-4">
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/8">
            <div className="flex items-center gap-1.5 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-[#FF4D3D] shrink-0" />
              <h3 className="text-xs font-semibold text-white truncate">
                Texte & Hashtags Trends ({project.language.toUpperCase()})
              </h3>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={isGeneratingTrends}
                onClick={onRegenerateTrends}
                title="Générer de nouveaux textes et hashtags tendances"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-300 hover:text-white bg-white/6 hover:bg-white/12 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
              >
                {isGeneratingTrends ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                Trends
              </button>
              <button
                type="button"
                onClick={handleCopyPost}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] rounded-md transition-colors whitespace-nowrap"
              >
                {copiedFull ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copiedFull ? 'Copié' : 'Copier tout'}
              </button>
            </div>
          </div>

          <label className="block mt-3">
            <span className="block text-[11px] text-slate-400 mb-1">
              Légende TikTok optimisée ({project.language === 'fr' ? 'Français' : 'English'})
            </span>
            <textarea
              rows={2}
              value={project.caption}
              onChange={(e) => onUpdateCaption(e.target.value)}
              className="w-full px-2.5 py-2 text-xs leading-relaxed text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D] resize-none"
            />
          </label>

          <div className="mt-3">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Hash className="w-3 h-3" />
                Suggestions thématiques IA ({project.hashtags.length})
              </span>
              <button
                type="button"
                onClick={handleCopyTagsOnly}
                className="text-[11px] font-medium text-slate-300 hover:text-white transition-colors whitespace-nowrap"
              >
                {copiedTags ? 'Hashtags copiés' : 'Copier #tags'}
              </button>
            </div>
            <p className="text-xs leading-relaxed text-sky-300/95 font-medium break-words select-all">
              {formattedHashtags || '#storytime #histoire #cinema #recit'}
            </p>
            <p className="mt-2 text-[10px] leading-snug text-slate-500">
              {project.publicationPack?.[project.language]?.trendNotice ||
                'Suggestions thématiques IA (vérifiez les tendances TikTok en direct avant publication).'}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
