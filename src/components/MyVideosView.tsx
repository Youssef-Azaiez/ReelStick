import React from 'react';
import {
  Clock,
  Copy,
  Download,
  Film,
  FolderOpen,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { buildTimeline, computeParts } from '../engine/renderer';
import { GenerationJob } from '../types/jobs';
import { VideoProject } from '../types/video';

interface MyVideosViewProps {
  serverProjects: VideoProject[];
  localProjects: VideoProject[];
  jobs: GenerationJob[];
  activeProjectId: string;
  onOpenProject: (project: VideoProject) => void;
  onDuplicateProject: (project: VideoProject, isServer: boolean) => void;
  onDeleteProject: (projectId: string, isServer: boolean) => void;
  onExportProject: (project: VideoProject) => void;
  onInspectJob: (jobId: string) => void;
  onCreateNew: () => void;
}

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export const MyVideosView: React.FC<MyVideosViewProps> = ({
  serverProjects,
  localProjects,
  jobs,
  activeProjectId,
  onOpenProject,
  onDuplicateProject,
  onDeleteProject,
  onExportProject,
  onInspectJob,
  onCreateNew,
}) => {
  // Merge server & local projects without duplicate IDs
  const serverIds = new Set(serverProjects.map((p) => p.id));
  const combined: Array<{ project: VideoProject; isServer: boolean }> = [
    ...serverProjects.map((project) => ({ project, isServer: true })),
    ...localProjects
      .filter((p) => !serverIds.has(p.id))
      .map((project) => ({ project, isServer: false })),
  ].sort(
    (a, b) =>
      (b.project.updatedAt || b.project.createdAt) - (a.project.updatedAt || a.project.createdAt),
  );

  const activeJobs = jobs.filter((j) => j.status === 'running' || j.status === 'failed' || j.status === 'paused');

  return (
    <div className="max-w-5xl mx-auto py-4 sm:py-6 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Mes vidéos
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Retrouvez vos projets persistés, dupliquez vos séries et exportez en MP4 9:16.
          </p>
        </div>
        <button
          type="button"
          onClick={onCreateNew}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold text-white bg-[#FF4D3D] hover:bg-[#E53E2F] rounded-xl transition-colors self-start sm:self-auto"
        >
          <Plus className="w-4 h-4" />
          Nouvelle vidéo
        </button>
      </div>

      {/* Active / Interrupted Async Jobs Banner */}
      {activeJobs.length > 0 && (
        <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-4 space-y-2.5">
          <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Productions récentes ({activeJobs.length})
          </p>
          <div className="divide-y divide-slate-100 dark:divide-white/6">
            {activeJobs.slice(0, 4).map((job) => (
              <div key={job.jobId} className="py-2.5 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Job {job.jobId.slice(-6)} · {job.visualStyle.replace(/_/g, ' ')} · {job.targetMinutes} min
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Statut : {job.status} · {job.progress}%
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectJob(job.jobId)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:text-white bg-slate-100 dark:bg-white/10 hover:bg-slate-200 dark:hover:bg-white/16 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Play className="w-3 h-3" />
                  Suivre / Reprendre
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Video Projects Grid */}
      {combined.length === 0 ? (
        <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-12 text-center">
          <Film className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            Aucune vidéo enregistrée pour le moment
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Lancez une première génération depuis l’onglet Créer.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {combined.map(({ project, isServer }) => {
            const { totalDurationSec } = buildTimeline({ ...project, cliffhangerText: '' });
            const parts = computeParts(project);
            const coverUrl =
              project.coverImageUrl || project.scenes.find((s) => s.imageUrl)?.imageUrl;
            const dateStr = new Date(project.updatedAt || project.createdAt).toLocaleDateString(
              'fr-FR',
              { day: '2-digit', month: 'short' },
            );
            const isActive = project.id === activeProjectId;

            return (
              <div
                key={project.id}
                className={`rs-card bg-white dark:bg-[#131722] border rounded-2xl overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 ${
                  isActive
                    ? 'border-slate-900 dark:border-white ring-1 ring-slate-900/10 dark:ring-white/15'
                    : 'border-slate-200 dark:border-white/8 hover:border-slate-300 dark:hover:border-white/20'
                }`}
              >
                {/* Clean 16:9 / Cover Thumbnail */}
                <button
                  type="button"
                  onClick={() => onOpenProject(project)}
                  className="relative h-44 w-full bg-slate-900 overflow-hidden text-left group"
                >
                  {coverUrl ? (
                    <img
                      src={coverUrl}
                      alt={project.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  ) : (
                    <div className="w-full h-full bg-gradient-to-br from-slate-800 to-slate-950 flex flex-col justify-end p-4">
                      <span className="text-[11px] font-mono text-slate-400 uppercase">
                        {(project.visualStyle || 'stickman_2_5d').replace(/_/g, ' ')}
                      </span>
                      <p className="text-sm font-bold text-white line-clamp-2 mt-1">
                        {project.title}
                      </p>
                    </div>
                  )}
                  <div className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 to-transparent" />
                  <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-mono text-white/90">
                    <span>{fmtDuration(totalDurationSec)}</span>
                    <span>
                      {parts.length > 1 ? `${parts.length} parties` : `${project.scenes.length} scènes`}
                    </span>
                  </div>
                </button>

                {/* Metadata & Actions */}
                <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-slate-900 dark:text-white line-clamp-1">
                        {project.title}
                      </h3>
                      {(project.finalExports?.fr?.verifiedByFfprobe ||
                        project.finalExports?.en?.verifiedByFfprobe) && (
                        <span className="text-[10px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 shrink-0">
                          MP4 prêt
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
                      <Clock className="w-3 h-3" />
                      <span>{dateStr}</span>
                      <span>·</span>
                      <span>FR / EN</span>
                      <span>·</span>
                      <span>{isServer ? 'Serveur' : 'Local'}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-white/8">
                    <button
                      type="button"
                      onClick={() => onOpenProject(project)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-white dark:text-slate-900 hover:opacity-90 rounded-lg transition-opacity"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      Ouvrir
                    </button>

                    <div className="flex items-center gap-1">
                      {project.finalExports?.[project.language]?.verifiedByFfprobe ||
                      project.finalExports?.fr?.verifiedByFfprobe ||
                      project.finalExports?.en?.verifiedByFfprobe ? (
                        <a
                          href={
                            (
                              project.finalExports?.[project.language] ||
                              project.finalExports?.fr ||
                              project.finalExports?.en
                            )?.downloadUrl
                          }
                          download
                          title="Télécharger le MP4 vérifié"
                          className="p-2 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 rounded-lg transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onExportProject(project)}
                          title="Exporter MP4"
                          className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-white/8 transition-colors"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onDuplicateProject(project, isServer)}
                        title="Dupliquer"
                        className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-white/8 transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProject(project.id, isServer)}
                        title="Supprimer"
                        className="p-2 text-slate-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-500/10 transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
