# Refonte « Aujourd'hui d'abord » : conception

Spécification produite par UXER (phase design, statut « partial » : aucun rendu ni test de son côté). Le propriétaire a choisi la composition A le 2026-12-29.

## Intention
Noter son arrivée et son départ le jour même, sur téléphone, puis lire le total du mois.

## Objectifs et exclusions
Palette conservée. Calcul et synchronisation inchangés. Aucun build ni ressource distante.

## Approches
- A « Aujourd'hui d'abord » (choisie) : saisie du jour évidente ; plus de code, liste plus basse.
- B « Registre compact » : moins coûteuse ; montant par jour au second plan, action principale moins évidente.
- C « Trois vues » : écartée, lourde pour une si petite application.

## Écarts de la réalisation
- Correctif préalable : load() ne relisait pas les saisies (normalizeRates et sortRates en const).
- Les fonctions pures de l'écran vont dans view-model.js, testées par Node.

Rien n'a été rendu ni exécuté, et aucun fichier du projet n'a été modifié. Les contrastes sont calculés à la main à partir des couleurs déclarées.

**À trancher avant de connecter une feuille 2027 :** d'après la lecture du code, les saisies 2027 faites pendant que la feuille est réglée sur 2026 ne sont jamais mises en file (`app.js:272`). À la connexion d'une feuille 2027, `mergeRemote` les remplace par le contenu distant (`sync-core.js:164-198`, `app.js:462-463`), et elles sont perdues. Le §8 prévoit une garde d'interface qui ne touche pas à la synchronisation.

## 1. Principes

- **Identité :** elle est conservée (palette, police système, rayons), sans nouveau territoire. Son trait propre est le couple Arrivée / Départ en grands chiffres, avec l'heure réellement comptée après arrondi.
- **Un seul bouton plein** par écran.
- **Couleur :** un état est toujours dit aussi par un texte.
- **Aucune ressource distante, aucun build.** Le calcul et la synchronisation restent inchangés.

## 2. Écran principal (mois courant)

```
┌ Planning Eloi                      [⚙ Réglages] ┐
│ ● Synchronisé                                   │
└─────────────────────────────────────────────────┘
[ bandeau de mise à jour, s'il y en a une ]
┌ AUJOURD'HUI · mardi 29 décembre ────────────────┐
│ ┌ Arrivée ──────┐  ┌ Départ ───────┐            │
│ │    09:02      │  │    --:--      │            │
│ │ comptée 09:00 │  │               │            │
│ └───────────────┘  └───────────────┘            │
│ [           Noter mon départ            ]       │
└─────────────────────────────────────────────────┘
      [ ‹ ]        Décembre 2026         [ › ]
┌ Total à payer           361,76 € ───────────────┐
│ 136,00 h · 1 jour incomplet ›                   │
└─────────────────────────────────────────────────┘
 Jour     Arrivée   Départ        Durée
 Lun 28   [09:00]   [17:30]     8,50 h / 22,61 €
 Auj. 29  [09:02]   [--:--]        en cours
 ─────────── Week-end 2–3 ───────────
[ Récapitulatif 2026 ]
```

Les montants du schéma sont illustratifs.

- **Ordre :** en-tête, carte du jour, navigation de mois, total, liste, accès au récapitulatif. La navigation est placée sous la carte parce qu'elle ne pilote que le total et la liste.
- **À l'ouverture :** année et mois réels, défilement en haut, sans focus automatique. `focusTodayInput` disparaît.
- **En-tête :** il reste collant et tient sur deux lignes au maximum.

### Carte du jour

Elle dépend de la date réelle, jamais du mois affiché.

