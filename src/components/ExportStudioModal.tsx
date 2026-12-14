import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Mic,
  X,
} from 'lucide-react';
import { CANVAS_H, CANVAS_W } from '../engine/environments';
import { downloadSrtSubtitles, exportMasterVoiceWav } from '../engine/exporter';
import {
  buildSegmentProject,
  preloadProjectBackdrops,
  renderCoverFrame,
  subscribeBackdropLoads,
} from '../engine/renderer';
import {
  CoverConfig,
  ExportQuality,
  VideoLanguage,
  VideoProject,
  VideoSegment,
} from '../types/video';

export interface BatchExportRequest {
  languages: VideoLanguage[];
  exportAllParts: boolean;
  quality: ExportQuality;
  includeSubtitles: boolean;
}

interface ExportStudioModalProps {
  isOpen: boolean;
  project: VideoProject;
  parts: VideoSegment[];
  activePartIndex: number | null;
  isExporting: boolean;
  exportLabel: string;
  exportProgress: number;
  onClose: () => void;
  onRunBatchExport: (req: BatchExportRequest) => void;
  onCancelExport: () => void;
}

type ExportTab = 'video' | 'cover' | 'editor_pack';

const ACCENT_PRESETS: { hex: string; label: string }[] = [
  { hex: '#FF4D3D', label: 'Corail' },
  { hex: '#FACC15', label: 'Or' },
  { hex: '#38BDF8', label: 'Cyan' },
  { hex: '#FFFFFF', label: 'Blanc' },
];

function slugifyFilename(input: string): string {
  return (
    input
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'stickreel-cover'
  );
}

