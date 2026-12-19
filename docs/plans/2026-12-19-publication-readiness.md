# Contrôle « prêt à publier » Shorts / TikTok — plan

**Objectif :** avant toute publication manuelle, afficher un verdict honnête et
détaillé sur la vidéo exportée : prête, ou liste précise de ce qui bloque.
Aucune publication automatique, aucun appel réseau, mode sans Gemini inchangé.

**Architecture :** fonction pure dans `src/engine/publicationReadiness.ts`,
testée par `scripts/test-publication-readiness.ts`, affichée dans
`GenerationProgressView` à partir de l'export vérifié et du projet.

## Contraintes

- TikTok : 61-75 s ; Court (Shorts/Reels) : 35-50 s (fourchettes existantes).
- Vertical 9:16 : 1080×1920 ou 720×1280, au moins 24 fps.
- Export vérifié par FFprobe, sous-titres incrustés, pack de publication,
  accroche 6-9 mots, boucle finale présente.
- Chaque échec est un bloqueur nommé en français clair, jamais un score opaque.
- Commentaire avant chaque bloc de code, aucun secret, aucune publication.

## Tâches

### Tâche 1 : moteur de contrôle (TDD)

- [ ] Écrire `scripts/test-publication-readiness.ts` : cas prêt TikTok,
  durée hors fourchette, format non 9:16, export non vérifié, sous-titres
  absents, pack absent, accroche trop longue, boucle absente, cas prêt Court.
- [ ] Lancer le test : échec attendu (module absent).
- [ ] Implémenter `evaluatePublicationReadiness(input)` dans
  `src/engine/publicationReadiness.ts` : retourne `ready`, `score` (0-100,
  part des contrôles réussis) et `checks[]` (`id`, `label`, `ok`, `detail`).
- [ ] Relancer le test jusqu'au vert, ajouter le script à `npm test`.

### Tâche 2 : affichage

- [ ] Dans `GenerationProgressView`, calculer le verdict depuis l'export actif
  et les scènes du projet (accroche, rôle boucle), afficher la carte
  « Prêt à publier » ou la liste des bloqueurs, sans bouton de publication.
- [ ] `npm run lint` et `npm run build` verts.

### Tâche 3 : vérification et relecture

- [ ] Suite complète `npm test` verte (SKIP Gemini sans clé accepté, nommé).
- [ ] Relecture du diff : aucun secret, aucune publication, aucun merge.
- [ ] Branche + PR, fusion seulement après validation explicite.
