'use strict';
const V = require('../view-model.js');
let passed = 0;
function eq(actual, expected, message) {
  const a = JSON.stringify(actual); const e = JSON.stringify(expected);
  if (a !== e) { console.error(`  ✗ ÉCHEC : ${message} (attendu ${e}, obtenu ${a})`); process.exitCode = 1; return; }
  passed++;
}

console.log('\n• État d’une journée');
eq(V.dayState({}), 'empty', 'rien de saisi');
eq(V.dayState({ arr: '09:00' }), 'arr', 'arrivée seule');
eq(V.dayState({ dep: '17:00' }), 'dep', 'départ seul');
eq(V.dayState({ arr: '09:00', dep: '17:00' }), 'done', 'journée complète');

console.log('\n• Jours incomplets');
const entries = {
  '2026-12-26': { arr: '09:00' },                 // samedi : ignoré
  '2026-12-28': { arr: '09:00' },                 // incomplet
  '2026-12-29': { arr: '09:00' },                 // aujourd'hui : pas encore incomplet
  '2026-12-23': { dep: '17:00' },                 // incomplet
  '2026-12-22': { arr: '09:00', dep: '17:00' },
  '2026-11-30': { arr: '09:00' },                 // autre mois
};
eq(V.incompleteDays(entries, 2026, 11, '2026-12-29'), ['2026-12-23', '2026-12-28'], 'jours ouvrés passés à un seul champ');

console.log('\n• Départ oublié de la veille');
eq(V.openShift(entries, '2026-12-29'), '2026-12-28', 'veille ouvrée sans départ');
eq(V.openShift({ '2026-12-25': { arr: '22:00' } }, '2026-12-28'), '2026-12-25', 'vendredi vu du lundi');
eq(V.openShift({ '2026-12-25': { arr: '22:00' } }, '2026-12-27'), '2026-12-25', 'vendredi vu du dimanche');
eq(V.openShift({ '2026-12-24': { arr: '09:00' } }, '2026-12-29'), null, 'plus ancien : non rappelé');
eq(V.openShift({}, '2026-12-29'), null, 'rien');

console.log('\n• Heure proposée par le sélecteur');
const base = { value: '', field: 'arr', isToday: false, nightEnd: false, now: '17:32' };
const propose = (o) => V.proposeTime(Object.assign({}, base, o));
eq(propose({ value: '08:45', isToday: true }), '08:45', 'valeur existante conservée');
eq(propose({ isToday: true }), '17:32', 'aujourd’hui : heure actuelle');
eq(propose({ isToday: true, field: 'dep' }), '17:32', 'aujourd’hui, départ : heure actuelle');
eq(propose({ field: 'dep', nightEnd: true, now: '06:05' }), '06:05', 'fin de nuit : heure actuelle');
eq(propose({ field: 'arr' }), '09:00', 'autre jour, arrivée : 09:00');
eq(propose({ field: 'dep' }), '', 'autre jour, départ : rien à valider par mégarde');

console.log('\n• Aperçu avant validation');
const p = (arr, dep, field) => V.previewTime({ arr, dep, field, rate: 2.66 });
eq(p('09:02', '', 'arr'), { text: 'Arrivée comptée 09:00', alert: '' }, 'arrivée seule');
eq(p('', '17:32', 'dep'), { text: 'Départ compté 18:00', alert: '' }, 'départ seul');
eq(p('09:02', '17:32', 'dep'), { text: 'Compté 09:00 → 18:00 · 9,00 h · 23,94 €', alert: '' }, 'journée normale');
eq(p('09:31', '09:00', 'dep'), { text: 'Compté 09:30 → 09:00 · 23,50 h · 62,51 €', alert: 'Passage de minuit : départ le lendemain' }, 'passage de minuit signalé');
eq(p('09:20', '09:10', 'dep'), { text: 'Compté 09:00 → 09:30 · 0,50 h · 1,33 €', alert: 'Le départ est avant l’arrivée' }, 'départ avant arrivée masqué par l’arrondi');
eq(p('09:00', '', 'dep'), { text: '', alert: '' }, 'départ non choisi');

console.log('\n• Journées jamais envoyées à une feuille');
const y = { '2027-01-04': { arr: '09:00' }, '2027-01-05': { arr: '09:00', dep: '17:00' }, '2026-12-29': { arr: '09:00' } };
eq(V.unsentDays(y, [], 2027), 2, 'toutes les journées 2027');
const op = (day, field, value) => ({ year: 2027, month: 1, day, field, value });
eq(V.unsentDays(y, [op(4, 'arr', '09:00')], 2027), 1, 'celles entièrement en file sont exclues');
eq(V.unsentDays(y, [op(4, 'arr', '09:00'), op(5, 'arr', '09:00')], 2027), 1, 'un seul champ en file ne suffit pas');
eq(V.unsentDays(y, [op(4, 'arr', '08:00'), op(5, 'arr', '09:00'), op(5, 'dep', '17:00')], 2027), 1,
  'une valeur périmée en file ne compte pas');

if (!process.exitCode) console.log(`\n✓ FONCTIONS D’ÉCRAN : ${passed} assertions OK.`);
