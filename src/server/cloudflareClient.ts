import { CloudflareDiagnosticResult } from '../types/media';
import { validateMimeMatchesBuffer } from './security';
import { recordProviderUsage } from './usageTracker';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';
const TEST_IMAGE_PROMPT = 'A cinematic sunset over Paris, realistic photography';

const PREFERRED_IMAGE_MODELS = [
  '@cf/black-forest-labs/flux-1-schnell',
  '@cf/leonardo/lucid-origin',
  '@cf/bytedance/stable-diffusion-xl-lightning',
  '@cf/stabilityai/stable-diffusion-xl-base-1.0',
  '@cf/lykon/dreamshaper-8-lcm',
];

let lastCloudflareDiagnostic: CloudflareDiagnosticResult | null = null;
let lastPreviewImage: { buffer: Buffer; mimeType: string; updatedAt: number } | null = null;

function readCloudflareCredentials(): { accountId: string | null; apiToken: string | null } {
  const rawAccount = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
  const rawToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
  return {
    accountId: rawAccount && rawAccount !== 'MY_CLOUDFLARE_ACCOUNT_ID' ? rawAccount : null,
    apiToken: rawToken && rawToken !== 'MY_CLOUDFLARE_API_TOKEN' ? rawToken : null,
  };
}

export function getCloudflareEnvPresence(): {
  accountIdPresent: boolean;
  apiTokenPresent: boolean;
  configured: boolean;
} {
  const { accountId, apiToken } = readCloudflareCredentials();
  return {
    accountIdPresent: Boolean(accountId),
    apiTokenPresent: Boolean(apiToken),
    configured: Boolean(accountId && apiToken),
  };
}

/**
 * Strictly scrubs account ID and API token so secrets can NEVER leak in logs or diagnostic responses.
 */
function sanitizeCloudflareError(raw: string, accountId: string | null, apiToken: string | null): string {
  let clean = String(raw || 'Erreur inconnue Cloudflare');
  if (apiToken && apiToken.length >= 6) {
    clean = clean.split(apiToken).join('[CF_TOKEN_REDACTED]');
  }
  if (accountId && accountId.length >= 6) {
    clean = clean.split(accountId).join('[CF_ACCOUNT_REDACTED]');
  }
  clean = clean.replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, 'Bearer [REDACTED]');
  return clean.slice(0, 360);
}

export function getLastCloudflareDiagnostic(): CloudflareDiagnosticResult | null {
  return lastCloudflareDiagnostic;
}

export function getLastCloudflarePreviewImage(): { buffer: Buffer; mimeType: string; updatedAt: number } | null {
  return lastPreviewImage;
}

interface CfEnvelope<T = unknown> {
  success?: boolean;
  result?: T;
  errors?: Array<{ code?: number; message?: string }>;
  messages?: Array<{ code?: number; message?: string }>;
}

function formatCfErrors(envelope: CfEnvelope, accountId: string | null, apiToken: string | null): string {
  const errs = Array.isArray(envelope.errors) ? envelope.errors : [];
  if (errs.length === 0) return '';
  return sanitizeCloudflareError(
    errs.map((e) => `${e.code ? `[${e.code}] ` : ''}${e.message || 'Erreur API'}`).join(' · '),
    accountId,
    apiToken,
  );
}

/**
 * Isolated real diagnostic probe for Cloudflare Workers AI.
 * Does NOT modify or affect ReelStick's main video/image generation engine.
 * Runs:
 *  1. Server env presence check (never reveals values)
 *  2. Official Cloudflare token authentication check
 *  3. Official Workers AI Text-to-Image model discovery
 *  4. ONE real test image generation with "A cinematic sunset over Paris, realistic photography"
 *  5. Magic-byte image verification + latency measurement
 */
