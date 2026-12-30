'use strict';
// Ouvre réellement app.js avec des saisies déjà enregistrées : elles doivent
// s'afficher, puis survivre à la saisie suivante.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Node, createDocument } = require('./fake-dom');

// Remontée vers la rangée, utilisée après une saisie.
Node.prototype.closest = function closest(tag) {
  let node = this;
  while (node && node.tagName !== tag) node = node.parentNode;
  return node;
};
// Sélecteur par balise, pour relire les cellules de la rangée.
const bySelector = Node.prototype.querySelectorAll;
Node.prototype.querySelectorAll = function querySelectorAll(sel) {
  if (/^[a-z]+$/.test(sel)) return this.walk().slice(1).filter((n) => n.tagName === sel);
  return bySelector.call(this, sel);
};

const root = path.resolve(__dirname, '..');
let passed = 0;
function ok(condition, message) {
  if (!condition) { console.error('  ✗ ÉCHEC : ' + message); process.exitCode = 1; return; }
  passed++;
}

const storage = {
  'eloitimer.v1': JSON.stringify({
    rates: [{ from: '2000-01-01', value: 2.8 }],
    entries: { '2026-12-28': { arr: '09:07', dep: '17:43' } },
  }),
};
const localStorage = {
  getItem: (k) => (k in storage ? storage[k] : null),
  setItem: (k, v) => { storage[k] = String(v); },
  removeItem: (k) => { delete storage[k]; },
};

const now = new Date('2026-12-29T09:02:00').getTime();
class FixedDate extends Date {
  constructor(...a) { if (a.length) super(...a); else super(now); }
  static now() { return now; }
}

const document = createDocument();
const warnings = [];
const context = {
  addEventListener() {}, document, localStorage, sessionStorage: localStorage,
  navigator: { onLine: true },
  console: { log() {}, warn: (...a) => warnings.push(a.join(' ')), error: (...a) => warnings.push(a.join(' ')) },
  Date: FixedDate, Intl, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {},
};
context.window = context;
vm.createContext(context);
['sync-core.js', 'app.js'].forEach((file) => {
  vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), context, { filename: file });
});

const input = (day, field) => document.walk().find((n) => n.tagName === 'input'
  && n.dataset.day === String(day) && n.dataset.field === field);

console.log('\n• Ouverture avec des saisies déjà enregistrées');
ok(!warnings.some((w) => w.includes('Lecture du stockage impossible')), 'le stockage est lu sans erreur');
ok(input(28, 'arr').value === '09:07' && input(28, 'dep').value === '17:43',
  'la saisie enregistrée s’affiche à l’ouverture');

console.log('\n• Saisie suivante');
input(29, 'arr').click();
document.getElementById('time-hours').value = '09';
document.getElementById('time-minutes').value = '02';
document.getElementById('time-confirm').click();
const saved = JSON.parse(storage['eloitimer.v1']);
ok((saved.entries['2026-12-29'] || {}).arr === '09:02', 'la nouvelle saisie est enregistrée');
ok((saved.entries['2026-12-28'] || {}).dep === '17:43', 'l’ancienne saisie n’est pas écrasée');
ok(saved.rates.some((r) => r.value === 2.8), 'le taux personnalisé est conservé');

if (!process.exitCode) console.log(`\n✓ OUVERTURE ET SAISIE : ${passed} assertions OK.`);