| État | Contenu | Bouton unique |
|---|---|---|
| Rien de saisi | deux tuiles `--:--` | Noter mon arrivée |
| Arrivée seule | arrivée et « comptée HH:MM » | Noter mon départ |
| Départ seul | « Arrivée manquante » | Noter mon arrivée |
| Journée complète | les deux heures, puis « 8,50 h · 22,61 € » et « Journée complète » | aucun ; les tuiles restent modifiables |
| Week-end | « Samedi 2 janvier · week-end, pas de saisie » | aucun |
| Conflit sur un champ du jour | « À vérifier » sur la tuile | Résoudre le conflit |

**Oubli de la veille, et passage de minuit.** Si le dernier jour ouvré, à savoir hier, ou vendredi vu du week-end, a une arrivée sans départ, la carte ajoute : « Hier : arrivée 22:00, départ manquant » avec un bouton secondaire « Noter ce départ ». Sans cela, un service de nuit fait proposer « Noter mon arrivée » sur le nouveau jour.

### Total du mois

- Montant en 28 px, heures en 16 px. Le calcul reste celui de `monthTotals`, saisies futures comprises.
- **Jour incomplet :** jour ouvré passé avec un seul des deux champs. Le jour en cours n'est pas compté.
- **Jour ouvré vide :** il n'est pas compté comme incomplet (férié, absence ou oubli sont indiscernables). La liste affiche « — ».
- **Texte :** « 1 jour incomplet › » ou « 2 jours incomplets › » est un bouton qui mène au premier et le met au focus. À zéro : « Aucun jour incomplet », sans bouton.

### Liste des jours

- Un vrai `<table>` de 4 colonnes : Jour · Arrivée · Départ · Durée (heures, et montant dessous). À 320 px : 56 + 72 + 72 + le reste, sans défilement horizontal.
- Chaque heure est un `<button>` d'au moins 72 × 44 px qui ouvre le sélecteur. Les rangées font au moins 52 px.
- **Week-end :** une rangée fusionnée et non interactive, « Week-end 2–3 ».
- **Aujourd'hui :** la rangée reste dans la liste, avec « Auj. » et une barre gauche `--accent` de 3 px. Le rouge est réservé aux alertes.
- **Jour incomplet :** « Incomplet » en texte dans la colonne Durée, avec une barre gauche `--danger`.

## 3. Autres mois et autres années

- **Navigation :** `‹` et `›` font 48 × 48, avec les libellés « Mois précédent » et « Mois suivant ». Les bornes sont celles d'aujourd'hui (année courante ± 3), et le bouton est désactivé à la borne.
- **Mois passé ou futur :** la carte du jour est remplacée par une barre « Revenir à aujourd'hui (mar. 29 déc.) ». Cela évite de saisir aujourd'hui sous le titre d'un autre mois.
- **Mois passé :** même total et même liste.
- **Mois futur :** la mention « Mois à venir » s'ajoute, sans compte d'incomplets. La saisie reste possible, comme aujourd'hui.
- **Titre du mois :** c'est un simple `h2`, pas un bouton. Pour les sauts longs, on passe par le récapitulatif.
- **Année non envoyée :** quand la synchronisation est active et que l'année affichée diffère de `syncedYear()`, un avertissement précède le total :
  > **2027 n'est pas envoyée à la feuille** (réglée sur 2026). Les saisies restent sur ce téléphone, et connecter une feuille 2027 les remplacerait. [Réglages de synchronisation]
- Le même avertissement figure dans la carte du jour si l'année du jour diffère, et en version courte dans le sélecteur. Il n'est pas masquable. La ligne de statut affiche alors « Feuille 2026 · 2027 non envoyée » à la place de « Synchronisé » ; les conflits et les opérations en attente restent prioritaires.

## 4. Récapitulatif annuel

```
[ ← Mois ]
    [ ‹ ]        2026        [ › ]
┌ Total à payer 3 912,40 € · 1 470,50 h ┐
 Janvier          128,00 h    340,48 €
 …
 Décembre · 1 incomplet  136,00 h  361,76 €
```

