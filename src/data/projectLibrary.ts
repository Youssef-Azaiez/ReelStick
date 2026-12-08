import { VideoProject } from '../types/video';

const LIBRARY_STORAGE_KEY = 'stickreel_studio_library_v1';
const ACTIVE_PROJECT_KEY = 'stickreel_studio_project_v3';

export function compactProjectForStorage(project: VideoProject): VideoProject {
  return {
    ...project,
    updatedAt: project.updatedAt || Date.now(),
    scenes: project.scenes.map(
      ({ audioBase64: _a, speechEnvelope: _e, customSvgUrl: _svg, localized, ...rest }) => ({
        ...rest,
        localized: localized
          ? Object.fromEntries(
              Object.entries(localized).map(([k, v]) => [
                k,
                v
                  ? {
                      beatLabel: v.beatLabel,
                      narration: v.narration,
                      propPrimaryText: v.propPrimaryText,
                      propSecondaryText: v.propSecondaryText,
                    }
                  : v,
              ]),
            )
          : undefined,
      }),
    ),
  };
}

export function normalizeStoredProject(raw: VideoProject): VideoProject {
  return {
    ...raw,
    format: raw.format === 'full60' ? 'full60' : 'series',
    targetMinutes: raw.targetMinutes || (raw.format === 'full60' ? 1 : 2),
    backdropMode: raw.backdropMode || 'ai_svg',
    subtitleStyle: raw.subtitleStyle || 'karaoke_gold',
    subtitlePosition: raw.subtitlePosition || 'bottom',
    transitionStyle: raw.transitionStyle || 'whip_pan',
    cinemaGrade: raw.cinemaGrade || 'comic_vibrant',
    autoDucking: raw.autoDucking !== false,
    updatedAt: raw.updatedAt || raw.createdAt || Date.now(),
  };
}

export function loadActiveProject(fallback: VideoProject): VideoProject {
  try {
    const raw = localStorage.getItem(ACTIVE_PROJECT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as VideoProject;
      if (parsed && Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
        return normalizeStoredProject(parsed);
      }
    }
  } catch {
    // Fallback cleanly
  }
  return normalizeStoredProject(fallback);
}

export function saveActiveProject(project: VideoProject): void {
  try {
    localStorage.setItem(ACTIVE_PROJECT_KEY, JSON.stringify(compactProjectForStorage(project)));
  } catch {
    // Ignore storage quota issues gracefully
  }
}

export function listSavedProjects(): VideoProject[] {
  try {
    const raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as VideoProject[];
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((p) => p && p.id && Array.isArray(p.scenes) && p.scenes.length > 0)
      .map(normalizeStoredProject)
      .sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  } catch {
    return [];
  }
}

export function upsertSavedProject(project: VideoProject): VideoProject[] {
  const compact = compactProjectForStorage({
    ...project,
    updatedAt: Date.now(),
  });
  const current = listSavedProjects().filter((p) => p.id !== compact.id);
  const next = [compact, ...current].slice(0, 30);
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // If quota is tight, trim oldest items
    const trimmed = next.slice(0, 12);
    try {
      localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(trimmed));
      return trimmed;
    } catch {
      return current;
    }
  }
  return next;
}

export function deleteSavedProject(projectId: string): VideoProject[] {
  const next = listSavedProjects().filter((p) => p.id !== projectId);
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function duplicateSavedProject(project: VideoProject): {
  copy: VideoProject;
  library: VideoProject[];
} {
  const now = Date.now();
  const copy: VideoProject = {
    ...compactProjectForStorage(project),
    id: `proj_${now}`,
    title: `${project.title} (Copie)`,
    createdAt: now,
    updatedAt: now,
  };
  const library = upsertSavedProject(copy);
  return { copy, library };
}
