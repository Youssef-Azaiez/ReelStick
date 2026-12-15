import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Clapperboard,
  Film,
  Loader2,
  Music,
  Palette,
  PenTool,
  SlidersHorizontal,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { FREE_MUSIC_TRACKS } from '../data/musicLibrary';
import { CostEstimateSummary } from '../types/jobs';
import { CostMode, VisualStyle } from '../types/story';
import { VideoLanguage, VoiceName } from '../types/video';
// Réglages Créer : placeholder, récapitulatif et durées libres des Options.
import {
  CREATE_PROMPT_PLACEHOLDER,
  CUSTOM_DURATION_LABEL,
  CUSTOM_DURATION_PRESETS,
  formatGenerationSummary,
  formatTargetDuration,
  getActiveRetentionFormatId,
} from './createDefaults';
// Formats de rétention : TikTok 61-75 s par défaut, court 35-50 s en option.
import { RETENTION_FORMATS } from '../engine/retention';

interface CreateStudioViewProps {
  synopsis: string;
  targetMinutes: number;
  visualStyle: VisualStyle;
  costMode: CostMode;
  includeFr: boolean;
  includeEn: boolean;
  voice: VoiceName;
  musicTrackId: string;
  isSeries: boolean;
  includeSubtitles: boolean;
  isGeneratingIdea: boolean;
  isStartingJob: boolean;
  onChangeSynopsis: (v: string) => void;
  onChangeTargetMinutes: (m: number) => void;
  onChangeVisualStyle: (s: VisualStyle) => void;
  onChangeCostMode: (m: CostMode) => void;
  onToggleLanguage: (lang: VideoLanguage) => void;
  onChangeVoice: (v: VoiceName) => void;
  onChangeMusicTrack: (id: string) => void;
  onChangeIsSeries: (v: boolean) => void;
  onChangeIncludeSubtitles: (v: boolean) => void;
  onGenerateIdea: (topic?: string) => void;
  onStartVideoGeneration: () => void;
  onOpenStudioEditor: () => void;
}

const VISUAL_STYLES: Array<{
  id: VisualStyle;
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
}> = [
  {
    id: 'cinematic_realism',
    title: 'Réalisme Cinéma',
    subtitle: 'Images photoréalistes 35mm, éclairage film et profondeurs naturelles.',
    icon: Film,
  },
  {
    id: '3d_animation',
    title: 'Animation 3D',
    subtitle: 'Rendu film d’animation moderne, textures riches et personnages expressifs.',
    icon: Clapperboard,
  },
  {
    id: 'illustrated',
    title: 'Illustration',
    subtitle: 'Style concept-art narratif, couleurs cinématographiques et trait pictural.',
    icon: Palette,
  },
  {
    id: 'stickman_2_5d',
    title: 'Stickman 2.5D',
    subtitle: 'Mode classique ReelStick rapide avec personnages articulés et décors BD.',
    icon: PenTool,
  },
];

const COST_MODES: Array<{ id: CostMode; label: string; desc: string }> = [
  { id: 'economy', label: 'Economy', desc: 'Images IA + mouvements caméra cinéma' },
  { id: 'smart', label: 'Smart', desc: 'Images IA + clips vidéo IA sur scènes clés' },
  { id: 'cinematic', label: 'Cinematic', desc: 'Images Pro + vidéo IA maximale + QA complet' },
];

const VOICES: Array<{ id: VoiceName; label: string }> = [
  { id: 'Fenrir', label: 'Fenrir — Narrateur énergique' },
  { id: 'Puck', label: 'Puck — Dynamique & rythmé' },
  { id: 'Charon', label: 'Charon — Grave & dramatique' },
  { id: 'Kore', label: 'Kore — Clair & chaleureux' },
  { id: 'Zephyr', label: 'Zephyr — Fluide & documentaire' },
];