- Le total annuel n'apparaît qu'une fois, en tête ; le pied de tableau est supprimé. Cela corrige le vert sur vert (1,50:1).
- Chaque mois est un bouton d'au moins 48 px dans la première cellule, activable au clavier.
- Le mois courant est marqué « en cours ».
- Une année vide affiche « Aucune saisie en 2025 » au-dessus des 12 mois.
- L'avertissement du §3 s'applique.
- Ouvrir le récapitulatif fait un `history.pushState`, et `popstate` revient au mois.

## 5. Sélecteur d'horaire

```
Heure de départ
mardi 29 décembre
   [ 17 ▾ ] : [ 32 ▾ ]        [Maintenant]
┌ 09:02 → 17:32 ─────────────────┐
│ Compté 09:00 → 18:00           │
│ 9,00 h · 23,94 €               │
└────────────────────────────────┘
[ Valider ]
[ Effacer ]                [ Annuler ]
```

**Valeur proposée**

| Cas | Proposition |
|---|---|
| Champ déjà rempli | la valeur existante |
| Vide, aujourd'hui | l'heure actuelle, à la minute |
| Vide, départ de la veille, heure actuelle antérieure à l'arrivée (nuit) | l'heure actuelle |
| Vide, autre jour, arrivée | 09:00, comme aujourd'hui |
| Vide, autre jour, départ | `--`, « Valider » désactivé ; choisir l'heure met les minutes à 00 |

« Maintenant » n'apparaît que pour aujourd'hui. « Effacer » n'apparaît que si le champ est rempli.

**Aperçu**, recalculé à chaque changement avec `SC.roundedTimes`, `SC.computeHours` et `rateForDay` :

| Condition | Texte |
|---|---|
| L'autre champ est vide | « Arrivée comptée 09:00 » ou « Départ compté 18:00 » |
| Journée normale | « Compté 09:00 → 18:00 · 9,00 h · 23,94 € » |
| Départ compté inférieur à l'arrivée comptée | Alerte : « Passage de minuit : départ le lendemain · 23,50 h » |
| Départ saisi avant l'arrivée, mais pas après arrondi | Alerte : « Le départ est avant l'arrivée » |
| Durée comptée nulle | « 0,00 h » |

- L'alerte n'empêche pas de valider.
- L'aperçu est en `aria-live="polite"` et `aria-atomic="true"`.
- **Implémentation :** `activeTimeCell` porte `{year, month, day, field}` et non plus un élément `input`. `commitTime`, le titre et le sous-titre utilisent cette année au lieu de `currentYear`. Cela corrige aussi le cas d'un rendu distant survenu pendant la saisie.
- **Après validation :** rendu complet (`refreshRow` disparaît), focus rendu au déclencheur via `data-key="2026-12-29-dep"`. Si le bouton de la carte a disparu, le focus va sur la tuile. Annonce : « Départ enregistré, 17:32. 9,00 heures. »

## 6. Réglages, taux, réinitialisation

- **Réglages :** Taux horaire · Synchronisation · « Exporter décembre 2026 (CSV) » ou « Exporter le récapitulatif 2026 » · puis, séparé, « Effacer les saisies de 2026 ».
- Le choix de l'année est retiré. Les libellés d'export et d'effacement suivent l'année affichée. Si cette année n'est pas synchronisée, la confirmation d'effacement précise « sur ce téléphone seulement ».
- **Taux :** la fenêtre s'ouvre par-dessus les Réglages, et la fermer y ramène. Le bouton de suppression passe à 44 × 44, avec le libellé « Supprimer le taux 2,80 € du 01/01/2026 ».
- **Confirmation de suppression :**
  > Supprimer le taux de 2,80 €/h (depuis le 01/01/2026) ?
  > Les journées de cette période seront recalculées à 2,66 €/h, y compris les mois passés.
  > [Annuler] [Supprimer le taux]

  Le taux de remplacement est le précédent, ou le suivant si l'on supprime le premier. Le focus initial est sur « Annuler ».
