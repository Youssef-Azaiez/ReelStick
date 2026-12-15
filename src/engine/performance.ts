// Outils de performance partagés par le pipeline de génération.
// Objectif : paralléliser ce qui peut l'être, sans jamais lancer
// cinquante appels fournisseur en même temps ni attendre un secours lent.

// Lit un niveau de concurrence depuis l'environnement, borné entre 1 et 8.
export function concurrencyFromEnv(name: string, fallback: number): number {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.max(1, Math.min(8, Math.floor(raw)));
}

// Exécute un traitement sur chaque élément avec une concurrence bornée,
// en préservant l'ordre des résultats quel que soit l'ordre de fin.
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  onDone?: (completed: number, total: number) => void,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  let completed = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length || 1));

  // Chaque ouvrier prend l'élément suivant dès qu'il a fini le sien :
  // aucun temps mort entre deux scènes, contrairement à des lots fixes.
  const runners = Array.from({ length: workerCount }, async () => {
    while (true) {
      const index = cursor++;
      if (index >= items.length) break;
      results[index] = await worker(items[index], index);
      completed++;
      onDone?.(completed, items.length);
    }
  });

  await Promise.all(runners);
  return results;
}

// Regroupe les éléments qui partagent la même clé pour ne payer
// qu'un seul appel fournisseur par visuel ou par narration identique.
export function groupByKey<T>(items: readonly T[], keyOf: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    const existing = groups.get(key);
    if (existing) existing.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

// Normalise un prompt pour le cache : casse, accents et espaces
// ne doivent pas créer deux entrées pour le même visuel.
export function normalizeCacheKey(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

// Borne l'attente d'un fournisseur : passé le délai, on bascule
// vers le secours au lieu de bloquer toute la génération.
export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${label} trop lent (plus de ${Math.round(timeoutMs / 1000)} s), bascule vers le secours.`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// Limite la fréquence des écritures de progression : l'interface
// reçoit des nouvelles fraîches sans écrire sur le disque à chaque scène.
export function createProgressThrottle(minIntervalMs = 200): () => boolean {
  let lastAt = 0;
  return () => {
    const now = Date.now();
    if (now - lastAt < minIntervalMs) return false;
    lastAt = now;
    return true;
  };
}
