export type VideoLanguage = 'fr' | 'en';

/**
 * 'series' = 2+ minute multi-part video sliced every ~1 minute with "Follow for Part X" cliffhangers
 * 'full60' = single standalone ~1 minute video
 */
export type VideoFormat = 'series' | 'full60';

export type VoiceName = 'Fenrir' | 'Puck' | 'Charon' | 'Kore' | 'Zephyr';

export type MusicStyle = 'adventure' | 'quirky_tension' | 'pirate_march' | 'dramatic_pulse' | 'none';

/**
 * Free visual backdrop rendering mode:
 * - 'ai_svg': Custom thematic 2.5D cel-shaded vector scenes generated per shot by Gemini (free tier)
 * - 'openverse_toon': Real thematic Creative Commons photos from free Openverse API stylized with a Toon filter
 * - 'procedural': Built-in 10 animated 3D cel-shaded canvas worlds
 */
export type BackdropMode = 'ai_svg' | 'openverse_toon' | 'procedural';

export type AmbientParticles =
  | 'none'
  | 'dust'
  | 'embers'
  | 'rain'
  | 'bubbles'
  | 'sparks'
  | 'snow'
  | 'sunbeams';

export type EnvironmentType =
  | 'canyon_railroad'
  | 'prison_cell'
  | 'prison_hall'
  | 'pirate_deck'
  | 'furnace_fort'
  | 'cannon_interior'
  | 'city_station'
  | 'lab_workshop'
  | 'desert_horizon'
  | 'dark_dramatic';

export type CharacterCostume =
  | 'engineer'
  | 'tycoon'
  | 'guard'
  | 'scientist'
  | 'inmate'
  | 'pirate_red'
  | 'pirate_blue'
  | 'navy'
  | 'civilian'
  | 'worker'
  | 'knight'
  | 'astronaut'
  | 'doctor'
  | 'royal';

export type HatType =
  | 'none'
  | 'rail_cap'
  | 'bowler'
  | 'top_hat'
  | 'police_cap'
  | 'bandana_red'
  | 'bandana_blue'
  | 'tricorn'
  | 'hard_hat'
  | 'crown'
  | 'knight_helm'
  | 'astro_helmet';

export type CharacterPose =
  | 'idle_talk'
  | 'sawing'
  | 'painting'
  | 'walking'
  | 'flexing'
  | 'shoveling'
  | 'arm_wrestle'
  | 'pointing'
  | 'holding_newspaper'
  | 'holding_stopwatch'
  | 'panicking'
  | 'smug_tea'
  | 'drinking_mug'
  | 'holding_torch'
  | 'holding_sword'
  | 'holding_flask'
  | 'holding_money';

export type CharacterExpression =
  | 'smug'
  | 'angry'
  | 'furious_purple'
  | 'happy'
  | 'shocked'
  | 'worried'
  | 'evil_grin'
  | 'determined'
  | 'sweating'
  | 'deadpan';

export type CameraMove =
  | 'zoom_in'
  | 'zoom_out'
  | 'pan_left'
  | 'pan_right'
  | 'whip_in'
  | 'shake'
  | 'dolly_push'
  | 'static_punch';

export type ComicEffect =
  | 'none'
  | 'purple_steam'
  | 'sweat_drop'
  | 'red_aura_cracks'
  | 'splinters'
  | 'cannon_blast'
  | 'paint_stroke'
  | 'falling_plaque'
  | 'speed_lines'
  | 'thermometer_rise'
  | 'confetti_gold'
  | 'train_pass';

export type DiegeticPropType =
  | 'none'
  | 'banner'
  | 'newspaper'
  | 'wall_note'
  | 'falling_plaque'
  | 'swatch'
  | 'calendar_thermo'
  | 'stopwatch'
  | 'anthro_prop'
  | 'sign_board';

export type SfxType =
  | 'none'
  | 'saw'
  | 'paint'
  | 'steam_whistle'
  | 'clickety_clack'
  | 'cannon_boom'
  | 'splinters'
  | 'stopwatch_tick'
  | 'slam'
  | 'plaque_drop'
  | 'whoosh'
  | 'sizzle'
  | 'ding'
  | 'dramatic_hit';

export interface SceneCharacter {
  id: string;
  label: string;
  costume: CharacterCostume;
  hat: HatType;
  pose: CharacterPose;
  expression: CharacterExpression;
  /** Normalized horizontal position 0.15..0.85 */
  x: number;
  /** Normalized vertical ground anchor 0.58..0.88 */
  y: number;
  /** Scale multiplier 0.65..1.45 */
  scale: number;
  /** Flip facing direction */
  facing: 'left' | 'right';
  /** Optional custom shirt/body hex color */
  accentColor?: string;
}

export interface DiegeticProp {
  type: DiegeticPropType;
  primaryText: string;
  secondaryText?: string;
  accentColor?: string;
}