export const ExportStudioModal: React.FC<ExportStudioModalProps> = ({
  isOpen,
  project,
  parts,
  activePartIndex,
  isExporting,
  exportLabel,
  exportProgress,
  onClose,
  onRunBatchExport,
  onCancelExport,
}) => {
  const [activeTab, setActiveTab] = useState<ExportTab>('video');

  // Batch export configuration
  const [includeFr, setIncludeFr] = useState(true);
  const [includeEn, setIncludeEn] = useState(true);
  const [exportAllParts, setExportAllParts] = useState(parts.length > 1);
  const [quality, setQuality] = useState<ExportQuality>('fhd60');
  const [includeSubtitles, setIncludeSubtitles] = useState(true);

  // TikTok 9:16 Cover PNG configuration
  const [coverSceneId, setCoverSceneId] = useState<string>(project.scenes[0]?.id || '');
  const [coverHeadline, setCoverHeadline] = useState<string>(project.title);
  const [coverBadgeText, setCoverBadgeText] = useState<string>(
    parts.length > 1
      ? project.language === 'fr'
        ? `PARTIE ${(activePartIndex ?? 0) + 1}`
        : `PART ${(activePartIndex ?? 0) + 1}`
      : project.language === 'fr'
        ? 'HISTOIRE VRAIE'
        : 'TRUE STORY',
  );
  const [coverAccent, setCoverAccent] = useState<string>('#FF4D3D');
  const [isDownloadingCover, setIsDownloadingCover] = useState(false);
  const [backdropTick, setBackdropTick] = useState(0);

  // Canva / CapCut editor pack feedback
  const [isExportingWav, setIsExportingWav] = useState(false);
  const [packMessage, setPackMessage] = useState<string | null>(null);
  const [packError, setPackError] = useState<string | null>(null);

  // V2 Server-side real FFmpeg MP4 Export state
  const [isServerMp4Exporting, setIsServerMp4Exporting] = useState(false);
  const [serverMp4Error, setServerMp4Error] = useState<string | null>(null);
  const [serverMp4Outputs, setServerMp4Outputs] = useState<
    Array<{
      label: string;
      downloadUrl: string;
      srtDownloadUrl: string;
      probe: { codecVideo: string; codecAudio: string; width: number; height: number; fps: number; durationSec: number; sizeBytes: number };
    }>
  >([]);

  const coverCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Reset defaults cleanly each time modal opens on a new project/part
  useEffect(() => {
    if (!isOpen) return;
    setIncludeFr(project.language === 'fr' || Boolean(project.localizedMeta?.fr));
    setIncludeEn(project.language === 'en' || Boolean(project.localizedMeta?.en));
    setExportAllParts(parts.length > 1);
    setCoverSceneId(project.scenes[0]?.id || '');
    setCoverHeadline(project.title);
    setCoverBadgeText(
      parts.length > 1
        ? project.language === 'fr'
          ? `PARTIE ${(activePartIndex ?? 0) + 1}`
          : `PART ${(activePartIndex ?? 0) + 1}`
        : project.language === 'fr'
          ? 'HISTOIRE VRAIE'
          : 'TRUE STORY',
    );
    setPackMessage(null);
    setPackError(null);
  }, [isOpen, project.id, project.language, project.title, parts.length, activePartIndex]);

  // Close on Escape (unless actively exporting)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isExporting, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    return subscribeBackdropLoads(() => setBackdropTick((t) => t + 1));
  }, [isOpen]);

  const coverConfig: CoverConfig = useMemo(
    () => ({
      sceneId: coverSceneId || project.scenes[0]?.id || '',
      headline: coverHeadline,
      badgeText: coverBadgeText,
      accentColor: coverAccent,
    }),
    [coverSceneId, coverHeadline, coverBadgeText, coverAccent, project.scenes],
  );

  // Render live 9:16 Cover preview whenever Cover tab is active
  useEffect(() => {
    if (!isOpen || activeTab !== 'cover') return;
    const canvas = coverCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    renderCoverFrame(ctx, project, coverConfig);
  }, [isOpen, activeTab, project, coverConfig, backdropTick]);

  const activeSegmentProject = useMemo(() => {
    if (parts.length > 1 && activePartIndex !== null && parts[activePartIndex]) {
      return buildSegmentProject(project, parts[activePartIndex]);
    }
    return { ...project, cliffhangerText: '' };
  }, [project, parts, activePartIndex]);

  const selectedLanguages = useMemo<VideoLanguage[]>(() => {
    const list: VideoLanguage[] = [];
    if (includeFr) list.push('fr');
    if (includeEn) list.push('en');
    return list;
  }, [includeFr, includeEn]);

  const jobLabels = useMemo<string[]>(() => {
    const labels: string[] = [];
    for (const lang of selectedLanguages) {
      const langTag = lang.toUpperCase();
      if (parts.length > 1 && exportAllParts) {
        for (const seg of parts) {
          labels.push(`Partie ${seg.partNumber}/${seg.totalParts} (${langTag})`);
        }
      } else if (parts.length > 1 && activePartIndex !== null && parts[activePartIndex]) {
        const seg = parts[activePartIndex];
        labels.push(`Partie ${seg.partNumber}/${seg.totalParts} (${langTag})`);
      } else {
        labels.push(`Vidéo complète (${langTag})`);
      }
    }
    return labels;
  }, [selectedLanguages, parts, exportAllParts, activePartIndex]);

  const missingVoiceLangs = useMemo<VideoLanguage[]>(() => {
    return selectedLanguages.filter((lang) => {
      if (lang === project.language) {
        return !project.scenes.every((s) => Boolean(s.audioBase64 || s.audioUrl));
      }
      return !project.scenes.every((s) => Boolean(s.localized?.[lang]?.audioBase64 || s.localized?.[lang]?.audioUrl));
    });
  }, [selectedLanguages, project]);

  const handleDownloadCoverPng = async () => {
    setIsDownloadingCover(true);
    try {
      await preloadProjectBackdrops(project);
      const offscreen = document.createElement('canvas');
      offscreen.width = 1080;
      offscreen.height = 1920;
      const ctx = offscreen.getContext('2d');
      if (!ctx) return;
      ctx.scale(1.5, 1.5);
      renderCoverFrame(ctx, project, coverConfig);
      const dataUrl = offscreen.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `${slugifyFilename(coverHeadline || project.title)}-cover-1080x1920.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setIsDownloadingCover(false);
    }
  };

  const handleDownloadSrt = () => {
    setPackError(null);
    const filename = downloadSrtSubtitles(activeSegmentProject);
    setPackMessage(`Sous-titres synchronisés exportés : ${filename}`);
  };

  const handleDownloadMasterWav = async () => {
    setPackError(null);
    setPackMessage(null);
    setIsExportingWav(true);
    try {
      const filename = await exportMasterVoiceWav(activeSegmentProject);
      setPackMessage(`Piste voix off master exportée : ${filename}`);
    } catch (err) {
      setPackError(
        err instanceof Error ? err.message : 'Erreur lors de la création de la piste WAV.',
      );
    } finally {
      setIsExportingWav(false);
    }
  };

  const handleServerMp4Export = async () => {
    if (isServerMp4Exporting || selectedLanguages.length === 0) return;
    setIsServerMp4Exporting(true);
    setServerMp4Error(null);
    setServerMp4Outputs([]);

    const resolution = quality === 'hd30' ? '720p' : '1080p';
    const tasks: Array<{ language: VideoLanguage; chapterNumber?: number; label: string }> = [];

    for (const lang of selectedLanguages) {
      const tag = lang.toUpperCase();
      if (parts.length > 1 && exportAllParts) {
        tasks.push({ language: lang, label: `Vidéo complète (${tag})` });
        for (const seg of parts) {
          tasks.push({
            language: lang,
            chapterNumber: seg.partNumber,
            label: `Partie ${seg.partNumber}/${seg.totalParts} (${tag})`,
          });
        }
      } else if (parts.length > 1 && activePartIndex !== null && parts[activePartIndex]) {
        const seg = parts[activePartIndex];
        tasks.push({
          language: lang,
          chapterNumber: seg.partNumber,
          label: `Partie ${seg.partNumber}/${seg.totalParts} (${tag})`,
        });
      } else {
        tasks.push({ language: lang, label: `Vidéo complète (${tag})` });
      }
    }

    try {
      const rendered: typeof serverMp4Outputs = [];
      for (const task of tasks) {
        const resp = await fetch(`/api/projects/${encodeURIComponent(project.id)}/export-mp4`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project,
            language: task.language,
            chapterNumber: task.chapterNumber,
            includeSubtitles,
            includeMusic: project.musicTrackId !== 'none',
            resolution,
          }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data.error || `Échec export MP4 FFmpeg (${task.label}).`);
        }
        rendered.push({
          label: task.label,
          downloadUrl: data.downloadUrl,
          srtDownloadUrl: data.srtDownloadUrl,
          probe: data.probe,
        });
        setServerMp4Outputs([...rendered]);
      }
    } catch (err) {
      setServerMp4Error(err instanceof Error ? err.message : 'Erreur export MP4 serveur.');
    } finally {
      setIsServerMp4Exporting(false);
    }
  };

  if (!isOpen) return null;

  const hasAnyVoiceInSegment = activeSegmentProject.scenes.some((s) => Boolean(s.audioBase64 || s.audioUrl));

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Studio d’exportation Full HD et Pack Canva / CapCut"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExporting) onClose();
      }}
    >
      <div className="w-full max-w-3xl bg-[#131722] border border-white/10 rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/8 flex items-center justify-between gap-4">
          <div>
            <h2
              className="text-base font-bold text-white"
              style={{ fontFamily: 'var(--font-display)' }}
            >
              Export Full HD, Miniature & Pack Montage
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 truncate max-w-md">{project.title}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            aria-label="Fermer la fenêtre d’exportation"
            className="p-1.5 text-slate-400 hover:text-white disabled:opacity-40 rounded-lg transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-Tab Segmented Switch */}
        <div className="px-6 pt-4 pb-0 border-b border-white/8 flex items-center gap-6 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('video')}
            className={`pb-3 text-xs font-semibold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'video'
                ? 'text-white border-[#FF4D3D]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            Export Vidéo (Lot FR / EN)
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cover')}
            className={`pb-3 text-xs font-semibold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'cover'
                ? 'text-white border-[#FF4D3D]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Miniature 1080×1920 PNG
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('editor_pack')}
            className={`pb-3 text-xs font-semibold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'editor_pack'
                ? 'text-white border-[#FF4D3D]'
                : 'text-slate-400 border-transparent hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Pack Canva / CapCut
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto">
          {activeTab === 'video' ? (
            <div className="space-y-5">
              {/* Quality Preset Selector (Full HD 1080p60 vs HD 720p30) */}
              <div>
                <p className="text-xs font-semibold text-slate-200 mb-2">
                  Qualité & définition d’encodage
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setQuality('fhd60')}
                    className={`px-4 py-3 rounded-lg border text-left transition-colors ${
                      quality === 'fhd60'
                        ? 'bg-[#1D2333] border-[#FF4D3D] text-white'
                        : 'bg-[#0B0D12] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <p className="text-xs font-semibold">Full HD 1080×1920 · 60 fps</p>
                    <p className="text-[11px] text-slate-400 mt-0.5 font-mono tabular-nums">
                      10,5 Mbps · Netteté maximale TikTok / Reels
                    </p>
                  </button>
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => setQuality('hd30')}
                    className={`px-4 py-3 rounded-lg border text-left transition-colors ${
                      quality === 'hd30'
                        ? 'bg-[#1D2333] border-[#FF4D3D] text-white'
                        : 'bg-[#0B0D12] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <p className="text-xs font-semibold">HD Rapide 720×1280 · 30 fps</p>
                    <p className="text-[11px] text-slate-400 mt-0.5 font-mono tabular-nums">
                      5,5 Mbps · Fichier léger et encodage rapide
                    </p>
                  </button>
                </div>
              </div>

              {/* Languages selection */}
              <div>
                <p className="text-xs font-semibold text-slate-200 mb-2">
                  Versions linguistiques à exporter
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => {
                      if (includeFr && !includeEn) return;
                      setIncludeFr((v) => !v);
                    }}
                    className={`px-4 py-3 rounded-lg border text-left transition-colors flex items-center justify-between ${
                      includeFr
                        ? 'bg-[#1D2333] border-[#FF4D3D] text-white'
                        : 'bg-[#0B0D12] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">Version Française (FR)</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {project.language === 'fr'
                          ? project.scenes.every((s) => Boolean(s.audioBase64 || s.audioUrl))
                            ? 'Voix off FR prête'
                            : 'Voix off FR synthétisée à l’export'
                          : project.scenes.every((s) => Boolean(s.localized?.fr?.audioBase64 || s.localized?.fr?.audioUrl))
                            ? 'Voix off FR prête'
                            : 'Traduction & voix FR auto'}
                      </p>
                    </div>
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center border ${
                        includeFr
                          ? 'bg-[#FF4D3D] border-[#FF4D3D] text-white'
                          : 'border-white/20'
                      }`}
                    >
                      {includeFr && <Check className="w-3 h-3" />}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => {
                      if (includeEn && !includeFr) return;
                      setIncludeEn((v) => !v);
                    }}
                    className={`px-4 py-3 rounded-lg border text-left transition-colors flex items-center justify-between ${
                      includeEn
                        ? 'bg-[#1D2333] border-[#FF4D3D] text-white'
                        : 'bg-[#0B0D12] border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-semibold">Version Anglaise (EN)</p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        {project.language === 'en'
                          ? project.scenes.every((s) => Boolean(s.audioBase64 || s.audioUrl))
                            ? 'Voix off EN prête'
                            : 'Voix off EN synthétisée à l’export'
                          : project.scenes.every((s) => Boolean(s.localized?.en?.audioBase64 || s.localized?.en?.audioUrl))
                            ? 'Voix off EN prête'
                            : 'Traduction & voix EN auto'}
                      </p>
                    </div>
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center border ${
                        includeEn
                          ? 'bg-[#FF4D3D] border-[#FF4D3D] text-white'
                          : 'border-white/20'
                      }`}
                    >
                      {includeEn && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                </div>
              </div>

              {/* Scope selection (only relevant for multi-part series) */}
              {parts.length > 1 && (
                <div>
                  <p className="text-xs font-semibold text-slate-200 mb-2">
                    Découpage des épisodes (~1 min)
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => setExportAllParts(true)}
                      className={`px-4 py-3 rounded-lg border text-left transition-colors ${
                        exportAllParts
                          ? 'bg-[#1D2333] border-[#FF4D3D] text-white'
                          : 'bg-[#0B0D12] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      <p className="text-xs font-semibold">
                        Toutes les parties ({parts.length} épisodes)
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Exporte chaque tranche de 1 min avec son écran cliffhanger
                      </p>
                    </button>

                    <button
                      type="button"
                      disabled={isExporting}
                      onClick={() => setExportAllParts(false)}
                      className={`px-4 py-3 rounded-lg border text-left transition-colors ${
                        !exportAllParts
                          ? 'bg-[#1D2333] border-[#FF4D3D] text-white'
                          : 'bg-[#0B0D12] border-white/10 text-slate-400 hover:text-white'
                      }`}
                    >
                      <p className="text-xs font-semibold">
                        {activePartIndex !== null && parts[activePartIndex]
                          ? `Partie ${parts[activePartIndex].partNumber} active uniquement`
                          : 'Vidéo complète en un seul fichier'}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Exporte uniquement le segment affiché dans le lecteur
                      </p>
                    </button>
                  </div>
                </div>
              )}

              {/* Burn-in Subtitles toggle */}
              <label className="flex items-center justify-between gap-3 px-4 py-2.5 bg-[#0B0D12] border border-white/8 rounded-lg cursor-pointer select-none">
                <div>
                  <span className="text-xs font-medium text-white block">
                    Incruster les sous-titres karaoké dans la vidéo
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Désactivez pour obtenir un master vierge prêt à habiller dans Canva ou CapCut
                  </span>
                </div>
                <input
                  type="checkbox"
                  disabled={isExporting}
                  checked={includeSubtitles}
                  onChange={(e) => setIncludeSubtitles(e.target.checked)}
                  className="accent-[#FF4D3D] cursor-pointer"
                />
              </label>

              {/* Export queue summary */}
              <div className="bg-[#0B0D12] border border-white/8 rounded-lg p-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">File d’export séquentielle</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {jobLabels.length} fichier{jobLabels.length > 1 ? 's' : ''} ·{' '}
                    {quality === 'fhd60' ? '1080×1920 60fps' : '720×1280 30fps'}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{jobLabels.join(' · ')}</p>
                {missingVoiceLangs.length > 0 && (
                  <p className="text-[11px] text-amber-300/90 pt-1">
                    La voix off ({missingVoiceLangs.map((l) => l.toUpperCase()).join(' & ')}) sera
                    automatiquement générée et synchronisée avant l’encodage vidéo.
                  </p>
                )}
              </div>

              {/* Active progress */}
              {isExporting && (
                <div className="bg-[#0B0D12] border border-white/10 rounded-lg p-4 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-white font-medium inline-flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF4D3D]" />
                      {exportLabel || 'Encodage vidéo en cours...'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-300">
                      {Math.round(exportProgress * 100)}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-[#FF4D3D] transition-all duration-150"
                      style={{ width: `${Math.round(exportProgress * 100)}%` }}
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={onCancelExport}
                      className="text-xs text-slate-400 hover:text-white transition-colors"
                    >
                      Annuler l’export
                    </button>
                  </div>
                </div>
              )}

              {/* Real Server FFmpeg MP4 Results (FFprobe verified) */}
              {serverMp4Error && (
                <div className="px-4 py-3 rounded-lg bg-red-950/50 border border-red-500/30 text-xs text-red-200">
                  {serverMp4Error}
                </div>
              )}

              {serverMp4Outputs.length > 0 && (
                <div className="bg-[#0B0D12] border border-emerald-500/30 rounded-xl p-4 space-y-2.5">
                  <p className="text-xs font-semibold text-emerald-300">
                    Fichiers MP4 vérifiés par FFprobe ({serverMp4Outputs.length})
                  </p>
                  <div className="divide-y divide-white/8">
                    {serverMp4Outputs.map((out) => (
                      <div key={out.downloadUrl} className="py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white">{out.label}</p>
                          <p className="text-[11px] font-mono text-slate-400">
                            {out.probe.width}×{out.probe.height} · {out.probe.codecVideo.toUpperCase()}/{out.probe.codecAudio.toUpperCase()} · {out.probe.fps} fps · {out.probe.durationSec}s · {(out.probe.sizeBytes / (1024 * 1024)).toFixed(2)} Mo
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <a
                            href={out.srtDownloadUrl}
                            className="px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 bg-white/8 hover:bg-white/14 rounded-lg transition-colors"
                          >
                            .SRT
                          </a>
                          <a
                            href={out.downloadUrl}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] rounded-lg transition-colors"
                          >
                            <Download className="w-3 h-3" />
                            .MP4
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Footer CTA */}
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-white/8">
                <button
                  type="button"
                  disabled={isExporting || isServerMp4Exporting}
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white disabled:opacity-40 transition-colors"
                >
                  Fermer
                </button>
                <button
                  type="button"
                  disabled={isExporting || isServerMp4Exporting || jobLabels.length === 0}
                  onClick={() =>
                    onRunBatchExport({
                      languages: selectedLanguages,
                      exportAllParts,
                      quality,
                      includeSubtitles,
                    })
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-200 bg-white/10 hover:bg-white/16 disabled:opacity-50 rounded-lg transition-colors"
                >
                  <Film className="w-3.5 h-3.5" />
                  Export Canvas navigateur (WebM)
                </button>
                <button
                  type="button"
                  disabled={isExporting || isServerMp4Exporting || selectedLanguages.length === 0}
                  onClick={() => void handleServerMp4Export()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] disabled:opacity-50 rounded-lg transition-colors"
                >
                  {isServerMp4Exporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  {isServerMp4Exporting
                    ? 'Rendu FFmpeg MP4 en cours...'
                    : 'Exporter MP4 Serveur (1080×1920 H.264)'}
                </button>
              </div>
            </div>
          ) : activeTab === 'cover' ? (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Left: Live 9:16 Canvas Cover Preview */}
              <div className="md:col-span-5 flex flex-col items-center">
                <div className="w-full max-w-[235px] aspect-[9/16] rounded-xl overflow-hidden border border-white/12 bg-[#0B0D12]">
                  <canvas
                    ref={coverCanvasRef}
                    width={CANVAS_W}
                    height={CANVAS_H}
                    className="w-full h-full block"
                  />
                </div>
                <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-2">
                  Export Full HD 1080 × 1920 px · Format 9:16
                </p>
              </div>

              {/* Right: Cover Customization Controls */}
              <div className="md:col-span-7 space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                    Plan source de l’illustration
                  </label>
                  <select
                    value={coverConfig.sceneId}
                    onChange={(e) => setCoverSceneId(e.target.value)}
                    className="w-full bg-[#0B0D12] border border-white/12 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-[#FF4D3D]"
                  >
                    {project.scenes.map((sc, idx) => (
                      <option key={sc.id} value={sc.id}>
                        Plan {String(idx + 1).padStart(2, '0')} — {sc.beatLabel}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                    Titre choc (affiché en haut de la miniature)
                  </label>
                  <input
                    type="text"
                    value={coverHeadline}
                    onChange={(e) => setCoverHeadline(e.target.value)}
                    maxLength={70}
                    placeholder="Ex: IL A SCIÉ SES RAILS POUR SE VENGER"
                    className="w-full bg-[#0B0D12] border border-white/12 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF4D3D]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-200 mb-1.5">
                    Bandeau épisode (optionnel)
                  </label>
                  <input
                    type="text"
                    value={coverBadgeText}
                    onChange={(e) => setCoverBadgeText(e.target.value)}
                    maxLength={28}
                    placeholder="Ex: PARTIE 1, HISTOIRE VRAIE, ou vide"
                    className="w-full bg-[#0B0D12] border border-white/12 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF4D3D]"
                  />
                </div>

                <div>
                  <p className="text-xs font-semibold text-slate-200 mb-1.5">Couleur d’accent</p>
                  <div className="grid grid-cols-4 gap-2">
                    {ACCENT_PRESETS.map((preset) => (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => setCoverAccent(preset.hex)}
                        className={`px-2.5 py-2 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${
                          coverAccent === preset.hex
                            ? 'bg-[#1D2333] border-white text-white'
                            : 'bg-[#0B0D12] border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-black/40"
                          style={{ backgroundColor: preset.hex }}
                        />
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-white/8 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                  >
                    Fermer
                  </button>
                  <button
                    type="button"
                    disabled={isDownloadingCover}
                    onClick={() => void handleDownloadCoverPng()}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] disabled:opacity-50 rounded-lg transition-colors"
                  >
                    {isDownloadingCover ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    Télécharger Miniature PNG (1080×1920)
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-slate-300 leading-relaxed">
                Exportez gratuitement vos éléments séparés et synchronisés pour poursuivre l’habillage
                dans <span className="text-white font-semibold">Canva Vidéo</span>,{' '}
                <span className="text-white font-semibold">CapCut</span>,{' '}
                <span className="text-white font-semibold">Premiere Pro</span> ou{' '}
                <span className="text-white font-semibold">DaVinci Resolve</span>.
              </p>

              {(packMessage || packError) && (
                <div
                  className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                    packError
                      ? 'bg-red-950/50 border-red-500/30 text-red-200'
                      : 'bg-[#0B0D12] border-emerald-500/30 text-emerald-300'
                  }`}
                >
                  {packError || packMessage}
                </div>
              )}

              <div className="divide-y divide-white/8 bg-[#0B0D12] border border-white/8 rounded-xl">
                {/* 1. Synchronized .SRT Subtitles */}
                <div className="p-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-white flex items-center gap-2">
                      <FileText className="w-3.5 h-3.5 text-[#FF4D3D]" />
                      Sous-titres synchronisés (.SRT · {project.language.toUpperCase()})
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Timings calés au millième sur la voix off, découpés par blocs de 4–5 mots pour
                      les templates CapCut et Canva.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleDownloadSrt}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-[#1D2333] hover:bg-[#273046] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Télécharger .SRT
                  </button>
                </div>

                {/* 2. Master PCM Voiceover .WAV */}
                <div className="p-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-white flex items-center gap-2">
                      <Mic className="w-3.5 h-3.5 text-[#FF4D3D]" />
                      Piste Voix Off Master (.WAV 24 kHz PCM)
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Assemble tous les plans vocaux sur la timeline exacte en un seul fichier audio
                      non compressé prêt à glisser dans Canva ou CapCut.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isExportingWav || !hasAnyVoiceInSegment}
                    onClick={() => void handleDownloadMasterWav()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#1D2333] hover:bg-[#273046] disabled:opacity-45 border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    {isExportingWav && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {hasAnyVoiceInSegment ? 'Télécharger .WAV' : 'Voix non générée'}
                  </button>
                </div>

                {/* 3. Clean 1080p60 Master Video (No burned-in subtitles) */}
                <div className="p-4 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-white flex items-center gap-2">
                      <Film className="w-3.5 h-3.5 text-[#FF4D3D]" />
                      Vidéo Master Full HD 1080p60 (Sans sous-titres)
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-1">
                      Exporte la vidéo animée propre en 1080×1920 60 fps sans texte incrusté pour
                      ajouter vos propres polices, autocollants et effets dans Canva ou CapCut.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => {
                      setActiveTab('video');
                      setQuality('fhd60');
                      setIncludeSubtitles(false);
                      onRunBatchExport({
                        languages: [project.language],
                        exportAllParts: false,
                        quality: 'fhd60',
                        includeSubtitles: false,
                      });
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Exporter Master 1080p
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-end pt-2 border-t border-white/8">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white transition-colors"
                >
                  Fermer
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
