# Documentation Technique — REELSTICK V2

## 1. Synthèse de la refonte

ReelStick est un studio de création vidéo narrative complet : prompt vers MP4 vertical 1080×1920, storyboard bilingue FR/EN, voix synchronisée aux scènes et aux sous-titres, banque musicale, mixage, lecteur et timeline, inspecteur de scène, régénérations individuelles, accroches, descriptions et hashtags, bibliothèque de projets, couvertures TikTok 9:16, exports multilingues et `.srt`. Le parcours fonctionne sans aucune clé API en mode 100 % local, et gagne en qualité avec Groq, Cloudflare ou ElevenLabs quand leurs clés sont présentes côté serveur. Gemini reste un fournisseur optionnel, jamais obligatoire.

Le mode **Stickman 2.5D** reste disponible comme style optionnel, tandis que **Réalisme cinématographique** (`cinematic_realism`), **Animation 3D** (`3d_animation`) et **Illustration narrative** (`illustrated`) deviennent les moteurs visuels de premier plan.

---

## 2. Architecture des modules créés & enrichis

### Types métier (`src/types/`)
- `src/types/story.ts` : `VisualStyle`, `AnimationMode`, `StoryAnalysis`, `CharacterProfile` (`character_001`…), `LocationProfile` (`location_001`…), `StoryBible`, `StructuredScene`, `VisualQaReport`.
- `src/types/media.ts` : Interfaces provider-agnostiques `ImageGenerationProvider`, `VideoGenerationProvider`, `VoiceGenerationProvider`, `SubtitleAlignmentProvider`, `MediaAssetRecord`, `PublicationPack`, `GenerationCostEstimate`.
- `src/types/jobs.ts` : `GenerationJob`, `JobStepRecord`, `JOB_STEPS_TEMPLATE` (pipeline de 12 étapes persistées).
- `src/types/video.ts` : Extension rétrocompatible de `VideoScene` et `VideoProject` (`storyAnalysis`, `storyBible`, `publicationPack`, `imageUrl`, `videoUrl`, `audioUrl`, `qaReport`, `wordTimings`, `chapterNumber`, `visualStyle`, `animationMode`).

### Story Engine & QA Multimodale (`src/engine/`)
- `src/engine/storyEngine.ts` :
  - **Étape A (`analyzeSynopsis`)** : Extraction structurée du genre, époque, contexte, personnages, relations, objets clés, chronologie et retournements. Préserve les faits historiques/factuels et signale les éléments non vérifiés dans `unverifiedElementsNote`.
  - **Étape B (`createVisualBible`)** : Construction de la fiche visuelle persistante (palette, lumière, grammaire caméra, fiches personnages détaillées avec IDs uniques, fiches lieux).
  - **Étape C (`buildStructuredStoryboard`)** : Découpage bilingue FR/EN chronologique sans troncature artificielle des prompts (`imagePrompt`, `animationPrompt`, `requiredElements`, `forbiddenElements`, `chapterNumber`, durée libre 1 à 20+ minutes).
  - **Pack publication (`generatePublicationPack`)** : Génère titre, accroche, description, CTA et suggestions de hashtags thématiques en FR et EN avec mention explicite `trendDataSource: 'thematic_suggestions_only'` (aucune simulation de tendances TikTok temps réel).
- `src/engine/imageQualityControl.ts` :
  - Juge multimodal (`gemini-4-hydrogen`) notant chaque image sur **100 points** :
    - Correspondance narrative : `/30`
    - Respect des personnages : `/20`
    - Respect du décor : `/15`
    - Respect des objets : `/15`
    - Respect des actions : `/10`
    - Cohérence du style : `/10`
  - Seuil minimal : **80/100**. Jusqu'à **2 régénérations correctives** automatiques avec conservation systématique de la meilleure image validée.

### Providers IA & Stockage (`src/providers/`)
- `src/providers/images/geminiImageProvider.ts` : Génération 9:16 réelle via Gemini Image (`gemini-3.1-flash-lite-image` / `gemini-nano-banana-2.1`), transmission native des images de référence personnage via `inlineData`, validation des octets magiques PNG/JPEG/WEBP. Jamais de faux SVG.
- `src/providers/images/klingImageProvider.ts` : Adaptateur optionnel Kling Image.
- `src/providers/videos/geminiVideoProvider.ts` : Animation vidéo 9:16 réelle via `gemini-omni-1.2-flash` (Interactions API).
- `src/providers/videos/externalVideoProviders.ts` : Adaptateurs optionnels Kling Video et Runway Gen-3/Gen-4.
- `src/providers/voices/voiceProviders.ts` : `ElevenLabsVoiceProvider` en premier choix FR/EN si la clé est présente, `CloudflareVoiceProvider` pour l'anglais, `GeminiVoiceProvider` optionnel, avec analyse réelle de durée audio pour la synchronisation.
- `src/providers/voices/localVoiceProvider.ts` : voix 100 % locale sans clé (Piper ou espeak-ng détectés sur la machine, ou commande personnalisée).
- `src/providers/images/cloudflareImageProvider.ts` : génération d'images Cloudflare Workers AI, secours procédural stickman dessiné par le code si aucun fournisseur d'images n'est configuré.
- `src/engine/localMode.ts`, `src/engine/retention.ts`, `src/engine/voiceSync.ts`, `src/engine/performance.ts` : storyboard local sans clé, formats de rétention TikTok 61-75 s et Court 35-50 s, durée d'écran pilotée par la narration réelle, parallélisation bornée et cache.
- `src/providers/storage/diskStorage.ts` : Persistance atomique dans `.reelstick-data/` (`projects/`, `media/`, `jobs/`, `tmp/`, `assets-index.json`) avec déduplication par hash de prompt.