export const CreateStudioView: React.FC<CreateStudioViewProps> = ({
  synopsis,
  targetMinutes,
  visualStyle,
  costMode,
  includeFr,
  includeEn,
  voice,
  musicTrackId,
  isSeries,
  includeSubtitles,
  isGeneratingIdea,
  isStartingJob,
  onChangeSynopsis,
  onChangeTargetMinutes,
  onChangeVisualStyle,
  onChangeCostMode,
  onToggleLanguage,
  onChangeVoice,
  onChangeMusicTrack,
  onChangeIsSeries,
  onChangeIncludeSubtitles,
  onGenerateIdea,
  onStartVideoGeneration,
  onOpenStudioEditor,
}) => {
  const [showAdvanced, setShowAdvanced] = useState(false);
  // Source du choix de durée : format de rétention ou durée libre des Options.
  const [customDurationSelected, setCustomDurationSelected] = useState(false);
  const [ideaTopic, setIdeaTopic] = useState('');
  const [estimate, setEstimate] = useState<CostEstimateSummary | null>(null);

  useEffect(() => {
    const langs: ('fr' | 'en')[] = [];
    if (includeFr) langs.push('fr');
    if (includeEn) langs.push('en');
    let cancelled = false;
    fetch('/api/estimate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetMinutes,
        visualStyle,
        costMode,
        // Repli estimation : français seul, jamais les deux langues en surprise.
        languages: langs.length > 0 ? langs : ['fr'],
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled && d?.estimate) setEstimate(d.estimate);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [targetMinutes, visualStyle, costMode, includeFr, includeEn]);

  const canSubmit = synopsis.trim().length >= 15 && !isStartingJob && (includeFr || includeEn);

  return (
    <div className="max-w-3xl mx-auto py-4 sm:py-8">
      {/* Minimalist Hero Header */}
      <div className="mb-8 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            Mets ton prompt. Sors avec ta vidéo.
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1.5">
            Décris ton idée, choisis la langue, appuie sur Générer. La voix suit l’image, les sous-titres sont synchronisés, la vidéo sort en vertical 9:16.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenStudioEditor}
          className="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white underline underline-offset-4 whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          Ouvrir l’éditeur Studio
        </button>
      </div>

      {/* Carte principale du parcours Créer. */}
      <div className="rs-card bg-white dark:bg-[#131722] border border-slate-200/90 dark:border-white/8 rounded-[28px] p-4 sm:p-8 space-y-7">
        {/* 1. Synopsis Input */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <label
              htmlFor="reelstick-synopsis"
              className="text-sm font-semibold text-slate-900 dark:text-white"
            >
              Ton prompt
            </label>
            <button
              type="button"
              disabled={isGeneratingIdea}
              onClick={() => onGenerateIdea(ideaTopic)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FF4D3D] hover:text-[#E53E2F] disabled:opacity-50 transition-colors"
            >
              {isGeneratingIdea ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {isGeneratingIdea ? 'Rédaction...' : 'Trouver une idée'}
            </button>
          </div>
          <textarea
            id="reelstick-synopsis"
            rows={6}
            value={synopsis}
            onChange={(e) => onChangeSynopsis(e.target.value)}
            placeholder={CREATE_PROMPT_PLACEHOLDER}
            className="w-full px-5 py-4 text-base sm:text-lg leading-relaxed rounded-2xl text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#FF4D3D]/25 focus:border-[#FF4D3D] placeholder:text-slate-400 dark:placeholder:text-slate-500 resize-y"
          />
          <div className="mt-1.5 flex items-start justify-between gap-3 text-xs text-slate-400">
            <span>Une idée simple suffit. Plus elle est concrète, plus les scènes seront fidèles.</span>
            {/* Compteur sur une ligne, même sur mobile étroit. */}
            <span className="font-mono tabular-nums whitespace-nowrap shrink-0">{synopsis.trim().length} car.</span>
          </div>
        </div>

        {/* 2. Format de rétention : TikTok 61-75 s par défaut, court en option. */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2.5">
            <span className="text-sm font-semibold text-slate-900 dark:text-white">
              Format de la vidéo
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Histoire construite pour retenir jusqu'à la chute
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {[RETENTION_FORMATS.tiktok, RETENTION_FORMATS.short].map((format) => {
              // Une durée libre des Options désactive visiblement les cartes format.
              const active =
                getActiveRetentionFormatId(targetMinutes, customDurationSelected) ===
                format.id;
              return (
                <button
                  key={format.id}
                  type="button"
                  onClick={() => {
                    setCustomDurationSelected(false);
                    onChangeTargetMinutes(format.targetMinutes);
                  }}
                  aria-pressed={active}
                  className={`rs-press min-h-14 px-4 py-3.5 rounded-2xl border text-left hover:-translate-y-0.5 ${
                    customDurationSelected ? 'opacity-55 ' : ''
                  }${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-[#0B0D12] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25'
                  }`}
                >
                  <span className="block text-sm font-bold">{format.label}</span>
                  <span className={`block text-[11px] mt-0.5 ${active ? 'opacity-75' : 'text-slate-500 dark:text-slate-400'}`}>
                    {format.id === 'tiktok'
                      ? 'Plus d’une minute : format principal TikTok'
                      : 'Version courte Shorts et Reels'}
                  </span>
                </button>
              );
            })}
          </div>
          {/* État visible quand une durée libre des Options remplace le format. */}
          {customDurationSelected && (
            <p className="mt-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
              {CUSTOM_DURATION_LABEL} active : {formatTargetDuration(targetMinutes)}.
              Rechoisis TikTok ou Court pour revenir au format.
            </p>
          )}
        </div>

        {showAdvanced && (
        <>
        <div>
          <span className="block text-sm font-semibold text-slate-900 dark:text-white mb-1">
            {CUSTOM_DURATION_LABEL}
          </span>
          {/* Une durée libre remplace le format, sans état contradictoire. */}
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-2.5">
            Remplace le format TikTok ou Court. Rechoisis une carte format pour y revenir.
          </p>
          <div className="flex flex-wrap items-center gap-2 mt-2.5">
            {CUSTOM_DURATION_PRESETS.map((m) => {
              const active = customDurationSelected && targetMinutes === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    setCustomDurationSelected(true);
                    onChangeTargetMinutes(m);
                  }}
                  aria-pressed={active}
                  className={`px-3 py-1.5 text-[11px] font-semibold rounded-xl border transition-all font-mono tabular-nums ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-[#0B0D12] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25'
                  }`}
                >
                  {m < 1 ? '30 s' : `${m} min`}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                // Valeur libre de départ lisible, annoncée par le récapitulatif.
                if (!customDurationSelected) onChangeTargetMinutes(2);
                setCustomDurationSelected(true);
              }}
              aria-pressed={
                customDurationSelected &&
                !CUSTOM_DURATION_PRESETS.includes(
                  targetMinutes as (typeof CUSTOM_DURATION_PRESETS)[number],
                )
              }
              className={`px-3 py-1.5 text-[11px] font-semibold rounded-xl border transition-all ${
                customDurationSelected &&
                !CUSTOM_DURATION_PRESETS.includes(
                  targetMinutes as (typeof CUSTOM_DURATION_PRESETS)[number],
                )
                  ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                  : 'bg-white dark:bg-[#0B0D12] text-slate-500 dark:text-slate-400 border-slate-200 dark:border-white/10 hover:border-slate-400 dark:hover:border-white/25'
              }`}
            >
              Personnalisée
            </button>
            {customDurationSelected && (
              <div className="inline-flex items-center gap-2 ml-1">
                <input
                  aria-label="Durée personnalisée en minutes"
                  type="number"
                  min={0.5}
                  max={20}
                  step={0.5}
                  value={targetMinutes}
                  onChange={(e) =>
                    onChangeTargetMinutes(Math.max(0.5, Math.min(20, Number(e.target.value) || 1)))
                  }
                  className="w-20 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-white bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/15 rounded-xl focus:outline-none focus:border-[#FF4D3D]"
                />
                <span className="text-xs text-slate-500">min</span>
              </div>
            )}
          </div>
        </div>

        {/* 3. Visual Style Selector */}
        <div>
          <span className="block text-sm font-semibold text-slate-900 dark:text-white mb-2.5">
            Style visuel
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {VISUAL_STYLES.map((st) => {
              const Icon = st.icon;
              const active = visualStyle === st.id;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onChangeVisualStyle(st.id)}
                  className={`p-4 rounded-xl border text-left transition-all flex items-start gap-3.5 ${
                    active
                      ? 'bg-slate-900/[0.03] dark:bg-white/[0.06] border-slate-900 dark:border-white ring-1 ring-slate-900 dark:ring-white'
                      : 'bg-white dark:bg-[#0B0D12] border-slate-200 dark:border-white/10 hover:border-slate-300 dark:hover:border-white/20'
                  }`}
                >
                  <div
                    className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-[#FF4D3D] text-white'
                        : 'bg-slate-100 dark:bg-white/8 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-900 dark:text-white">{st.title}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {st.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        </>
        )}

        {/* 4. Languages & Quality Mode */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-1">
          <div>
            <span className="block text-sm font-semibold text-slate-900 dark:text-white mb-2.5">
              Langue de la vidéo
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onToggleLanguage('fr')}
                className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all text-left ${
                  includeFr
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                    : 'bg-white dark:bg-[#0B0D12] text-slate-500 border-slate-200 dark:border-white/10'
                }`}
              >
                Français
              </button>
              <button
                type="button"
                onClick={() => onToggleLanguage('en')}
                className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition-all text-left ${
                  includeEn
                    ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                    : 'bg-white dark:bg-[#0B0D12] text-slate-500 border-slate-200 dark:border-white/10'
                }`}
              >
                English
              </button>
            </div>
            <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              Script, voix et sous-titres dans la langue choisie. Les deux = deux vidéos.
            </p>
          </div>

          {showAdvanced && (
          <div>
            <span className="block text-sm font-semibold text-slate-900 dark:text-white mb-2.5">
              Mode d’animation & coût
            </span>
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl">
              {COST_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onChangeCostMode(m.id)}
                  title={m.desc}
                  className={`py-2 text-xs font-semibold rounded-lg transition-all ${
                    costMode === m.id
                      ? 'bg-white dark:bg-[#1D2333] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>
          )}
        </div>

        {showAdvanced && (
        <>
        {/* Subtitles Toggle */}
        <label className="flex items-center justify-between gap-4 px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8 cursor-pointer">
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              Sous-titres dynamiques incrustés dans le MP4
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Lisibles sur mobile TikTok (un fichier .SRT séparé est toujours généré en complément).
            </p>
          </div>
          <input
            type="checkbox"
            checked={includeSubtitles}
            onChange={(e) => onChangeIncludeSubtitles(e.target.checked)}
            className="w-4 h-4 accent-[#FF4D3D] shrink-0"
          />
        </label>

        {/* Transparent Pre-Generation Estimate */}
        {estimate && (
          <div className="px-4 py-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8 text-xs text-slate-600 dark:text-slate-300 flex flex-col gap-1">
            <div className="flex flex-wrap items-center justify-between gap-2 font-medium text-slate-900 dark:text-white">
              <span>Estimation transparente de production</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                ~{estimate.estimatedScenes} scènes · {estimate.aiImageCalls} images · {estimate.aiVideoClips} clips vidéo · {estimate.ttsCalls} voix
              </span>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">{estimate.note}</p>
          </div>
        )}

        </>
        )}

        {/* Bouton unique des options avancées, repliées par défaut. */}
        <div className="border-t border-slate-200/80 dark:border-white/8 pt-4">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Options : durée personnalisée, style, qualité, voix, musique
            </span>
            {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        {showAdvanced && (
        <>
        {/* Collapsible Advanced Parameters */}
        <div className="border-t border-slate-200/80 dark:border-white/8 pt-4">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-semibold text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            <span className="inline-flex items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Paramètres avancés (voix, musique, découpage série, sujet d’idée)
            </span>
            {showAdvanced ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>

          {showAdvanced && (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Voix de narration
                </span>
                <select
                  value={voice}
                  onChange={(e) => onChangeVoice(e.target.value as VoiceName)}
                  className="px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl focus:outline-none focus:border-[#FF4D3D]"
                >
                  {VOICES.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400 inline-flex items-center gap-1">
                  <Music className="w-3 h-3" /> Musique de fond libre de droits
                </span>
                <select
                  value={musicTrackId}
                  onChange={(e) => onChangeMusicTrack(e.target.value)}
                  className="px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl focus:outline-none focus:border-[#FF4D3D]"
                >
                  <option value="none">Aucune musique</option>
                  {FREE_MUSIC_TRACKS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.title} — {t.mood}
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Thème pour le générateur d’idées (optionnel)
                </span>
                <input
                  type="text"
                  value={ideaTopic}
                  onChange={(e) => setIdeaTopic(e.target.value)}
                  placeholder="Ex: mystère historique, aviation, science..."
                  className="px-3 py-2 text-xs text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl focus:outline-none focus:border-[#FF4D3D]"
                />
              </label>

              <label className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl cursor-pointer self-end">
                <span className="text-xs text-slate-700 dark:text-slate-300">
                  Découpage automatique par chapitres (~1 min)
                </span>
                <input
                  type="checkbox"
                  checked={isSeries}
                  onChange={(e) => onChangeIsSeries(e.target.checked)}
                  className="accent-[#FF4D3D]"
                />
              </label>
            </div>
          )}
        </div>

        </>
        )}

        {/* Récapitulatif avant génération : aucun coût ne part en surprise. */}
        <p
          aria-live="polite"
          className="text-center text-sm font-semibold text-slate-700 dark:text-slate-200"
        >
          {formatGenerationSummary(includeFr, includeEn, targetMinutes)}
        </p>

        {/* Bouton principal unique du parcours prompt vers vidéo. */}
        <div className="pt-2">
          <button
            type="button"
            disabled={!canSubmit}
            onClick={onStartVideoGeneration}
            className="rs-press rs-cta w-full min-h-14 py-4 px-6 rounded-full text-base font-bold text-white disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {isStartingJob ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Lancement de la production...
              </>
            ) : (
              <>
                <Wand2 className="w-4 h-4" />
                Générer ma vidéo
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
