import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Clapperboard,
  CopyPlus,
  Download,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { buildTimeline } from '../engine/renderer';
import {
  AmbientParticles,
  CameraMove,
  CharacterCostume,
  CharacterExpression,
  CharacterPose,
  ComicEffect,
  EnvironmentType,
  HatType,
  SceneCharacter,
  SfxType,
  VideoProject,
  VideoScene,
  VideoSegment,
  ViralHookOption,
} from '../types/video';

interface SceneInspectorProps {
  project: VideoProject;
  parts: VideoSegment[];
  selectedSceneId: string;
  regeneratingSceneId: string | null;
  regeneratingArtSceneId: string | null;
  regeneratingVideoSceneId?: string | null;
  isExporting: boolean;
  viralHooks: ViralHookOption[];
  isGeneratingHooks: boolean;
  onSelectScene: (sceneId: string, startSec: number) => void;
  onUpdateScene: (sceneId: string, patch: Partial<VideoScene>) => void;
  onAddScene: (afterSceneId: string) => void;
  onDuplicateScene: (sceneId: string) => void;
  onMoveScene: (sceneId: string, direction: 'up' | 'down') => void;
  onDeleteScene: (sceneId: string) => void;
  onTogglePartBreak: (sceneId: string) => void;
  onExportPart: (partIndex: number) => void;
  onUpdateCliffhanger: (text: string) => void;
  onRegenerateSceneVoice: (sceneId: string) => void;
  onRegenerateSceneArt: (sceneId: string) => void;
  onRegenerateSceneVideo?: (sceneId: string) => void;
  onGenerateHooks: () => void;
  onApplyHook: (hook: ViralHookOption) => void;
}

const ENV_LABELS: Record<EnvironmentType, string> = {
  canyon_railroad: 'Canyon & Rails',
  prison_cell: 'Cellule prison',
  prison_hall: 'Couloir prison',
  pirate_deck: 'Pont pirate',
  furnace_fort: 'Fort & Four',
  cannon_interior: 'Intérieur canon',
  city_station: 'Gare urbaine',
  lab_workshop: 'Atelier / Labo',
  desert_horizon: 'Désert / Canicule',
  dark_dramatic: 'Scène dramatique',
};

const PARTICLES_OPTIONS: { id: AmbientParticles; label: string }[] = [
  { id: 'none', label: 'Aucune' },
  { id: 'dust', label: 'Poussière cinéma' },
  { id: 'embers', label: 'Braises / Feu' },
  { id: 'rain', label: 'Pluie battante' },
  { id: 'bubbles', label: 'Bulles sous-marines' },
  { id: 'sparks', label: 'Étincelles' },
  { id: 'snow', label: 'Neige' },
  { id: 'sunbeams', label: 'Rayons de soleil' },
];

const CAMERA_OPTIONS: { id: CameraMove; label: string }[] = [
  { id: 'zoom_in', label: 'Zoom avant' },
  { id: 'zoom_out', label: 'Zoom arrière' },
  { id: 'pan_left', label: 'Pan gauche' },
  { id: 'pan_right', label: 'Pan droite' },
  { id: 'whip_in', label: 'Whip-in rapide' },
  { id: 'shake', label: 'Secousse impact' },
  { id: 'dolly_push', label: 'Travelling avant' },
  { id: 'static_punch', label: 'Plan fixe choc' },
];

const EFFECT_OPTIONS: { id: ComicEffect; label: string }[] = [
  { id: 'none', label: 'Aucun effet' },
  { id: 'purple_steam', label: 'Vapeur colère' },
  { id: 'sweat_drop', label: 'Goutte de sueur' },
  { id: 'red_aura_cracks', label: 'Aura rouge & fissures' },
  { id: 'splinters', label: 'Tempête d’éclats' },
  { id: 'cannon_blast', label: 'Tir de canon' },
  { id: 'paint_stroke', label: 'Trace de peinture' },
  { id: 'falling_plaque', label: 'Plaque qui tombe' },
  { id: 'speed_lines', label: 'Lignes vitesse manga' },
  { id: 'thermometer_rise', label: 'Chaleur / Thermomètre' },
  { id: 'confetti_gold', label: 'Pluie d’or' },
  { id: 'train_pass', label: 'Étincelles rails' },
];