export interface LocalizedSceneContent {
  beatLabel: string;
  narration: string;
  propPrimaryText: string;
  propSecondaryText?: string;
  audioBase64?: string;
  audioDurationSec?: number;
  /** Exact detected start of speech inside WAV clip (for 100% locked subtitle sync) */
  speechStartSec?: number;
  /** Exact detected end of speech inside WAV clip */
  speechEndSec?: number;
  /** 20Hz normalized loudness envelope (0..1) for real-time stickman lip-sync */
  speechEnvelope?: number[];
}

export interface LocalizedProjectMeta {
  title: string;
  caption: string;
  hashtags: string[];
  cliffhangerText: string;
}

export interface VideoScene {
  id: string;
  /** Active language spoken narration */
  narration: string;
  /** Active language short beat label */
  beatLabel: string;
  /** Estimated or audio-locked duration in seconds */
  durationSec: number;
  environment: EnvironmentType;
  camera: CameraMove;
  characters: SceneCharacter[];
  effect: ComicEffect;
  prop: DiegeticProp;
  sfx: SfxType;
  /** Thematic English visual description for custom AI 2.5D backdrop & Openverse lookup */
  visualPrompt?: string;
  /** 2-4 concise English search keywords for free Openverse photo-toon API */
  visualKeywords?: string;
  /** Ambient animated atmospheric particles matching the scene */
  ambientParticles?: AmbientParticles;
  /** Generated custom thematic 2.5D SVG data URL (free Gemini vector illustration) */
  customSvgUrl?: string;
  /** Proxied Creative Commons thematic photo URL from free Openverse API */
  photoBackdropUrl?: string;
  /** Special visual parameter */
  envVariant?: 'default' | 'pink_half' | 'pink_full' | 'hot_glow' | 'summer_heat' | 'cliffhanger';
  /** Marks a 1-minute episode cut boundary immediately after this scene */
  partBreakAfter?: boolean;
  /** Active language base64 WAV returned by Gemini TTS */
  audioBase64?: string;
  /** Exact decoded audio duration in seconds */
  audioDurationSec?: number;
  /** Exact speech bounds inside WAV for 100% locked subtitle & lip-sync timing */
  speechStartSec?: number;
  speechEndSec?: number;
  speechEnvelope?: number[];
  /** Dual-language synchronized scene content (FR + EN) */
  localized?: Partial<Record<VideoLanguage, LocalizedSceneContent>>;
}

export interface VideoSegment {
  partNumber: number;
  totalParts: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  sceneStartIndex: number;
  sceneEndIndex: number;
  cliffhangerText: string;
}

export type SubtitleStyle = 'karaoke_gold' | 'karaoke_coral' | 'karaoke_cyan' | 'classic_white';

export type SubtitlePosition = 'bottom' | 'lower_mid' | 'top';

export type TransitionStyle = 'whip_pan' | 'zoom_punch' | 'comic_wipe' | 'flash' | 'cut';

export type CinemaGrade = 'comic_vibrant' | 'cinematic_warm' | 'noir_thriller' | 'clean';

export type ExportQuality = 'fhd60' | 'hd30';

export interface ViralHookOption {
  id: string;
  angle: string;
  narrationFr: string;
  narrationEn: string;
  beatLabelFr: string;
  beatLabelEn: string;
  camera: CameraMove;
  effect: ComicEffect;
  reason: string;
}

export interface CoverConfig {
  sceneId: string;
  headline: string;
  badgeText: string;
  accentColor: string;
}

export interface VideoProject {
  id: string;
  title: string;
  caption: string;
  hashtags: string[];
  language: VideoLanguage;
  format: VideoFormat;
  /** Target total duration in minutes: 1 for full60, 2/3/4 for series */
  targetMinutes: number;
  voice: VoiceName;
  musicStyle: MusicStyle;
  /** Selected track ID from FREE_MUSIC_TRACKS, 'custom', or 'none' */
  musicTrackId?: string;
  /** Label for a user-uploaded local MP3/WAV track */
  customMusicName?: string;
  /** Visual backdrop engine mode */
  backdropMode?: BackdropMode;
  /** Subtitle visual style (word-by-word karaoke highlight) */
  subtitleStyle?: SubtitleStyle;
  /** Subtitle vertical anchor */
  subtitlePosition?: SubtitlePosition;
  /** Transition animation between consecutive scenes */
  transitionStyle?: TransitionStyle;
  /** Cinematic post-processing color grade */
  cinemaGrade?: CinemaGrade;
  /** Automatic background music ducking while voiceover speaks */
  autoDucking?: boolean;
  sourceStory: string;
  cliffhangerText?: string;
  scenes: VideoScene[];
  /** Dual-language metadata (FR + EN) */
  localizedMeta?: Partial<Record<VideoLanguage, LocalizedProjectMeta>>;
  createdAt: number;
  updatedAt?: number;
}
