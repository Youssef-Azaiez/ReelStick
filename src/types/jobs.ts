import { CostMode, VisualStyle } from './story';

export type GenerationStepKey =
  | 'understanding_story'
  | 'writing_narrative'
  | 'creating_visual_bible'
  | 'building_storyboard'
  | 'generating_images'
  | 'checking_consistency'
  | 'animating_scenes'
  | 'creating_voice_fr'
  | 'creating_voice_en'
  | 'synchronizing_subtitles'
  | 'editing_video'
  | 'preparing_publication_pack';

export type StepStatus = 'pending' | 'running' | 'completed' | 'skipped' | 'failed';

export interface GenerationStepState {
  key: GenerationStepKey;
  label: string;
  status: StepStatus;
  completedItems: number;
  totalItems: number;
  progressPercent: number | null;
  detail?: string;
  error?: string;
  startedAt?: number;
  finishedAt?: number;
}

export type JobStatus = 'queued' | 'running' | 'paused' | 'cancelled' | 'completed' | 'failed';

export interface CostEstimateSummary {
  costMode: CostMode;
  visualStyle: VisualStyle;
  estimatedScenes: number;
  aiImageCalls: number;
  aiVideoClips: number;
  ttsCalls: number;
  qaCalls: number;
  note: string;
}

export interface FinalMp4ExportMeta {
  language: 'fr' | 'en';
  mp4AssetId: string;
  mp4Url: string;
  downloadUrl: string;
  srtAssetId: string;
  srtUrl: string;
  srtDownloadUrl: string;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  sizeBytes: number;
  codecVideo: string;
  codecAudio: string;
  verifiedByFfprobe: boolean;
  hasAiVideoClips: boolean;
  aiVideoClipCount: number;
  sceneCount: number;
  includeSubtitles: boolean;
  includeMusic: boolean;
  createdAt: number;
}

export interface JobUsageSummary {
  totalCalls: number;
  cachedHits: number;
  failedCalls: number;
  textCalls: number;
  cloudflareImages: number;
  estimatedCloudflareNeurons: number;
  voiceCalls: number;
  aiVideoClips: number;
  providersUsed: Array<{
    provider: string;
    calls: number;
    cached: number;
    failed: number;
    models: string[];
  }>;
  quotaNotice: string;
}

export interface GenerationJob {
  jobId: string;
  projectId: string;
  status: JobStatus;
  currentStep: GenerationStepKey;
  progress: number;
  steps: GenerationStepState[];
  costMode: CostMode;
  visualStyle: VisualStyle;
  targetMinutes: number;
  languages: ('fr' | 'en')[];
  includeSubtitles?: boolean;
  estimate: CostEstimateSummary;
  finalExports?: Partial<Record<'fr' | 'en', FinalMp4ExportMeta>>;
  usageSummary?: JobUsageSummary;
  retryCount: number;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export const GENERATION_STEP_LABELS: Record<GenerationStepKey, string> = {
  understanding_story: 'Understanding your story',
  writing_narrative: 'Writing the narrative',
  creating_visual_bible: 'Creating the visual bible',
  building_storyboard: 'Building the storyboard',
  generating_images: 'Generating images',
  checking_consistency: 'Checking visual consistency',
  animating_scenes: 'Animating scenes',
  creating_voice_fr: 'Creating French voiceover',
  creating_voice_en: 'Creating English voiceover',
  synchronizing_subtitles: 'Synchronizing subtitles',
  editing_video: 'Editing the video',
  preparing_publication_pack: 'Preparing TikTok publication pack',
};

export const GENERATION_STEP_ORDER: GenerationStepKey[] = [
  'understanding_story',
  'writing_narrative',
  'creating_visual_bible',
  'building_storyboard',
  'generating_images',
  'checking_consistency',
  'animating_scenes',
  'creating_voice_fr',
  'creating_voice_en',
  'synchronizing_subtitles',
  'editing_video',
  'preparing_publication_pack',
];

export function createInitialJobSteps(): GenerationStepState[] {
  return GENERATION_STEP_ORDER.map((key) => ({
    key,
    label: GENERATION_STEP_LABELS[key],
    status: 'pending',
    completedItems: 0,
    totalItems: 0,
    progressPercent: null,
  }));
}