export async function runCloudflareWorkersAiDiagnostic(): Promise<CloudflareDiagnosticResult> {
  const checkedAt = Date.now();
  const { accountId, apiToken } = readCloudflareCredentials();
  const accountIdPresent = Boolean(accountId);
  const apiTokenPresent = Boolean(apiToken);

  const defaultQuotaNote =
    'Workers AI gratuit : 10 000 Neurons / jour · Activé en fournisseur d’images prioritaire dans ReelStick V2 (secours automatique Gemini).';

  if (!accountId || !apiToken) {
    const missing: string[] = [];
    if (!accountIdPresent) missing.push('CLOUDFLARE_ACCOUNT_ID');
    if (!apiTokenPresent) missing.push('CLOUDFLARE_API_TOKEN');
    const res: CloudflareDiagnosticResult = {
      ok: false,
      accountIdPresent,
      apiTokenPresent,
      authVerified: false,
      authStatusText: `Secret(s) manquant(s) : ${missing.join(', ')}`,
      httpStatus: null,
      model: 'non sélectionné',
      availableImageModels: [],
      prompt: TEST_IMAGE_PROMPT,
      imageReceived: false,
      latencyMs: 0,
      quotaOrLimitNote: defaultQuotaNote,
      error: `Variables serveur manquantes : ${missing.join(', ')}.`,
      checkedAt,
    };
    lastCloudflareDiagnostic = res;
    return res;
  }

  const headers = {
    Authorization: `Bearer ${apiToken}`,
  };

  let authVerified = false;
  let authStatusText = 'Non vérifiée';
  let availableImageModels: string[] = [];
  const isValidHexAccountId = /^[a-f0-9]{32}$/i.test(accountId);

  // Step 1: Verify Cloudflare token via official endpoint (check account-scoped first, then user token verify)
  try {
    const verifyTargets: Array<{ label: string; url: string }> = [
      {
        label: 'compte',
        url: `${CF_API_BASE}/accounts/${encodeURIComponent(accountId)}/tokens/verify`,
      },
      {
        label: 'utilisateur',
        url: `${CF_API_BASE}/user/tokens/verify`,
      },
    ];
    for (const target of verifyTargets) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10_000);
      try {
        const vr = await fetch(target.url, { method: 'GET', headers, signal: ctrl.signal });
        const vj = (await vr.json().catch(() => ({}))) as CfEnvelope<{ status?: string }>;
        if (vr.ok && vj.success) {
          authVerified = true;
          authStatusText = `Authentifié (${vj.result?.status || 'active'} · portée ${target.label}${isValidHexAccountId ? '' : ' · format Account ID invalide'})`;
          break;
        }
      } finally {
        clearTimeout(timer);
      }
    }
  } catch {
    // Will still test directly against Workers AI account endpoint below
  }

  if (!isValidHexAccountId) {
    const res: CloudflareDiagnosticResult = {
      ok: false,
      accountIdPresent,
      apiTokenPresent,
      authVerified,
      authStatusText: `${authStatusText} — CLOUDFLARE_ACCOUNT_ID n’a pas le format hexadécimal 32 caractères attendu`,
      httpStatus: 400,
      model: 'non exécuté',
      availableImageModels: [],
      prompt: TEST_IMAGE_PROMPT,
      imageReceived: false,
      latencyMs: 0,
      quotaOrLimitNote: defaultQuotaNote,
      error:
        'CLOUDFLARE_ACCOUNT_ID n’a pas le format officiel Cloudflare (32 caractères hexadécimaux, sans guillemets ni espaces). Copiez l’Account ID exact depuis Workers & Pages → Overview dans le dashboard Cloudflare.',
      checkedAt: Date.now(),
    };
    lastCloudflareDiagnostic = res;
    return res;
  }

  // Step 2: Query official Workers AI Text-to-Image models available on this account
  let catalogRestrictedNote = '';
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const searchUrl = `${CF_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/models/search?task=Text-to-Image&per_page=50`;
      const sr = await fetch(searchUrl, { method: 'GET', headers, signal: ctrl.signal });
      const sj = (await sr.json().catch(() => ({}))) as CfEnvelope<
        Array<{ name?: string; task?: { name?: string }; properties?: Array<{ property_id?: string; value?: string }> }>
      >;

      if (sr.ok && sj.success) {
        if (!authVerified) {
          authVerified = true;
          authStatusText = 'Authentifié (accès Workers AI confirmé)';
        }
        const rawModels = Array.isArray(sj.result) ? sj.result : [];
        availableImageModels = rawModels
          .filter((m) => m && typeof m.name === 'string' && !m.name.includes('inpainting') && !m.name.includes('img2img'))
          .map((m) => m.name as string)
          .sort();
      } else {
        const cfErr = formatCfErrors(sj, accountId, apiToken) || `HTTP ${sr.status}`;
        catalogRestrictedNote = `Catalogue /ai/models/search refusé (HTTP ${sr.status}: ${cfErr})`;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch (err) {
    const msg = sanitizeCloudflareError(err instanceof Error ? err.message : String(err), accountId, apiToken);
    catalogRestrictedNote = `Catalogue /ai/models/search indisponible (${msg})`;
  }

  // Pick a real available Text-to-Image model from Cloudflare's live response,
  // or fall back to official production model @cf/black-forest-labs/flux-1-schnell when token is inference-scoped.
  let selectedModel = '';
  for (const preferred of PREFERRED_IMAGE_MODELS) {
    if (availableImageModels.includes(preferred)) {
      selectedModel = preferred;
      break;
    }
  }
  if (!selectedModel && availableImageModels.length > 0) {
    selectedModel = availableImageModels[0];
  }
  if (!selectedModel) {
    selectedModel = '@cf/black-forest-labs/flux-1-schnell';
  }

  // Step 3: Run ONE single real image generation test with the exact requested prompt
  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 45_000);
  try {
    const bodyPayload: Record<string, unknown> = selectedModel.includes('flux-1-schnell')
      ? { prompt: TEST_IMAGE_PROMPT, steps: 4 }
      : { prompt: TEST_IMAGE_PROMPT };

    const runUrl = `${CF_API_BASE}/accounts/${encodeURIComponent(accountId)}/ai/run/${selectedModel}`;
    const genRes = await fetch(runUrl, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
      signal: ctrl.signal,
    });

    const latencyMs = Date.now() - started;
    const httpStatus = genRes.status;
    const contentType = (genRes.headers.get('content-type') || '').toLowerCase();

    // Capture any rate-limit / retry headers if returned
    const retryAfter = genRes.headers.get('retry-after');
    const rateRemaining = genRes.headers.get('x-ratelimit-remaining');
    const baseQuotaNote =
      retryAfter || rateRemaining
        ? `Workers AI gratuit : 10 000 Neurons/jour${rateRemaining ? ` · Restant: ${rateRemaining}` : ''}${retryAfter ? ` · Retry-After: ${retryAfter}s` : ''}.`
        : defaultQuotaNote;
    const quotaOrLimitNote = catalogRestrictedNote
      ? `${baseQuotaNote} (${catalogRestrictedNote})`
      : baseQuotaNote;

    if (!genRes.ok) {
      let errDetail = `HTTP ${httpStatus}`;
      if (contentType.includes('application/json')) {
        const errJson = (await genRes.json().catch(() => ({}))) as CfEnvelope;
        const cfErr = formatCfErrors(errJson, accountId, apiToken);
        if (cfErr) errDetail = cfErr;
      } else {
        const errText = await genRes.text().catch(() => '');
        if (errText) errDetail = sanitizeCloudflareError(errText, accountId, apiToken);
      }

      const permissionHint =
        httpStatus === 403 || httpStatus === 401
          ? ' Vérifiez que le token possède la permission "Account → Workers AI → Edit" et que CLOUDFLARE_ACCOUNT_ID correspond au compte autorisé.'
          : '';

      const res: CloudflareDiagnosticResult = {
        ok: false,
        accountIdPresent,
        apiTokenPresent,
        authVerified,
        authStatusText,
        httpStatus,
        model: selectedModel,
        availableImageModels,
        prompt: TEST_IMAGE_PROMPT,
        imageReceived: false,
        latencyMs,
        quotaOrLimitNote,
        error: `Échec génération d’image (${httpStatus}) : ${errDetail}.${permissionHint}`,
        checkedAt: Date.now(),
      };
      lastCloudflareDiagnostic = res;
      return res;
    }

    let imageBuffer: Buffer | null = null;
    if (contentType.includes('application/json')) {
      const jsonBody = (await genRes.json()) as CfEnvelope<{ image?: string }>;
      const b64 = jsonBody?.result?.image;
      if (typeof b64 === 'string' && b64.length > 32) {
        imageBuffer = Buffer.from(b64, 'base64');
      } else {
        const cfErr = formatCfErrors(jsonBody, accountId, apiToken) || 'Champ result.image absent de la réponse JSON.';
        throw new Error(cfErr);
      }
    } else {
      const arrayBuf = await genRes.arrayBuffer();
      imageBuffer = Buffer.from(arrayBuf);
    }

    const detectedMime = imageBuffer ? validateMimeMatchesBuffer(imageBuffer, 'image') : null;
    if (!imageBuffer || !detectedMime) {
      const res: CloudflareDiagnosticResult = {
        ok: false,
        accountIdPresent,
        apiTokenPresent,
        authVerified,
        authStatusText,
        httpStatus,
        model: selectedModel,
        availableImageModels,
        prompt: TEST_IMAGE_PROMPT,
        imageReceived: false,
        latencyMs,
        quotaOrLimitNote,
        error: 'Réponse HTTP 200 reçue mais les octets ne correspondent pas à une image PNG/JPEG/WEBP valide.',
        checkedAt: Date.now(),
      };
      lastCloudflareDiagnostic = res;
      return res;
    }

    const updatedAt = Date.now();
    lastPreviewImage = {
      buffer: imageBuffer,
      mimeType: detectedMime,
      updatedAt,
    };

    const result: CloudflareDiagnosticResult = {
      ok: true,
      accountIdPresent,
      apiTokenPresent,
      authVerified,
      authStatusText,
      httpStatus,
      model: selectedModel,
      availableImageModels,
      prompt: TEST_IMAGE_PROMPT,
      imageReceived: true,
      imageMimeType: detectedMime,
      imageSizeBytes: imageBuffer.length,
      previewUrl: `/api/providers/cloudflare/test-preview?t=${updatedAt}`,
      latencyMs,
      quotaOrLimitNote,
      checkedAt: updatedAt,
    };
    recordProviderUsage({
      provider: 'cloudflare',
      category: 'image',
      model: selectedModel,
      latencyMs,
      success: true,
      estimatedNeurons: 12,
    });
    lastCloudflareDiagnostic = result;
    return result;
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = sanitizeCloudflareError(err instanceof Error ? err.message : String(err), accountId, apiToken);
    const res: CloudflareDiagnosticResult = {
      ok: false,
      accountIdPresent,
      apiTokenPresent,
      authVerified,
      authStatusText,
      httpStatus: null,
      model: selectedModel,
      availableImageModels,
      prompt: TEST_IMAGE_PROMPT,
      imageReceived: false,
      latencyMs,
      quotaOrLimitNote: defaultQuotaNote,
      error: msg,
      checkedAt: Date.now(),
    };
    lastCloudflareDiagnostic = res;
    return res;
  } finally {
    clearTimeout(timer);
  }
}
