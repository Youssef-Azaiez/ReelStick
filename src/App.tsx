import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowLeft, Download, Moon, Sun, X } from 'lucide-react';
import { AssetsView } from './components/AssetsView';
import { CreateStudioView } from './components/CreateStudioView';
import { DEFAULT_CREATE_SETTINGS } from './components/createDefaults';
import { CreationPanel } from './components/CreationPanel';
import { BatchExportRequest, ExportStudioModal } from './components/ExportStudioModal';
import { GenerationProgressView } from './components/GenerationProgressView';
import { MyVideosView } from './components/MyVideosView';
import { SceneInspector } from './components/SceneInspector';
import { SettingsView } from './components/SettingsView';
import { VideoPreview } from './components/VideoPreview';
import { DEFAULT_TRACK_BY_STYLE, getTrackById, resolveTrackIdForProject } from './data/musicLibrary';
import { DEMO_PRESETS } from './data/presets';
import {
  deleteSavedProject,
  duplicateSavedProject,
  listSavedProjects,
  loadActiveProject,
  saveActiveProject,
  upsertSavedProject,
} from './data/projectLibrary';
import { analyzeWavAudio, StudioAudioEngine } from './engine/audioEngine';
import { exportVideoFile } from './engine/exporter';
// Parallélisation bornée partagée avec le serveur, sans dépendance Node.
import { mapWithConcurrency } from './engine/performance';
import {
  autoSliceScenesByMinute,
  buildSegmentProject,
  buildTimeline,
  computeParts,
  preloadProjectBackdrops,
} from './engine/renderer';
import { GenerationJob, GenerationStepKey } from './types/jobs';
import { CostMode, VisualStyle } from './types/story';
import {
  BackdropMode,
  CinemaGrade,
  LocalizedProjectMeta,
  LocalizedSceneContent,
  MusicStyle,
  SubtitlePosition,
  SubtitleStyle,
  TransitionStyle,
  VideoFormat,
  VideoLanguage,
  VideoProject,
  VideoScene,
  ViralHookOption,
  VoiceName,
} from './types/video';

type ActiveSection = 'create' | 'videos' | 'assets' | 'settings' | 'studio' | 'job';

function defaultKeywordsForScene(scene: VideoScene): string {
  if (scene.visualKeywords && scene.visualKeywords.trim()) return scene.visualKeywords.trim();
  const map: Record<string, string> = {
    canyon_railroad: 'steam train canyon railway',
    prison_cell: 'prison cell bars concrete',
    prison_hall: 'prison hallway corridor',
    pirate_deck: 'wooden sailing pirate ship ocean',
    furnace_fort: 'stone fortress furnace fire',
    cannon_interior: 'antique iron cannon ship',
    city_station: 'vintage train station architecture',
    lab_workshop: 'vintage science laboratory workshop',
    desert_horizon: 'sunny desert highway canyon',
    dark_dramatic: 'dramatic stormy night spotlight',
  };
  return map[scene.environment] || 'dramatic cinematic landscape';
}

function defaultVisualPromptForScene(scene: VideoScene): string {
  if (scene.visualPrompt && scene.visualPrompt.trim()) return scene.visualPrompt.trim();
  return `${defaultKeywordsForScene(scene)} — scene matching: ${scene.narration}`;
}

function attachOpenverseUrls(scenes: VideoScene[]): VideoScene[] {
  return scenes.map((s) => {
    if (s.photoBackdropUrl) return s;
    const kw = defaultKeywordsForScene(s);
    return {
      ...s,
      visualKeywords: kw,
      photoBackdropUrl: `/api/scene-photo?q=${encodeURIComponent(kw)}`,
    };
  });
}

/**
 * Snapshot active-language fields into localized[lang] & localizedMeta[lang]
 * so switching FR <-> EN never loses edits or generated audio.
 */
function snapshotActiveLanguage(proj: VideoProject): VideoProject {
  const lang = proj.language;
  const meta: LocalizedProjectMeta = {
    title: proj.title,
    caption: proj.caption,
    hashtags: proj.hashtags,
    cliffhangerText: proj.cliffhangerText || '',
  };

  return {
    ...proj,
    localizedMeta: {
      ...(proj.localizedMeta || {}),
      [lang]: meta,
    },
    scenes: proj.scenes.map((s) => {
      const loc: LocalizedSceneContent = {
        beatLabel: s.beatLabel,
        narration: s.narration,
        propPrimaryText: s.prop.primaryText,
        propSecondaryText: s.prop.secondaryText,
        audioBase64: s.audioBase64,
        audioAssetId: s.audioAssetId,
        audioUrl: s.audioUrl,
        audioDurationSec: s.audioDurationSec,
        speechStartSec: s.speechStartSec,
        speechEndSec: s.speechEndSec,
        speechEnvelope: s.speechEnvelope,
        wordTimestamps: s.wordTimestamps,
      };
      return {
        ...s,
        localized: {
          ...(s.localized || {}),
          [lang]: loc,
        },
      };
    }),
  };
}

/**
 * Hydrate top-level fields from localized[targetLang] & localizedMeta[targetLang].
 */
function applyLanguageView(proj: VideoProject, targetLang: VideoLanguage): VideoProject {
  const snap = snapshotActiveLanguage(proj);
  const meta = snap.localizedMeta?.[targetLang];
  return {
    ...snap,
    language: targetLang,
    title: meta?.title || snap.title,
    caption: meta?.caption ?? snap.caption,
    hashtags: meta?.hashtags && meta.hashtags.length > 0 ? meta.hashtags : snap.hashtags,
    cliffhangerText:
      meta?.cliffhangerText !== undefined
        ? meta.cliffhangerText
        : snap.format === 'series'
          ? targetLang === 'fr'
            ? 'ABONNE-TOI POUR LA PARTIE 2'
            : 'FOLLOW FOR PART 2'
          : '',
    scenes: snap.scenes.map((s) => {
      const loc = s.localized?.[targetLang];
      if (!loc) {
        return {
          ...s,
          audioBase64: undefined,
          audioAssetId: undefined,
          audioUrl: undefined,
          audioDurationSec: undefined,
          speechStartSec: undefined,
          speechEndSec: undefined,
          speechEnvelope: undefined,
          wordTimestamps: undefined,
        };
      }
      return {
        ...s,
        beatLabel: loc.beatLabel || s.beatLabel,
        narration: loc.narration || s.narration,
        prop: {
          ...s.prop,
          primaryText: loc.propPrimaryText ?? s.prop.primaryText,
          secondaryText: loc.propSecondaryText ?? s.prop.secondaryText,
        },
        audioBase64: loc.audioBase64,
        audioAssetId: loc.audioAssetId,
        audioUrl: loc.audioUrl,
        audioDurationSec: loc.audioDurationSec,
        durationSec: loc.audioDurationSec || s.durationSec,
        speechStartSec: loc.speechStartSec,
        speechEndSec: loc.speechEndSec,
        speechEnvelope: loc.speechEnvelope,
        wordTimestamps: loc.wordTimestamps,
      };
    }),
  };
}

function loadInitialProject(): VideoProject {
  return loadActiveProject({ ...DEMO_PRESETS[0], backdropMode: 'ai_svg' });
}

