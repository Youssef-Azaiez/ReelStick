import React from 'react';
import { Film, Loader2, Mic, Play, Square, Wand2 } from 'lucide-react';
import { FREE_MUSIC_TRACKS } from '../data/musicLibrary';
import { BackdropMode, VideoFormat, VideoLanguage, VoiceName } from '../types/video';

interface CreationPanelProps {
  topicInput: string;
  storyInput: string;
  language: VideoLanguage;
  format: VideoFormat;
  targetMinutes: number;
  voice: VoiceName;
  musicTrackId: string;
  backdropMode: BackdropMode;
  generateBothVoices: boolean;
  customMusicName?: string;
  previewingTrackId: string | null;
  loadingTrackId: string | null;
  isGeneratingIdea: boolean;
  isGeneratingVideo: boolean;
  isGeneratingTts: boolean;
  progressMessage: string;
  onChangeTopic: (v: string) => void;
  onChangeStory: (v: string) => void;
  onChangeLanguage: (v: VideoLanguage) => void;
  onChangeFormat: (v: VideoFormat) => void;
  onChangeTargetMinutes: (m: number) => void;
  onChangeVoice: (v: VoiceName) => void;
  onChangeMusicTrack: (trackId: string) => void;
  onChangeBackdropMode: (mode: BackdropMode) => void;
  onChangeGenerateBothVoices: (v: boolean) => void;
  onTogglePreviewTrack: (trackId: string) => void;
  onOpenMusicBank: () => void;
  onGenerateIdea: () => void;
  onGenerateFullVideo: () => void;
  onGenerateVoiceoverOnly: () => void;
}

const VOICES: { id: VoiceName; label: string }[] = [
  { id: 'Fenrir', label: 'Fenrir — Grave & intense' },
  { id: 'Puck', label: 'Puck — Vif & malicieux' },
  { id: 'Charon', label: 'Charon — Documentaire' },
  { id: 'Kore', label: 'Kore — Clair & fluide' },
  { id: 'Zephyr', label: 'Zephyr — Énergique' },
];

