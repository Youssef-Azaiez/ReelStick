import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Copy,
  Download,
  FileText,
  Film,
  Loader2,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  XCircle,
} from 'lucide-react';
import { FinalMp4ExportMeta, GenerationJob, GenerationStepKey } from '../types/jobs';
import { VideoProject } from '../types/video';
import { countWords, retentionFormatForTargetMinutes } from '../engine/retention';
import { evaluatePublicationReadiness } from '../engine/publicationReadiness';

interface GenerationProgressViewProps {
  job: GenerationJob;
  project?: VideoProject;
  projectTitle?: string;
  onCancel: () => void;
  onResume: () => void;
  onRetryStep: (stepKey: GenerationStepKey) => void;
  onOpenInStudio: () => void;
  onCreateAnother: () => void;
}

const HIGH_LEVEL_STAGES: Array<{ id: string; label: string; keys: GenerationStepKey[] }> = [
  {
    id: 'story',
    label: 'Scénario & direction artistique',
    keys: ['understanding_story', 'writing_narrative', 'creating_visual_bible', 'building_storyboard'],
  },
  {
    id: 'visuals',
    label: 'Visuels & animation',
    keys: ['generating_images', 'checking_consistency', 'animating_scenes'],
  },
  {
    id: 'audio',
    label: 'Voix off & sous-titres synchronisés',
    keys: ['creating_voice_fr', 'creating_voice_en', 'synchronizing_subtitles'],
  },
  {
    id: 'montage',
    label: 'Montage automatique & vérification MP4',
    keys: ['editing_video', 'preparing_publication_pack'],
  },
];