export default function App() {
  const [project, setProject] = useState<VideoProject>(() => loadInitialProject());
  const [savedProjects, setSavedProjects] = useState<VideoProject[]>(() => listSavedProjects());
  const [serverProjects, setServerProjects] = useState<VideoProject[]>([]);
  const [serverJobs, setServerJobs] = useState<GenerationJob[]>([]);
  const [activeJob, setActiveJob] = useState<GenerationJob | null>(null);
  const [activeSection, setActiveSection] = useState<ActiveSection>('create');

  // Revolut-style Light / Dark Theme (persisted cleanly)
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem('reelstick_theme');
      // Univers sombre par défaut, sauf choix clair déjà enregistré.
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'light';
    }
  });

  // V2 Creation preferences
  const [visualStyle, setVisualStyle] = useState<VisualStyle>('cinematic_realism');
  const [costMode, setCostMode] = useState<CostMode>('smart');
  // Une seule langue au départ : Français, pour une seule vidéo par défaut.
  const [includeFr, setIncludeFr] = useState<boolean>(DEFAULT_CREATE_SETTINGS.includeFr);
  const [includeEn, setIncludeEn] = useState<boolean>(DEFAULT_CREATE_SETTINGS.includeEn);
  const [defaultResolution, setDefaultResolution] = useState<'1080p' | '720p'>('1080p');
  const [isStartingJob, setIsStartingJob] = useState(false);
  const [regeneratingVideoSceneId, setRegeneratingVideoSceneId] = useState<string | null>(null);

  // Active 1-minute part slice: null = full multi-minute video, 0 = Part 1, 1 = Part 2, ...
  const [activePartIndex, setActivePartIndex] = useState<number | null>(0);

  // Creation form inputs synced with active project
  const [topicInput, setTopicInput] = useState('');
  // Le prompt démarre vide : l'exemple vit dans le placeholder, pas dans le champ.
  const [storyInput, setStoryInput] = useState<string>(DEFAULT_CREATE_SETTINGS.prompt);
  const [language, setLanguage] = useState<VideoLanguage>(() => loadInitialProject().language);
  const [format, setFormat] = useState<VideoFormat>(() => loadInitialProject().format);
  // Durée courte par défaut : 30 secondes, pas la durée du projet de démonstration.
  const [targetMinutes, setTargetMinutes] = useState<number>(DEFAULT_CREATE_SETTINGS.targetMinutes);
  const [voice, setVoice] = useState<VoiceName>(() => loadInitialProject().voice);
  const [musicStyle, setMusicStyle] = useState<MusicStyle>(() => loadInitialProject().musicStyle);
  const [backdropMode, setBackdropMode] = useState<BackdropMode>(
    () => loadInitialProject().backdropMode || 'ai_svg',
  );
  // Deuxième voix désactivée par défaut : aucun coût double sans choix explicite.
  const [generateBothVoices, setGenerateBothVoices] = useState(false);
  const [musicTrackId, setMusicTrackId] = useState<string>(() => {
    const saved = loadInitialProject();
    return resolveTrackIdForProject(saved.musicTrackId, saved.musicStyle);
  });
  const [previewingTrackId, setPreviewingTrackId] = useState<string | null>(null);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);

  // Player & mixer state
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedSceneId, setSelectedSceneId] = useState(() => loadInitialProject().scenes[0]?.id || '');
  const [showSubtitles, setShowSubtitles] = useState(true);
  const [showTikTokOverlay, setShowTikTokOverlay] = useState(false);
  const [voiceVol, setVoiceVol] = useState(1.0);
  const [musicVol, setMusicVol] = useState(0.22);
  const [sfxVol, setSfxVol] = useState(0.42);

  // Async pipeline state
  const [isGeneratingIdea, setIsGeneratingIdea] = useState(false);
  const [isGeneratingVideo, setIsGeneratingVideo] = useState(false);
  const [isGeneratingTts, setIsGeneratingTts] = useState(false);
  const [isGeneratingArt, setIsGeneratingArt] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isGeneratingTrends, setIsGeneratingTrends] = useState(false);
  const [isGeneratingHooks, setIsGeneratingHooks] = useState(false);
  const [viralHooks, setViralHooks] = useState<ViralHookOption[]>([]);
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(null);
  const [regeneratingArtSceneId, setRegeneratingArtSceneId] = useState<string | null>(null);
  const [progressMessage, setProgressMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  // Sync light/dark class on root html element
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('reelstick_theme', theme);
    } catch {
      // Ignore storage errors
    }
  }, [theme]);

  // Refresh server-persisted projects and recent jobs
  const refreshServerLibrary = useCallback(async () => {
    try {
      const [pResp, jResp] = await Promise.all([fetch('/api/projects'), fetch('/api/jobs')]);
      if (pResp.ok) {
        const pd = await pResp.json();
        if (Array.isArray(pd.projects)) setServerProjects(pd.projects);
      }
      if (jResp.ok) {
        const jd = await jResp.json();
        if (Array.isArray(jd.jobs)) setServerJobs(jd.jobs);
      }
    } catch {
      // Ignore offline fetch failures
    }
  }, []);

  useEffect(() => {
    void refreshServerLibrary();
  }, [refreshServerLibrary]);

  // Real-time Server-Sent Events (SSE) stream for active async job, with automatic polling fallback
  const activeJobId = activeJob?.jobId || '';
  const isActiveJobRunning = activeJob?.status === 'running' || activeJob?.status === 'queued';

  useEffect(() => {
    if (!activeJobId || !isActiveJobRunning) return;

    let cancelled = false;
    let fallbackTimer: number | null = null;
    let eventSource: EventSource | null = null;

    const stopAll = () => {
      if (eventSource) {
        eventSource.close();
        eventSource = null;
      }
      if (fallbackTimer !== null) {
        window.clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const applySnapshot = (data: { job?: GenerationJob; project?: VideoProject | null }) => {
      if (cancelled) return;
      if (data.job) setActiveJob(data.job);
      if (data.project && Array.isArray(data.project.scenes) && data.project.scenes.length > 0) {
        setProject(data.project);
        setSelectedSceneId((prev) => prev || data.project?.scenes[0]?.id || '');
      }
      if (data.job && data.job.status !== 'running' && data.job.status !== 'queued') {
        stopAll();
        void refreshServerLibrary();
      }
    };

    const startFallbackPolling = () => {
      if (cancelled || fallbackTimer !== null) return;
      fallbackTimer = window.setInterval(async () => {
        try {
          const resp = await fetch(`/api/jobs/${encodeURIComponent(activeJobId)}`);
          if (!resp.ok) return;
          const data = await resp.json();
          applySnapshot(data);
        } catch {
          // Ignore transient poll errors
        }
      }, 2500);
    };

    if (typeof window !== 'undefined' && typeof window.EventSource !== 'undefined') {
      try {
        const es = new EventSource(`/api/jobs/${encodeURIComponent(activeJobId)}/stream`);
        eventSource = es;
        es.addEventListener('update', (evt) => {
          try {
            const parsed = JSON.parse((evt as MessageEvent).data);
            applySnapshot(parsed);
          } catch {
            // Ignore malformed SSE frames
          }
        });
        es.onerror = () => {
          // If SSE disconnects transiently or proxy buffers it, ensure fallback polling keeps UI fresh
          startFallbackPolling();
        };
      } catch {
        startFallbackPolling();
      }
    } else {
      startFallbackPolling();
    }

    return () => {
      cancelled = true;
      stopAll();
    };
  }, [activeJobId, isActiveJobRunning, refreshServerLibrary]);

  // Export studio modal & progress state
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [exportLabel, setExportLabel] = useState('');
  const [exportProgress, setExportProgress] = useState(0);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Audio & animation clock refs
  const audioEngineRef = useRef<StudioAudioEngine | null>(null);
  const rafRef = useRef<number | null>(null);
  const playTokenRef = useRef(0);

  const getAudioEngine = () => {
    if (!audioEngineRef.current) {
      audioEngineRef.current = new StudioAudioEngine();
    }
    return audioEngineRef.current;
  };

  // Compute 1-minute parts & active display project (either a 1-min Part slice or full video)
  const parts = useMemo(() => computeParts(project), [project]);
  const fullTimeline = useMemo(
    () => buildTimeline({ ...project, cliffhangerText: '' }),
    [project],
  );

  const safePartIndex =
    parts.length > 1 && activePartIndex !== null && activePartIndex < parts.length
      ? activePartIndex
      : null;

  const displayProject = useMemo(() => {
    if (safePartIndex !== null && parts[safePartIndex]) {
      return buildSegmentProject(project, parts[safePartIndex]);
    }
    return { ...project, cliffhangerText: '' };
  }, [parts, project, safePartIndex]);

  const displayTimeline = useMemo(() => buildTimeline(displayProject), [displayProject]);

  // Persist compact active project metadata to localStorage
  useEffect(() => {
    saveActiveProject(project);
  }, [project]);

  const stopPlayback = useCallback(() => {
    playTokenRef.current += 1;
    setIsPlaying(false);
    setPreviewingTrackId(null);
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    audioEngineRef.current?.stopAll();
  }, []);

  const handleTogglePreviewTrack = async (trackId: string) => {
    if (!trackId || trackId === 'none') return;
    if (previewingTrackId === trackId) {
      getAudioEngine().stopPreview();
      setPreviewingTrackId(null);
      return;
    }
    stopPlayback();
    setErrorMessage(null);
    setLoadingTrackId(trackId);
    try {
      await getAudioEngine().previewTrack(trackId, 0.42);
      setPreviewingTrackId(trackId);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Impossible de lire cette piste gratuite.');
      setPreviewingTrackId(null);
    } finally {
      setLoadingTrackId(null);
    }
  };

  const handleSelectMusicTrack = (trackId: string) => {
    setMusicTrackId(trackId);
    const track = getTrackById(trackId);
    const nextStyle: MusicStyle =
      trackId === 'none' ? 'none' : track ? track.category : musicStyle === 'none' ? 'adventure' : musicStyle;
    setMusicStyle(nextStyle);
    setProject((prev) => ({
      ...prev,
      musicTrackId: trackId,
      musicStyle: nextStyle,
    }));
    if (track) {
      setNoticeMessage(`Musique sélectionnée : « ${track.title} » (${track.license}).`);
    } else if (trackId === 'none') {
      setNoticeMessage('Musique de fond désactivée.');
    }
  };

  const handleUploadCustomMusic = async (file: File) => {
    stopPlayback();
    setErrorMessage(null);
    try {
      const dur = await getAudioEngine().loadCustomMusicFile(file);
      setMusicTrackId('custom');
      setProject((prev) => ({
        ...prev,
        musicTrackId: 'custom',
        musicStyle: prev.musicStyle === 'none' ? 'adventure' : prev.musicStyle,
        customMusicName: file.name,
      }));
      setNoticeMessage(`Piste importée : « ${file.name} » (${Math.round(dur)}s).`);
    } catch {
      setErrorMessage("Format audio non pris en charge. Essayez un fichier MP3, WAV ou OGG.");
    }
  };

  /**
   * 100% LOCKED AUDIO-TO-VIDEO PLAYBACK LOOP:
   * Awaits backdrop preload & audio decoding/scheduling FIRST, then drives every canvas frame
   * directly from Web Audio's hardware clock (AudioContext.currentTime) with zero drift!
   */
  const startPlaybackFrom = useCallback(
    async (offsetSec: number, targetProj: VideoProject = displayProject) => {
      stopPlayback();
      const myToken = playTokenRef.current;
      const { totalDurationSec: dur, entries: tlEntries } = buildTimeline(targetProj);
      const startAt = offsetSec >= dur - 0.15 ? 0 : Math.max(0, offsetSec);

      setIsPlaying(true);

      // Decode audio clips + preload scene backdrops BEFORE starting visual clock!
      let audioReady = false;
      try {
        await Promise.all([
          preloadProjectBackdrops(targetProj),
          getAudioEngine()
            .schedulePlayback(targetProj, startAt, {
              voiceVol,
              musicVol,
              sfxVol,
            })
            .then(() => {
              audioReady = true;
            }),
        ]);
      } catch {
        audioReady = false;
      }

      // Bail out if user clicked Pause/Seek while audio was preparing
      if (playTokenRef.current !== myToken) {
        return;
      }

      const fallbackWallStart = performance.now();

      const tick = () => {
        if (playTokenRef.current !== myToken) return;

        const hwClock = audioReady ? getAudioEngine().getPlaybackTimeSec() : null;
        const nextT =
          hwClock !== null
            ? hwClock
            : startAt + (performance.now() - fallbackWallStart) / 1000;

        if (nextT >= dur) {
          setCurrentTime(dur);
          stopPlayback();
          return;
        }
        setCurrentTime(nextT);
        const active = tlEntries.find((e) => nextT >= e.startSec && nextT < e.endSec);
        if (active) setSelectedSceneId(active.scene.id);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);
    },
    [displayProject, musicVol, sfxVol, stopPlayback, voiceVol],
  );

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      audioEngineRef.current?.stopAll();
    };
  }, []);

  const handleTogglePlay = () => {
    if (isPlaying) {
      stopPlayback();
    } else {
      void startPlaybackFrom(currentTime);
    }
  };

  const handleRestart = () => {
    setCurrentTime(0);
    if (displayTimeline.entries[0]) setSelectedSceneId(displayTimeline.entries[0].scene.id);
    void startPlaybackFrom(0);
  };

  const handleSeek = (sec: number) => {
    stopPlayback();
    setCurrentTime(sec);
    const active = displayTimeline.entries.find((e) => sec >= e.startSec && sec < e.endSec);
    if (active) setSelectedSceneId(active.scene.id);
  };

  const handleSelectPart = (partIndex: number | null) => {
    stopPlayback();
    setActivePartIndex(partIndex);
    setCurrentTime(0);
    if (partIndex !== null && parts[partIndex]) {
      const firstScene = project.scenes[parts[partIndex].sceneStartIndex];
      if (firstScene) setSelectedSceneId(firstScene.id);
    } else if (project.scenes[0]) {
      setSelectedSceneId(project.scenes[0].id);
    }
  };

  const handleAutoSliceMinute = () => {
    stopPlayback();
    setProject((prev) => ({
      ...prev,
      scenes: autoSliceScenesByMinute(prev.scenes, 60),
    }));
    setActivePartIndex(0);
    setCurrentTime(0);
    setNoticeMessage('Découpage automatique recalculé toutes les 60 secondes.');
  };

  const handleTogglePartBreak = (sceneId: string) => {
    stopPlayback();
    setProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) =>
        s.id === sceneId ? { ...s, partBreakAfter: !s.partBreakAfter } : s,
      ),
    }));
    setCurrentTime(0);
  };

  const handleSelectSceneFromStoryboard = (sceneId: string, fullStartSec: number) => {
    stopPlayback();
    setSelectedSceneId(sceneId);
    const sceneIdx = project.scenes.findIndex((s) => s.id === sceneId);
    if (safePartIndex !== null && sceneIdx >= 0) {
      const ownerPartIdx = parts.findIndex(
        (p) => sceneIdx >= p.sceneStartIndex && sceneIdx <= p.sceneEndIndex,
      );
      if (ownerPartIdx >= 0) {
        if (ownerPartIdx !== safePartIndex) {
          setActivePartIndex(ownerPartIdx);
        }
        const localStart = Math.max(0, fullStartSec - parts[ownerPartIdx].startSec);
        setCurrentTime(localStart + 0.05);
        return;
      }
    }
    setCurrentTime(fullStartSec + 0.05);
  };

  const handleChangeVolumes = (v: number, m: number, s: number) => {
    setVoiceVol(v);
    setMusicVol(m);
    setSfxVol(s);
    audioEngineRef.current?.setVolumes(v, m, s);
  };

  /**
   * Décors thématiques SVG en parallèle par lots de 3 (Gemini si clé, sinon procédural local),
   * or attaches proxied Openverse Photo-Toon URLs for every scene.
   */
  const generateBackdropsForProject = async (
    targetProject: VideoProject,
    mode: BackdropMode,
  ): Promise<VideoProject> => {
    if (mode === 'procedural') {
      return { ...targetProject, backdropMode: 'procedural' };
    }

    const withOpenverse = attachOpenverseUrls(targetProject.scenes);
    if (mode === 'openverse_toon') {
      const updated = { ...targetProject, backdropMode: 'openverse_toon' as BackdropMode, scenes: withOpenverse };
      setProject(updated);
      await preloadProjectBackdrops(updated);
      return updated;
    }

    // AI 2.5D Cel-Shaded SVG mode: generate custom thematic artwork per scene in batches of 3
    setIsGeneratingArt(true);
    const updatedScenes = [...withOpenverse];
    let done = 0;

    try {
      for (let i = 0; i < updatedScenes.length; i += 3) {
        const batch = [i, i + 1, i + 2].filter((idx) => idx < updatedScenes.length);
        await Promise.all(
          batch.map(async (idx) => {
            const sc = updatedScenes[idx];
            if (sc.customSvgUrl) {
              done += 1;
              return;
            }
            const promptText = defaultVisualPromptForScene(sc);
            try {
              const resp = await fetch('/api/generate-scene-art', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  visualPrompt: promptText,
                  narration: sc.narration,
                }),
              });
              if (resp.ok) {
                const data = await resp.json();
                if (data.svgDataUrl) {
                  updatedScenes[idx] = {
                    ...sc,
                    visualPrompt: promptText,
                    customSvgUrl: data.svgDataUrl,
                  };
                  setProject((prev) => ({
                    ...prev,
                    backdropMode: 'ai_svg',
                    scenes: prev.scenes.map((item) =>
                      item.id === sc.id ? { ...item, visualPrompt: promptText, customSvgUrl: data.svgDataUrl } : item,
                    ),
                  }));
                }
              }
            } catch {
              // Keep procedural fallback cleanly if an individual artwork fails
            } finally {
              done += 1;
              setProgressMessage(`Décors thématiques IA : ${done} / ${updatedScenes.length} plans`);
            }
          }),
        );
      }
    } finally {
      setIsGeneratingArt(false);
    }

    return { ...targetProject, backdropMode: 'ai_svg', scenes: updatedScenes };
  };

  /**
   * Synthèse vocale FR ou EN en parallèle borné, quel que soit le moteur
   * côté serveur (ElevenLabs, Cloudflare, voix locale ou Gemini).
   * Les narrations identiques ne sont synthétisées qu'une seule fois.
   */
  const synthesizeLanguageVoiceover = async (
    targetProject: VideoProject,
    selectedVoice: VoiceName,
    targetLang: VideoLanguage,
    applyToActiveFields: boolean,
  ): Promise<VideoProject> => {
    const updatedScenes: VideoScene[] = [...targetProject.scenes];
    let completed = 0;
    // Cache par texte : même narration, un seul appel, audio réutilisé.
    const audioCache = new Map<string, Promise<string>>();

    const fetchAudio = (textToSpeak: string, sceneIndex: number): Promise<string> => {
      const key = `${targetLang}|${selectedVoice}|${textToSpeak}`;
      const existing = audioCache.get(key);
      if (existing) return existing;
      const promise = (async () => {
        let lastErrMsg = '';
        for (let attempt = 1; attempt <= 2; attempt++) {
          const resp = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: textToSpeak,
              voice: selectedVoice,
              language: targetLang,
            }),
          });
          const json = await resp.json().catch(() => ({}));
          if (resp.ok && json.audioBase64) return json.audioBase64 as string;
          lastErrMsg = json.error || `Échec voix off (${targetLang.toUpperCase()}) plan ${sceneIndex + 1}.`;
          if (attempt < 2) await new Promise((r) => setTimeout(r, 800));
        }
        throw new Error(lastErrMsg);
      })();
      audioCache.set(key, promise);
      return promise;
    };

    await mapWithConcurrency(updatedScenes, 4, async (sc, idx) => {
      const prevLoc = sc.localized?.[targetLang];
      const alreadyHasAudio = Boolean(
        prevLoc?.audioBase64 ||
          prevLoc?.audioUrl ||
          (applyToActiveFields && (sc.audioBase64 || sc.audioUrl)),
      );
      if (!alreadyHasAudio) {
        const textToSpeak = prevLoc?.narration || sc.narration;
        const audioBase64 = await fetchAudio(textToSpeak, idx);
        const analysis = await analyzeWavAudio(audioBase64);
        const updatedLoc: LocalizedSceneContent = {
          beatLabel: prevLoc?.beatLabel || sc.beatLabel,
          narration: textToSpeak,
          propPrimaryText: prevLoc?.propPrimaryText ?? sc.prop.primaryText,
          propSecondaryText: prevLoc?.propSecondaryText ?? sc.prop.secondaryText,
          audioBase64,
          audioDurationSec: analysis.durationSec,
          speechStartSec: analysis.speechStartSec,
          speechEndSec: analysis.speechEndSec,
          speechEnvelope: analysis.speechEnvelope,
        };
        const mergedScene: VideoScene = {
          ...sc,
          ...(applyToActiveFields
            ? {
                audioBase64,
                audioDurationSec: analysis.durationSec,
                durationSec: analysis.durationSec,
                speechStartSec: analysis.speechStartSec,
                speechEndSec: analysis.speechEndSec,
                speechEnvelope: analysis.speechEnvelope,
              }
            : {}),
          localized: {
            ...(sc.localized || {}),
            [targetLang]: updatedLoc,
          },
        };
        updatedScenes[idx] = mergedScene;
        setProject((prev) => ({
          ...prev,
          voice: selectedVoice,
          scenes: prev.scenes.map((item) => (item.id === sc.id ? mergedScene : item)),
        }));
      }
      completed += 1;
      setProgressMessage(
        `Voix off ${targetLang.toUpperCase()} : ${completed} / ${updatedScenes.length} plans`,
      );
    });

    const finalScenes =
      applyToActiveFields && targetProject.format === 'series'
        ? autoSliceScenesByMinute(updatedScenes, 60)
        : updatedScenes;

    return { ...targetProject, voice: selectedVoice, scenes: finalScenes };
  };

  /**
   * Instant FR <-> EN version switcher!
   * Translates presets automatically on first switch via /api/translate-project.
   */
  const handleSwitchLanguage = async (targetLang: VideoLanguage) => {
    if (targetLang === project.language || isTranslating) return;
    stopPlayback();
    setErrorMessage(null);
    setNoticeMessage(null);

    const snapped = snapshotActiveLanguage(project);
    const hasTargetLocalization =
      Boolean(snapped.localizedMeta?.[targetLang]) &&
      snapped.scenes.every((s) => Boolean(s.localized?.[targetLang]?.narration));

    if (hasTargetLocalization) {
      const switched = applyLanguageView(snapped, targetLang);
      setProject(switched);
      setLanguage(targetLang);
      setCurrentTime(0);
      const voiceReady = switched.scenes.filter((s) => Boolean(s.audioBase64 || s.audioUrl)).length;
      setNoticeMessage(
        voiceReady === switched.scenes.length
          ? `Version ${targetLang.toUpperCase()} active avec voix off synchronisée.`
          : `Version ${targetLang.toUpperCase()} active. Cliquez sur « Voix ${targetLang.toUpperCase()} » pour générer sa voix off.`,
      );
      return;
    }

    // Translate existing project/preset into targetLang on demand
    setIsTranslating(true);
    try {
      const resp = await fetch('/api/translate-project', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetLanguage: targetLang,
          title: snapped.title,
          format: snapped.format,
          scenes: snapped.scenes,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Échec de la traduction.');

      const sceneMap = new Map<string, Record<string, any>>();
      for (const item of data.scenes || []) {
        sceneMap.set(String(item.id), item);
      }

      const enriched: VideoProject = {
        ...snapped,
        localizedMeta: {
          ...(snapped.localizedMeta || {}),
          [targetLang]: {
            title: data.title || snapped.title,
            caption: data.caption || '',
            hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
            cliffhangerText: data.cliffhangerText || '',
          },
        },
        scenes: snapped.scenes.map((s) => {
          const tr = sceneMap.get(s.id);
          return {
            ...s,
            visualPrompt: s.visualPrompt || tr?.visualPrompt || defaultVisualPromptForScene(s),
            visualKeywords: s.visualKeywords || tr?.visualKeywords || defaultKeywordsForScene(s),
            localized: {
              ...(s.localized || {}),
              [targetLang]: {
                beatLabel: tr?.beatLabel || s.beatLabel,
                narration: tr?.narration || s.narration,
                propPrimaryText: tr?.propPrimaryText ?? s.prop.primaryText,
                propSecondaryText: tr?.propSecondaryText ?? s.prop.secondaryText,
              },
            },
          };
        }),
      };

      const switched = applyLanguageView(enriched, targetLang);
      setProject(switched);
      setLanguage(targetLang);
      setCurrentTime(0);
      setNoticeMessage(
        `Version ${targetLang.toUpperCase()} générée (script, sous-titres, légende & hashtags trends).`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur lors de la traduction.');
    } finally {
      setIsTranslating(false);
    }
  };

  const handleChangeBackdropMode = (mode: BackdropMode) => {
    setBackdropMode(mode);
    setProject((prev) => {
      const nextScenes = mode === 'openverse_toon' ? attachOpenverseUrls(prev.scenes) : prev.scenes;
      const next = { ...prev, backdropMode: mode, scenes: nextScenes };
      if (mode === 'openverse_toon') {
        void preloadProjectBackdrops(next);
      }
      return next;
    });
  };

  const handleGenerateAllBackdrops = async () => {
    stopPlayback();
    setErrorMessage(null);
    setNoticeMessage(null);
    setProgressMessage('Génération des décors 2.5D thématiques...');
    try {
      const updated = await generateBackdropsForProject(project, 'ai_svg');
      setProject(updated);
      setBackdropMode('ai_svg');
      setProgressMessage('');
      setNoticeMessage('Décors illustrés 2.5D générés pour tous les plans.');
    } catch (err) {
      setProgressMessage('');
      setErrorMessage(err instanceof Error ? err.message : 'Erreur lors de la génération des décors.');
    }
  };

  const handleRegenerateSceneArt = async (sceneId: string) => {
    const sc = project.scenes.find((s) => s.id === sceneId);
    if (!sc) return;
    setErrorMessage(null);
    setRegeneratingArtSceneId(sceneId);
    try {
      // V2 Real Image Regeneration (non-stickman modes)
      if (project.visualStyle && project.visualStyle !== 'stickman_2_5d') {
        await fetch(`/api/projects/${encodeURIComponent(project.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(project),
        });
        const resp = await fetch(
          `/api/projects/${encodeURIComponent(project.id)}/scenes/${encodeURIComponent(sceneId)}/regenerate-image`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customPrompt: sc.visualPrompt }),
          },
        );
        const data = await resp.json();
        if (!resp.ok) throw new Error(data.error || 'Échec de régénération de l’image IA.');
        setProject((prev) => ({
          ...prev,
          scenes: prev.scenes.map((item) => (item.id === sceneId ? data.scene : item)),
        }));
        setNoticeMessage(
          data.quality
            ? `Nouvelle image IA générée (Score qualité : ${data.quality.scores.totalScore}/100).`
            : `Nouvelle image IA générée pour le plan « ${sc.beatLabel} ».`,
        );
        return;
      }

      // Preserved Stickman 2.5D mode vector backdrop regeneration
      const promptText = defaultVisualPromptForScene(sc);
      const resp = await fetch('/api/generate-scene-art', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          visualPrompt: `${promptText} (variation ${Date.now() % 1000})`,
          narration: sc.narration,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Échec génération du décor.');
      setProject((prev) => ({
        ...prev,
        backdropMode: 'ai_svg',
        scenes: prev.scenes.map((item) =>
          item.id === sceneId
            ? { ...item, visualPrompt: promptText, customSvgUrl: data.svgDataUrl }
            : item,
        ),
      }));
      setBackdropMode('ai_svg');
      setNoticeMessage(`Nouveau décor 2.5D généré pour le plan « ${sc.beatLabel} ».`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur visuel IA.');
    } finally {
      setRegeneratingArtSceneId(null);
    }
  };

  const handleRegenerateSceneVideo = async (sceneId: string) => {
    const sc = project.scenes.find((s) => s.id === sceneId);
    if (!sc) return;
    setErrorMessage(null);
    setRegeneratingVideoSceneId(sceneId);
    try {
      const resp = await fetch(
        `/api/projects/${encodeURIComponent(project.id)}/scenes/${encodeURIComponent(sceneId)}/regenerate-video`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ customAnimationPrompt: sc.animationPrompt }),
        },
      );
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Échec de l’animation vidéo IA.');
      setProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((item) => (item.id === sceneId ? data.scene : item)),
      }));
      setNoticeMessage(`Clip vidéo IA généré pour le plan « ${sc.beatLabel} ».`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur animation vidéo IA.');
    } finally {
      setRegeneratingVideoSceneId(null);
    }
  };

  // V2 Main Async Job Launcher (12-step resumable pipeline)
  const handleStartV2Job = async () => {
    // Tous les styles, stickman compris, passent par le job complet :
    // format rétention, voix synchronisée et export MP4 vérifié.

    stopPlayback();
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsStartingJob(true);
    try {
      const langs: ('fr' | 'en')[] = [];
      if (includeFr) langs.push('fr');
      if (includeEn) langs.push('en');
      const resp = await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          synopsis: storyInput,
          targetMinutes,
          visualStyle,
          costMode,
          // Repli job : français seul, jamais les deux langues en surprise.
          languages: langs.length > 0 ? langs : ['fr'],
          primaryLanguage: language,
          // Le format rétention 61-75 s reste une vidéo complète, pas une série.
          format: targetMinutes > 1.25 && format === 'series' ? 'series' : 'full60',
          voice,
          musicTrackId,
          includeSubtitles: showSubtitles,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Impossible de lancer la génération vidéo.');
      setActiveJob(data.job);
      if (data.project) setProject(data.project);
      setActiveSection('job');
      void refreshServerLibrary();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur lancement job vidéo.');
    } finally {
      setIsStartingJob(false);
    }
  };

  const handleCancelActiveJob = async () => {
    if (!activeJob) return;
    const resp = await fetch(`/api/jobs/${encodeURIComponent(activeJob.jobId)}/cancel`, {
      method: 'POST',
    });
    if (resp.ok) {
      const data = await resp.json();
      setActiveJob(data.job);
    }
  };

  const handleResumeActiveJob = async () => {
    if (!activeJob) return;
    const resp = await fetch(`/api/jobs/${encodeURIComponent(activeJob.jobId)}/resume`, {
      method: 'POST',
    });
    if (resp.ok) {
      const data = await resp.json();
      setActiveJob(data.job);
    }
  };

  const handleRetryJobStep = async (stepKey: GenerationStepKey) => {
    if (!activeJob) return;
    const resp = await fetch(`/api/jobs/${encodeURIComponent(activeJob.jobId)}/retry-step`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepKey }),
    });
    if (resp.ok) {
      const data = await resp.json();
      setActiveJob(data.job);
    }
  };

  const handleInspectServerJob = async (jobId: string) => {
    const resp = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`);
    if (!resp.ok) return;
    const data = await resp.json();
    if (data.job) setActiveJob(data.job);
    if (data.project && Array.isArray(data.project.scenes) && data.project.scenes.length > 0) {
      setProject(data.project);
      setSelectedSceneId(data.project.scenes[0]?.id || '');
    }
    setActiveSection('job');
  };

  const handleRegenerateTrends = async () => {
    setErrorMessage(null);
    setIsGeneratingTrends(true);
    try {
      const partLabel =
        safePartIndex !== null && parts[safePartIndex]
          ? `${project.language === 'fr' ? 'Partie' : 'Part'} ${parts[safePartIndex].partNumber}/${parts[safePartIndex].totalParts}`
          : '';
      const resp = await fetch('/api/generate-trends', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: project.title,
          story: project.sourceStory || project.scenes.map((s) => s.narration).join(' '),
          language: project.language,
          partLabel,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Impossible de générer les tendances.');

      setProject((prev) => ({
        ...prev,
        caption: data.caption || prev.caption,
        hashtags: Array.isArray(data.hashtags) && data.hashtags.length > 0 ? data.hashtags : prev.hashtags,
        localizedMeta: {
          ...(prev.localizedMeta || {}),
          [prev.language]: {
            title: prev.title,
            caption: data.caption || prev.caption,
            hashtags: Array.isArray(data.hashtags) && data.hashtags.length > 0 ? data.hashtags : prev.hashtags,
            cliffhangerText: prev.cliffhangerText || '',
          },
        },
      }));
      setNoticeMessage(`Légende et hashtags tendances actualisés (${project.language.toUpperCase()}).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur génération hashtags.');
    } finally {
      setIsGeneratingTrends(false);
    }
  };

  const handleGenerateIdea = async () => {
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsGeneratingIdea(true);
    try {
      const resp = await fetch('/api/generate-idea', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          topic: topicInput,
          language,
          format,
          targetMinutes: format === 'full60' ? 1 : targetMinutes,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Impossible de générer une histoire.');
      setStoryInput(data.story);
      setNoticeMessage(
        `Histoire générée (${format === 'series' ? `${targetMinutes} min` : '1 min'}) : « ${data.title} »`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur lors de la génération du texte.');
    } finally {
      setIsGeneratingIdea(false);
    }
  };

  const handleGenerateFullVideo = async () => {
    stopPlayback();
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsGeneratingVideo(true);
    const mins = format === 'full60' ? 1 : targetMinutes;
    setProgressMessage(`Écriture du storyboard FR + EN (${mins} min) et hashtags trends...`);

    try {
      const sbResp = await fetch('/api/generate-storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          story: storyInput,
          language,
          format,
          targetMinutes: mins,
          voice,
          musicStyle,
        }),
      });
      const sbData = await sbResp.json();
      if (!sbResp.ok) throw new Error(sbData.error || 'Erreur lors de la création du storyboard.');

      const rawScenes: VideoScene[] = attachOpenverseUrls(sbData.scenes);
      const hasBreaks = rawScenes.some((s, i) => i < rawScenes.length - 1 && s.partBreakAfter);
      const preparedScenes =
        format === 'series' && !hasBreaks ? autoSliceScenesByMinute(rawScenes, 60) : rawScenes;

      const resolvedStyle: MusicStyle =
        musicTrackId === 'none' ? 'none' : sbData.musicStyle || musicStyle;
      const resolvedTrack =
        musicTrackId === 'custom'
          ? 'custom'
          : musicTrackId === 'none'
            ? 'none'
            : DEFAULT_TRACK_BY_STYLE[resolvedStyle] || musicTrackId;

      const nextProject: VideoProject = {
        id: `proj_${Date.now()}`,
        title: sbData.title,
        caption: sbData.caption,
        hashtags: sbData.hashtags,
        language,
        format,
        targetMinutes: mins,
        voice,
        musicStyle: resolvedStyle,
        musicTrackId: resolvedTrack,
        backdropMode,
        customMusicName: project.customMusicName,
        sourceStory: storyInput,
        cliffhangerText: sbData.cliffhangerText || '',
        localizedMeta: sbData.localizedMeta,
        scenes: preparedScenes,
        createdAt: Date.now(),
      };

      setProject(nextProject);
      setMusicStyle(nextProject.musicStyle);
      setMusicTrackId(resolvedTrack);
      setActivePartIndex(format === 'series' ? 0 : null);
      setCurrentTime(0);
      setSelectedSceneId(nextProject.scenes[0]?.id || '');

      // 1. Generate thematic backdrops (AI 2.5D SVG or Openverse Photo-Toon)
      const withArtProject = await generateBackdropsForProject(nextProject, backdropMode);

      // 2. Synthesize active language voiceover with exact PCM speech bounds & lip-sync
      let voicedProject = await synthesizeLanguageVoiceover(withArtProject, voice, language, true);

      // 3. Optionally synthesize second language voiceover right away so both FR & EN are ready!
      if (generateBothVoices) {
        const secondLang: VideoLanguage = language === 'fr' ? 'en' : 'fr';
        voicedProject = await synthesizeLanguageVoiceover(voicedProject, voice, secondLang, false);
      }

      const savedFinal: VideoProject = { ...voicedProject, updatedAt: Date.now() };
      setProject(savedFinal);
      setSavedProjects(upsertSavedProject(savedFinal));
      setViralHooks([]);
      setProgressMessage('');

      const newParts = computeParts(savedFinal);
      const firstPlaybackProj =
        newParts.length > 1
          ? buildSegmentProject(savedFinal, newParts[0])
          : { ...savedFinal, cliffhangerText: '' };

      setActivePartIndex(newParts.length > 1 ? 0 : null);
      setNoticeMessage(
        newParts.length > 1
          ? `Versions FR & EN prêtes (${newParts.length} parties de ~1 min). Basculez FR/EN au-dessus du lecteur.`
          : 'Vidéo animée prête en versions FR & EN avec décors thématiques et voix synchronisée.',
      );
      void startPlaybackFrom(0, firstPlaybackProj);
    } catch (err) {
      setProgressMessage('');
      setErrorMessage(err instanceof Error ? err.message : 'Erreur lors de la génération vidéo.');
    } finally {
      setIsGeneratingVideo(false);
    }
  };

  const handleGenerateVoiceoverOnly = async () => {
    stopPlayback();
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsGeneratingTts(true);
    try {
      const voicedProject = await synthesizeLanguageVoiceover(project, voice, project.language, true);
      setProject(voicedProject);
      setProgressMessage('');
      const newParts = computeParts(voicedProject);
      const playProj =
        safePartIndex !== null && newParts[safePartIndex]
          ? buildSegmentProject(voicedProject, newParts[safePartIndex])
          : { ...voicedProject, cliffhangerText: '' };
      setNoticeMessage(`Voix off ${project.language.toUpperCase()} générée et synchronisée à 100%.`);
      void startPlaybackFrom(0, playProj);
    } catch (err) {
      setProgressMessage('');
      setErrorMessage(err instanceof Error ? err.message : 'Erreur lors de la génération de la voix off.');
    } finally {
      setIsGeneratingTts(false);
    }
  };

  const handleRegenerateSceneVoice = async (sceneId: string) => {
    const sc = project.scenes.find((s) => s.id === sceneId);
    if (!sc) return;
    stopPlayback();
    setErrorMessage(null);
    setRegeneratingSceneId(sceneId);
    try {
      const resp = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: sc.narration,
          voice,
          language: project.language,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Échec de la voix off du plan.');
      const analysis = await analyzeWavAudio(data.audioBase64);
      setProject((prev) => ({
        ...prev,
        scenes: prev.scenes.map((item) =>
          item.id === sceneId
            ? {
                ...item,
                audioBase64: data.audioBase64,
                audioDurationSec: analysis.durationSec,
                durationSec: analysis.durationSec,
                speechStartSec: analysis.speechStartSec,
                speechEndSec: analysis.speechEndSec,
                speechEnvelope: analysis.speechEnvelope,
                localized: {
                  ...(item.localized || {}),
                  [prev.language]: {
                    beatLabel: item.beatLabel,
                    narration: item.narration,
                    propPrimaryText: item.prop.primaryText,
                    propSecondaryText: item.prop.secondaryText,
                    audioBase64: data.audioBase64,
                    audioDurationSec: analysis.durationSec,
                    speechStartSec: analysis.speechStartSec,
                    speechEndSec: analysis.speechEndSec,
                    speechEnvelope: analysis.speechEnvelope,
                  },
                },
              }
            : item,
        ),
      }));
      setNoticeMessage(`Voix du plan « ${sc.beatLabel} » synchronisée (${analysis.durationSec.toFixed(1)}s).`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur TTS.');
    } finally {
      setRegeneratingSceneId(null);
    }
  };

  const handleUpdateScene = (sceneId: string, patch: Partial<VideoScene>) => {
    setProject((prev) => ({
      ...prev,
      scenes: prev.scenes.map((s) => {
        if (s.id !== sceneId) return s;
        const next = { ...s, ...patch };
        return {
          ...next,
          localized: {
            ...(s.localized || {}),
            [prev.language]: {
              ...(s.localized?.[prev.language] || {
                beatLabel: next.beatLabel,
                narration: next.narration,
                propPrimaryText: next.prop.primaryText,
              }),
              beatLabel: next.beatLabel,
              narration: next.narration,
              propPrimaryText: next.prop.primaryText,
              propSecondaryText: next.prop.secondaryText,
            },
          },
        };
      }),
    }));
  };

  const handleUpdateCaption = (nextCaption: string) => {
    setProject((prev) => ({
      ...prev,
      caption: nextCaption,
      localizedMeta: {
        ...(prev.localizedMeta || {}),
        [prev.language]: {
          title: prev.title,
          caption: nextCaption,
          hashtags: prev.hashtags,
          cliffhangerText: prev.cliffhangerText || '',
        },
      },
    }));
  };

  const handleChangeSubtitleStyle = (style: SubtitleStyle) => {
    setProject((prev) => ({ ...prev, subtitleStyle: style }));
  };

  const handleChangeSubtitlePosition = (pos: SubtitlePosition) => {
    setProject((prev) => ({ ...prev, subtitlePosition: pos }));
  };

  const handleChangeTransitionStyle = (style: TransitionStyle) => {
    setProject((prev) => ({ ...prev, transitionStyle: style }));
  };

  const handleChangeCinemaGrade = (grade: CinemaGrade) => {
    setProject((prev) => ({ ...prev, cinemaGrade: grade }));
  };

  const handleToggleAutoDucking = () => {
    setProject((prev) => ({ ...prev, autoDucking: prev.autoDucking === false ? true : false }));
  };

  const handleAddScene = (afterSceneId: string) => {
    stopPlayback();
    const idx = project.scenes.findIndex((s) => s.id === afterSceneId);
    const refScene = idx >= 0 ? project.scenes[idx] : project.scenes[project.scenes.length - 1];
    const newId = `scene_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
    const isFr = project.language === 'fr';
    const baseChar = refScene?.characters[0];

    const newScene: VideoScene = {
      id: newId,
      beatLabel: isFr ? 'Nouveau plan' : 'New shot',
      narration: isFr
        ? 'Mais ce qui va suivre dépasse tout ce qu’ils avaient imaginé.'
        : 'But what happened next went beyond anything they expected.',
      durationSec: 4.0,
      environment: refScene?.environment || 'dark_dramatic',
      camera: 'zoom_in',
      effect: 'none',
      sfx: 'whoosh',
      ambientParticles: refScene?.ambientParticles || 'dust',
      visualPrompt: refScene?.visualPrompt || 'dramatic 2.5D cartoon storytelling scene',
      visualKeywords: refScene?.visualKeywords || 'dramatic cinematic cartoon',
      photoBackdropUrl: refScene?.photoBackdropUrl,
      prop: { type: 'none', primaryText: '' },
      characters: [
        baseChar
          ? { ...baseChar, id: `char_${Date.now()}` }
          : {
              id: `char_${Date.now()}`,
              label: isFr ? 'Narrateur' : 'Narrator',
              costume: 'civilian',
              hat: 'none',
              pose: 'idle_talk',
              expression: 'determined',
              x: 0.5,
              y: 0.78,
              scale: 1.0,
              facing: 'right',
            },
      ],
      localized: {
        fr: {
          beatLabel: 'Nouveau plan',
          narration: 'Mais ce qui va suivre dépasse tout ce qu’ils avaient imaginé.',
          propPrimaryText: '',
        },
        en: {
          beatLabel: 'New shot',
          narration: 'But what happened next went beyond anything they expected.',
          propPrimaryText: '',
        },
      },
    };

    const insertAt = idx >= 0 ? idx + 1 : project.scenes.length;
    setProject((prev) => {
      const nextScenes = [...prev.scenes];
      nextScenes.splice(insertAt, 0, newScene);
      return { ...prev, scenes: nextScenes };
    });
    setSelectedSceneId(newId);
    setNoticeMessage('Nouveau plan ajouté au storyboard.');
  };

  const handleDuplicateScene = (sceneId: string) => {
    stopPlayback();
    const idx = project.scenes.findIndex((s) => s.id === sceneId);
    if (idx < 0) return;
    const orig = project.scenes[idx];
    const now = Date.now();
    const copyId = `scene_${now}_${Math.floor(Math.random() * 1000)}`;
    const cloned: VideoScene = {
      ...orig,
      id: copyId,
      beatLabel: `${orig.beatLabel} (bis)`,
      partBreakAfter: false,
      audioBase64: undefined,
      audioDurationSec: undefined,
      speechStartSec: undefined,
      speechEndSec: undefined,
      speechEnvelope: undefined,
      prop: { ...orig.prop },
      characters: orig.characters.map((c, ci) => ({ ...c, id: `char_${now}_${ci}` })),
      localized: orig.localized
        ? Object.fromEntries(
            Object.entries(orig.localized).map(([k, v]) => [
              k,
              v
                ? {
                    beatLabel: `${v.beatLabel} (bis)`,
                    narration: v.narration,
                    propPrimaryText: v.propPrimaryText,
                    propSecondaryText: v.propSecondaryText,
                  }
                : v,
            ]),
          )
        : undefined,
    };

    setProject((prev) => {
      const nextScenes = [...prev.scenes];
      nextScenes.splice(idx + 1, 0, cloned);
      return { ...prev, scenes: nextScenes };
    });
    setSelectedSceneId(copyId);
    setNoticeMessage(`Plan « ${orig.beatLabel} » dupliqué.`);
  };

  const handleMoveScene = (sceneId: string, direction: 'up' | 'down') => {
    stopPlayback();
    setProject((prev) => {
      const idx = prev.scenes.findIndex((s) => s.id === sceneId);
      if (idx < 0) return prev;
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= prev.scenes.length) return prev;
      const nextScenes = [...prev.scenes];
      const [moved] = nextScenes.splice(idx, 1);
      nextScenes.splice(targetIdx, 0, moved);
      return { ...prev, scenes: nextScenes };
    });
  };

  const handleDeleteScene = (sceneId: string) => {
    if (project.scenes.length <= 1) {
      setErrorMessage('Votre projet doit conserver au moins 1 plan.');
      return;
    }
    stopPlayback();
    const idx = project.scenes.findIndex((s) => s.id === sceneId);
    const fallbackScene = project.scenes[idx - 1] || project.scenes[idx + 1];
    setProject((prev) => ({
      ...prev,
      scenes: prev.scenes.filter((s) => s.id !== sceneId),
    }));
    if (fallbackScene) setSelectedSceneId(fallbackScene.id);
    setCurrentTime(0);
    setNoticeMessage('Plan supprimé du storyboard.');
  };

  const handleGenerateHooks = async () => {
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsGeneratingHooks(true);
    try {
      const resp = await fetch('/api/generate-hooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: project.title,
          story: project.sourceStory || project.scenes.map((s) => s.narration).join(' '),
          currentHook: project.scenes[0]?.narration || '',
          language: project.language,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Impossible de générer les accroches.');
      setViralHooks(Array.isArray(data.hooks) ? data.hooks : []);
      setNoticeMessage('3 accroches virales 0–3s (FR + EN) prêtes à tester sur le Plan 01.');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur génération des accroches.');
    } finally {
      setIsGeneratingHooks(false);
    }
  };

  const handleApplyHook = (hook: ViralHookOption) => {
    stopPlayback();
    const firstScene = project.scenes[0];
    if (!firstScene) return;

    setProject((prev) => {
      const activeLang = prev.language;
      const nextNarration = activeLang === 'fr' ? hook.narrationFr : hook.narrationEn;
      const nextBeat = activeLang === 'fr' ? hook.beatLabelFr : hook.beatLabelEn;

      return {
        ...prev,
        scenes: prev.scenes.map((sc, idx) => {
          if (idx !== 0) return sc;
          return {
            ...sc,
            narration: nextNarration,
            beatLabel: nextBeat,
            camera: hook.camera,
            effect: hook.effect,
            audioBase64: undefined,
            audioDurationSec: undefined,
            speechStartSec: undefined,
            speechEndSec: undefined,
            speechEnvelope: undefined,
            localized: {
              ...(sc.localized || {}),
              fr: {
                beatLabel: hook.beatLabelFr,
                narration: hook.narrationFr,
                propPrimaryText: sc.localized?.fr?.propPrimaryText ?? sc.prop.primaryText,
                propSecondaryText: sc.localized?.fr?.propSecondaryText ?? sc.prop.secondaryText,
              },
              en: {
                beatLabel: hook.beatLabelEn,
                narration: hook.narrationEn,
                propPrimaryText: sc.localized?.en?.propPrimaryText ?? sc.prop.primaryText,
                propSecondaryText: sc.localized?.en?.propSecondaryText ?? sc.prop.secondaryText,
              },
            },
          };
        }),
      };
    });

    setSelectedSceneId(firstScene.id);
    setActivePartIndex(parts.length > 1 ? 0 : null);
    setCurrentTime(0);
    setNoticeMessage(
      `Accroche « ${hook.angle} » appliquée au Plan 01 (FR + EN). Cliquez sur « Regénérer voix » pour synchroniser l’audio.`,
    );
  };

  const handleSaveCurrentProject = () => {
    const snapped = snapshotActiveLanguage(project);
    const updatedList = upsertSavedProject(snapped);
    setSavedProjects(updatedList);
    setNoticeMessage(`Projet « ${project.title} » sauvegardé dans Mes projets.`);
  };

  const handleOpenSavedProject = (saved: VideoProject) => {
    stopPlayback();
    const resolvedTrack = resolveTrackIdForProject(saved.musicTrackId, saved.musicStyle);
    const loaded: VideoProject = {
      ...saved,
      musicTrackId: resolvedTrack,
      scenes: attachOpenverseUrls(saved.scenes),
    };
    setProject(loaded);
    setStoryInput(loaded.sourceStory);
    setLanguage(loaded.language);
    setFormat(loaded.format);
    setTargetMinutes(loaded.targetMinutes || (loaded.format === 'full60' ? 1 : 2));
    setVoice(loaded.voice);
    setMusicStyle(loaded.musicStyle);
    setMusicTrackId(resolvedTrack);
    setBackdropMode(loaded.backdropMode || 'ai_svg');
    const loadedParts = computeParts(loaded);
    setActivePartIndex(loadedParts.length > 1 ? 0 : null);
    setCurrentTime(0);
    setSelectedSceneId(loaded.scenes[0]?.id || '');
    setViralHooks([]);
    setActiveSection('studio');
    setErrorMessage(null);
    setNoticeMessage(`Projet « ${loaded.title} » chargé dans l’atelier.`);
  };

  const handleDuplicateAnyProject = async (saved: VideoProject, isServer: boolean) => {
    if (isServer) {
      const resp = await fetch(`/api/projects/${encodeURIComponent(saved.id)}/duplicate`, {
        method: 'POST',
      });
      if (resp.ok) {
        await refreshServerLibrary();
        setNoticeMessage(`Copie serveur créée : « ${saved.title} ».`);
      }
      return;
    }
    const { copy, library } = duplicateSavedProject(saved);
    setSavedProjects(library);
    setNoticeMessage(`Copie créée : « ${copy.title} ».`);
  };

  const handleDeleteAnyProject = async (projectId: string, isServer: boolean) => {
    if (isServer) {
      await fetch(`/api/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
      await refreshServerLibrary();
      setNoticeMessage('Projet supprimé du serveur.');
      return;
    }
    const next = deleteSavedProject(projectId);
    setSavedProjects(next);
    setNoticeMessage('Projet supprimé de la bibliothèque locale.');
  };

  const handleLoadPreset = (preset: VideoProject) => {
    stopPlayback();
    const resolvedPresetTrack = resolveTrackIdForProject(preset.musicTrackId, preset.musicStyle);
    const enrichedPreset: VideoProject = {
      ...preset,
      musicTrackId: resolvedPresetTrack,
      backdropMode,
      subtitleStyle: project.subtitleStyle || 'karaoke_gold',
      subtitlePosition: project.subtitlePosition || 'bottom',
      transitionStyle: project.transitionStyle || 'whip_pan',
      cinemaGrade: project.cinemaGrade || 'comic_vibrant',
      autoDucking: project.autoDucking !== false,
      scenes: attachOpenverseUrls(preset.scenes),
    };
    setProject(enrichedPreset);
    setStoryInput(preset.sourceStory);
    setLanguage(preset.language);
    setFormat(preset.format);
    setTargetMinutes(preset.targetMinutes || 2);
    setVoice(preset.voice);
    setMusicStyle(preset.musicStyle);
    setMusicTrackId(resolvedPresetTrack);
    const presetParts = computeParts(enrichedPreset);
    setActivePartIndex(presetParts.length > 1 ? 0 : null);
    setCurrentTime(0);
    setSelectedSceneId(preset.scenes[0]?.id || '');
    setViralHooks([]);
    setActiveSection('studio');
    setErrorMessage(null);
    setNoticeMessage(
      presetParts.length > 1
        ? `Modèle chargé (${presetParts.length} parties de ~1 min). Cliquez sur « Version FR / EN » ou « Générer décors IA ».`
        : `Modèle chargé : « ${preset.title} ».`,
    );
  };

  const runExport = async (targetProj: VideoProject, label: string) => {
    if (isExporting) return;
    stopPlayback();
    setErrorMessage(null);
    setNoticeMessage(null);
    setActiveSection('studio');
    setIsExporting(true);
    setExportLabel(label);
    setExportProgress(0);

    const controller = new AbortController();
    exportAbortRef.current = controller;

    try {
      const result = await exportVideoFile({
        project: targetProj,
        audioEngine: getAudioEngine(),
        showSubtitles,
        voiceVol,
        musicVol,
        sfxVol,
        quality: 'fhd60',
        onProgress: setExportProgress,
        signal: controller.signal,
      });
      setNoticeMessage(`Vidéo (${targetProj.language.toUpperCase()}) exportée : ${result.filename}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'export vidéo.";
      if (msg !== 'Export annulé.') {
        setErrorMessage(msg);
      }
    } finally {
      setIsExporting(false);
      setExportLabel('');
      setExportProgress(0);
      exportAbortRef.current = null;
    }
  };

  /**
   * Ensures a target language has full localized script & metadata, translating via Gemini if missing.
   */
  const ensureLanguageTranslated = async (
    baseProject: VideoProject,
    targetLang: VideoLanguage,
  ): Promise<VideoProject> => {
    const snapped = snapshotActiveLanguage(baseProject);
    const alreadyReady =
      Boolean(snapped.localizedMeta?.[targetLang]) &&
      snapped.scenes.every((s) => Boolean(s.localized?.[targetLang]?.narration));
    if (alreadyReady) return snapped;

    const resp = await fetch('/api/translate-project', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetLanguage: targetLang,
        title: snapped.title,
        format: snapped.format,
        scenes: snapped.scenes,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error || `Échec traduction (${targetLang.toUpperCase()}).`);

    const sceneMap = new Map<string, Record<string, any>>();
    for (const item of data.scenes || []) {
      sceneMap.set(String(item.id), item);
    }

    return {
      ...snapped,
      localizedMeta: {
        ...(snapped.localizedMeta || {}),
        [targetLang]: {
          title: data.title || snapped.title,
          caption: data.caption || '',
          hashtags: Array.isArray(data.hashtags) ? data.hashtags : [],
          cliffhangerText: data.cliffhangerText || '',
        },
      },
      scenes: snapped.scenes.map((s) => {
        const tr = sceneMap.get(s.id);
        return {
          ...s,
          visualPrompt: s.visualPrompt || tr?.visualPrompt || defaultVisualPromptForScene(s),
          visualKeywords: s.visualKeywords || tr?.visualKeywords || defaultKeywordsForScene(s),
          localized: {
            ...(s.localized || {}),
            [targetLang]: {
              beatLabel: tr?.beatLabel || s.beatLabel,
              narration: tr?.narration || s.narration,
              propPrimaryText: tr?.propPrimaryText ?? s.prop.primaryText,
              propSecondaryText: tr?.propSecondaryText ?? s.prop.secondaryText,
            },
          },
        };
      }),
    };
  };

  /**
   * Sequential Batch Export (FR & EN, active part or all 1-minute parts):
   * Automatically translates & synthesizes any missing language voiceover before encoding each file.
   */
  const handleRunBatchExport = async (req: BatchExportRequest) => {
    if (isExporting || req.languages.length === 0) return;
    stopPlayback();
    setErrorMessage(null);
    setNoticeMessage(null);
    setIsExporting(true);
    setExportProgress(0);

    const controller = new AbortController();
    exportAbortRef.current = controller;
    const originalLang = project.language;

    try {
      let workingProj = snapshotActiveLanguage(project);

      // Step 1: Ensure translations & voiceovers exist for every selected language
      for (const lang of req.languages) {
        if (controller.signal.aborted) throw new Error('Export annulé.');
        setExportLabel(`Préparation version ${lang.toUpperCase()}...`);
        workingProj = await ensureLanguageTranslated(workingProj, lang);

        const langView = applyLanguageView(workingProj, lang);
        const missingAudio = !langView.scenes.every((s) => Boolean(s.audioBase64 || s.audioUrl));
        if (missingAudio) {
          setExportLabel(`Synthèse voix off ${lang.toUpperCase()}...`);
          const voicedView = await synthesizeLanguageVoiceover(langView, voice, lang, true);
          workingProj = snapshotActiveLanguage(voicedView);
        }
      }

      // Restore user's viewing language in React state while keeping all synthesized audio
      const syncedStateProj = applyLanguageView(workingProj, originalLang);
      setProject(syncedStateProj);

      // Step 2: Build sequential export jobs
      const jobs: { target: VideoProject; label: string }[] = [];
      for (const lang of req.languages) {
        const langProj = applyLanguageView(workingProj, lang);
        const langParts = computeParts(langProj);
        const langTag = lang.toUpperCase();

        if (langParts.length > 1 && req.exportAllParts) {
          for (const seg of langParts) {
            jobs.push({
              target: buildSegmentProject(langProj, seg),
              label: `Partie ${seg.partNumber}/${seg.totalParts} (${langTag})`,
            });
          }
        } else if (
          langParts.length > 1 &&
          safePartIndex !== null &&
          langParts[safePartIndex]
        ) {
          const seg = langParts[safePartIndex];
          jobs.push({
            target: buildSegmentProject(langProj, seg),
            label: `Partie ${seg.partNumber}/${seg.totalParts} (${langTag})`,
          });
        } else {
          jobs.push({
            target: { ...langProj, cliffhangerText: '' },
            label: `Vidéo complète (${langTag})`,
          });
        }
      }

      // Step 3: Encode & download each video sequentially
      const exportedFiles: string[] = [];
      for (let i = 0; i < jobs.length; i++) {
        if (controller.signal.aborted) throw new Error('Export annulé.');
        const job = jobs[i];
        setExportLabel(`Vidéo ${i + 1}/${jobs.length} · ${job.label}`);
        setExportProgress(0);

        const res = await exportVideoFile({
          project: job.target,
          audioEngine: getAudioEngine(),
          showSubtitles: req.includeSubtitles,
          voiceVol,
          musicVol,
          sfxVol,
          quality: req.quality,
          onProgress: setExportProgress,
          signal: controller.signal,
        });
        exportedFiles.push(res.filename);
      }

      setNoticeMessage(
        exportedFiles.length === 1
          ? `Vidéo exportée : ${exportedFiles[0]}`
          : `${exportedFiles.length} vidéos exportées avec succès (${req.languages.map((l) => l.toUpperCase()).join(' + ')}).`,
      );
      setIsExportModalOpen(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erreur lors de l'export en lot.";
      if (msg !== 'Export annulé.') {
        setErrorMessage(msg);
      }
    } finally {
      setIsExporting(false);
      setExportLabel('');
      setExportProgress(0);
      exportAbortRef.current = null;
    }
  };

  const handleExportSpecificPart = (partIndex: number) => {
    const seg = parts[partIndex];
    if (!seg) return;
    setActivePartIndex(partIndex);
    setCurrentTime(0);
    void runExport(
      buildSegmentProject(project, seg),
      `Export Partie ${seg.partNumber}/${seg.totalParts} (${project.language.toUpperCase()})`,
    );
  };

  const handleCancelExport = () => {
    exportAbortRef.current?.abort();
  };

  return (
    <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#0B0D12] text-slate-900 dark:text-[#F1F5F9] flex flex-col transition-colors">
      {/* Navigation pilule réduite à 3 entrées : Créer, Mes vidéos, Réglages. */}
      {/* En-tête mobile en deux lignes : logo et actions, puis navigation pleine largeur. */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-[#0B0D12]/90 backdrop-blur border-b border-slate-200/80 dark:border-white/8 px-3 py-2 sm:h-16 sm:px-8 sm:py-0 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-2 sm:gap-6">
        <div className="order-1 flex items-center gap-2 sm:gap-3 shrink-0">
          {activeSection === 'studio' && (
            <button
              type="button"
              onClick={() => setActiveSection('create')}
              aria-label="Retour à Créer"
              className="rs-press min-h-11 min-w-11 grid place-items-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-white/8"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('create');
            }}
            className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            ReelStick
          </a>
        </div>

        {/* Pilule pleine largeur sur mobile : les 3 entrées restent visibles sans défilement. */}
        <nav
          aria-label="Navigation principale"
          className="order-3 sm:order-2 grid grid-cols-3 w-full sm:w-auto sm:flex sm:items-center gap-1 p-1 sm:p-0 rounded-full bg-slate-100 dark:bg-white/8 sm:bg-transparent sm:dark:bg-transparent"
        >
          {(
            [
              { id: 'create', label: 'Créer' },
              { id: 'videos', label: 'Mes vidéos' },
              { id: 'settings', label: 'Réglages' },
            ] as Array<{ id: ActiveSection; label: string }>
          ).map((item) => {
            const active =
              activeSection === item.id ||
              (item.id === 'create' && (activeSection === 'studio' || activeSection === 'job'));
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'videos') void refreshServerLibrary();
                  setActiveSection(item.id);
                }}
                className={`rs-press min-h-11 px-2 sm:px-5 py-2 text-[13px] sm:text-sm font-semibold rounded-full whitespace-nowrap ${
                  active
                    ? 'bg-slate-900 text-white shadow-md dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/6'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="order-2 sm:order-3 ml-auto sm:ml-0 flex items-center gap-2 shrink-0">
          {/* Ressources reste accessible en secondaire, sans encombrer la navigation. */}
          <button
            type="button"
            onClick={() => setActiveSection('assets')}
            className="hidden md:inline text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white underline underline-offset-4"
          >
            Ressources
          </button>
          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label="Changer le thème clair ou sombre"
            className="rs-press min-h-11 min-w-11 grid place-items-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white bg-slate-100 dark:bg-white/8 hover:bg-slate-200 dark:hover:bg-white/14 rounded-xl"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setIsExportModalOpen(true)}
            disabled={isGeneratingVideo}
            aria-label="Exporter"
            title="Exporter"
            className="rs-press rs-cta inline-flex min-h-11 items-center justify-center gap-2 px-3 sm:px-4 py-2 text-xs font-bold text-white disabled:opacity-50 rounded-xl whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            {/* Libellé masqué sur mobile : l'icône suffit et libère la navigation. */}
            <span className="hidden sm:inline">Exporter</span>
          </button>
        </div>
      </header>

      {/* Feedback Banner (Error or Confirmation) */}
      {(errorMessage || noticeMessage) && (
        <div
          className={`px-6 py-2.5 text-xs flex items-center justify-between gap-4 border-b ${
            errorMessage
              ? 'bg-red-50 dark:bg-red-950/60 border-red-200 dark:border-red-500/30 text-red-800 dark:text-red-200'
              : 'bg-white dark:bg-[#131722] border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200'
          }`}
        >
          <div className="flex items-center gap-2">
            {errorMessage && <AlertCircle className="w-4 h-4 text-red-500 shrink-0" />}
            <span>{errorMessage || noticeMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setErrorMessage(null);
              setNoticeMessage(null);
            }}
            aria-label="Fermer la notification"
            className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Content */}
      {/* Clé par section : l'entrée douce rejoue à chaque changement d'écran. */}
      <main key={activeSection} className="rs-view flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-6">
        {activeSection === 'create' ? (
          <CreateStudioView
            synopsis={storyInput}
            targetMinutes={targetMinutes}
            visualStyle={visualStyle}
            costMode={costMode}
            includeFr={includeFr}
            includeEn={includeEn}
            voice={voice}
            musicTrackId={musicTrackId}
            isSeries={format === 'series'}
            includeSubtitles={showSubtitles}
            isGeneratingIdea={isGeneratingIdea}
            isStartingJob={isStartingJob}
            onChangeSynopsis={setStoryInput}
            onChangeTargetMinutes={(m) => {
              setTargetMinutes(m);
              if (m > 1) setFormat('series');
            }}
            onChangeVisualStyle={setVisualStyle}
            onChangeCostMode={setCostMode}
            onToggleLanguage={(lang) => {
              if (lang === 'fr') {
                if (includeFr && !includeEn) return;
                setIncludeFr((v) => !v);
              } else {
                if (includeEn && !includeFr) return;
                setIncludeEn((v) => !v);
              }
            }}
            onChangeVoice={setVoice}
            onChangeMusicTrack={handleSelectMusicTrack}
            onChangeIsSeries={(v) => setFormat(v ? 'series' : 'full60')}
            onChangeIncludeSubtitles={setShowSubtitles}
            onGenerateIdea={(topic) => {
              if (topic !== undefined) setTopicInput(topic);
              void handleGenerateIdea();
            }}
            onStartVideoGeneration={() => void handleStartV2Job()}
            onOpenStudioEditor={() => setActiveSection('studio')}
          />
        ) : activeSection === 'job' && activeJob ? (
          <GenerationProgressView
            job={activeJob}
            project={project}
            projectTitle={project.title}
            onCancel={() => void handleCancelActiveJob()}
            onResume={() => void handleResumeActiveJob()}
            onRetryStep={(key) => void handleRetryJobStep(key)}
            onOpenInStudio={() => {
              const pParts = computeParts(project);
              setActivePartIndex(pParts.length > 1 ? 0 : null);
              setCurrentTime(0);
              setSelectedSceneId(project.scenes[0]?.id || '');
              setActiveSection('studio');
            }}
            onCreateAnother={() => setActiveSection('create')}
          />
        ) : activeSection === 'videos' ? (
          <MyVideosView
            serverProjects={serverProjects}
            localProjects={savedProjects}
            jobs={serverJobs}
            activeProjectId={project.id}
            onOpenProject={handleOpenSavedProject}
            onDuplicateProject={(p, isServer) => void handleDuplicateAnyProject(p, isServer)}
            onDeleteProject={(id, isServer) => void handleDeleteAnyProject(id, isServer)}
            onExportProject={(p) => {
              handleOpenSavedProject(p);
              setIsExportModalOpen(true);
            }}
            onInspectJob={(id) => void handleInspectServerJob(id)}
            onCreateNew={() => setActiveSection('create')}
          />
        ) : activeSection === 'assets' ? (
          <AssetsView
            activeProject={project}
            selectedTrackId={musicTrackId}
            customMusicName={project.customMusicName}
            previewingTrackId={previewingTrackId}
            loadingTrackId={loadingTrackId}
            onSelectTrack={handleSelectMusicTrack}
            onTogglePreview={handleTogglePreviewTrack}
            onUploadCustomMusic={handleUploadCustomMusic}
            onLoadPreset={handleLoadPreset}
            onBackToStudio={() => {
              getAudioEngine().stopPreview();
              setPreviewingTrackId(null);
              setActiveSection('studio');
            }}
          />
        ) : activeSection === 'settings' ? (
          <SettingsView
            theme={theme}
            defaultLanguage={language}
            defaultVoice={voice}
            defaultCostMode={costMode}
            defaultResolution={defaultResolution}
            onChangeTheme={setTheme}
            onChangeDefaultLanguage={setLanguage}
            onChangeDefaultVoice={setVoice}
            onChangeDefaultCostMode={setCostMode}
            onChangeDefaultResolution={setDefaultResolution}
          />
        ) : (
          /* Full 3-Column Studio Editor (Preserves 100% of all 18 features!) */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Story Creation & Parameters */}
            <section className="lg:col-span-4 bg-[#131722] text-[#F1F5F9] border border-slate-200 dark:border-white/8 rounded-2xl p-5 shadow-sm">
              <CreationPanel
                topicInput={topicInput}
                storyInput={storyInput}
                language={language}
                format={format}
                targetMinutes={targetMinutes}
                voice={voice}
                musicTrackId={musicTrackId}
                backdropMode={backdropMode}
                generateBothVoices={generateBothVoices}
                customMusicName={project.customMusicName}
                previewingTrackId={previewingTrackId}
                loadingTrackId={loadingTrackId}
                isGeneratingIdea={isGeneratingIdea}
                isGeneratingVideo={isGeneratingVideo}
                isGeneratingTts={isGeneratingTts}
                progressMessage={progressMessage}
                onChangeTopic={setTopicInput}
                onChangeStory={setStoryInput}
                onChangeLanguage={setLanguage}
                onChangeFormat={(f) => {
                  setFormat(f);
                  if (f === 'series' && targetMinutes < 2) setTargetMinutes(2);
                  setProject((prev) => ({
                    ...prev,
                    format: f,
                    targetMinutes: f === 'full60' ? 1 : Math.max(2, targetMinutes),
                    cliffhangerText:
                      f === 'series'
                        ? prev.cliffhangerText ||
                          (language === 'fr' ? 'ABONNE-TOI POUR LA PARTIE 2' : 'FOLLOW FOR PART 2')
                        : '',
                  }));
                }}
                onChangeTargetMinutes={(m) => {
                  setTargetMinutes(m);
                  setProject((prev) => ({ ...prev, targetMinutes: m }));
                }}
                onChangeVoice={setVoice}
                onChangeMusicTrack={handleSelectMusicTrack}
                onChangeBackdropMode={handleChangeBackdropMode}
                onChangeGenerateBothVoices={setGenerateBothVoices}
                onTogglePreviewTrack={handleTogglePreviewTrack}
                onOpenMusicBank={() => setActiveSection('assets')}
                onGenerateIdea={handleGenerateIdea}
                onGenerateFullVideo={handleGenerateFullVideo}
                onGenerateVoiceoverOnly={handleGenerateVoiceoverOnly}
              />
            </section>

            {/* Center Column: Dominant 9:16 Video Player + FR/EN Switcher + Honest TikTok Pack */}
            <section className="lg:col-span-4 flex flex-col items-center justify-start py-1">
              <VideoPreview
                project={displayProject}
                parts={parts}
                activePartIndex={safePartIndex}
                fullDurationSec={fullTimeline.totalDurationSec}
                currentTime={currentTime}
                isPlaying={isPlaying}
                showSubtitles={showSubtitles}
                showTikTokOverlay={showTikTokOverlay}
                voiceVol={voiceVol}
                musicVol={musicVol}
                sfxVol={sfxVol}
                isExporting={isExporting}
                exportLabel={exportLabel}
                exportProgress={exportProgress}
                isTranslating={isTranslating}
                isGeneratingArt={isGeneratingArt}
                isGeneratingTts={isGeneratingTts}
                isGeneratingTrends={isGeneratingTrends}
                onSwitchLanguage={handleSwitchLanguage}
                onChangeBackdropMode={handleChangeBackdropMode}
                onChangeSubtitleStyle={handleChangeSubtitleStyle}
                onChangeSubtitlePosition={handleChangeSubtitlePosition}
                onChangeTransitionStyle={handleChangeTransitionStyle}
                onChangeCinemaGrade={handleChangeCinemaGrade}
                onToggleAutoDucking={handleToggleAutoDucking}
                onGenerateAllBackdrops={handleGenerateAllBackdrops}
                onGenerateVoiceForCurrentLang={handleGenerateVoiceoverOnly}
                onSelectPart={handleSelectPart}
                onAutoSliceMinute={handleAutoSliceMinute}
                onTogglePlay={handleTogglePlay}
                onRestart={handleRestart}
                onSeek={handleSeek}
                onToggleSubtitles={() => setShowSubtitles((s) => !s)}
                onToggleTikTokOverlay={() => setShowTikTokOverlay((s) => !s)}
                onChangeVolumes={handleChangeVolumes}
                onCancelExport={handleCancelExport}
                onUpdateCaption={handleUpdateCaption}
                onRegenerateTrends={handleRegenerateTrends}
              />
            </section>

            {/* Right Column: Storyboard, QA Score, Visual Prompt, Characters, Hooks 0-3s */}
            <section
              id="storyboard-panel"
              className="lg:col-span-4 bg-[#131722] text-[#F1F5F9] border border-slate-200 dark:border-white/8 rounded-2xl p-5 shadow-sm"
            >
              <SceneInspector
                project={project}
                parts={parts}
                selectedSceneId={selectedSceneId}
                regeneratingSceneId={regeneratingSceneId}
                regeneratingArtSceneId={regeneratingArtSceneId}
                regeneratingVideoSceneId={regeneratingVideoSceneId}
                isExporting={isExporting}
                viralHooks={viralHooks}
                isGeneratingHooks={isGeneratingHooks}
                onSelectScene={handleSelectSceneFromStoryboard}
                onUpdateScene={handleUpdateScene}
                onAddScene={handleAddScene}
                onDuplicateScene={handleDuplicateScene}
                onMoveScene={handleMoveScene}
                onDeleteScene={handleDeleteScene}
                onTogglePartBreak={handleTogglePartBreak}
                onExportPart={handleExportSpecificPart}
                onUpdateCliffhanger={(text) =>
                  setProject((prev) => ({
                    ...prev,
                    cliffhangerText: text,
                    localizedMeta: {
                      ...(prev.localizedMeta || {}),
                      [prev.language]: {
                        title: prev.title,
                        caption: prev.caption,
                        hashtags: prev.hashtags,
                        cliffhangerText: text,
                      },
                    },
                  }))
                }
                onRegenerateSceneVoice={handleRegenerateSceneVoice}
                onRegenerateSceneArt={handleRegenerateSceneArt}
                onRegenerateSceneVideo={handleRegenerateSceneVideo}
                onGenerateHooks={handleGenerateHooks}
                onApplyHook={handleApplyHook}
              />
            </section>
          </div>
        )}
      </main>

      {/* Export Studio, Server FFmpeg MP4 & TikTok 9:16 Cover PNG Modal */}
      <ExportStudioModal
        isOpen={isExportModalOpen}
        project={project}
        parts={parts}
        activePartIndex={safePartIndex}
        isExporting={isExporting}
        exportLabel={exportLabel}
        exportProgress={exportProgress}
        onClose={() => setIsExportModalOpen(false)}
        onRunBatchExport={(req) => void handleRunBatchExport(req)}
        onCancelExport={handleCancelExport}
      />
    </div>
  );
}
