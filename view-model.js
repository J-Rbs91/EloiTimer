/* =========================================================================
 * view-model.js — Fonctions PURES de l'écran (aucun DOM, aucune écriture).
 * Navigateur : window.EloiView ; Node (tests) : module.exports.
 * ===================================================================== */
(function (root, factory) {
  var SC = typeof module === 'object' && module.exports ? require('./sync-core.js') : root.EloiSync;
  var api = factory(SC);
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.EloiView = api;
})(typeof self !== 'undefined' ? self : this, function (SC) {
  'use strict';

  var nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function dateOf(key) {
    var p = key.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }
  function keyOf(d) {
    return d.getFullYear() + '-' + SC.pad2(d.getMonth() + 1) + '-' + SC.pad2(d.getDate());
  }
  function isWorkday(key) {
    var dow = dateOf(key).getDay();
    return dow !== 0 && dow !== 6;
  }

  /** 'empty' | 'arr' | 'dep' | 'done' */
  function dayState(entry) {
    var e = entry || {};
    if (e.arr && e.dep) return 'done';
    if (e.arr) return 'arr';
    if (e.dep) return 'dep';
    return 'empty';
  }

  /** Jours ouvrés PASSÉS du mois (0-11) où un seul des deux champs est saisi. */
  function incompleteDays(entries, year, month0, todayKey) {
    var prefix = year + '-' + SC.pad2(month0 + 1) + '-';
    return Object.keys(entries).filter(function (k) {
      var st = dayState(entries[k]);
      return k.indexOf(prefix) === 0 && k < todayKey && isWorkday(k) && (st === 'arr' || st === 'dep');
    }).sort();
  }

  /** Dernier jour ouvré avant aujourd'hui resté sans départ, sinon null. */
  function openShift(entries, todayKey) {
    var d = dateOf(todayKey);
    do { d.setDate(d.getDate() - 1); } while (d.getDay() === 0 || d.getDay() === 6);
    var key = keyOf(d);
    return dayState(entries[key]) === 'arr' ? key : null;
  }

  /** Valeur préremplie du sélecteur ('' = rien de choisi). */
  function proposeTime(o) {
    if (o.value) return o.value;
    if (o.isToday || o.nightEnd) return o.now;
    return o.field === 'arr' ? '09:00' : '';
  }

  /** Ce qui sera compté si l'on valide : { text, alert }. */
  function previewTime(o) {
    var mine = o.field === 'arr' ? o.arr : o.dep;
    if (!mine) return { text: '', alert: '' };
    if (!o.arr || !o.dep) {
      var h = SC.timeToHours(mine);
      var counted = o.field === 'arr' ? Math.floor(h * 2) / 2 : Math.ceil(h * 2) / 2;
      return { text: (o.field === 'arr' ? 'Arrivée comptée ' : 'Départ compté ') + SC.hoursToTime(counted), alert: '' };
    }
    var r = SC.roundedTimes(o.arr, o.dep);
    var hours = SC.computeHours(o.arr, o.dep);
    var alert = '';
    if (r.dep < r.arr) alert = 'Passage de minuit : départ le lendemain';
    else if (SC.timeToHours(o.dep) < SC.timeToHours(o.arr)) alert = 'Le départ est avant l’arrivée';
    return {
      text: 'Compté ' + SC.hoursToTime(r.arr) + ' → ' + SC.hoursToTime(r.dep) + ' · ' +
        nf2.format(hours) + ' h · ' + nf2.format(hours * o.rate) + ' €',
      alert: alert,
    };
  }

  function unsentKeys(entries, queued, year) {
    return Object.keys(entries).filter(function (k) {
      return k.indexOf(year + '-') === 0 && ['arr', 'dep'].some(function (field) {
        return entries[k][field] && queued[k + '-' + field] !== entries[k][field];
      });
    }).sort();
  }

  /** Nombre de journées locales d'une année pas entièrement en file d'envoi. */
  function unsentDays(entries, outbox, year) {
    // Champ par champ, valeur comprise : une opération partielle ou périmée en
    // file ne protège pas ce qui est affiché sur le téléphone.
    var queued = {};
    (outbox || []).forEach(function (op) {
      queued[SC.cellKey(op.year, op.month, op.day, op.field)] = op.value;
    });
    return unsentKeys(entries, queued, year).length;
  }

  return {
    dayState: dayState, isWorkday: isWorkday, incompleteDays: incompleteDays,
    openShift: openShift, unsentKeys: unsentKeys, proposeTime: proposeTime, previewTime: previewTime, unsentDays: unsentDays,
  };
});