### Sous-titres, FFmpeg & Orchestrateur (`src/engine/`)
- `src/engine/subtitleEngine.ts` : Alignement temporel au mot, regroupement 3–6 mots lisibles sur mobile, génération `.srt` synchronisé et `.ass` karaoké TikTok.
- `src/engine/ffmpegExportEngine.ts` : Export serveur réel `ffmpeg` (H.264 `libx264`, AAC 192 kbps, `yuv420p`, 1080×1920 ou 720×1280, 30 fps, `+faststart`), support des clips vidéo IA, du mouvement Ken Burns sur images IA, du mixage musique et du découpage par chapitre (~1 minute). Vérification obligatoire via `ffprobe` avant livraison.
- `src/engine/jobOrchestrator.ts` : Exécution asynchrone persistée des 12 étapes avec support de l'annulation (`/cancel`), de la reprise (`/resume` en sautant les étapes déjà validées) et de la relance d'une étape isolée (`/retry-step`), ainsi que les régénérations unitaires d'image et d'animation vidéo par scène.

---

## 3. Endpoints API V2 (`server.ts`)

| Méthode | Route | Description |
| :--- | :--- | :--- |
| `GET` | `/api/providers/status` | État en lecture seule des providers configurés et de FFmpeg/FFprobe |
| `POST` | `/api/estimate` | Estimation du nombre de scènes, temps de rendu et budget selon durée & mode d'animation |
| `POST` | `/api/jobs` | Crée et lance un job asynchrone de génération 12 étapes |
| `GET` | `/api/jobs` | Liste les jobs persistés |
| `GET` | `/api/jobs/:jobId` | État détaillé d'un job et de ses 12 étapes |
| `POST` | `/api/jobs/:jobId/cancel` | Annule un job en cours proprement |
| `POST` | `/api/jobs/:jobId/resume` | Reprend un job interrompu sans perdre les étapes complétées |
| `POST` | `/api/jobs/:jobId/retry-step` | Relance une étape précise (ex. `generate_images` ou `export_videos`) |
| `GET` | `/api/projects` | Liste tous les projets sauvegardés côté serveur |
| `GET/PUT/DELETE` | `/api/projects/:id` | Lecture, mise à jour et suppression d'un projet serveur |
| `GET` | `/api/assets` | Liste des médias générés (images, vidéos, voix, exports, SRT) |
| `GET` | `/api/media/:assetId` | Streaming sécurisé des médias (avec en-têtes `Range` pour lecture vidéo/audio) |
| `POST` | `/api/projects/:id/scenes/:sceneId/regenerate-image` | Régénère l'image d'une scène avec contrôle qualité 100 pts |
| `POST` | `/api/projects/:id/scenes/:sceneId/regenerate-video` | Anime une scène précise avec le provider vidéo |
| `POST` | `/api/projects/:id/export-mp4` | Exporte en vrai MP4 H.264/AAC vérifié par `ffprobe` (complet ou par chapitre) |
| `POST` | `/api/projects/:id/export-srt` | Génère et sauvegarde un fichier `.srt` synchronisé (FR ou EN, complet ou chapitre) |

---

## 4. UX / UI

