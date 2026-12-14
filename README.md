# ReelStick V2 — Studio IA de Création Vidéo Narrative 9:16

ReelStick V2 est un studio de création de vidéos narratives verticales (9:16 pour TikTok, Reels, Shorts) qui transforme un simple synopsis en un projet complet bilingue **Français + Anglais** : compréhension narrative, **Visual Bible** persistante, storyboard structuré, génération d'images et d'animations IA contrôlées par QA multimodale (100 points), voix Gemini TTS, sous-titres synchronisés au mot, export **MP4 H.264/AAC 1080×1920** vérifié par `ffprobe` et fichiers `.srt`.

---

## Architecture V2

- **Frontend** (`src/`): React 19 + TypeScript + Tailwind CSS v4 (design inspiré Revolut, **Mode Clair & Mode Sombre**, navigation en 4 onglets `Créer`, `Mes vidéos`, `Ressources`, `Paramètres` + Studio d'édition & Suivi de génération 12 étapes).
- **Backend** (`server.ts`, `src/server/`): Express 4 monté avec `vite.middlewares` en dev, stockage persistant sur disque (`.reelstick-data/`), streaming sécurisé `/api/media/:assetId` avec support HTTP Range.
- **Moteurs IA** (`src/engine/`, `src/providers/`):
  - `src/engine/storyEngine.ts` : Analyse du synopsis (`StoryAnalysis`), création de la `StoryBible` (`character_001`…, `location_001`…), storyboard structuré bilingue FR/EN, pack publication TikTok honnête.
  - `src/engine/imageQualityControl.ts` : Évaluation multimodale sur **100 points** (seuil `80/100`), jusqu'à 2 régénérations correctives automatiques sans jamais écraser une meilleure image validée.
  - `src/engine/videoGenerationEngine.ts` : Abstraction multi-providers (`GeminiImageProvider`, `KlingImageProvider`, `GeminiVideoProvider`, `KlingVideoProvider`, `RunwayVideoProvider`, `GeminiVoiceProvider`, `ElevenLabsVoiceProvider`) et modes d'animation (`economy`, `smart`, `cinematic`).
  - `src/engine/subtitleEngine.ts` : Alignement temporel au mot, sous-titres mobiles (3-6 mots), export `.srt` et `.ass` TikTok.
  - `src/engine/ffmpegExportEngine.ts` : Assemblage serveur `ffmpeg` en vrai MP4 **1080×1920 H.264 / AAC 30fps** (vidéo complète ou chapitres de ~1 minute, FR & EN) + vérification systématique `ffprobe`.
  - `src/engine/jobOrchestrator.ts` : Pipeline asynchrone en **12 étapes** avec persistance disque, annulation, reprise et relance par étape sans perdre les médias déjà produits.

---

## Prérequis & Variables d'environnement

Copiez `.env.example` vers `.env` et renseignez les variables nécessaires côté serveur :

- `GEMINI_API_KEY` *(obligatoire)* : active le Story Engine, la Visual Bible, la QA multimodale, les voix Gemini TTS, ainsi que la génération d'images (`gemini-3.1-flash-lite-image` / `gemini-nano-banana-2.1`) et de vidéos (`gemini-omni-1.2-flash`) lorsque le billing du projet Google Cloud est activé.
- `KLING_ACCESS_KEY`, `KLING_SECRET_KEY`, `RUNWAY_API_KEY`, `ELEVENLABS_API_KEY` *(optionnels)* : détectés automatiquement côté serveur et visibles en lecture seule dans **Paramètres**.
- `ffmpeg` et `ffprobe` doivent être installés sur la machine serveur pour l'export MP4 serveur.

---

## Commandes

```bash
# Installer les dépendances
npm install

# Démarrer le studio en développement (port 3000)
npm run dev

# Vérifier les types TypeScript
npm run lint

# Compiler le bundle de production
npm run build

# Lancer la suite de tests réels V2 (Sécurité, FFmpeg/FFprobe MP4, Reprise Job, Story Engine)
npx tsx scripts/test-v2.ts
```

Pour la documentation technique complète de l'architecture V2, consultez [`docs/REELSTICK_V2.md`](docs/REELSTICK_V2.md).


---

## Parcours simple : prompt -> vidéo

1. Écris ton prompt sur l'écran **Créer**.
2. Choisis **Français**, **English**, ou les deux (script, voix et sous-titres suivent la langue).
3. Appuie sur **Générer ma vidéo** : la durée de chaque scène est pilotée par la narration réelle, plus une courte respiration, pour que la voix suive l'image sans décalage cumulatif.
4. Télécharge le MP4 vertical 1080x1920 vérifié automatiquement (résolution, cadence, durée, piste audio).

Les options style, qualité, voix et musique sont repliées dans **Options** ; la navigation tient en 3 entrées : Créer, Mes vidéos, Réglages.

## Vérifier sans clés

```bash
# Tests de synchronisation voix/image, langues et export réel FFmpeg
bun run test

# Vidéo de démonstration locale (images et voix simulées, étiquetées démo)
bun run demo
```

Pour une vraie génération, copie `.env.example` vers `.env`, renseigne `GEMINI_API_KEY` côté serveur, puis lance `bun run dev`.
