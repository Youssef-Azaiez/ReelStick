import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Moon,
  Sun,
  AlertCircle,
  Zap,
  Loader2,
  RefreshCw,
  Clock,
  ShieldCheck,
  Cloud,
  Image as ImageIcon,
  BarChart3,
} from 'lucide-react';
import {
  CloudflareDiagnosticResult,
  GroqDiagnosticResult,
  ProviderStatusSummary,
} from '../types/media';
import { CostMode } from '../types/story';
import { VideoLanguage, VoiceName } from '../types/video';

interface SettingsViewProps {
  theme: 'light' | 'dark';
  defaultLanguage: VideoLanguage;
  defaultVoice: VoiceName;
  defaultCostMode: CostMode;
  defaultResolution: '1080p' | '720p';
  onChangeTheme: (t: 'light' | 'dark') => void;
  onChangeDefaultLanguage: (l: VideoLanguage) => void;
  onChangeDefaultVoice: (v: VoiceName) => void;
  onChangeDefaultCostMode: (m: CostMode) => void;
  onChangeDefaultResolution: (r: '1080p' | '720p') => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  theme,
  defaultLanguage,
  defaultVoice,
  defaultCostMode,
  defaultResolution,
  onChangeTheme,
  onChangeDefaultLanguage,
  onChangeDefaultVoice,
  onChangeDefaultCostMode,
  onChangeDefaultResolution,
}) => {
  const [providers, setProviders] = useState<ProviderStatusSummary[]>([]);
  const [groqConfigured, setGroqConfigured] = useState<boolean>(false);
  const [groqDiag, setGroqDiag] = useState<GroqDiagnosticResult | null>(null);
  const [testingGroq, setTestingGroq] = useState<boolean>(false);
  const [groqTestErr, setGroqTestErr] = useState<string | null>(null);

  const [cfEnv, setCfEnv] = useState<{
    accountIdPresent: boolean;
    apiTokenPresent: boolean;
    configured: boolean;
  }>({ accountIdPresent: false, apiTokenPresent: false, configured: false });
  const [cfDiag, setCfDiag] = useState<CloudflareDiagnosticResult | null>(null);
  const [testingCf, setTestingCf] = useState<boolean>(false);
  const [cfTestErr, setCfTestErr] = useState<string | null>(null);

  const [usageSummary, setUsageSummary] = useState<{
    totalCalls: number;
    successCalls: number;
    failedCalls: number;
    cachedCalls: number;
    last24hCalls: number;
    last24hCloudflareImages: number;
    last24hEstimatedNeurons: number;
    cloudflareDailyFreeNeurons: number;
    byProvider: Array<{
      provider: string;
      totalCalls: number;
      successCalls: number;
      failedCalls: number;
      cachedCalls: number;
      avgLatencyMs: number;
      estimatedNeurons: number;
      models: string[];
    }>;
    transparencyNote: string;
  } | null>(null);

  const loadStatuses = () => {
    fetch('/api/providers/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (Array.isArray(d?.providers)) setProviders(d.providers);
      })
      .catch(() => {});

    fetch('/api/providers/groq/diagnostic')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (typeof d?.configured === 'boolean') setGroqConfigured(d.configured);
        if (d?.diagnostic) setGroqDiag(d.diagnostic);
      })
      .catch(() => {});

    fetch('/api/providers/cloudflare/diagnostic')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.env) setCfEnv(d.env);
        if (d?.diagnostic) setCfDiag(d.diagnostic);
      })
      .catch(() => {});

    fetch('/api/usage/summary')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.usage) setUsageSummary(d.usage);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadStatuses();
  }, []);

  const handleTestGroq = async () => {
    setTestingGroq(true);
    setGroqTestErr(null);
    try {
      const res = await fetch('/api/providers/groq/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (data?.diagnostic) {
        setGroqDiag(data.diagnostic);
        setGroqConfigured(Boolean(data.diagnostic.configured));
        fetch('/api/providers/status')
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            if (Array.isArray(d?.providers)) setProviders(d.providers);
          })
          .catch(() => {});
      } else if (!res.ok) {
        setGroqTestErr(data?.error || `Erreur HTTP ${res.status}`);
      }
    } catch (err) {
      setGroqTestErr(err instanceof Error ? err.message : 'Erreur réseau lors du test Groq.');
    } finally {
      setTestingGroq(false);
    }
  };

  const handleTestCloudflare = async () => {
    setTestingCf(true);
    setCfTestErr(null);
    try {
      const res = await fetch('/api/providers/cloudflare/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (data?.diagnostic) {
        setCfDiag(data.diagnostic);
        setCfEnv({
          accountIdPresent: Boolean(data.diagnostic.accountIdPresent),
          apiTokenPresent: Boolean(data.diagnostic.apiTokenPresent),
          configured: Boolean(data.diagnostic.accountIdPresent && data.diagnostic.apiTokenPresent),
        });
      } else if (!res.ok) {
        setCfTestErr(data?.error || `Erreur HTTP ${res.status}`);
      }
    } catch (err) {
      setCfTestErr(err instanceof Error ? err.message : 'Erreur réseau lors du test Cloudflare.');
    } finally {
      setTestingCf(false);
    }
  };

  return (
    <div className="max-w-3xl mx-auto py-4 sm:py-6 space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Paramètres
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Apparence, préférences de création par défaut et disponibilité réelle des moteurs IA côté serveur.
        </p>
      </div>

      {/* Appearance & Preferences */}
      <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-6 space-y-5">
        <h2 className="text-sm font-bold text-slate-900 dark:text-white">
          Apparence & préférences
        </h2>

        <div className="flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold text-slate-900 dark:text-white">Thème de l’interface</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Mode clair lumineux ou mode sombre cinéma pour le montage.
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl">
            <button
              type="button"
              onClick={() => onChangeTheme('light')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Sun className="w-3.5 h-3.5" />
              Clair
            </button>
            <button
              type="button"
              onClick={() => onChangeTheme('dark')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors ${
                theme === 'dark'
                  ? 'bg-[#1D2333] text-white shadow-xs'
                  : 'text-slate-500 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              Sombre
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100 dark:border-white/8">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Langue principale par défaut
            </span>
            <select
              value={defaultLanguage}
              onChange={(e) => onChangeDefaultLanguage(e.target.value as VideoLanguage)}
              className="px-3 py-2 text-xs text-slate-900 dark:text-white bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl"
            >
              <option value="fr">Français (FR)</option>
              <option value="en">English (EN)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Voix de narration par défaut
            </span>
            <select
              value={defaultVoice}
              onChange={(e) => onChangeDefaultVoice(e.target.value as VoiceName)}
              className="px-3 py-2 text-xs text-slate-900 dark:text-white bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl"
            >
              <option value="Fenrir">Fenrir</option>
              <option value="Puck">Puck</option>
              <option value="Charon">Charon</option>
              <option value="Kore">Kore</option>
              <option value="Zephyr">Zephyr</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Qualité d’export MP4 serveur
            </span>
            <select
              value={defaultResolution}
              onChange={(e) => onChangeDefaultResolution(e.target.value as '1080p' | '720p')}
              className="px-3 py-2 text-xs text-slate-900 dark:text-white bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl"
            >
              <option value="1080p">Full HD 1080×1920 · H.264 / AAC</option>
              <option value="720p">HD Rapide 720×1280 · H.264 / AAC</option>
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Mode d’animation par défaut
            </span>
            <select
              value={defaultCostMode}
              onChange={(e) => onChangeDefaultCostMode(e.target.value as CostMode)}
              className="px-3 py-2 text-xs text-slate-900 dark:text-white bg-slate-50 dark:bg-[#0B0D12] border border-slate-200 dark:border-white/10 rounded-xl"
            >
              <option value="economy">Economy (Images IA + motion cinéma)</option>
              <option value="smart">Smart (Images IA + clips IA sur scènes clés)</option>
              <option value="cinematic">Cinematic (Images Pro + vidéo IA maximale)</option>
            </select>
          </label>
        </div>
      </div>

      {/* Groq Live Diagnostic Panel (Text-Only Priority + Gemini Fallback, ZERO API Key Input!) */}
      <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Diagnostic Groq (Texte prioritaire · sans Gemini)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Vérifie la variable serveur <span className="font-mono">GROQ_API_KEY</span> par une requête minimale (texte uniquement — jamais image ni vidéo).
            </p>
          </div>
          <button
            type="button"
            onClick={handleTestGroq}
            disabled={testingGroq}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 disabled:opacity-50 transition-colors shrink-0"
          >
            {testingGroq ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Test en cours...
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                Tester Groq
              </>
            )}
          </button>
        </div>

        {/* Status Summary Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Statut serveur
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              {groqDiag ? (
                groqDiag.ok ? (
                  <>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                      Opérationnel
                    </span>
                  </>
                ) : (
                  <>
                    <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                    <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                      {groqDiag.configured ? 'Erreur API' : 'Clé absente'}
                    </span>
                  </>
                )
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {groqConfigured ? 'Clé détectée (non testée)' : 'Non configurée'}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Modèle vérifié
            </p>
            <p className="mt-1 text-xs font-mono font-semibold text-slate-900 dark:text-white truncate">
              {groqDiag?.model || 'Auto (/openai/v1/models)'}
            </p>
            {groqDiag?.qualityModel && (
              <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Story: {groqDiag.qualityModel}
              </p>
            )}
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Temps de réponse
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-xs font-mono font-semibold text-slate-900 dark:text-white">
                {groqDiag ? `${groqDiag.latencyMs} ms` : '—'}
              </span>
              {groqDiag?.reply && (
                <span className="text-[10px] text-slate-400 truncate">({groqDiag.reply})</span>
              )}
            </div>
          </div>
        </div>

        {/* Error Box if any */}
        {(groqTestErr || groqDiag?.error) && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300">
            <span className="font-semibold">Diagnostic :</span> {groqTestErr || groqDiag?.error}
            <p className="text-[11px] text-rose-600/80 dark:text-rose-300/80 mt-1">
              En cas d’indisponibilité ou de quota Groq, ReelStick bascule sur le mode local sans interrompre vos créations. Gemini reste optionnel.
            </p>
          </div>
        )}

        {/* Live Rate-Limit Headers + Verified Models */}
        {groqDiag && (
          <div className="space-y-2 pt-1 text-[11px] text-slate-600 dark:text-slate-400">
            {groqDiag.rateLimits && (groqDiag.rateLimits.remainingRequests || groqDiag.rateLimits.remainingTokens) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                {groqDiag.rateLimits.remainingRequests && (
                  <span>
                    Requêtes restantes : {groqDiag.rateLimits.remainingRequests}/{groqDiag.rateLimits.limitRequests || '?'}
                  </span>
                )}
                {groqDiag.rateLimits.remainingTokens && (
                  <span>
                    Tokens restants : {groqDiag.rateLimits.remainingTokens}/{groqDiag.rateLimits.limitTokens || '?'}
                  </span>
                )}
              </div>
            )}

            {groqDiag.availableChatModels.length > 0 && (
              <p className="leading-relaxed">
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  Modèles chat disponibles ({groqDiag.availableChatModels.length}) :
                </span>{' '}
                <span className="font-mono text-[10px]">
                  {groqDiag.availableChatModels.slice(0, 8).join(', ')}
                  {groqDiag.availableChatModels.length > 8 ? '…' : ''}
                </span>
              </p>
            )}

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {groqDiag.freeTierSummary}
            </p>
          </div>
        )}

        {!groqDiag && (
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Routage automatique sans Gemini : Groq pour le texte et le storyboard, Cloudflare pour les images et la voix anglaise, ElevenLabs ou voix locale Piper/espeak pour le français, décors procéduraux en secours. Gemini est optionnel.
          </p>
        )}
      </div>

      {/* Cloudflare Workers AI Real Connection & Image Diagnostic Panel (Isolated from main engine) */}
      <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Cloud className="w-4 h-4 text-amber-500 shrink-0" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Diagnostic des moteurs · Cloudflare Workers AI (Prioritaire images)
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Actif en priorité pour la génération d’images de scènes via <span className="font-mono">@cf/black-forest-labs/flux-1-schnell</span> (décors procéduraux locaux en secours). Teste l’authentification et une image réelle côté serveur.
            </p>
          </div>
          <button
            type="button"
            onClick={handleTestCloudflare}
            disabled={testingCf}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-slate-900 text-white hover:bg-slate-800 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 disabled:opacity-50 transition-colors shrink-0"
          >
            {testingCf ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Génération test...
              </>
            ) : (
              <>
                <ImageIcon className="w-3.5 h-3.5" />
                Tester Cloudflare
              </>
            )}
          </button>
        </div>

        {/* Env + Auth + Model + Latency Summary Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Secrets serveur
            </p>
            <div className="mt-1 space-y-0.5 text-[11px] font-mono">
              <p className={cfEnv.accountIdPresent ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}>
                ACCOUNT_ID: {cfEnv.accountIdPresent ? 'Détecté' : 'Absent'}
              </p>
              <p className={cfEnv.apiTokenPresent ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}>
                API_TOKEN: {cfEnv.apiTokenPresent ? 'Détecté' : 'Absent'}
              </p>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Auth & HTTP
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              {cfDiag ? (
                cfDiag.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : (
                  <AlertCircle className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                )
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              <span className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                {cfDiag
                  ? `${cfDiag.authVerified ? 'Auth OK' : 'Auth échec'}${cfDiag.httpStatus ? ` · HTTP ${cfDiag.httpStatus}` : ''}`
                  : cfEnv.configured
                    ? 'Prêt à tester'
                    : 'Non configuré'}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Modèle image
            </p>
            <p
              className="mt-1 text-[11px] font-mono font-semibold text-slate-900 dark:text-white truncate"
              title={cfDiag?.model || ''}
            >
              {cfDiag?.model || '—'}
            </p>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
            <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
              Latence & image
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <span className="text-xs font-mono font-semibold text-slate-900 dark:text-white">
                {cfDiag ? `${cfDiag.latencyMs} ms` : '—'}
              </span>
            </div>
            {cfDiag?.imageReceived && cfDiag.imageSizeBytes && (
              <p className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                {cfDiag.imageMimeType} · {Math.round(cfDiag.imageSizeBytes / 1024)} Ko
              </p>
            )}
          </div>
        </div>

        {(cfTestErr || cfDiag?.error) && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/20 text-xs text-rose-700 dark:text-rose-300">
            <span className="font-semibold">Erreur Cloudflare :</span> {cfTestErr || cfDiag?.error}
          </div>
        )}

        {cfDiag && (
          <div className="flex flex-col sm:flex-row items-start gap-4 pt-1">
            {cfDiag.imageReceived && cfDiag.previewUrl && (
              <div className="w-32 h-32 rounded-xl overflow-hidden border border-slate-200 dark:border-white/10 bg-slate-900 shrink-0">
                <img
                  src={cfDiag.previewUrl}
                  alt="Aperçu test Cloudflare Workers AI"
                  className="w-full h-full object-cover"
                />
              </div>
            )}
            <div className="space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400 min-w-0">
              <p>
                <span className="font-semibold text-slate-800 dark:text-slate-200">Prompt testé :</span>{' '}
                « {cfDiag.prompt} »
              </p>
              <p>
                <span className="font-semibold text-slate-800 dark:text-slate-200">Authentification :</span>{' '}
                {cfDiag.authStatusText}
              </p>
              {cfDiag.availableImageModels.length > 0 && (
                <p className="leading-relaxed">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Modèles Text-to-Image disponibles ({cfDiag.availableImageModels.length}) :
                  </span>{' '}
                  <span className="font-mono text-[10px]">
                    {cfDiag.availableImageModels.join(', ')}
                  </span>
                </p>
              )}
              <p className="text-slate-500 dark:text-slate-400">{cfDiag.quotaOrLimitNote}</p>
            </div>
          </div>
        )}
      </div>

      {/* État ElevenLabs en français simple, sans jamais afficher de clé. */}
      {(() => {
        const eleven = providers.find((provider) => provider.id === 'elevenlabs_tts');
        const local = providers.find((provider) => provider.id === 'local_tts');
        return (
          <div className="rs-card bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-6 space-y-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Voix ElevenLabs
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {eleven?.configured
                ? 'ElevenLabs : clé détectée. Premier choix de voix en français et en anglais, voix locale Piper en secours automatique.'
                : 'ElevenLabs : clé non détectée. La voix locale Piper prend le relais automatiquement, sans blocage.'}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Pour l’activer : crée ta clé sur ElevenLabs, mets-la toi-même dans le fichier
              .env côté serveur à la ligne ELEVENLABS_API_KEY, jamais dans le chat, puis
              relance l’app et génère. {local?.configured
                ? 'Voix locale Piper détectée : secours prêt.'
                : 'Voix locale Piper non détectée sur cette machine.'}
            </p>
          </div>
        );
      })()}

      {/* Read-only Server Provider Diagnostics (ZERO API Key Input Forms!) */}
      <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-6 space-y-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Diagnostic des moteurs · Moteurs IA & Export (configuration serveur)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Les clés API restent strictement côté serveur (variables d’environnement / Secrets). Aucune clé n’est jamais exposée ni saisie dans le navigateur.
          </p>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-white/8">
          {providers.map((p) => (
            <div key={p.id} className="py-3 flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {p.configured ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">{p.name}</p>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 pl-5">
                  {p.notes}
                </p>
                <p className="text-[10px] font-mono text-slate-400 mt-0.5 pl-5">{p.model}</p>
              </div>
              <span className="text-[11px] font-mono text-slate-400 shrink-0">
                {p.configured ? (p.requiresPaidBilling ? 'Configuré (facturé)' : 'Prêt') : 'Optionnel'}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Transparent Server Usage & Quotas Card */}
      {usageSummary && (
        <div className="bg-white dark:bg-[#131722] border border-slate-200 dark:border-white/8 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-emerald-500 shrink-0" />
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Suivi de consommation & quotas réels (serveur)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Comptabilise les appels API réellement exécutés par le backend (aucun service n’est présenté comme illimité).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={loadStatuses}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl bg-slate-100 dark:bg-white/8 hover:bg-slate-200 dark:hover:bg-white/14 text-slate-700 dark:text-slate-200 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Actualiser
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                Appels (24h)
              </p>
              <p className="mt-1 text-base font-mono font-bold text-slate-900 dark:text-white">
                {usageSummary.last24hCalls}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                Images Cloudflare (24h)
              </p>
              <p className="mt-1 text-base font-mono font-bold text-slate-900 dark:text-white">
                {usageSummary.last24hCloudflareImages}
              </p>
              <p className="text-[10px] font-mono text-slate-500">
                ~{usageSummary.last24hEstimatedNeurons}/{usageSummary.cloudflareDailyFreeNeurons} Neurons
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                Réussis / Cache
              </p>
              <p className="mt-1 text-base font-mono font-bold text-emerald-600 dark:text-emerald-400">
                {usageSummary.successCalls} · {usageSummary.cachedCalls}
              </p>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0B0D12] border border-slate-200/80 dark:border-white/8">
              <p className="text-[10px] uppercase tracking-wider font-semibold text-slate-400">
                Erreurs enregistrées
              </p>
              <p className="mt-1 text-base font-mono font-bold text-slate-900 dark:text-white">
                {usageSummary.failedCalls}
              </p>
            </div>
          </div>

          {usageSummary.byProvider.length > 0 && (
            <div className="divide-y divide-slate-100 dark:divide-white/8 text-xs">
              {usageSummary.byProvider.map((row) => (
                <div key={row.provider} className="py-2.5 flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <span className="font-bold uppercase text-slate-900 dark:text-white">
                      {row.provider}
                    </span>
                    <span className="ml-2 text-[11px] font-mono text-slate-400">
                      {row.models.slice(0, 2).join(', ')}
                    </span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 shrink-0">
                    {row.successCalls}/{row.totalCalls} OK · {row.avgLatencyMs} ms moy.
                  </span>
                </div>
              ))}
            </div>
          )}

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            {usageSummary.transparencyNote}
          </p>
        </div>
      )}
    </div>
  );
};

