import React, { useMemo, useRef, useState } from 'react';
import { Check, Loader2, Play, Square, Upload } from 'lucide-react';
import { FREE_MUSIC_TRACKS, MusicCategory } from '../data/musicLibrary';

interface MusicBankViewProps {
  selectedTrackId: string;
  customMusicName?: string;
  previewingTrackId: string | null;
  loadingTrackId: string | null;
  onSelectTrack: (trackId: string) => void;
  onTogglePreview: (trackId: string) => void;
  onUploadCustomMusic: (file: File) => void;
  onBackToStudio: () => void;
}

const CATEGORIES: { id: MusicCategory; label: string }[] = [
  { id: 'all', label: 'Toutes les pistes' },
  { id: 'quirky_tension', label: 'Malin / Comique' },
  { id: 'adventure', label: 'Aventure' },
  { id: 'pirate_march', label: 'Pirate / Histoire' },
  { id: 'dramatic_pulse', label: 'Dramatique' },
];

export const MusicBankView: React.FC<MusicBankViewProps> = ({
  selectedTrackId,
  customMusicName,
  previewingTrackId,
  loadingTrackId,
  onSelectTrack,
  onTogglePreview,
  onUploadCustomMusic,
  onBackToStudio,
}) => {
  const [category, setCategory] = useState<MusicCategory>('all');
  const [query, setQuery] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return FREE_MUSIC_TRACKS.filter((t) => {
      if (category !== 'all' && t.category !== category) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.mood.toLowerCase().includes(q) ||
        t.categoryLabel.toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  return (
    <section className="max-w-4xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-4 pb-5 border-b border-white/8">
        <div>
          <h1 className="text-2xl font-bold text-white">Banque de sons gratuits</h1>
          <p className="text-sm text-slate-400 mt-1">
            Musiques de fond libres de droits (Kevin MacLeod · CC BY 4.0) prêtes pour TikTok, ou importez votre propre MP3.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onUploadCustomMusic(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-white/10 hover:bg-white/15 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Importer un MP3
          </button>
          <button
            type="button"
            onClick={onBackToStudio}
            className="text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap shrink-0"
          >
            Retour à l’atelier
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 mt-5">
        <div className="flex items-center gap-1 p-1 bg-[#131722] border border-white/8 rounded-lg overflow-x-auto">
          {CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                category === cat.id ? 'bg-[#1D2333] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Rechercher une ambiance..."
          className="w-full md:w-60 px-3 py-2 text-xs text-white bg-[#131722] border border-white/10 rounded-lg focus:outline-none focus:border-[#FF4D3D] placeholder:text-slate-500"
        />
      </div>

      {/* Custom Uploaded Track Row if present */}
      {customMusicName && (
        <div className="mt-4 py-3.5 px-4 bg-[#131722] border border-white/10 rounded-lg flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">{customMusicName}</p>
            <p className="text-xs text-slate-400 mt-0.5">Fichier audio personnel importé</p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onTogglePreview('custom')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/8 hover:bg-white/14 rounded-md transition-colors whitespace-nowrap"
            >
              {previewingTrackId === 'custom' ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              {previewingTrackId === 'custom' ? 'Stop' : 'Écouter'}
            </button>
            <button
              type="button"
              onClick={() => onSelectTrack('custom')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                selectedTrackId === 'custom'
                  ? 'bg-[#FF4D3D] text-white'
                  : 'bg-[#1D2333] text-slate-200 hover:bg-[#273046]'
              }`}
            >
              {selectedTrackId === 'custom' && <Check className="w-3.5 h-3.5" />}
              {selectedTrackId === 'custom' ? 'Active' : 'Utiliser'}
            </button>
          </div>
        </div>
      )}

      {/* Clean Track Table Rows */}
      <div className="mt-4 divide-y divide-white/8 border-t border-b border-white/8">
        <div className="py-3.5 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-slate-200">Sans musique de fond</p>
            <p className="text-xs text-slate-400 mt-0.5">Voix off IA et bruitages uniquement</p>
          </div>
          <button
            type="button"
            onClick={() => onSelectTrack('none')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              selectedTrackId === 'none'
                ? 'bg-[#FF4D3D] text-white'
                : 'bg-[#131722] text-slate-300 border border-white/10 hover:text-white'
            }`}
          >
            {selectedTrackId === 'none' && <Check className="w-3.5 h-3.5" />}
            {selectedTrackId === 'none' ? 'Active' : 'Choisir'}
          </button>
        </div>

        {filtered.map((track) => {
          const isSelected = selectedTrackId === track.id;
          const isPreviewing = previewingTrackId === track.id;
          const isLoading = loadingTrackId === track.id;

          return (
            <div
              key={track.id}
              className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">{track.title}</span>
                  <span className="text-xs text-slate-500" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-xs text-slate-400">{track.artist}</span>
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-400 mt-0.5 flex-wrap">
                  <span>{track.categoryLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{track.mood}</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-300">{track.license}</span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onTogglePreview(track.id)}
                  disabled={isLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-white/8 hover:bg-white/14 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  {isLoading ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : isPreviewing ? (
                    <Square className="w-3 h-3" />
                  ) : (
                    <Play className="w-3 h-3" />
                  )}
                  {isPreviewing ? 'Stop' : 'Écouter'}
                </button>
                <button
                  type="button"
                  onClick={() => onSelectTrack(track.id)}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#FF4D3D] text-white'
                      : 'bg-[#1D2333] text-slate-200 hover:bg-[#273046]'
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5" />}
                  {isSelected ? 'Sélectionnée' : 'Choisir'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-[11px] text-slate-500 mt-4">
        Pistes gratuites libres de droits (Licence Creative Commons Attribution 4.0 · Kevin MacLeod, incompetech.com).
      </p>
    </section>
  );
};