- **Date déjà existante à l'ajout :** afficher « Ce taux remplacera 2,80 € à cette date » avant validation.

## 7. Synchronisation, conflit, mise à jour

Les textes viennent de `computeSyncStatus`, inchangé.

| État | Rendu dans l'en-tête |
|---|---|
| Synchronisation désactivée | rien |
| Synchronisé | point `--accent` et texte |
| En cours, en attente, enregistré sur ce téléphone | point creux et texte |
| Hors ligne, erreur | « ! » `--danger`, texte en `--ink` |
| Conflit | bouton de 44 px à bordure `--danger` : « 1 conflit à vérifier › » |

- `#sync-status` devient un `<button>`, désactivé visuellement neutre hors conflit (aujourd'hui, c'est un `div` cliquable inaccessible au clavier).
- Retirer `aria-live` de cet élément. Une zone masquée n'annonce que les passages vers conflit, hors ligne, erreur et retour à la normale. Sinon, la relève toutes les 60 s parle en continu.
- **Conflit :** la tuile ou la cellule concernée affiche « À vérifier ». La fenêtre titre chaque élément « mardi 29 décembre · Départ », avec deux boutons de 48 px : « Ce téléphone : 17:30 » et « Feuille : 18:00 ». Aucun n'est mis en avant. « Fermer » est secondaire.
- **Mise à jour :** le bandeau reste sous l'en-tête, avec « Actualiser » (secondaire) et « Ignorer » (libellé visible), tous deux de 44 px. Il n'y a ni rechargement automatique ni prise de focus.

## 8. Garde à la connexion d'une feuille

Dans « Tester & enregistrer », avant la ligne `sync = { url, year }` : si l'année cible diffère de l'année synchronisée actuelle (ou s'il n'y en a pas), et que le téléphone contient des journées de cette année absentes de l'outbox, demander confirmation :

> **N journées de 2027 sont sur ce téléphone et n'ont jamais été envoyées.** Elles seront remplacées par le contenu de la feuille.
> [Exporter ces journées (CSV)] [Annuler] [Remplacer]

- Le focus initial est sur « Annuler ».
- Si l'URL est identique et que seule l'année change, ajouter : « Utilisez une feuille dédiée à 2027. »
- La garde évite une perte par surprise, mais **ne transfère pas** les saisies : il faut les ressaisir après connexion. Les envoyer automatiquement modifierait la synchronisation, ce qui revient au propriétaire.

## 9. Jetons

### Couleurs

| Usage | Paire | Contraste |
|---|---|---|
| Texte sur carte | `#04111E` / `#EFF6E0` | 17,15 |
| Texte secondaire (`--muted`, 64 %) | composé / `#EFF6E0` | 5,54 |
| Texte sur fond marine | `#EFF6E0` / `#00172C` | 16,33 |
| Bouton principal | `#EFF6E0` / `#026464` | 6,29 |
| Montant, lien | `#026464` / `#EFF6E0` | 6,29 |
| Bouton destructeur | `#EFF6E0` / `#C23012` | 5,08 |
| Rangée zébrée | `#04111E` / `#8FA6A1` | 7,37 |
| Week-end | `#EFF6E0` / `#5B6A67` | 5,11 |
| Surface secondaire | `#04111E` / `#3F7F7A` | **4,10** |

- **`#3F7F7A` :** aucun texte sous 19 px gras (ou 24 px) sur cette couleur. Elle sert de bordure (3,91 sur marine) et d'en-tête à grands libellés. Les boutons secondaires passent en fond `#EFF6E0` avec bordure `#04111E`.
- **Alertes :** fond `#EFF6E0`, bordure de 2 px et barre de 6 px `#C23012`, texte `#04111E`, icône « ! ».
- **Conflit :** `#C57A00` (repli hors palette, 3,07) est remplacé par `--danger`.
- **`--faint` (3,51) :** il ne sert plus à aucun texte. `--:--` utilise `--muted`.
- **Sur les rangées zébrées et le week-end :** pas de texte `--muted` ni `--accent`. Le montant y est en `--ink`.
- **Focus :** `outline: 3px solid; outline-offset: 2px`, en `#026464` sur fond clair (6,29) et en `#EFF6E0` sur marine (16,33). Il remplace l'anneau translucide.

