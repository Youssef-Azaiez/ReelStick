import { CostMode, VisualStyle } from './story';

export type MediaAssetKind =
  | 'image'
  | 'video'
  | 'audio'
  | 'subtitle'
  | 'export_mp4'
  | 'scene_image'
  | 'character_ref'
  | 'scene_video'
  | 'voice_audio';

export interface MediaAssetRecord {
  assetId: string;
  projectId: string;
  sceneId?: string;
  kind: MediaAssetKind;
  mimeType: string;
  filename: string;
  relativePath: string;
  url: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationSec?: number;
  provider?: string;
  model?: string;
  promptHash?: string;
  createdAt: number;
  metadata?: Record<string, unknown>;
}

export interface ImageGenerationRequest {
  projectId: string;
  sceneId: string;
  jobId?: string;
  prompt: string;
  visualStyle: VisualStyle;
  costMode: CostMode;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  referenceImages?: Array<{
    label: string;
    mimeType: string;
    base64Data: string;
  }>;
  negativeHints?: string[];
}

export interface ImageGenerationResult {
  buffer: Buffer;
  mimeType: string;
  width?: number;
  height?: number;
  provider: string;
  model: string;
  interactionId?: string;
  estimatedCostUsd?: number | null;
}

export interface ImageGenerationProvider {
  readonly id: string;
  readonly name: string;
  isConfigured(): boolean;
  generateImage(req: ImageGenerationRequest): Promise<ImageGenerationResult>;
}

export interface VideoGenerationRequest {
  projectId: string;
  sceneId: string;
  prompt: string;
  cameraMovement: string;
  durationSec: number;
  aspectRatio?: '9:16' | '16:9';
  resolution?: '720p' | '1080p';
  sourceImage?: {
    mimeType: string;
    base64Data: string;
  };
  referenceImages?: Array<{
    mimeType: string;
    base64Data: string;
  }>;
}

export interface VideoGenerationResult {
  buffer: Buffer;
  mimeType: string;
  durationSec: number;
  width?: number;
  height?: number;
  provider: string;
  model: string;
  providerJobId?: string;
  estimatedCostUsd?: number | null;
}

export interface VideoGenerationProvider {
  readonly id: string;
  readonly name: string;
  readonly minClipSec: number;
  readonly maxClipSec: number;
  isConfigured(): boolean;
  generateClip(req: VideoGenerationRequest): Promise<VideoGenerationResult>;
}

export interface VoiceGenerationRequest {
  text: string;
  language: 'fr' | 'en';
  voice: string;
  jobId?: string;
}

export interface VoiceGenerationResult {
  buffer: Buffer;
  mimeType: string;
  provider: string;
  model: string;
}

export interface VoiceGenerationProvider {
  readonly id: string;
  readonly name: string;
  isConfigured(): boolean;
  synthesize(req: VoiceGenerationRequest): Promise<VoiceGenerationResult>;
}

export interface WordTimestamp {
  word: string;
  startSec: number;
  endSec: number;
  emphasis?: boolean;
}

export interface SubtitleAlignmentRequest {
  audioBuffer: Buffer;
  mimeType: string;
  expectedText: string;
  language: 'fr' | 'en';
  durationSec: number;
}

export interface SubtitleAlignmentProvider {
  readonly id: string;
  readonly name: string;
  isConfigured(): boolean;
  alignWords(req: SubtitleAlignmentRequest): Promise<WordTimestamp[]>;
}

export interface PublicationLanguagePack {
  title: string;
  hook: string;
  description: string;
  callToAction: string;
  thematicHashtags: string[];
  verifiedTrendingHashtags: string[];
  trendDataSource: 'verified_api' | 'thematic_suggestions_only';
  trendNotice: string;
}

export interface PublicationPack {
  fr: PublicationLanguagePack;
  en: PublicationLanguagePack;
  updatedAt: number;
}

export interface ProviderStatusSummary {
  id: string;
  category: 'story' | 'image' | 'video' | 'voice' | 'alignment' | 'export';
  name: string;
  model: string;
  configured: boolean;
  requiresPaidBilling: boolean;
  notes: string;
}

export interface GroqRateLimitSnapshot {
  limitRequests?: string;
  remainingRequests?: string;
  limitTokens?: string;
  remainingTokens?: string;
  resetRequests?: string;
  resetTokens?: string;
}

export interface GroqDiagnosticResult {
  ok: boolean;
  configured: boolean;
  provider: 'groq';
  model: string;
  qualityModel: string;
  fastModel: string;
  latencyMs: number;
  reply?: string;
  availableChatModels: string[];
  rateLimits?: GroqRateLimitSnapshot;
  freeTierSummary: string;
  routingPolicy: string;
  error?: string;
  checkedAt: number;
}

export interface CloudflareDiagnosticResult {
  ok: boolean;
  accountIdPresent: boolean;
  apiTokenPresent: boolean;
  authVerified: boolean;
  authStatusText: string;
  httpStatus: number | null;
  model: string;
  availableImageModels: string[];
  prompt: string;
  imageReceived: boolean;
  imageMimeType?: string;
  imageSizeBytes?: number;
  previewUrl?: string;
  latencyMs: number;
  quotaOrLimitNote: string;
  error?: string;
  checkedAt: number;
}


