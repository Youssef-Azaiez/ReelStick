import React, { useEffect, useState } from 'react';
import { Download, Image as ImageIcon, MapPin, Music, Sparkles, Users } from 'lucide-react';
import { DEMO_PRESETS } from '../data/presets';
import { buildTimeline, computeParts } from '../engine/renderer';
import { MediaAssetRecord } from '../types/media';
import { VideoProject } from '../types/video';
import { MusicBankView } from './MusicBankView';

interface AssetsViewProps {
  activeProject: VideoProject;
  selectedTrackId: string;
  customMusicName?: string;
  previewingTrackId: string | null;
  loadingTrackId: string | null;
  onSelectTrack: (trackId: string) => void;
  onTogglePreview: (trackId: string) => void;
  onUploadCustomMusic: (file: File) => void;
  onLoadPreset: (preset: VideoProject) => void;
  onBackToStudio: () => void;
}

type AssetTab = 'bible' | 'media' | 'music' | 'presets';

export const AssetsView: React.FC<AssetsViewProps> = ({
  activeProject,
  selectedTrackId,
  customMusicName,
  previewingTrackId,
  loadingTrackId,
  onSelectTrack,
  onTogglePreview,
  onUploadCustomMusic,
  onLoadPreset,
  onBackToStudio,
}) => {
  const [tab, setTab] = useState<AssetTab>('bible');
  const [assets, setAssets] = useState<MediaAssetRecord[]>([]);

  useEffect(() => {
    fetch('/api/assets')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.assets)) setAssets(d.assets);
      })
      .catch(() => {});
  }, [tab]);

  const visualAssets = assets.filter(
    (a) =>
      a.kind === 'image' ||
      a.kind === 'video' ||
      a.kind === 'scene_image' ||
      a.kind === 'character_ref' ||
      a.kind === 'scene_video',
  );
  const bible = activeProject.storyBible;

  return (
    <div className="max-w-5xl mx-auto py-4 sm:py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Ressources & Bibliothèque
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Personnages, décors de votre Visual Bible, images générées, banque musicale gratuite et modèles prêts à l’emploi.
        </p>
      </div>

      {/* Clean Segmented Tabs */}
      <div className="flex items-center gap-6 border-b border-slate-200 dark:border-white/8 overflow-x-auto">
        {(
          [
            { id: 'bible', label: 'Visual Bible', icon: Users },
            { id: 'media', label: `Médias générés (${visualAssets.length})`, icon: ImageIcon },
            { id: 'music', label: 'Banque musicale', icon: Music },
            { id: 'presets', label: 'Modèles viraux', icon: Sparkles },
          ] as Array<{ id: AssetTab; label: string; icon: React.FC<{ className?: string }> }>
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`pb-3 text-xs font-semibold inline-flex items-center gap-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'text-slate-900 dark:text-white border-[#FF4D3D]'
                  : 'text-slate-500 dark:text-slate-400 border-transparent hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {item.label}
            </button>
          );
        })}
      </div>

      {tab === 'bible' && (
        <div className="space-y-6">
          {!bible ? (
            <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-10 text-center">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Aucune Visual Bible active sur ce projet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Générez une histoire depuis l’onglet Créer pour créer automatiquement vos fiches personnages et décors persistants.
              </p>
            </div>
          ) : (
            <>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#FF4D3D]" />
                  Personnages persistants ({bible.characters.length})
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {bible.characters.map((ch) => (
                    <div
                      key={ch.characterId}
                      className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-4 flex gap-4"
                    >
                      {ch.referenceImageUrl && (
                        <img
                          src={ch.referenceImageUrl}
                          alt={ch.name}
                          className="w-20 h-28 object-cover rounded-xl shrink-0 border border-slate-200 dark:border-white/10"
                        />
                      )}
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {ch.name}
                          </h3>
                          <span className="text-[11px] font-mono text-slate-400">
                            {ch.characterId}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {ch.role} · {ch.apparentAge}
                        </p>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          <span className="font-semibold">Tenue :</span> {ch.wardrobe}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          <span className="font-semibold">Traits :</span> {ch.face} · {ch.hairstyle}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-3 flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-[#FF4D3D]" />
                  Lieux & décors ({bible.locations.length})
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {bible.locations.map((loc) => (
                    <div
                      key={loc.locationId}
                      className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-4 space-y-1.5"
                    >
                      <div className="flex items-center justify-between">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                          {loc.name}
                        </h3>
                        <span className="text-[11px] font-mono text-slate-400">
                          {loc.locationId}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {loc.architecture} ({loc.era})
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Éclairage : {loc.lighting} · Ambiance : {loc.atmosphere}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'media' && (
        <div>
          {visualAssets.length === 0 ? (
            <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-10 text-center">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Aucun visuel IA enregistré sur le serveur
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Les images et clips vidéo générés par vos projets apparaîtront ici automatiquement.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4">
              {visualAssets.map((asset) => (
                <div
                  key={asset.assetId}
                  className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-xl overflow-hidden flex flex-col"
                >
                  <div className="aspect-[9/16] bg-slate-900 overflow-hidden">
                    {asset.kind === 'scene_video' || asset.kind === 'video' ? (
                      <video
                        src={asset.url}
                        controls
                        muted
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <img
                        src={asset.url}
                        alt={asset.filename}
                        className="w-full h-full object-cover"
                      />
                    )}
                  </div>
                  <div className="p-2.5 flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono text-slate-500 truncate">{asset.kind}</span>
                    <a
                      href={`${asset.url}?download=1`}
                      className="text-slate-700 dark:text-slate-200 hover:text-[#FF4D3D]"
                      title="Télécharger"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'music' && (
        <div className="bg-[#0B0D12] rounded-2xl p-6 border border-white/10">
          <MusicBankView
            selectedTrackId={selectedTrackId}
            customMusicName={customMusicName}
            previewingTrackId={previewingTrackId}
            loadingTrackId={loadingTrackId}
            onSelectTrack={onSelectTrack}
            onTogglePreview={onTogglePreview}
            onUploadCustomMusic={onUploadCustomMusic}
            onBackToStudio={onBackToStudio}
          />
        </div>
      )}

      {tab === 'presets' && (
        <div className="divide-y divide-slate-200 dark:divide-white/8 bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl px-6">
          {DEMO_PRESETS.map((preset) => {
            const { totalDurationSec: d } = buildTimeline({ ...preset, cliffhangerText: '' });
            const pParts = computeParts(preset);
            return (
              <div
                key={preset.id}
                className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {preset.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                    {preset.language.toUpperCase()} · {preset.scenes.length} plans · {Math.floor(d / 60)}:
                    {String(Math.round(d % 60)).padStart(2, '0')} · {pParts.length} partie(s)
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 line-clamp-2 max-w-2xl">
                    {preset.sourceStory}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onLoadPreset(preset)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-white dark:text-slate-900 hover:opacity-90 rounded-xl transition-opacity whitespace-nowrap shrink-0 self-start sm:self-center"
                >
                  Ouvrir dans le Studio
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