- **Thème** (`src/index.css`) : interface sombre simple et lisible par défaut, thème clair disponible, choix enregistré localement et basculable dans Réglages.
- **Navigation en 3 entrées** :
  1. `Créer` (`CreateStudioView.tsx`) : prompt en grand, Français/English, un seul choix de durée visible (TikTok 61-75 s par défaut, Court 35-50 s), anciennes durées rangées dans Options sous « Durée personnalisée », récapitulatif avant génération, gros bouton « Générer ma vidéo ».
  2. `Mes vidéos` (`MyVideosView.tsx`) : galerie unifiée des projets serveur et locaux, suivi des jobs actifs ou interrompus.
  3. `Réglages` (`SettingsView.tsx`) : thème, préférences par défaut et état en lecture seule des fournisseurs serveur (**aucun champ de clé API dans l'interface**).
  - `Ressources` (`AssetsView.tsx`) reste accessible en secondaire, sans encombrer la navigation : Visual Bible, médias générés, banque musicale et presets narratifs.
- **Vues contextuelles** :
  - `GenerationProgressView.tsx` : Suivi temps réel des 12 étapes avec actions Annuler, Reprendre, Relancer une étape, Ouvrir dans le Studio.
  - Studio (`VideoPreview.tsx`, `SceneInspector.tsx`, `ExportStudioModal.tsx`) : Prévisualisation des clips vidéo IA + images IA + Stickman 2.5D, score QA 100 points dans l'inspecteur, export serveur MP4 H.264/AAC prioritaire avec rapport `ffprobe`.

---

## 5. Sécurité & fiabilité

- **Isolation des secrets** : Toutes les clés API restent exclusivement côté serveur (`process.env`). Aucun champ de saisie de clé dans le navigateur.
- **Protection anti-SSRF** (`src/server/security.ts`) : `/api/scene-photo` applique une liste blanche stricte d'hôtes médias approuvés et rejette localhost, IP privées RFC1918 et adresses de métadonnées cloud (`169.254.x.x`).
- **Confinement des chemins** (`resolveSafePath`, `sanitizeId`) : Toute lecture/écriture disque dans `.reelstick-data/` est confinée au répertoire autorisé (protection contre `../`).
- **Vérification MIME par octets magiques** (`validateMimeMatchesBuffer`) : Chaque image, audio ou vidéo généré est validé sur ses octets réels avant stockage.
- **Limitation de débit & concurrence** (`createRateLimiter`, `ConcurrencyGate`) : Protection des endpoints IA et export FFmpeg contre les abus et surcharges serveur.

---

## 6. Intégration Groq (Prioritaire texte) & transparence des providers

- **Routage automatique texte (`src/server/groqClient.ts`, `src/server/textProviderRouter.ts`)** :
  - **Groq en priorité** dès que `GROQ_API_KEY` est configurée côté serveur pour : Story Engine (`analyzeSynopsis`, `createVisualBible`, `buildStructuredStoryboard`), génération/reformulation d'histoires (`/api/generate-idea`), traduction FR/EN (`/api/translate-project`), descriptions & hashtags TikTok (`generatePublicationPack`, `/api/generate-trends`) et accroches 0–3 s (`/api/generate-hooks`).
  - **Modèles vérifiés dynamiquement** via `GET /openai/v1/models` (cache 10 min) : sélection automatique parmi les modèles réellement exposés sur la clé active (ex. `openai/gpt-oss-120b` pour le Story Engine et `openai/gpt-oss-20b` pour les tâches rapides FR/EN, TikTok et le diagnostic minimal ; limites gratuites mesurées en direct : `1 000 req/jour` et `8 000 tokens/min` sur `openai/gpt-oss-20b`, affichées dans *Réglages*).
  - **Secours automatique** : si `GROQ_API_KEY` est absente, en limite de quota (`429`, avec pause automatique), en erreur réseau ou si la validation JSON échoue, le routeur bascule sur Gemini quand sa clé est présente, sinon sur le storyboard local construit depuis le prompt. Aucune clé n'est obligatoire.
  - **Séparation stricte** : Groq n'est **jamais** utilisé pour la génération d'images, la génération de vidéos, la QA visuelle multimodale 100 pts, le TTS ou l'alignement audio. Les images viennent de Cloudflare, Gemini ou Kling, ou des décors procéduraux ; la voix d'ElevenLabs, Cloudflare en anglais, Piper/espeak en local, ou Gemini en option.
  - **Diagnostic intégré** : écran **Réglages** → bouton *Tester Groq* (`POST /api/providers/groq/test`, protégé par rate-limiter) affichant le modèle vérifié, la latence, les quotas restants, la liste des modèles chat disponibles et les erreurs éventuelles (avec masquage automatique des clés).
- **Opérationnels sans aucune clé, avec FFmpeg et une voix locale (Piper/espeak)** :
  - Storyboard local FR/EN, décors procéduraux stickman, voix locale synchronisée aux scènes et aux sous-titres, formats de rétention 61-75 s et 35-50 s, export serveur MP4 H.264/AAC via `ffmpeg` + vérification `ffprobe`, sous-titres `.srt`/`.ass`, persistance jobs et projets.
- **Qualité supérieure avec clés optionnelles** : Groq pour les histoires, Cloudflare pour les images et la voix anglaise, ElevenLabs pour la voix FR/EN, Gemini en secours texte, QA visuelle, voix, images et vidéos quand sa clé est présente.
- **Dépendants d'une clé Gemini avec facturation (billing) activée** :
  - Génération d'images réelles (`gemini-3.1-flash-lite-image` / `gemini-nano-banana-2.1`) et génération vidéo native (`gemini-omni-1.2-flash`). Si le quota ou la facturation refuse l'appel, ReelStick signale clairement l'erreur dans le job sans jamais substituer un faux SVG ou une image factice.
- **Providers optionnels** : Groq, Cloudflare, ElevenLabs, Gemini, Kling et Runway s'activent dès que leurs variables serveur correspondantes sont renseignées dans `.env`, avec bascule automatique vers les secours locaux en cas d'absence ou d'erreur.
