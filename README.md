# ReelStick V2 — Studio IA de Création Vidéo Narrative 9:16

ReelStick V2 est un studio de création de vidéos narratives verticales (9:16 pour TikTok, Reels, Shorts) qui transforme un simple synopsis en un projet complet bilingue **Français + Anglais** : compréhension narrative, **Visual Bible** persistante, storyboard structuré, génération d'images et d'animations, voix FR/EN (ElevenLabs, Cloudflare, locale ou Gemini optionnel), sous-titres synchronisés au mot, export **MP4 H.264/AAC 1080×1920** vérifié par `ffprobe` et fichiers `.srt`.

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

- **Sans Gemini (recommandé)** : `GROQ_API_KEY` pour le texte et le storyboard, `CLOUDFLARE_ACCOUNT_ID` + `CLOUDFLARE_API_TOKEN` pour les images et la voix anglaise, `ELEVENLABS_API_KEY` ou une voix locale (Piper via `LOCAL_TTS_MODEL_FR`, ou espeak-ng détecté automatiquement) pour la voix française.
- **Sans aucune clé** : storyboard local construit depuis le prompt, décors procéduraux dessinés par le code, sous-titres synchronisés et export MP4. Seule la voix demande un moteur local (Piper/espeak) ou une clé ElevenLabs/Cloudflare/Gemini ; l'app le dit clairement dès le départ si aucun n'est disponible.
- `GEMINI_API_KEY` *(optionnel)* : ajoute le secours texte, la QA visuelle multimodale, les voix Gemini et la génération d'images/vidéos Gemini quand la clé est présente. Jamais obligatoire.
- `KLING_ACCESS_KEY`, `KLING_SECRET_KEY`, `RUNWAY_API_KEY` *(optionnels)* : animation vidéo IA, sinon animation cinéma FFmpeg.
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
2. Choisis le format : **TikTok 61-75 s** par défaut (plus d'une minute, format principal monétisable) ou **Court 35-50 s** pour Shorts et Reels. Même histoire, deux durées, visuels et voix déjà produits réutilisés.
3. Choisis **Français**, **English**, ou les deux (script, voix et sous-titres suivent la langue).
4. Appuie sur **Générer ma vidéo** : accroche de 6 à 9 mots en très gros dès la première seconde, question ouverte, révélations toutes les 7 à 10 secondes, chute, puis boucle sur l'accroche. La durée de chaque scène est pilotée par la narration réelle, et le script est calibré sur le débit du moteur vocal pour atterrir dans la fourchette annoncée.
5. Télécharge le MP4 vertical 1080x1920 vérifié automatiquement (résolution, cadence, durée, piste audio).

## Voix ElevenLabs (optionnel, recommandé pour la qualité)

Sans clé, la voix locale Piper gratuite suffit. Pour une voix plus humaine : crée ta clé sur ElevenLabs, copie `.env.example` vers `.env`, mets **toi-même** ta clé à la ligne `ELEVENLABS_API_KEY` dans `.env` — jamais dans le chat — puis relance l'app et génère. ElevenLabs devient alors le premier choix de voix en français et en anglais ; si la clé est absente, invalide ou en erreur, ReelStick bascule automatiquement sur Piper local (et Cloudflare en anglais) sans blocage. Voix par langue optionnelles : `ELEVENLABS_VOICE_ID_FR` et `ELEVENLABS_VOICE_ID_EN`. L'écran **Réglages** affiche « clé détectée / non détectée », sans jamais montrer la clé.

Les options style, qualité, voix et musique sont repliées dans **Options** ; la navigation tient en 3 entrées : Créer, Mes vidéos, Réglages.

## Vérifier sans clés

```bash
# Tests de synchronisation voix/image, langues et export réel FFmpeg
bun run test

# Vidéo de démonstration locale (images et voix simulées, étiquetées démo)
bun run demo
```

Voix locale gratuite avec Piper, en 3 étapes :

```bash
python3 -m venv ~/reelstick-tts-env
~/reelstick-tts-env/bin/pip install piper-tts
cd ~/reelstick-tts-env && ./bin/python -m piper.download_voices fr_FR-siwis-medium en_US-lessac-medium
```

Puis dans `.env` : `LOCAL_TTS_PIPER_BIN` vers `~/reelstick-tts-env/bin/piper`, `LOCAL_TTS_MODEL_FR` et `LOCAL_TTS_MODEL_EN` vers les fichiers `.onnx` téléchargés. Preuve complète FR + EN sans aucune clé : `bun run proof:sans-gemini`. Preuve du lot rétention (FR 61-75 s, EN 61-75 s, FR court 35-50 s, voix Piper réelle, durées mesurées au ffprobe) : `bun run proof:retention` (MP4, frames et rapport dans `demo-retention/`).

Pour une vraie génération sans Gemini : copie `.env.example` vers `.env`, renseigne Groq et Cloudflare (et ElevenLabs ou une voix locale pour le français), puis lance `bun run dev`. Le pipeline parallélise images, voix, sous-titres et exports FR/EN avec des concurrences bornées (`REELSTICK_*_CONCURRENCY`), déduplique les visuels et narrations identiques, et bascule vite vers les secours en cas de fournisseur lent.