### Texte, espacement, formes

| Jeton | Valeur | Usage |
|---|---|---|
| `--fs-xs` | 0,8125 rem | libellés, « comptée » ; minimum absolu |
| `--fs-md` | 1 rem | texte, boutons, liste |
| `--fs-lg` | 1,1875 rem, gras | titres de carte et de mois |
| `--fs-xl` | 1,75 rem, 800 | total |
| `--fs-time` | 2,25 rem, 800, chiffres tabulaires | heures de la carte |

- **Espacements :** `--s1` 4, `--s2` 8, `--s3` 12, `--s4` 16, `--s5` 24, `--s6` 32 px. Marge d'écran 12 px, intérieur de carte 16 px, entre blocs 12 px, entre cibles au moins 8 px.
- **Cibles :** `--target` 44 px au minimum, 48 px par défaut, 56 px pour le bouton principal, 72 px de haut pour les tuiles.
- **Rayons et ombres :** existants (10, 12, 16 px).
- **Mouvement :** transitions existantes de 150 et 200 ms seulement, coupées en mouvement réduit.
- **Largeur :** contenu centré à 560 px au maximum sur ordinateur, sans seconde mise en page.

## 10. Clavier, lecteurs d'écran, adaptation

- **Structure :** `header`, `main`, `h1` pour l'application, `h2` pour la carte du jour et pour le mois ou le récapitulatif.
- **Table :** `caption` masqué « Saisies de décembre 2026 », `th scope="col"`, jour en `th scope="row"` avec la date complète en texte masqué.
- **Noms des boutons d'heure :** « Arrivée, mardi 29 décembre, 09:02, modifier » ou « Départ, mardi 29 décembre, non saisi ».
- **Ordre de tabulation :** Réglages, statut, carte, mois précédent, mois suivant, jours incomplets, liste, récapitulatif.
- **Fenêtres :** `<dialog>` avec `showModal()`, `aria-labelledby`, Échap et retour du focus. Le sélecteur est un `<form>` où Entrée valide. Adapter `isEditingTime()` et `isConflictModalOpen()` à `dialog.open`.
- **Changement de mois :** le focus reste sur le chevron, et le titre du mois est annoncé poliment.
- **Zoom à 200 % et 320 px :** les tuiles passent l'une sous l'autre, et chaque rangée devient une grille sur deux lignes (jour et durée, puis les deux heures). Aucun défilement horizontal. Si des `display` CSS changent la table, poser les rôles ARIA explicites.
- **Jour qui change :** au retour au premier plan et par une minuterie, si la date a changé, refaire le rendu même sans synchronisation. Si l'on affichait le mois courant, suivre le nouveau mois. Ne rien faire tant que le sélecteur est ouvert.

## 11. Points d'implémentation

- **Démarrage :** remplacer `currentYear = sync.year` (`app.js:1441`) par la date réelle.
- **Configuration sans année :** si une URL existe sans `sync.year`, fixer en mémoire `sync.year` à l'année réelle au démarrage. Sans cela, `syncedYear()` suivrait la navigation et fusionnerait la feuille dans l'année consultée.
- **Cache :** passer `sw.js` à `eloitimer-v30` et mettre à jour `tests/client-sync-structure.js:37`.
- **Tests de structure :** ils découpent `syncNow` et `cloudPull` par leurs voisins et cherchent la ligne `clears.forEach(...)` à l'identique. Ne pas les déplacer.
- **Tests à ajouter :** compte des jours incomplets, valeur proposée, condition d'avertissement, garde du §8.

