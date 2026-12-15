export type VisualStyle =
  | 'cinematic_realism'
  | '3d_animation'
  | 'illustrated'
  | 'stickman_2_5d';

export type CostMode = 'economy' | 'smart' | 'cinematic';

export interface CharacterProfile {
  characterId: string;
  name: string;
  role: string;
  apparentAge: string;
  physicalAppearance: string;
  face: string;
  hairstyle: string;
  wardrobe: string;
  colors: string[];
  accessories: string[];
  silhouette: string;
  distinctiveFeatures: string;
  /** Persistent reference image asset ID generated once and reused across every scene */
  referenceAssetId?: string;
  referenceImageUrl?: string;
}

export interface LocationProfile {
  locationId: string;
  name: string;
  architecture: string;
  era: string;
  materials: string[];
  lighting: string;
  colors: string[];
  atmosphere: string;
  signatureObjects: string[];
}

export interface StoryAnalysis {
  genre: string;
  context: string;
  era: string;
  primarySetting: string;
  isHistoricalOrFactual: boolean;
  unverifiedElementsNote?: string;
  charactersSummary: string[];
  relationships: string[];
  keyWardrobe: string[];
  essentialObjects: string[];
  chronologicalEvents: string[];
  turningPoints: string[];
  atmosphere: string;
  dramaticProgression: string;
  conclusion: string;
}

export interface StoryBible {
  visualStyle: VisualStyle;
  colorPalette: string[];
  lightingStyle: string;
  cameraLanguage: string;
  atmosphere: string;
  characters: CharacterProfile[];
  locations: LocationProfile[];
  recurringObjects: string[];
}

export interface QualityCheckScores {
  narrativeMatch: number; // /30
  characterConsistency: number; // /20
  settingMatch: number; // /15
  objectsMatch: number; // /15
  actionMatch: number; // /10
  styleConsistency: number; // /10
  totalScore: number; // /100
}

export interface QualityCheckResult {
  passed: boolean;
  threshold: number;
  scores: QualityCheckScores;
  issues: string[];
  correctivePrompt?: string;
  attempts: number;
  checkedAt: number;
  needsManualReview: boolean;
}

export interface StructuredScene {
  sceneId: string;
  sceneNumber: number;
  chapterNumber: number;
  startTime: number;
  durationSec: number;
  narrationFr: string;
  narrationEn: string;
  visualDescription: string;
  requiredElements: string[];
  forbiddenElements: string[];
  characters: string[]; // characterIds from StoryBible
  locationId: string;
  objects: string[];
  mood: string;
  cameraShot: string;
  cameraMovement: string;
  lighting: string;
  imagePrompt: string;
  animationPrompt: string;
  transition: string;
  soundEffects: string[];
  subtitleTextFr: string;
  subtitleTextEn: string;
  // Accroche courte affichée en très gros sur la première seconde.
  hookTextFr?: string;
  hookTextEn?: string;
  // Rôle de rétention de la scène : accroche, révélation, chute, boucle...
  retentionRole?: string;
  /** Generated real image asset reference (never SVG when non-stickman) */
  imageAssetId?: string;
  imageUrl?: string;
  imageProvider?: string;
  imageQuality?: QualityCheckResult;
  /** Generated real AI video clip reference */
  videoAssetId?: string;
  videoUrl?: string;
  videoProvider?: string;
  videoDurationSec?: number;
  /** Generated voiceover asset references per language */
  voiceAssetIdFr?: string;
  voiceUrlFr?: string;
  voiceDurationFr?: number;
  voiceAssetIdEn?: string;
  voiceUrlEn?: string;
  voiceDurationEn?: number;
}
