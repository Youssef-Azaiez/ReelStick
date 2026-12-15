// Voix 100 % locale, sans aucune clé : Piper si un modèle est configuré,
// sinon espeak-ng / espeak détectés sur la machine, sinon une commande
// personnalisée déclarée dans l'environnement. Aucun shell n'est utilisé :
// la commande est exécutée directement, texte transmis par l'entrée standard.

import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import type {
  VoiceGenerationProvider,
  VoiceGenerationRequest,
  VoiceGenerationResult,
} from '../../types/media';
import { convertAudioToWavBuffer } from './voiceProviders';

const execFileAsync = promisify(execFile);

// Cherche un exécutable dans le PATH, résultat mis en cache par nom.
const binaryCache = new Map<string, string | null>();
export function findBinary(name: string): string | null {
  if (binaryCache.has(name)) return binaryCache.get(name) || null;
  let found: string | null = null;
  if (name.includes('/')) {
    found = fs.existsSync(name) ? name : null;
  } else {
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      if (!dir) continue;
      const candidate = path.join(dir, name);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        found = candidate;
        break;
      } catch {
        // Dossier suivant du PATH.
      }
    }
  }
  binaryCache.set(name, found);
  return found;
}

// Lit la commande personnalisée déclarée en JSON, sans passer par un shell.
function readCustomCommand(): string[] | null {
  const raw = process.env.LOCAL_TTS_COMMAND_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed) && parsed.length > 0 && parsed.every((part) => typeof part === 'string')) {
      return parsed as string[];
    }
  } catch {
    // Commande illisible : on retombe sur la détection automatique.
  }
  return null;
}

// Décrit le moteur local disponible pour une langue, ou null si aucun.
export function detectLocalTts(language: 'fr' | 'en'): { kind: string; label: string } | null {
  if (readCustomCommand()) return { kind: 'custom', label: 'Commande locale personnalisée' };
  const model = language === 'fr' ? process.env.LOCAL_TTS_MODEL_FR : process.env.LOCAL_TTS_MODEL_EN;
  if (model && fs.existsSync(model) && findBinary(process.env.LOCAL_TTS_PIPER_BIN || 'piper')) {
    return { kind: 'piper', label: 'Piper (voix locale)' };
  }
  if (findBinary('espeak-ng')) return { kind: 'espeak-ng', label: 'espeak-ng (voix locale)' };
  if (findBinary('espeak')) return { kind: 'espeak', label: 'espeak (voix locale)' };
  return null;
}

// Message clair quand aucune voix n'est disponible, avec la marche à suivre.
export function missingVoiceMessage(language: 'fr' | 'en'): string {
  const langLabel = language === 'fr' ? 'française' : 'anglaise';
  return (
    `Aucune voix ${langLabel} disponible pour générer la vidéo. ` +
    `Trois options, au choix : 1) installe une voix locale gratuite (par exemple espeak-ng, ` +
    `ou Piper avec un modèle ${language === 'fr' ? 'français' : 'anglais'} déclaré dans ` +
    `${language === 'fr' ? 'LOCAL_TTS_MODEL_FR' : 'LOCAL_TTS_MODEL_EN'} dans le fichier .env), ` +
    `2) ajoute une clé ElevenLabs (ELEVENLABS_API_KEY) dans .env, ` +
    (language === 'en'
      ? `3) ajoute tes identifiants Cloudflare (CLOUDFLARE_ACCOUNT_ID et CLOUDFLARE_API_TOKEN) pour la voix anglaise. `
      : `3) ajoute une clé Gemini (GEMINI_API_KEY) dans .env. `) +
    `Relance ensuite l'app et appuie à nouveau sur Générer.`
  );
}

// Fournisseur de voix locale : Piper, espeak ou commande personnalisée.
export class LocalVoiceProvider implements VoiceGenerationProvider {
  readonly id = 'local_tts';
  readonly name = 'Voix locale (Piper / espeak)';

  // Configuré seulement si un moteur réel est détecté sur la machine.
  isConfigured(): boolean {
    return Boolean(detectLocalTts('fr') || detectLocalTts('en'));
  }

  // Synthétise une narration et renvoie un WAV mesurable pour la synchro.
  async synthesize(req: VoiceGenerationRequest): Promise<VoiceGenerationResult> {
    const detected = detectLocalTts(req.language);
    if (!detected) throw new Error(missingVoiceMessage(req.language));

    const text = req.text.trim().slice(0, 750);
    const tmpId = `local_tts_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    const outPath = path.join(os.tmpdir(), `${tmpId}.wav`);
    const timeoutMs = Math.max(5_000, Math.min(60_000, Number(process.env.LOCAL_TTS_TIMEOUT_MS) || 30_000));

    try {
      if (detected.kind === 'custom') {
        // La commande reçoit le texte en entrée standard et {output} est
        // remplacé par le chemin du fichier audio à produire.
        const command = readCustomCommand()!;
        const args = command.slice(1).map((arg) =>
          arg.replace('{output}', outPath).replace('{language}', req.language),
        );
        await runWithStdin(command[0], args, text, timeoutMs);
      } else if (detected.kind === 'piper') {
        // Piper lit le texte en entrée standard et écrit le WAV demandé.
        const model = (req.language === 'fr'
          ? process.env.LOCAL_TTS_MODEL_FR
          : process.env.LOCAL_TTS_MODEL_EN) as string;
        const bin = findBinary(process.env.LOCAL_TTS_PIPER_BIN || 'piper') as string;
        await runWithStdin(bin, ['--model', model, '--output_file', outPath], text, timeoutMs);
      } else {
        // espeak écrit directement le WAV, voix selon la langue choisie.
        const bin = findBinary(detected.kind) as string;
        const voice = req.language === 'fr' ? 'fr' : 'en-us';
        await execFileAsync(bin, ['-v', voice, '-s', '165', '-w', outPath, text], {
          timeout: timeoutMs,
        });
      }

      if (!fs.existsSync(outPath) || fs.statSync(outPath).size < 512) {
        throw new Error('La voix locale n’a produit aucun audio. Vérifie son installation puis réessaie.');
      }
      const wav = await convertAudioToWavBuffer(fs.readFileSync(outPath));
      return { buffer: wav, mimeType: 'audio/wav', provider: this.id, model: detected.kind };
    } finally {
      try {
        if (fs.existsSync(outPath)) fs.unlinkSync(outPath);
      } catch {
        // Nettoyage best effort du fichier temporaire.
      }
    }
  }
}

// Lance un processus sans shell en lui donnant le texte à lire.
function runWithStdin(
  bin: string,
  args: string[],
  stdinText: string,
  timeoutMs: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = execFile(bin, args, { timeout: timeoutMs }, (error) => {
      if (error) reject(error);
      else resolve();
    });
    child.stdin?.end(stdinText);
  });
}
