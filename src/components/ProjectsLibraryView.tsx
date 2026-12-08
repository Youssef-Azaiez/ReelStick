import React, { useMemo, useState } from 'react';
import { Copy, FolderOpen, Save, Search, Trash2 } from 'lucide-react';
import { buildTimeline, computeParts } from '../engine/renderer';
import { VideoProject } from '../types/video';

interface ProjectsLibraryViewProps {
  projects: VideoProject[];
  activeProjectId: string;
  onSaveCurrentProject: () => void;
  onOpenProject: (project: VideoProject) => void;
  onDuplicateProject: (project: VideoProject) => void;
  onDeleteProject: (projectId: string) => void;
  onBackToStudio: () => void;
}

type FormatFilter = 'all' | 'series' | 'full60';

function formatDuration(sec: number): string {
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatUpdatedDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export const ProjectsLibraryView: React.FC<ProjectsLibraryViewProps> = ({
  projects,
  activeProjectId,
  onSaveCurrentProject,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onBackToStudio,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return projects.filter((p) => {
      if (formatFilter === 'series' && p.format !== 'series') return false;
      if (formatFilter === 'full60' && p.format !== 'full60') return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.sourceStory || '').toLowerCase().includes(q) ||
        (p.caption || '').toLowerCase().includes(q)
      );
    });
  }, [projects, searchQuery, formatFilter]);

  return (
    <section className="max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-white/8">
        <div>
          <h1
            className="text-2xl font-bold text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            Mes projets sauvegardés
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Bibliothèque locale rapide dans votre navigateur · {projects.length} projet
            {projects.length > 1 ? 's' : ''} enregistré{projects.length > 1 ? 's' : ''}.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onSaveCurrentProject}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] rounded-lg transition-colors whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5" />
            Enregistrer le projet actuel
          </button>
          <button
            type="button"
            onClick={onBackToStudio}
            className="text-xs font-medium text-slate-300 hover:text-white whitespace-nowrap"
          >
            Retour à l’atelier
          </button>
        </div>
      </div>

      {/* Search & Format Filter Bar */}
      <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Rechercher par titre ou résumé..."
            className="w-full bg-[#131722] border border-white/10 rounded-lg pl-9 pr-3 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#FF4D3D]"
          />
        </div>

        <div className="inline-flex bg-[#131722] border border-white/10 rounded-lg p-0.5 self-start sm:self-auto">
          {(
            [
              { id: 'all', label: 'Tous' },
              { id: 'series', label: 'Séries 2 min+' },
              { id: 'full60', label: 'Vidéos 1 min' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFormatFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                formatFilter === tab.id
                  ? 'bg-[#1D2333] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Project List or Clean Empty State */}
      {filtered.length === 0 ? (
        <div className="mt-8 bg-[#131722] border border-white/8 rounded-xl p-10 text-center">
          <FolderOpen className="w-7 h-7 text-slate-500 mx-auto mb-3" />
          <h2 className="text-sm font-semibold text-white">
            {projects.length === 0
              ? 'Aucun projet sauvegardé pour le moment'
              : 'Aucun projet ne correspond à votre filtre'}
          </h2>
          <p className="text-xs text-slate-400 mt-1.5 max-w-md mx-auto">
            {projects.length === 0
              ? 'Enregistrez votre histoire actuelle ou générez une nouvelle vidéo pour retrouver toutes vos séries ici en un clic.'
              : 'Essayez un autre mot-clé ou réinitialisez le filtre de format.'}
          </p>
          {projects.length === 0 && (
            <button
              type="button"
              onClick={onSaveCurrentProject}
              className="mt-5 inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#FF4D3D] hover:bg-[#E84132] rounded-lg transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              Sauvegarder le projet actuel
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-white/8 mt-4">
          {filtered.map((proj) => {
            const { totalDurationSec } = buildTimeline({ ...proj, cliffhangerText: '' });
            const pParts = computeParts(proj);
            const isCurrent = proj.id === activeProjectId;
            const hasFr = proj.language === 'fr' || Boolean(proj.localizedMeta?.fr);
            const hasEn = proj.language === 'en' || Boolean(proj.localizedMeta?.en);
            const langLabel = hasFr && hasEn ? 'FR / EN' : proj.language.toUpperCase();

            return (
              <div
                key={proj.id}
                className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2.5 flex-wrap">
                    <h3 className="text-base font-semibold text-white truncate">{proj.title}</h3>
                    {isCurrent && (
                      <span className="text-[11px] font-semibold text-[#FF4D3D]">En cours</span>
                    )}
                  </div>

                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs text-slate-400 mt-1 font-mono tabular-nums">
                    <span>{langLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {pParts.length > 1
                        ? `Série ${pParts.length} parties (~1 min)`
                        : 'Vidéo 1 min'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{proj.scenes.length} plans</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDuration(totalDurationSec)}</span>
                    {(proj.updatedAt || proj.createdAt) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatUpdatedDate(proj.updatedAt || proj.createdAt)}</span>
                      </>
                    )}
                  </div>

                  {proj.sourceStory && (
                    <p className="text-xs text-slate-300 mt-2 line-clamp-2 leading-relaxed max-w-2xl">
                      {proj.sourceStory}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0 self-start sm:self-center">
                  <button
                    type="button"
                    onClick={() => onOpenProject(proj)}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-[#1D2333] hover:bg-[#273046] border border-white/10 rounded-lg transition-colors whitespace-nowrap"
                  >
                    Ouvrir
                  </button>
                  <button
                    type="button"
                    onClick={() => onDuplicateProject(proj)}
                    title="Dupliquer le projet"
                    className="p-2 text-slate-400 hover:text-white bg-[#131722] hover:bg-[#1D2333] border border-white/10 rounded-lg transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  {confirmDeleteId === proj.id ? (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteProject(proj.id);
                        setConfirmDeleteId(null);
                      }}
                      onBlur={() => setConfirmDeleteId(null)}
                      className="px-2.5 py-2 text-xs font-semibold text-red-200 bg-red-950/70 hover:bg-red-900/70 border border-red-500/40 rounded-lg transition-colors whitespace-nowrap"
                    >
                      Confirmer
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(proj.id)}
                      title="Supprimer le projet"
                      className="p-2 text-slate-400 hover:text-red-400 bg-[#131722] hover:bg-red-950/30 border border-white/10 rounded-lg transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