const SFX_OPTIONS: { id: SfxType; label: string }[] = [
  { id: 'none', label: 'Silencieux' },
  { id: 'whoosh', label: 'Whoosh transition' },
  { id: 'dramatic_hit', label: 'Impact dramatique' },
  { id: 'saw', label: 'Scie métal' },
  { id: 'paint', label: 'Rouleau peinture' },
  { id: 'steam_whistle', label: 'Sifflet vapeur' },
  { id: 'clickety_clack', label: 'Clic-clac rails' },
  { id: 'cannon_boom', label: 'Coup de canon' },
  { id: 'splinters', label: 'Éclats de bois' },
  { id: 'stopwatch_tick', label: 'Tic-tac chrono' },
  { id: 'slam', label: 'Claque / Impact' },
  { id: 'plaque_drop', label: 'Chute plaque' },
  { id: 'sizzle', label: 'Grésillement feu' },
  { id: 'ding', label: 'Ding révélation' },
];

const COSTUME_OPTIONS: { id: CharacterCostume; label: string }[] = [
  { id: 'civilian', label: 'Civil' },
  { id: 'engineer', label: 'Ingénieur' },
  { id: 'tycoon', label: 'Magnat / Patron' },
  { id: 'scientist', label: 'Scientifique' },
  { id: 'doctor', label: 'Médecin' },
  { id: 'guard', label: 'Garde / Police' },
  { id: 'inmate', label: 'Détenu' },
  { id: 'worker', label: 'Ouvrier' },
  { id: 'pirate_red', label: 'Pirate rouge' },
  { id: 'pirate_blue', label: 'Pirate bleu' },
  { id: 'navy', label: 'Officier marine' },
  { id: 'knight', label: 'Chevalier' },
  { id: 'royal', label: 'Roi / Noble' },
  { id: 'astronaut', label: 'Astronaute' },
];

const HAT_OPTIONS: { id: HatType; label: string }[] = [
  { id: 'none', label: 'Aucun' },
  { id: 'rail_cap', label: 'Casquette rail' },
  { id: 'bowler', label: 'Chapeau melon' },
  { id: 'top_hat', label: 'Haut-de-forme' },
  { id: 'police_cap', label: 'Képi police' },
  { id: 'hard_hat', label: 'Casque chantier' },
  { id: 'bandana_red', label: 'Bandana rouge' },
  { id: 'bandana_blue', label: 'Bandana bleu' },
  { id: 'tricorn', label: 'Tricorne pirate' },
  { id: 'crown', label: 'Couronne royale' },
  { id: 'knight_helm', label: 'Heaume chevalier' },
  { id: 'astro_helmet', label: 'Casque spatial' },
];

const POSE_OPTIONS: { id: CharacterPose; label: string }[] = [
  { id: 'idle_talk', label: 'Parler / Expliquer' },
  { id: 'pointing', label: 'Pointer du doigt' },
  { id: 'walking', label: 'Marcher' },
  { id: 'panicking', label: 'Paniquer' },
  { id: 'flexing', label: 'Montrer ses muscles' },
  { id: 'smug_tea', label: 'Tasse prétentieuse' },
  { id: 'drinking_mug', label: 'Chope pirate' },
  { id: 'holding_newspaper', label: 'Tenir un journal' },
  { id: 'holding_stopwatch', label: 'Tenir un chrono' },
  { id: 'holding_torch', label: 'Tenir une torche' },
  { id: 'holding_sword', label: 'Brandir une épée' },
  { id: 'holding_flask', label: 'Tenir une fiole' },
  { id: 'holding_money', label: 'Éventail de billets' },
  { id: 'sawing', label: 'Scier' },
  { id: 'painting', label: 'Peindre au rouleau' },
  { id: 'shoveling', label: 'Pelleter / Canon' },
  { id: 'arm_wrestle', label: 'Bras de fer' },
];

