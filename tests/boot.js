'use strict';
// Ouvre réellement app.js avec des saisies déjà enregistrées : elles doivent
// s'afficher, puis survivre à la saisie suivante.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createDocument } = require('./fake-dom');

const root = path.resolve(__dirname, '..');
let passed = 0;
function ok(condition, message) {
  if (!condition) { console.error('  ✗ ÉCHEC : ' + message); process.exitCode = 1; return; }
  passed++;
}

function boot(storage, nowIso) {
  const document = createDocument();
  const warnings = [];
  const now = new Date(nowIso).getTime();
  class FixedDate extends Date {
    constructor(...a) { if (a.length) super(...a); else super(now); }
    static now() { return now; }
  }
  const localStorage = {
    getItem: (k) => (k in storage ? storage[k] : null),
    setItem: (k, v) => { storage[k] = String(v); },
    removeItem: (k) => { delete storage[k]; },
  };
  const context = {
    addEventListener() {}, document, localStorage, sessionStorage: localStorage,
    navigator: { onLine: true }, history: { state: null, pushState() {}, back() {} },
    console: { log() {}, warn: (...a) => warnings.push(a.join(' ')), error: (...a) => warnings.push(a.join(' ')) },
    Date: FixedDate, Intl, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
  };
  context.window = context;
  vm.createContext(context);
  ['sync-core.js', 'view-model.js', 'app.js'].forEach((file) => {
    const full = path.join(root, file);
    if (!fs.existsSync(full)) return;
    vm.runInContext(fs.readFileSync(full, 'utf8'), context, { filename: file });
  });
  const screen = () => document.walk().map((n) => n._text + ' ' + n.value).join(' ');
  return { document, warnings, screen };
}

const storage = {
  'eloitimer.v1': JSON.stringify({
    rates: [{ from: '2000-01-01', value: 2.8 }],
    entries: { '2026-12-28': { arr: '09:07', dep: '17:43' } },
  }),
};

console.log('\n• Ouverture avec des saisies déjà enregistrées');
const app = boot(storage, '2026-12-29T09:02:00');
ok(!app.warnings.some((w) => w.includes('Lecture du stockage impossible')), 'le stockage est lu sans erreur');
ok(app.screen().includes('09:07') && app.screen().includes('17:43'), 'la saisie enregistrée s’affiche à l’ouverture');

console.log('\n• Saisie suivante');
const arrive = app.document.querySelector('[data-key="2026-12-29-arr"]');
ok(!!arrive, 'le bouton de l’arrivée du jour existe');
if (arrive) {
  arrive.click();
  ok(app.document.getElementById('time-hours').value === '09' && app.document.getElementById('time-minutes').value === '02',
    'le sélecteur propose l’heure actuelle');
  app.document.getElementById('time-form').dispatch('submit');
  const stored = JSON.parse(storage['eloitimer.v1']);
  ok(stored.entries['2026-12-29'] && stored.entries['2026-12-29'].arr === '09:02', 'la nouvelle arrivée est enregistrée');
  ok(stored.entries['2026-12-28'] && stored.entries['2026-12-28'].dep === '17:43', 'la saisie précédente est conservée');
  ok(stored.rates[0].value === 2.8, 'le taux personnalisé est conservé');
  const again = boot(storage, '2026-12-29T17:30:00');
  ok(again.screen().includes('09:02') && again.screen().includes('09:07'), 'les deux jours restent affichés après réouverture');
}

console.log('\n• Année non envoyée et conflits');
const feuille = (year) => JSON.stringify({ url: 'https://script.google.com/macros/s/fictif/exec', year });
const conflit = JSON.stringify([{ id: 'x', deviceId: 'd', year: 2026, month: 12, day: 29, field: 'arr', value: '09:02',
  baseRevision: 1, createdAt: '2026-12-29T09:02:00Z', conflict: { serverValue: '08:00', serverRevision: 2 } }]);
const data = JSON.stringify({ rates: [{ from: '2000-01-01', value: 2.8 }], entries: { '2026-12-29': { arr: '09:02' } } });
const label = (a) => a.document.querySelector('[data-key="tile-2026-12-29-arr"]').getAttribute('aria-label');

const other = boot({ 'eloitimer.v1': data, 'eloitimer.sync': feuille(2027) }, '2026-12-29T10:00:00');
other.document.querySelector('[data-key="nav-prev"]').click();
ok(other.screen().includes('2026 n’est pas envoyée'), 'un autre mois de l’année en cours avertit aussi');

const marked = boot({ 'eloitimer.v1': data, 'eloitimer.sync': feuille(2026), 'eloitimer.outbox': conflit }, '2026-12-29T10:00:00');
ok(/à vérifier/.test(label(marked)), 'le conflit est dit au lecteur d’écran');
marked.document.querySelector('[data-key="2026-12-29-arr"]').click();
ok(marked.document.getElementById('conflict-modal').open && !marked.document.getElementById('time-modal').open,
  'toucher un champ en conflit montre les deux valeurs');

const cleared = boot({ 'eloitimer.v1': JSON.stringify({ rates: [{ from: '2000-01-01', value: 2.8 }], entries: {} }),
  'eloitimer.sync': feuille(2026), 'eloitimer.outbox': conflit }, '2026-12-29T10:00:00');
ok(/à vérifier/.test(label(cleared)), 'un champ effacé en conflit est aussi dit à vérifier');
const off = boot({ 'eloitimer.v1': data, 'eloitimer.outbox': conflit }, '2026-12-29T10:00:00');
ok(!off.screen().includes('Résoudre le conflit') && !/à vérifier/.test(label(off)), 'synchro désactivée : plus de conflit affiché');
ok(/comptée 09:00/.test(label(off)), 'l’heure comptée est dite au lecteur d’écran');

console.log('\n• Mise à jour à moitié arrivée, hors ligne');
let purged = 0;
const half = { navigator: { onLine: false }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  caches: { keys: () => { purged++; return Promise.resolve([]); } }, location: { reload() {} } };
half.window = half;
vm.createContext(half);
vm.runInContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), half);
ok(purged === 0, 'hors ligne, le cache qui fait tourner l’application n’est pas purgé');

/** app.js sans view-model.js, réseau annoncé : le serveur répond-il ? */
async function healWith(fetchImpl) {
  let count = 0;
  const box = { navigator: { onLine: true }, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    caches: { keys: () => { count++; return Promise.resolve([]); } }, location: { reload() {} }, fetch: fetchImpl };
  box.window = box;
  vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(root, 'app.js'), 'utf8'), box);
  await new Promise((resolve) => setTimeout(resolve, 20));
  return count;
}

(async () => {
  ok(await healWith(() => Promise.reject(new Error('injoignable'))) === 0, 'serveur injoignable : le cache est gardé');
  ok(await healWith(() => Promise.resolve({ ok: true })) === 1, 'serveur joignable : la réparation a lieu');
  if (!process.exitCode) console.log(`\n✓ OUVERTURE ET SAISIE : ${passed} assertions OK.`);
})();
