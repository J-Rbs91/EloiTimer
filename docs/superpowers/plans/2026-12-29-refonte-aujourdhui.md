# Refonte « Aujourd'hui d'abord » : plan

**Spec :** ../specs/2026-12-29-refonte-aujourdhui-design.md
**Contraintes :** site statique, aucune dépendance, sync-core.js et le protocole inchangés, palette conservée, cibles >= 44 px, textes en français. Aucun commit sans accord du propriétaire.

## Tâche 1 : relecture des saisies
- tests/boot.js : app.js chargé dans un DOM minimal ; une saisie stockée doit apparaître à l'écran et survivre à une nouvelle saisie. Doit échouer avant correctif.

## Tâche 2 : view-model.js (fonctions pures)
- isWorkday(date), dayState(entry) : 'empty'|'arr'|'dep'|'done', countIncomplete(entries, year, month0, todayKey)
- proposeTime({value, field, isToday, isOvernightOpen, now}) : "HH:MM" ou ''
- previewTime({arr, dep, field, rate}) : {text, alert}
- openShift(entries, today) : clé du dernier jour ouvré resté sans départ, ou null
- unsentDays(entries, outbox, year) : nombre de journées locales absentes de l'outbox
- tests/view-model.js ; ajouter le fichier à index.html, sw.js (v30), deploy.yml, test.yml

## Tâche 3 : écran principal, récapitulatif, sélecteur, fenêtres dialog, styles
Spec §2 à §7, §9, §10. Vérification au navigateur à 390 et 320 px.

## Tâche 4 : garde de connexion (§8), configuration sans année (§11), relecture indépendante

## Points à surveiller
- Date qui change app ouverte ; service de nuit ; année non synchronisée ; conflit pendant le sélecteur ; ancien cache du service worker.