export const CreationPanel: React.FC<CreationPanelProps> = ({
  topicInput,
  storyInput,
  language,
  format,
  targetMinutes,
  voice,
  musicTrackId,
  backdropMode,
  generateBothVoices,
  customMusicName,
  previewingTrackId,
  loadingTrackId,
  isGeneratingIdea,
  isGeneratingVideo,
  isGeneratingTts,
  progressMessage,
  onChangeTopic,
  onChangeStory,
  onChangeLanguage,
  onChangeFormat,
  onChangeTargetMinutes,
  onChangeVoice,
  onChangeMusicTrack,
  onChangeBackdropMode,
  onChangeGenerateBothVoices,
  onTogglePreviewTrack,
  onOpenMusicBank,
  onGenerateIdea,
  onGenerateFullVideo,
  onGenerateVoiceoverOnly,
}) => {
  const busy = isGeneratingIdea || isGeneratingVideo || isGeneratingTts;
  const isPreviewingActive = musicTrackId !== 'none' && previewingTrackId === musicTrackId;
  const isLoadingActive = musicTrackId !== 'none' && loadingTrackId === musicTrackId;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-base font-semibold text-white">01. Histoire & paramètres</h2>
        <p className="text-xs text-slate-400 mt-1">
          Chaque production génère automatiquement les versions FR et EN, les décors thématiques et les hashtags tendances.
        </p>
      </div>

      {/* Format & Duration Segmented Controls */}
      <div className="grid grid-cols-1 gap-4">
        <div>
          <span className="block text-xs font-medium text-slate-300 mb-2">Format de vidéo</span>
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B0D12] border border-white/8 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeFormat('series')}
              className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                format === 'series'
                  ? 'bg-[#1D2333] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Follow for Part 2 · 2 min+
            </button>
            <button
              type="button"
              onClick={() => onChangeFormat('full60')}
              className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                format === 'full60'
                  ? 'bg-[#1D2333] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Vidéo simple · 1 min
            </button>
          </div>
        </div>

        {format === 'series' && (
          <div>
            <span className="block text-xs font-medium text-slate-300 mb-2">
              Durée totale (découpée par tranches de 1 min)
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B0D12] border border-white/8 rounded-lg">
              {[2, 3, 4].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => onChangeTargetMinutes(mins)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                    targetMinutes === mins
                      ? 'bg-[#1D2333] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mins} min · {mins} parts
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-xs font-medium text-slate-300">Langue principale</span>
            <span className="text-[11px] text-slate-500">FR + EN générés ensemble</span>
          </div>
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B0D12] border border-white/8 rounded-lg">
            <button
              type="button"
              onClick={() => onChangeLanguage('fr')}
              className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                language === 'fr'
                  ? 'bg-[#1D2333] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Français (FR)
            </button>
            <button
              type="button"
              onClick={() => onChangeLanguage('en')}
              className={`px-3 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                language === 'en'
                  ? 'bg-[#1D2333] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              English (EN)
            </button>
          </div>
        </div>
      </div>

      {/* AI Story Generator Row */}
      <div className="pt-4 border-t border-white/8">
        <label htmlFor="topic-input" className="block text-xs font-medium text-slate-300 mb-2">
          Thème pour générer une histoire IA (optionnel)
        </label>
        <div className="flex items-center gap-2">
          <input
            id="topic-input"
            type="text"
            value={topicInput}
            onChange={(e) => onChangeTopic(e.target.value)}
            placeholder={
              language === 'fr'
                ? 'Ex : un château piégé, un sous-marin, un braquage...'
                : 'Ex: a medieval castle trap, deep sea submarine...'
            }
            className="flex-1 min-w-0 px-3 py-2 text-xs text-white bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D] placeholder:text-slate-500"
          />
          <button
            type="button"
            onClick={onGenerateIdea}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-white/10 hover:bg-white/15 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isGeneratingIdea ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Wand2 className="w-3.5 h-3.5" />
            )}
            Générer texte
          </button>
        </div>
      </div>

      {/* Main Story Textarea */}
      <div>
        <div className="flex items-center justify-between mb-2">
          <label htmlFor="story-input" className="text-xs font-medium text-slate-300">
            Texte de l’histoire
          </label>
          <span className="text-[11px] font-mono tabular-nums text-slate-500">
            {storyInput.trim() ? storyInput.trim().split(/\s+/).length : 0} mots
          </span>
        </div>
        <textarea
          id="story-input"
          rows={4}
          value={storyInput}
          onChange={(e) => onChangeStory(e.target.value)}
          placeholder={
            language === 'fr'
              ? 'Collez votre histoire ici ou cliquez sur « Générer texte » ci-dessus...'
              : 'Paste your story here or click "Générer texte" above...'
          }
          className="w-full px-3.5 py-3 text-xs leading-relaxed text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D] placeholder:text-slate-500 resize-y"
        />
      </div>

      {/* Visual Engine (Free AI 2.5D Vector / Free Openverse Photo-Toon / Procedural 3D) */}
      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-slate-300">
          Décors illustrés (adaptés au thème du texte)
        </span>
        <div className="grid grid-cols-3 gap-1 p-1 bg-[#0B0D12] border border-white/8 rounded-lg">
          {(
            [
              { id: 'ai_svg', label: 'IA 2.5D' },
              { id: 'openverse_toon', label: 'Photo-Toon' },
              { id: 'procedural', label: '3D Rapide' },
            ] as { id: BackdropMode; label: string }[]
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              onClick={() => onChangeBackdropMode(mode.id)}
              className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                backdropMode === mode.id
                  ? 'bg-[#1D2333] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-slate-500">
          {backdropMode === 'ai_svg'
            ? 'Illustrations 2.5D dessinées par IA pour chaque scène exacte de votre histoire.'
            : backdropMode === 'openverse_toon'
              ? 'Images thématiques gratuites Openverse / Wikimedia stylisées en rendu BD.'
              : 'Décors 3D procéduraux instantanés sans temps de rendu.'}
        </p>
      </div>

      {/* Voice & Free Music Bank Selector */}
      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-slate-300">Voix narrateur IA</span>
          <select
            value={voice}
            onChange={(e) => onChangeVoice(e.target.value as VoiceName)}
            className="px-2.5 py-2 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
          >
            {VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={generateBothVoices}
            onChange={(e) => onChangeGenerateBothVoices(e.target.checked)}
            className="accent-[#FF4D3D] rounded cursor-pointer"
          />
          <span>Générer la voix off dans les 2 langues (FR + EN) automatiquement</span>
        </label>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">Musique libre de droits</span>
            <button
              type="button"
              onClick={onOpenMusicBank}
              className="text-[11px] font-medium text-[#FF4D3D] hover:text-[#FF7063] whitespace-nowrap shrink-0"
            >
              Banque de sons ({FREE_MUSIC_TRACKS.length})
            </button>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={musicTrackId}
              onChange={(e) => onChangeMusicTrack(e.target.value)}
              className="flex-1 min-w-0 px-2.5 py-2 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
            >
              <option value="none">Sans musique de fond</option>
              {customMusicName && <option value="custom">Importé : {customMusicName}</option>}
              {FREE_MUSIC_TRACKS.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title} — {t.categoryLabel}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={musicTrackId === 'none' || isLoadingActive}
              onClick={() => onTogglePreviewTrack(musicTrackId)}
              aria-label={isPreviewingActive ? 'Arrêter la pré-écoute' : 'Écouter la musique'}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-200 bg-white/8 hover:bg-white/14 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isLoadingActive ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : isPreviewingActive ? (
                <Square className="w-3.5 h-3.5" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              {isPreviewingActive ? 'Stop' : 'Écouter'}
            </button>
          </div>
        </div>
      </div>

      {/* Primary Action Stack */}
      <div className="flex flex-col gap-2.5 pt-1">
        <button
          type="button"
          onClick={onGenerateFullVideo}
          disabled={busy || storyInput.trim().length < 10}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
        >
          {isGeneratingVideo ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Film className="w-4 h-4" />
          )}
          {isGeneratingVideo ? 'Production en cours...' : 'Créer la vidéo (FR + EN) & Décors'}
        </button>

        <button
          type="button"
          onClick={onGenerateVoiceoverOnly}
          disabled={busy}
          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-200 bg-white/7 hover:bg-white/12 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
        >
          {isGeneratingTts ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Mic className="w-3.5 h-3.5" />
          )}
          Générer la voix off synchronisée ({language.toUpperCase()})
        </button>

        {progressMessage && (
          <p className="text-xs text-slate-300 text-center pt-1 font-mono tabular-nums">
            {progressMessage}
          </p>
        )}
      </div>
    </div>
  );
};