const EXPRESSION_OPTIONS: { id: CharacterExpression; label: string }[] = [
  { id: 'determined', label: 'Déterminé' },
  { id: 'smug', label: 'Narquois' },
  { id: 'happy', label: 'Heureux' },
  { id: 'shocked', label: 'Choqué' },
  { id: 'angry', label: 'En colère' },
  { id: 'furious_purple', label: 'Furieux (violet + vapeur)' },
  { id: 'evil_grin', label: 'Sourire diabolique' },
  { id: 'worried', label: 'Inquiet' },
  { id: 'sweating', label: 'En sueur' },
  { id: 'deadpan', label: 'Blasé' },
];

function fmtRange(startSec: number, endSec: number): string {
  const f = (v: number) => {
    const t = Math.round(v);
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  };
  return `${f(startSec)} – ${f(endSec)}`;
}

export const SceneInspector: React.FC<SceneInspectorProps> = ({
  project,
  parts,
  selectedSceneId,
  regeneratingSceneId,
  regeneratingArtSceneId,
  regeneratingVideoSceneId,
  isExporting,
  viralHooks,
  isGeneratingHooks,
  onSelectScene,
  onUpdateScene,
  onAddScene,
  onDuplicateScene,
  onMoveScene,
  onDeleteScene,
  onTogglePartBreak,
  onExportPart,
  onUpdateCliffhanger,
  onRegenerateSceneVoice,
  onRegenerateSceneArt,
  onRegenerateSceneVideo,
  onGenerateHooks,
  onApplyHook,
}) => {
  const [editorTab, setEditorTab] = useState<'scene' | 'characters'>('scene');
  const [activeCharIdx, setActiveCharIdx] = useState(0);
  const [showHooksPanel, setShowHooksPanel] = useState(false);

  const { entries, totalDurationSec } = useMemo(
    () => buildTimeline({ ...project, cliffhangerText: '' }),
    [project],
  );
  const selectedEntry = entries.find((e) => e.scene.id === selectedSceneId) || entries[0];
  const selectedScene = selectedEntry?.scene;
  const isFirstScene = selectedEntry ? selectedEntry.index === 0 : true;
  const isLastScene = selectedEntry ? selectedEntry.index === entries.length - 1 : true;

  const partStartMap = useMemo(() => {
    const map = new Map<number, VideoSegment>();
    for (const p of parts) {
      map.set(p.sceneStartIndex, p);
    }
    return map;
  }, [parts]);

  const chars = selectedScene?.characters || [];
  const safeCharIdx = chars.length > 0 ? Math.min(activeCharIdx, chars.length - 1) : 0;
  const activeChar = chars[safeCharIdx];

  const updateCharacter = (idx: number, patch: Partial<SceneCharacter>) => {
    if (!selectedScene) return;
    const nextChars = selectedScene.characters.map((c, i) => (i === idx ? { ...c, ...patch } : c));
    onUpdateScene(selectedScene.id, { characters: nextChars });
  };

  const handleAddCharacter = () => {
    if (!selectedScene || selectedScene.characters.length >= 3) return;
    const count = selectedScene.characters.length;
    const defaultX = count === 0 ? 0.5 : count === 1 ? 0.72 : 0.28;
    const newChar: SceneCharacter = {
      id: `char_${Date.now()}`,
      label: `Perso ${count + 1}`,
      costume: 'civilian',
      hat: 'none',
      pose: 'idle_talk',
      expression: 'determined',
      x: defaultX,
      y: 0.79,
      scale: 0.95,
      facing: defaultX > 0.55 ? 'left' : 'right',
    };
    onUpdateScene(selectedScene.id, {
      characters: [...selectedScene.characters, newChar],
    });
    setActiveCharIdx(count);
  };

  const handleDeleteCharacter = (idx: number) => {
    if (!selectedScene) return;
    const next = selectedScene.characters.filter((_, i) => i !== idx);
    onUpdateScene(selectedScene.id, { characters: next });
    setActiveCharIdx(Math.max(0, idx - 1));
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header + Scene Management Controls */}
      <div className="flex items-start justify-between gap-3 pb-3 border-b border-white/8">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-white">02. Storyboard & personnages</h2>
          <p className="text-xs text-slate-400 mt-0.5 font-mono tabular-nums">
            {project.scenes.length} plans · {fmtRange(0, totalDurationSec)} ·{' '}
            {parts.length > 1 ? `${parts.length} parts` : '1 part'} · {project.language.toUpperCase()}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setShowHooksPanel((prev) => !prev);
            if (viralHooks.length === 0 && !isGeneratingHooks) {
              onGenerateHooks();
            }
          }}
          disabled={isGeneratingHooks}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-[#1D2333] hover:bg-[#273046] border border-white/10 rounded-lg transition-colors whitespace-nowrap shrink-0"
          title="Générer 3 accroches virales pour les 3 premières secondes (Plan 01)"
        >
          {isGeneratingHooks ? (
            <Loader2 className="w-3 h-3 animate-spin text-[#FF4D3D]" />
          ) : (
            <Sparkles className="w-3 h-3 text-[#FF4D3D]" />
          )}
          Hooks 0–3s
        </button>
      </div>

      {/* Collapsible 0-3s Viral Hooks A/B Lab */}
      {showHooksPanel && (
        <div className="mt-3 p-3 bg-[#0B0D12] border border-white/10 rounded-lg flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-white">
              3 accroches virales 0–3s (Plan 01 · FR + EN)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onGenerateHooks}
                disabled={isGeneratingHooks}
                className="text-[11px] font-medium text-[#FF4D3D] hover:text-[#FF7063] disabled:opacity-50 whitespace-nowrap"
              >
                {isGeneratingHooks ? 'Génération...' : 'Regénérer'}
              </button>
              <button
                type="button"
                onClick={() => setShowHooksPanel(false)}
                className="text-[11px] text-slate-400 hover:text-white"
              >
                Fermer
              </button>
            </div>
          </div>

          {isGeneratingHooks && viralHooks.length === 0 ? (
            <p className="text-xs text-slate-400 py-2">
              Analyse de l’histoire pour formuler 3 accroches à forte rétention...
            </p>
          ) : viralHooks.length === 0 ? (
            <p className="text-xs text-slate-400 py-1">
              Cliquez sur « Regénérer » pour obtenir 3 variantes d’ouverture.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {viralHooks.map((hook) => (
                <div
                  key={hook.id}
                  className="p-2.5 bg-[#131722] border border-white/8 rounded-lg flex flex-col gap-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-amber-300">{hook.angle}</span>
                    <button
                      type="button"
                      onClick={() => onApplyHook(hook)}
                      className="px-2 py-1 text-[11px] font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      Appliquer Plan 01
                    </button>
                  </div>
                  <p className="text-xs text-slate-100 leading-snug">
                    « {project.language === 'en' ? hook.narrationEn : hook.narrationFr} »
                  </p>
                  {hook.reason && <p className="text-[11px] text-slate-400">{hook.reason}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Scene List Management Bar */}
      {selectedScene && (
        <div className="flex items-center justify-between gap-1.5 pt-2.5 pb-1.5">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => onAddScene(selectedScene.id)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-white/8 hover:bg-white/14 rounded-md transition-colors whitespace-nowrap"
              title="Ajouter un nouveau plan après le plan sélectionné"
            >
              <Plus className="w-3 h-3" />
              Plan
            </button>
            <button
              type="button"
              onClick={() => onDuplicateScene(selectedScene.id)}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-300 bg-white/6 hover:bg-white/12 rounded-md transition-colors whitespace-nowrap"
              title="Dupliquer ce plan"
            >
              <CopyPlus className="w-3 h-3" />
              Dupliquer
            </button>
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={isFirstScene}
              onClick={() => onMoveScene(selectedScene.id, 'up')}
              aria-label="Monter le plan"
              className="p-1 text-slate-300 hover:text-white bg-white/6 hover:bg-white/12 disabled:opacity-30 rounded-md transition-colors"
            >
              <ArrowUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={isLastScene}
              onClick={() => onMoveScene(selectedScene.id, 'down')}
              aria-label="Descendre le plan"
              className="p-1 text-slate-300 hover:text-white bg-white/6 hover:bg-white/12 disabled:opacity-30 rounded-md transition-colors"
            >
              <ArrowDown className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={project.scenes.length <= 1}
              onClick={() => onDeleteScene(selectedScene.id)}
              aria-label="Supprimer ce plan"
              className="p-1 text-slate-400 hover:text-red-400 bg-white/6 hover:bg-red-500/15 disabled:opacity-30 rounded-md transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Scannable Scene List Grouped by 1-Minute Parts */}
      <div className="max-h-[250px] overflow-y-auto pr-1">
        {entries.map((entry) => {
          const active = entry.scene.id === selectedScene?.id;
          const partHeader = parts.length > 1 ? partStartMap.get(entry.index) : undefined;

          return (
            <React.Fragment key={entry.scene.id}>
              {partHeader && (
                <div className="sticky top-0 z-10 bg-[#131722]/95 backdrop-blur py-1.5 px-2 mt-1 first:mt-0 border-y border-white/8 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-200 font-mono tabular-nums">
                    Partie {partHeader.partNumber} · {fmtRange(partHeader.startSec, partHeader.endSec)}
                  </span>
                  <button
                    type="button"
                    disabled={isExporting}
                    onClick={() => onExportPart(partHeader.partNumber - 1)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#FF4D3D] hover:text-[#FF7063] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    Part {partHeader.partNumber} ({project.language.toUpperCase()})
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => onSelectScene(entry.scene.id, entry.startSec)}
                className={`w-full text-left py-2 px-2.5 rounded-lg transition-colors flex flex-col gap-0.5 border-b border-white/5 ${
                  active ? 'bg-white/10' : 'hover:bg-white/5'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className={`font-medium truncate ${active ? 'text-white' : 'text-slate-200'}`}>
                    {String(entry.index + 1).padStart(2, '0')}. {entry.scene.beatLabel}
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
                    {entry.durationSec.toFixed(1)}s
                    {entry.scene.imageQuality
                      ? ` · QA ${entry.scene.imageQuality.scores.totalScore}`
                      : entry.scene.imageUrl
                        ? ' · Img'
                        : entry.scene.customSvgUrl
                          ? ' · IA'
                          : ''}
                    {entry.scene.videoUrl ? ' · Vid' : ''}
                    {entry.scene.audioUrl || entry.scene.audioBase64 ? ' · Audio' : ''}
                  </span>
                </div>
                <p className="text-xs text-slate-400 line-clamp-1">{entry.scene.narration}</p>
              </button>
            </React.Fragment>
          );
        })}
      </div>

      {/* Selected Scene Editor with Plan | Personnages Switcher */}
      {selectedScene && (
        <div className="mt-4 pt-4 border-t border-white/10 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            {/* Sub-tabs: Plan vs Personnages */}
            <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#0B0D12] border border-white/8 rounded-lg">
              <button
                type="button"
                onClick={() => setEditorTab('scene')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  editorTab === 'scene' ? 'bg-[#1D2333] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Plan {String(selectedEntry.index + 1).padStart(2, '0')}
              </button>
              <button
                type="button"
                onClick={() => setEditorTab('characters')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  editorTab === 'characters'
                    ? 'bg-[#1D2333] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Users className="w-3 h-3" />
                Personnages ({chars.length})
              </button>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {!isLastScene && (
                <button
                  type="button"
                  onClick={() => onTogglePartBreak(selectedScene.id)}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    selectedScene.partBreakAfter
                      ? 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                      : 'bg-white/8 text-slate-300 hover:bg-white/14'
                  }`}
                  title="Placer ou retirer une coupure d'épisode après ce plan"
                >
                  <Scissors className="w-3 h-3" />
                  {selectedScene.partBreakAfter ? 'Retirer' : 'Couper'}
                </button>
              )}
              <button
                type="button"
                onClick={() => onRegenerateSceneArt(selectedScene.id)}
                disabled={regeneratingArtSceneId === selectedScene.id}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-white/8 hover:bg-white/14 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {regeneratingArtSceneId === selectedScene.id ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ImageIcon className="w-3 h-3" />
                )}
                {project.visualStyle && project.visualStyle !== 'stickman_2_5d' ? 'Image IA' : 'Décor'}
              </button>
              {onRegenerateSceneVideo && project.visualStyle && project.visualStyle !== 'stickman_2_5d' && (
                <button
                  type="button"
                  onClick={() => onRegenerateSceneVideo(selectedScene.id)}
                  disabled={regeneratingVideoSceneId === selectedScene.id || !selectedScene.imageAssetId}
                  title="Animer cette image via Image-to-Video IA"
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-white/8 hover:bg-white/14 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {regeneratingVideoSceneId === selectedScene.id ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Clapperboard className="w-3 h-3" />
                  )}
                  Animer
                </button>
              )}
              <button
                type="button"
                onClick={() => onRegenerateSceneVoice(selectedScene.id)}
                disabled={regeneratingSceneId === selectedScene.id}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-white/8 hover:bg-white/14 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {regeneratingSceneId === selectedScene.id ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Mic className="w-3 h-3" />
                )}
                Voix
              </button>
            </div>
          </div>

          {editorTab === 'scene' ? (
            <>
              {/* V2 Multimodal Visual QA Score Summary */}
              {selectedScene.imageQuality && (
                <div
                  className={`p-2.5 rounded-lg border text-[11px] space-y-1 ${
                    selectedScene.imageQuality.passed
                      ? 'bg-emerald-950/25 border-emerald-500/25 text-emerald-200'
                      : 'bg-amber-950/30 border-amber-500/30 text-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between font-mono tabular-nums font-semibold">
                    <span>
                      Contrôle qualité visuel : {selectedScene.imageQuality.scores.totalScore}/100
                    </span>
                    <span>
                      {selectedScene.imageQuality.passed
                        ? 'Validé'
                        : 'Correction manuelle recommandée'}
                    </span>
                  </div>
                  <p className="text-[10px] opacity-85 font-mono">
                    Récit {selectedScene.imageQuality.scores.narrativeMatch}/30 · Perso{' '}
                    {selectedScene.imageQuality.scores.characterConsistency}/20 · Décor{' '}
                    {selectedScene.imageQuality.scores.settingMatch}/15 · Objets{' '}
                    {selectedScene.imageQuality.scores.objectsMatch}/15
                  </p>
                  {selectedScene.imageQuality.issues.length > 0 && (
                    <p className="text-[10px] opacity-90">
                      Points à corriger : {selectedScene.imageQuality.issues.slice(0, 2).join(' ; ')}
                    </p>
                  )}
                </div>
              )}

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">
                  Narration & sous-titres ({project.language.toUpperCase()})
                </span>
                <textarea
                  rows={2}
                  value={selectedScene.narration}
                  onChange={(e) => onUpdateScene(selectedScene.id, { narration: e.target.value })}
                  className="w-full px-3 py-2 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D] resize-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-[11px] text-slate-400">
                  Prompt visuel détaillé du plan (sans limite de 320 caractères)
                </span>
                <textarea
                  rows={3}
                  value={selectedScene.visualPrompt || ''}
                  onChange={(e) => onUpdateScene(selectedScene.id, { visualPrompt: e.target.value })}
                  placeholder="Décrivez précisément l’action, les personnages, le décor, les objets et la lumière..."
                  className="w-full px-2.5 py-2 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D] placeholder:text-slate-600 resize-y"
                />
              </label>

              {project.visualStyle && project.visualStyle !== 'stickman_2_5d' && (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-400">
                    Prompt d’animation vidéo IA (Image-to-Video)
                  </span>
                  <input
                    type="text"
                    value={selectedScene.animationPrompt || ''}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, { animationPrompt: e.target.value })
                    }
                    placeholder="Ex: Slow dolly-in as dust motes drift through shafts of golden light..."
                    className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D] placeholder:text-slate-600"
                  />
                </label>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-400">Décor 3D de secours</span>
                  <select
                    value={selectedScene.environment}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, { environment: e.target.value as EnvironmentType })
                    }
                    className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                  >
                    {Object.entries(ENV_LABELS).map(([k, lbl]) => (
                      <option key={k} value={k}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-400">Particules / Ambiance</span>
                  <select
                    value={selectedScene.ambientParticles || 'none'}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, {
                        ambientParticles: e.target.value as AmbientParticles,
                      })
                    }
                    className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                  >
                    {PARTICLES_OPTIONS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-400">Caméra</span>
                  <select
                    value={selectedScene.camera}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, { camera: e.target.value as CameraMove })
                    }
                    className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                  >
                    {CAMERA_OPTIONS.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-400">Effet BD</span>
                  <select
                    value={selectedScene.effect}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, { effect: e.target.value as ComicEffect })
                    }
                    className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                  >
                    {EFFECT_OPTIONS.map((ef) => (
                      <option key={ef.id} value={ef.id}>
                        {ef.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-1 col-span-2">
                  <span className="text-[11px] text-slate-400">Bruitage (SFX)</span>
                  <select
                    value={selectedScene.sfx}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, { sfx: e.target.value as SfxType })
                    }
                    className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                  >
                    {SFX_OPTIONS.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {selectedScene.prop.type !== 'none' && (
                <label className="flex flex-col gap-1">
                  <span className="text-[11px] text-slate-400">Texte dans le décor</span>
                  <input
                    type="text"
                    value={selectedScene.prop.primaryText}
                    onChange={(e) =>
                      onUpdateScene(selectedScene.id, {
                        prop: { ...selectedScene.prop, primaryText: e.target.value },
                      })
                    }
                    className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                  />
                </label>
              )}
            </>
          ) : (
            /* Full Stickman Character Editor */
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1 flex-wrap">
                  {chars.map((c, idx) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setActiveCharIdx(idx)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        safeCharIdx === idx
                          ? 'bg-[#FF4D3D] text-white'
                          : 'bg-[#0B0D12] text-slate-300 hover:text-white border border-white/8'
                      }`}
                    >
                      {c.label || `Perso ${idx + 1}`}
                    </button>
                  ))}
                  {chars.length < 3 && (
                    <button
                      type="button"
                      onClick={handleAddCharacter}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-200 bg-white/8 hover:bg-white/14 rounded-md transition-colors whitespace-nowrap"
                    >
                      <UserPlus className="w-3 h-3" />
                      Ajouter
                    </button>
                  )}
                </div>

                {activeChar && (
                  <button
                    type="button"
                    onClick={() => handleDeleteCharacter(safeCharIdx)}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-red-400 transition-colors whitespace-nowrap"
                  >
                    <Trash2 className="w-3 h-3" />
                    Retirer
                  </button>
                )}
              </div>

              {!activeChar ? (
                <div className="py-5 text-center border border-dashed border-white/10 rounded-lg">
                  <p className="text-xs text-slate-400">Aucun personnage dans ce plan.</p>
                  <button
                    type="button"
                    onClick={handleAddCharacter}
                    className="mt-2.5 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-[#FF4D3D] hover:bg-[#E84132] rounded-lg transition-colors"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    Ajouter un stickman
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-slate-400">Nom / Rôle</span>
                      <input
                        type="text"
                        value={activeChar.label}
                        onChange={(e) => updateCharacter(safeCharIdx, { label: e.target.value })}
                        className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                      />
                    </label>

                    <div className="flex flex-col gap-1">
                      <span className="text-[11px] text-slate-400">Orientation</span>
                      <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#0B0D12] border border-white/10 rounded-lg">
                        <button
                          type="button"
                          onClick={() => updateCharacter(safeCharIdx, { facing: 'left' })}
                          className={`py-1 text-[11px] font-medium rounded transition-colors ${
                            activeChar.facing === 'left'
                              ? 'bg-[#1D2333] text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Gauche
                        </button>
                        <button
                          type="button"
                          onClick={() => updateCharacter(safeCharIdx, { facing: 'right' })}
                          className={`py-1 text-[11px] font-medium rounded transition-colors ${
                            activeChar.facing === 'right'
                              ? 'bg-[#1D2333] text-white'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Droite
                        </button>
                      </div>
                    </div>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-slate-400">Costume</span>
                      <select
                        value={activeChar.costume}
                        onChange={(e) =>
                          updateCharacter(safeCharIdx, {
                            costume: e.target.value as CharacterCostume,
                          })
                        }
                        className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                      >
                        {COSTUME_OPTIONS.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-slate-400">Chapeau / Casque</span>
                      <select
                        value={activeChar.hat}
                        onChange={(e) =>
                          updateCharacter(safeCharIdx, { hat: e.target.value as HatType })
                        }
                        className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                      >
                        {HAT_OPTIONS.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-slate-400">Action / Pose</span>
                      <select
                        value={activeChar.pose}
                        onChange={(e) =>
                          updateCharacter(safeCharIdx, { pose: e.target.value as CharacterPose })
                        }
                        className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                      >
                        {POSE_OPTIONS.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] text-slate-400">Expression</span>
                      <select
                        value={activeChar.expression}
                        onChange={(e) =>
                          updateCharacter(safeCharIdx, {
                            expression: e.target.value as CharacterExpression,
                          })
                        }
                        className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
                      >
                        {EXPRESSION_OPTIONS.map((ex) => (
                          <option key={ex.id} value={ex.id}>
                            {ex.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Live Position & Scale Sliders */}
                  <div className="grid grid-cols-3 gap-2.5 pt-1 text-[11px] text-slate-400">
                    <label className="flex flex-col gap-1">
                      <span className="flex justify-between">
                        <span>Pos X</span>
                        <span className="font-mono tabular-nums text-slate-300">
                          {Math.round(activeChar.x * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.16}
                        max={0.84}
                        step={0.02}
                        value={activeChar.x}
                        onChange={(e) => updateCharacter(safeCharIdx, { x: Number(e.target.value) })}
                        className="accent-[#FF4D3D] h-1 cursor-pointer"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="flex justify-between">
                        <span>Pos Y</span>
                        <span className="font-mono tabular-nums text-slate-300">
                          {Math.round(activeChar.y * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.58}
                        max={0.88}
                        step={0.02}
                        value={activeChar.y}
                        onChange={(e) => updateCharacter(safeCharIdx, { y: Number(e.target.value) })}
                        className="accent-[#FF4D3D] h-1 cursor-pointer"
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="flex justify-between">
                        <span>Taille</span>
                        <span className="font-mono tabular-nums text-slate-300">
                          {Math.round(activeChar.scale * 100)}%
                        </span>
                      </span>
                      <input
                        type="range"
                        min={0.65}
                        max={1.4}
                        step={0.05}
                        value={activeChar.scale}
                        onChange={(e) =>
                          updateCharacter(safeCharIdx, { scale: Number(e.target.value) })
                        }
                        className="accent-[#FF4D3D] h-1 cursor-pointer"
                      />
                    </label>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Cliffhanger CTA Editor (when multi-part series) */}
      {parts.length > 1 && (
        <div className="mt-4 pt-4 border-t border-white/8">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-slate-400">
              Carton fin Partie 1 ({project.language.toUpperCase()})
            </span>
            <input
              type="text"
              value={project.cliffhangerText || ''}
              onChange={(e) => onUpdateCliffhanger(e.target.value)}
              placeholder={
                project.language === 'fr' ? 'ABONNE-TOI POUR LA PARTIE 2' : 'FOLLOW FOR PART 2'
              }
              className="px-2.5 py-1.5 text-xs text-slate-100 bg-[#0B0D12] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D]"
            />
          </label>
        </div>
      )}
    </div>
  );
};
