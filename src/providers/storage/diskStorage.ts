import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { resolveSafePath, sanitizeId } from '../../server/security';
import { GenerationJob } from '../../types/jobs';
import { MediaAssetKind, MediaAssetRecord } from '../../types/media';
import { VideoProject } from '../../types/video';

const DATA_ROOT = path.resolve(process.cwd(), '.reelstick-data');
const PROJECTS_DIR = path.join(DATA_ROOT, 'projects');
const MEDIA_DIR = path.join(DATA_ROOT, 'media');
const JOBS_DIR = path.join(DATA_ROOT, 'jobs');
const TEMP_DIR = path.join(DATA_ROOT, 'tmp');
const ASSET_INDEX_FILE = path.join(DATA_ROOT, 'assets-index.json');

function ensureDirs() {
  for (const dir of [DATA_ROOT, PROJECTS_DIR, MEDIA_DIR, JOBS_DIR, TEMP_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

ensureDirs();

function atomicWriteJson(filePath: string, data: unknown) {
  ensureDirs();
  const tmpPath = `${filePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readAssetIndex(): Record<string, MediaAssetRecord> {
  ensureDirs();
  if (!fs.existsSync(ASSET_INDEX_FILE)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(ASSET_INDEX_FILE, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAssetIndex(index: Record<string, MediaAssetRecord>) {
  atomicWriteJson(ASSET_INDEX_FILE, index);
}

export function getTempWorkDir(prefix = 'render'): string {
  ensureDirs();
  const dir = resolveSafePath(TEMP_DIR, `${sanitizeId(prefix)}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function cleanupTempDir(dirPath: string): void {
  try {
    const resolved = resolveSafePath(TEMP_DIR, path.relative(TEMP_DIR, dirPath));
    if (fs.existsSync(resolved)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function computePromptHash(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex').slice(0, 20);
}

function extensionForMime(mimeType: string, kind: MediaAssetKind): string {
  const clean = mimeType.toLowerCase().split(';')[0].trim();
  if (clean === 'image/png') return 'png';
  if (clean === 'image/jpeg' || clean === 'image/jpg') return 'jpg';
  if (clean === 'image/webp') return 'webp';
  if (clean === 'video/mp4') return 'mp4';
  if (clean === 'video/webm') return 'webm';
  if (clean === 'audio/wav' || clean === 'audio/x-wav') return 'wav';
  if (clean === 'audio/mpeg') return 'mp3';
  if (clean === 'text/plain' || kind === 'subtitle') return 'srt';
  return 'bin';
}

export function saveMediaAsset(params: {
  projectId: string;
  sceneId?: string;
  kind: MediaAssetKind;
  buffer: Buffer;
  mimeType: string;
  provider?: string;
  model?: string;
  promptHash?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  metadata?: Record<string, unknown>;
}): MediaAssetRecord {
  ensureDirs();
  const safeProj = sanitizeId(params.projectId, 'proj');
  const assetId = `${params.kind}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const ext = extensionForMime(params.mimeType, params.kind);
  const filename = `${assetId}.${ext}`;
  const projMediaDir = resolveSafePath(MEDIA_DIR, safeProj);
  if (!fs.existsSync(projMediaDir)) {
    fs.mkdirSync(projMediaDir, { recursive: true });
  }
  const absFile = resolveSafePath(projMediaDir, filename);
  fs.writeFileSync(absFile, params.buffer);

  const record: MediaAssetRecord = {
    assetId,
    projectId: safeProj,
    sceneId: params.sceneId,
    kind: params.kind,
    mimeType: params.mimeType,
    filename,
    relativePath: path.join(safeProj, filename),
    url: `/api/media/${assetId}`,
    sizeBytes: params.buffer.length,
    width: params.width,
    height: params.height,
    durationSec: params.durationSec,
    provider: params.provider,
    model: params.model,
    promptHash: params.promptHash,
    createdAt: Date.now(),
    metadata: params.metadata,
  };

  const index = readAssetIndex();
  index[assetId] = record;
  writeAssetIndex(index);
  return record;
}

export function findCachedAssetByHash(
  projectId: string,
  kind: MediaAssetKind,
  promptHash: string,
): MediaAssetRecord | null {
  const safeProj = sanitizeId(projectId, 'proj');
  const index = readAssetIndex();
  for (const record of Object.values(index)) {
    if (record.projectId === safeProj && record.kind === kind && record.promptHash === promptHash) {
      const abs = getAssetFilePath(record);
      if (abs && fs.existsSync(abs)) return record;
    }
  }
  return null;
}

// Cache partagé entre projets : un visuel ou une narration déjà produits
// pour la même histoire ne sont jamais régénérés, version courte comprise.
export function findCachedAssetByHashAnyProject(
  kind: MediaAssetKind,
  promptHash: string,
): MediaAssetRecord | null {
  const index = readAssetIndex();
  for (const record of Object.values(index)) {
    if (record.kind === kind && record.promptHash === promptHash) {
      const abs = getAssetFilePath(record);
      if (abs && fs.existsSync(abs)) return record;
    }
  }
  return null;
}

export function getMediaAsset(assetId: string): MediaAssetRecord | null {
  const safeId = sanitizeId(assetId, '');
  if (!safeId) return null;
  const index = readAssetIndex();
  return index[safeId] || null;
}

export function getAssetFilePath(record: MediaAssetRecord): string | null {
  try {
    return resolveSafePath(MEDIA_DIR, record.relativePath);
  } catch {
    return null;
  }
}

export function readMediaAssetBuffer(assetId: string): { record: MediaAssetRecord; buffer: Buffer } | null {
  const record = getMediaAsset(assetId);
  if (!record) return null;
  const abs = getAssetFilePath(record);
  if (!abs || !fs.existsSync(abs)) return null;
  return { record, buffer: fs.readFileSync(abs) };
}

export function listMediaAssets(projectId?: string): MediaAssetRecord[] {
  const index = readAssetIndex();
  const safeProj = projectId ? sanitizeId(projectId, '') : null;
  return Object.values(index)
    .filter((r) => (!safeProj || r.projectId === safeProj))
    .filter((r) => {
      const abs = getAssetFilePath(r);
      return Boolean(abs && fs.existsSync(abs));
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

// Persistent Project Storage
export function saveServerProject(project: VideoProject): VideoProject {
  ensureDirs();
  const safeId = sanitizeId(project.id, 'proj');
  const toSave: VideoProject = {
    ...project,
    id: safeId,
    updatedAt: Date.now(),
  };
  const file = resolveSafePath(PROJECTS_DIR, `${safeId}.json`);
  atomicWriteJson(file, toSave);
  return toSave;
}

export function loadServerProject(projectId: string): VideoProject | null {
  const safeId = sanitizeId(projectId, '');
  if (!safeId) return null;
  try {
    const file = resolveSafePath(PROJECTS_DIR, `${safeId}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as VideoProject;
  } catch {
    return null;
  }
}

export function listServerProjects(): VideoProject[] {
  ensureDirs();
  const files = fs.readdirSync(PROJECTS_DIR).filter((f) => f.endsWith('.json'));
  const projects: VideoProject[] = [];
  for (const f of files) {
    try {
      const p = JSON.parse(fs.readFileSync(path.join(PROJECTS_DIR, f), 'utf8')) as VideoProject;
      if (p && p.id && Array.isArray(p.scenes)) {
        projects.push(p);
      }
    } catch {
      // Skip malformed files cleanly
    }
  }
  return projects.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
}

export function deleteServerProject(projectId: string): boolean {
  const safeId = sanitizeId(projectId, '');
  if (!safeId) return false;
  try {
    const file = resolveSafePath(PROJECTS_DIR, `${safeId}.json`);
    if (fs.existsSync(file)) {
      fs.unlinkSync(file);
      return true;
    }
  } catch {
    // Ignore
  }
  return false;
}

// Persistent Async GenerationJob Storage + Real-Time SSE Pub/Sub
type JobUpdateListener = (job: GenerationJob) => void;
const jobListeners = new Map<string, Set<JobUpdateListener>>();

export function subscribeToJobUpdates(
  jobId: string,
  listener: JobUpdateListener,
): () => void {
  const safeId = sanitizeId(jobId, '');
  if (!safeId) return () => {};
  let listeners = jobListeners.get(safeId);
  if (!listeners) {
    listeners = new Set();
    jobListeners.set(safeId, listeners);
  }
  listeners.add(listener);
  return () => {
    const set = jobListeners.get(safeId);
    if (!set) return;
    set.delete(listener);
    if (set.size === 0) jobListeners.delete(safeId);
  };
}

export function saveGenerationJob(job: GenerationJob): GenerationJob {
  ensureDirs();
  const safeId = sanitizeId(job.jobId, 'job');
  const updated: GenerationJob = { ...job, jobId: safeId, updatedAt: Date.now() };
  const file = resolveSafePath(JOBS_DIR, `${safeId}.json`);
  atomicWriteJson(file, updated);

  const listeners = jobListeners.get(safeId);
  if (listeners && listeners.size > 0) {
    for (const listener of Array.from(listeners)) {
      try {
        listener(updated);
      } catch {
        // Ignore broken listener callbacks so disk persistence never fails
      }
    }
  }

  return updated;
}

export function loadGenerationJob(jobId: string): GenerationJob | null {
  const safeId = sanitizeId(jobId, '');
  if (!safeId) return null;
  try {
    const file = resolveSafePath(JOBS_DIR, `${safeId}.json`);
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8')) as GenerationJob;
  } catch {
    return null;
  }
}

export function listGenerationJobs(): GenerationJob[] {
  ensureDirs();
  const files = fs.readdirSync(JOBS_DIR).filter((f) => f.endsWith('.json'));
  const jobs: GenerationJob[] = [];
  for (const f of files) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(JOBS_DIR, f), 'utf8')) as GenerationJob;
      if (j && j.jobId) jobs.push(j);
    } catch {
      // Skip malformed
    }
  }
  return jobs.sort((a, b) => b.updatedAt - a.updatedAt);
}