export const GenerationProgressView: React.FC<GenerationProgressViewProps> = ({
  job,
  project,
  projectTitle,
  onCancel,
  onResume,
  onRetryStep,
  onOpenInStudio,
  onCreateAnother,
}) => {
  const isRunning = job.status === 'running' || job.status === 'queued';
  const canResume = job.status === 'failed' || job.status === 'cancelled' || job.status === 'paused';
  const hasStoryboard = job.steps.some(
    (s) => s.key === 'building_storyboard' && s.status === 'completed',
  );

  const exportsMap = useMemo(() => {
    return job.finalExports || project?.finalExports || {};
  }, [job.finalExports, project?.finalExports]);

  const availableLangs = useMemo(() => {
    const langs: Array<'fr' | 'en'> = [];
    if (exportsMap.fr?.verifiedByFfprobe) langs.push('fr');
    if (exportsMap.en?.verifiedByFfprobe) langs.push('en');
    return langs;
  }, [exportsMap]);

  const [selectedLang, setSelectedLang] = useState<'fr' | 'en'>(availableLangs[0] || 'fr');
  const [showTechnicalSteps, setShowTechnicalSteps] = useState<boolean>(job.status !== 'completed');
  const [copiedPack, setCopiedPack] = useState(false);

  const activeLang: 'fr' | 'en' = availableLangs.includes(selectedLang)
    ? selectedLang
    : availableLangs[0] || 'fr';
  const activeExport: FinalMp4ExportMeta | undefined = exportsMap[activeLang];
  const hasVerifiedVideo = Boolean(job.status === 'completed' && activeExport?.verifiedByFfprobe);

  const activePack = project?.publicationPack?.[activeLang];

  // Verdict « prêt à publier » : mesuré sur l'export réel, publication manuelle.
  const readiness = useMemo(() => {
    if (!activeExport || !project) return null;
    // Format de rétention déduit de la durée cible, TikTok par défaut.
    const format = retentionFormatForTargetMinutes(project.targetMinutes);
    // Accroche de la première scène dans la langue affichée.
    const hookText =
      activeLang === 'fr' ? project.scenes[0]?.hookTextFr : project.scenes[0]?.hookTextEn;
    return evaluatePublicationReadiness({
      formatId: format?.id || 'tiktok',
      durationSec: activeExport.durationSec,
      width: activeExport.width,
      height: activeExport.height,
      fps: activeExport.fps,
      verifiedByFfprobe: activeExport.verifiedByFfprobe,
      includeSubtitles: activeExport.includeSubtitles,
      hasPublicationPack: Boolean(activePack?.title?.trim() && activePack?.description?.trim() && activePack?.thematicHashtags?.length),
      hookWordCount: hookText ? countWords(hookText) : 0,
      hasLoop: project.scenes[project.scenes.length - 1]?.retentionRole === 'loop',
    });
  }, [activeExport, activeLang, activePack, project]);

  const handleCopyTikTokPack = () => {
    if (!activePack) return;
    const text = `${activePack.title}\n\n${activePack.description}\n\n${activePack.thematicHashtags
      .map((t) => `#${t.replace(/^#/, '')}`)
      .join(' ')}`;
    navigator.clipboard?.writeText(text).then(() => {
      setCopiedPack(true);
      setTimeout(() => setCopiedPack(false), 2000);
    });
  };

  const currentStepObj = job.steps.find((s) => s.key === job.currentStep);

  return (
    <div className="max-w-3xl mx-auto py-4 sm:py-6 space-y-6">
      {/* HERO FINAL VERIFIED MP4 DELIVERABLE CARD */}
      {hasVerifiedVideo && activeExport && (
        <div className="bg-white dark:bg-[#131722] border border-emerald-200 dark:border-emerald-500/30 rounded-2xl shadow-sm p-6 sm:p-8">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-white/8">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                Vidéo MP4 complète prête & vérifiée par FFprobe
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 dark:text-white mt-1 truncate">
                {projectTitle && projectTitle !== 'Création en cours...'
                  ? projectTitle
                  : 'Votre vidéo ReelStick'}
              </h1>
            </div>

            {availableLangs.length > 1 && (
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl shrink-0">
                {availableLangs.map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => setSelectedLang(lang)}
                    className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-colors ${
                      activeLang === lang
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'fr' ? 'Français (FR)' : 'English (EN)'}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
            {/* Real Vertical 9:16 HTML5 Video Player */}
            <div className="md:col-span-5 flex justify-center">
              <div className="w-full max-w-[270px] aspect-[9/16] rounded-2xl overflow-hidden bg-black border border-slate-200 dark:border-white/12 shadow-md">
                <video
                  key={activeExport.mp4Url}
                  src={activeExport.mp4Url}
                  controls
                  playsInline
                  preload="metadata"
                  poster={project?.coverImageUrl}
                  className="w-full h-full object-contain bg-black"
                />
              </div>
            </div>

            {/* Download CTAs, Verified Specs, TikTok Pack & Usage Summary */}
            <div className="md:col-span-7 space-y-5">
              {/* Primary Export Buttons */}
              <div className="space-y-2.5">
                <a
                  href={activeExport.downloadUrl}
                  download
                  className="w-full py-3.5 px-5 rounded-xl text-sm font-bold text-white bg-[#FF4D3D] hover:bg-[#E53E2F] transition-colors flex items-center justify-center gap-2 shadow-sm"
                >
                  <Download className="w-4 h-4" />
                  Télécharger la vidéo MP4 ({activeLang.toUpperCase()})
                </a>

                <div className="grid grid-cols-2 gap-2.5">
                  <a
                    href={activeExport.srtDownloadUrl}
                    download
                    className="py-2.5 px-3.5 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-white/8 hover:bg-slate-200 dark:hover:bg-white/14 transition-colors flex items-center justify-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    Sous-titres .SRT
                  </a>
                  <button
                    type="button"
                    onClick={onOpenInStudio}
                    className="py-2.5 px-3.5 rounded-xl text-xs font-semibold text-slate-900 dark:text-white bg-white dark:bg-[#0B0D12] border border-slate-200 dark:border-white/12 hover:border-slate-400 dark:hover:border-white/25 transition-colors flex items-center justify-center gap-1.5"
                  >
                    Retoucher en Studio
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Verified Technical Specs (Honest & Factual) */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Format & codecs</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {activeExport.width}×{activeExport.height} · {activeExport.codecVideo.toUpperCase()}/{activeExport.codecAudio.toUpperCase()} · {activeExport.fps} fps
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Durée & poids</span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white">
                    {activeExport.durationSec}s · {(activeExport.sizeBytes / (1024 * 1024)).toFixed(2)} Mo ({activeExport.sceneCount} scènes)
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Animation</span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    {activeExport.hasAiVideoClips
                      ? `${activeExport.aiVideoClipCount} clip(s) vidéo IA + FFmpeg`
                      : 'Animation cinéma FFmpeg sur images IA'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400">Sous-titres & musique</span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    {activeExport.includeSubtitles ? 'Incrustés + SRT' : 'Désactivés (SRT seul)'} ·{' '}
                    {activeExport.includeMusic ? 'Musique mixée' : 'Voix seule'}
                  </span>
                </div>
              </div>

              {/* Ready-to-Post TikTok Description & Hashtags */}
              {activePack && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Description TikTok prête ({activeLang.toUpperCase()})
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyTikTokPack}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FF4D3D] hover:underline"
                    >
                      <Copy className="w-3 h-3" />
                      {copiedPack ? 'Copié !' : 'Copier'}
                    </button>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                    {activePack.description}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 break-words">
                    {activePack.thematicHashtags.map((t) => `#${t.replace(/^#/, '')}`).join(' ')}
                  </p>
                </div>
              )}

              {/* Verdict prêt à publier : bloqueurs nommés, publication manuelle */}
              {readiness && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {readiness.ready
                        ? `Prêt à publier — ${readiness.formatLabel}`
                        : `Pas encore prêt — ${readiness.formatLabel}`}
                    </span>
                    <span className="text-[11px] font-mono font-semibold text-slate-500 dark:text-slate-400">
                      {readiness.score}/100
                    </span>
                  </div>
                  <ul className="space-y-1">
                    {readiness.checks.map((check) => (
                      <li key={check.id} className="flex items-start gap-1.5 text-[11px]">
                        {check.ok ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                        ) : (
                          <XCircle className="w-3.5 h-3.5 shrink-0 text-[#FF4D3D]" />
                        )}
                        <span className="text-slate-700 dark:text-slate-300">
                          <span className="font-semibold">{check.label}</span> — {check.detail}
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    Contrôle local avant publication manuelle : rien n’est publié automatiquement.
                  </p>
                </div>
              )}

              {/* Transparent Job Usage & Cost Breakdown */}
              {job.usageSummary && (
                <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8 text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-slate-800 dark:text-slate-200">
                    <span>Consommation mesurée de cette production</span>
                    <span className="font-mono">
                      {job.usageSummary.cloudflareImages} img FLUX (~{job.usageSummary.estimatedCloudflareNeurons} Neurons) · {job.usageSummary.voiceCalls} voix · {job.usageSummary.cachedHits} cache
                    </span>
                  </div>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {job.usageSummary.quotaNotice}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* PRODUCTION PROGRESS & OPTIONAL TECHNICAL DETAILS CARD */}
      <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl shadow-sm p-6 sm:p-8">
        {/* Top Summary */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-white/8">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-[#FF4D3D] shrink-0" />
              <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white truncate">
                {hasVerifiedVideo
                  ? 'Journal de production automatique'
                  : projectTitle && projectTitle !== 'Création en cours...'
                    ? projectTitle
                    : 'Production automatique en cours'}
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
              {job.visualStyle.replace(/_/g, ' ')} · {job.targetMinutes} min · {job.languages.map((l) => l.toUpperCase()).join(' + ')} · Mode {job.costMode}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isRunning && (
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-white/8 hover:bg-slate-200 dark:hover:bg-white/14 rounded-xl transition-colors"
              >
                <Square className="w-3 h-3" />
                Annuler
              </button>
            )}
            {canResume && (
              <button
                type="button"
                onClick={onResume}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#FF4D3D] hover:bg-[#E53E2F] rounded-xl transition-colors"
              >
                <Play className="w-3 h-3" />
                Reprendre sans perte
              </button>
            )}
            {!hasVerifiedVideo && hasStoryboard && (
              <button
                type="button"
                onClick={onOpenInStudio}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-white dark:text-slate-900 hover:opacity-90 rounded-xl transition-opacity"
              >
                Ouvrir le Studio
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Clean High-Level Progress Bar + 4-Phase Summary */}
        <div className="mt-5 mb-5 space-y-4">
          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                {job.status === 'completed'
                  ? 'Production complète terminée'
                  : job.status === 'failed'
                    ? 'Production interrompue — vos médias déjà créés sont conservés'
                    : job.status === 'cancelled'
                      ? 'Production annulée'
                      : currentStepObj?.detail || 'Production automatique de votre vidéo...'}
              </span>
              <span className="font-mono tabular-nums text-2xl font-extrabold text-slate-900 dark:text-white">
                {job.progress}%
              </span>
            </div>
            <div className="h-2.5 w-full bg-slate-100 dark:bg-white/10 rounded-full overflow-hidden">
              <div
                className={`rs-progress-fill h-full ${
                  job.status === 'failed'
                    ? 'bg-amber-500'
                    : job.status === 'completed'
                      ? 'bg-emerald-500'
                      : 'bg-[#FF4D3D]'
                }`}
                style={{ width: `${job.progress}%` }}
              />
            </div>
          </div>

          {/* 4 Simple User-Facing Automatic Phases */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {HIGH_LEVEL_STAGES.map((stage) => {
              const stageSteps = job.steps.filter((s) => stage.keys.includes(s.key));
              const hasFailed = stageSteps.some((s) => s.status === 'failed');
              const isStageRunning = stageSteps.some((s) => s.status === 'running');
              const isStageDone =
                stageSteps.length > 0 &&
                stageSteps.every((s) => s.status === 'completed' || s.status === 'skipped');

              return (
                <div
                  key={stage.id}
                  className={`p-3 rounded-xl border text-xs ${
                    hasFailed
                      ? 'bg-rose-50 dark:bg-rose-950/20 border-rose-200 dark:border-rose-500/30'
                      : isStageDone
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/20 border-emerald-200/80 dark:border-emerald-500/25'
                        : isStageRunning
                          ? 'bg-slate-50 dark:bg-white/[0.04] border-[#FF4D3D]/50'
                          : 'bg-slate-50/60 dark:bg-[#0B0D12] border-slate-200/70 dark:border-white/8'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    {hasFailed ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    ) : isStageDone ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    ) : isStageRunning ? (
                      <Loader2 className="w-3.5 h-3.5 text-[#FF4D3D] animate-spin shrink-0" />
                    ) : (
                      <Circle className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 shrink-0" />
                    )}
                    <span className="font-semibold text-slate-900 dark:text-white leading-tight">
                      {stage.label}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {job.error && (
          <div className="mb-5 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-500/30 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
            <span>{job.error}</span>
          </div>
        )}

        {/* Collapsible 12-Step Technical Detail Drawer */}
        <div className="border-t border-slate-200/80 dark:border-white/8 pt-4">
          <button
            type="button"
            onClick={() => setShowTechnicalSteps((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <span>Détail technique des étapes internes ({job.steps.length} étapes)</span>
            {showTechnicalSteps ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          {showTechnicalSteps && (
            <div className="mt-3 divide-y divide-slate-100 dark:divide-white/6">
              {job.steps.map((step, idx) => (
                <div key={step.key} className="py-3 flex items-start justify-between gap-4">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {step.status === 'completed' ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      ) : step.status === 'running' ? (
                        <Loader2 className="w-4 h-4 text-[#FF4D3D] animate-spin" />
                      ) : step.status === 'failed' ? (
                        <XCircle className="w-4 h-4 text-red-500" />
                      ) : step.status === 'skipped' ? (
                        <CheckCircle2 className="w-4 h-4 text-slate-400" />
                      ) : (
                        <Circle className="w-4 h-4 text-slate-300 dark:text-slate-600" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">
                        {String(idx + 1).padStart(2, '0')}. {step.label}
                      </p>
                      {step.detail && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                          {step.detail}
                        </p>
                      )}
                      {step.error && (
                        <p className="text-[11px] text-red-600 dark:text-red-400 mt-0.5">
                          {step.error}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {step.totalItems > 0 && (
                      <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {step.completedItems}/{step.totalItems}
                      </span>
                    )}
                    {step.status === 'failed' && !isRunning && (
                      <button
                        type="button"
                        onClick={() => onRetryStep(step.key)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-white/8 hover:bg-slate-200 dark:hover:bg-white/14 rounded-lg transition-colors"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Réessayer
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-white/8 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onCreateAnother}
            className="text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            Créer une nouvelle vidéo
          </button>
          {hasStoryboard && (
            <button
              type="button"
              onClick={onOpenInStudio}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-bold text-slate-900 dark:text-white bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/15 rounded-xl transition-colors"
            >
              Ouvrir l’éditeur Studio
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
