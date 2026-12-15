// Benchmark d'ordonnancement du pipeline, même scénario avant/après :
// 12 scènes, fournisseurs simulés à latence fixe, 2 visuels en double.
// Avant : tout en séquentiel, pause vocale de 1,5 s entre scènes.
// Après : parallélisation bornée et déduplication, comme en production.

import { groupByKey, mapWithConcurrency } from '../src/engine/performance';

// Latences simulées par appel fournisseur, en millisecondes.
const IMAGE_MS = 250;
const VOICE_MS = 250;
const QA_MS = 200;
const SUBTITLE_MS = 150;
const SCENES = 12;

// Simule un appel fournisseur de durée fixe.
function simulate(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Ancien ordonnancement : images, QA, voix et sous-titres un par un.
async function benchBefore(): Promise<{ totalMs: number; calls: number }> {
  const started = Date.now();
  let calls = 0;
  for (let i = 0; i < SCENES; i++) {
    calls++;
    await simulate(IMAGE_MS);
  }
  for (let i = 0; i < SCENES; i++) {
    calls++;
    await simulate(QA_MS);
  }
  for (let i = 0; i < SCENES; i++) {
    if (i > 0) await simulate(1500);
    calls++;
    await simulate(VOICE_MS);
  }
  for (let i = 0; i < SCENES; i++) {
    calls++;
    await simulate(SUBTITLE_MS);
  }
  return { totalMs: Date.now() - started, calls };
}

// Nouvel ordonnancement : concurrence bornée, doublons fusionnés,
// aucune pause artificielle entre les voix.
async function benchAfter(): Promise<{ totalMs: number; calls: number }> {
  const started = Date.now();
  let calls = 0;
  const scenes = Array.from({ length: SCENES }, (_, index) => ({
    index,
    visualKey: `visuel-${index % 10}`,
  }));
  const imageGroups = [...groupByKey(scenes, (scene) => scene.visualKey).values()];
  await mapWithConcurrency(imageGroups, 4, async () => {
    calls++;
    await simulate(IMAGE_MS);
  });
  await mapWithConcurrency(scenes, 3, async () => {
    calls++;
    await simulate(QA_MS);
  });
  await mapWithConcurrency(scenes, 4, async () => {
    calls++;
    await simulate(VOICE_MS);
  });
  await mapWithConcurrency(scenes, 4, async () => {
    calls++;
    await simulate(SUBTITLE_MS);
  });
  return { totalMs: Date.now() - started, calls };
}

// Exécute les deux ordonnancements et affiche le tableau comparatif.
async function main(): Promise<void> {
  const before = await benchBefore();
  const after = await benchAfter();
  const gain = ((1 - after.totalMs / before.totalMs) * 100).toFixed(1);
  console.log(`Scénario : ${SCENES} scènes, image ${IMAGE_MS} ms, voix ${VOICE_MS} ms, QA ${QA_MS} ms, sous-titres ${SUBTITLE_MS} ms`);
  console.log(`Avant (séquentiel + pauses) : ${(before.totalMs / 1000).toFixed(2)} s, ${before.calls} appels`);
  console.log(`Après (parallèle borné + dédup) : ${(after.totalMs / 1000).toFixed(2)} s, ${after.calls} appels`);
  console.log(`Gain mesuré : ${gain} % plus rapide, ${before.calls - after.calls} appels évités`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
