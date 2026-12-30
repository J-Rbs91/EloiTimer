/* =========================================================================
 * Planning Eloi — interface de pointage & calculs
 *
 * Reproduit la feuille de calcul Google Sheets :
 *   - 12 onglets mensuels (Janvier → Décembre) + un onglet "Récap mensuel"
 *   - Colonnes : Date | Jour | Arrivée | Départ | Heures | Montant (€)
 *   - Heures  = Départ − Arrivée
 *   - Montant = Heures × taux horaire en vigueur à la date du jour
 *   - TOTAL des heures et des montants par mois, et récapitulatif annuel
 *
 * Aucune dépendance : HTML/CSS/JS pur. Les saisies sont conservées dans
 * le localStorage du navigateur (clé "eloitimer.v1"), et peuvent en option
 * être synchronisées avec une feuille Google partagée via Apps Script
 * (voir apps-script/ et le module « Synchronisation » plus bas).
 * ===================================================================== */

(() => {
  'use strict';

  // Défense en profondeur : si le module partagé n'a pas pu être chargé (cache
  // incohérent servant index.html + app.js mais PAS sync-core.js), l'app ne
  // peut pas fonctionner. Plutôt que d'échouer en silence et de rester bloquée
  // sur l'écran de démarrage, on RÉPARE : purge des caches, désinscription du
  // service worker, puis un seul rechargement (garde anti-boucle en sessionStorage).
  if (!window.EloiSync || !window.EloiView) {
    try {
      const main = typeof document !== 'undefined' && document.getElementById('content');
      if (main) main.textContent = 'Mise à jour incomplète. Reconnecte-toi puis rouvre l’application.';
      // Ne purger le cache que si le serveur répond : sinon on priverait de
      // l'application jusqu'au retour du réseau. L'URL unique contourne le cache.
      if (navigator.onLine !== false && !sessionStorage.getItem('eloi-selfheal')) {
        fetch(`index.html?probe=${Date.now()}`, { cache: 'no-store' }).then((resp) => {
          if (!resp.ok) return undefined;
          sessionStorage.setItem('eloi-selfheal', '1');
          const clearCaches = (typeof caches !== 'undefined' && caches.keys)
            ? caches.keys().then((ks) => Promise.all(ks.map((k) => caches.delete(k)))).catch(() => {})
            : Promise.resolve();
          return clearCaches.then(() => {
            if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
              return navigator.serviceWorker.getRegistrations()
                .then((rs) => Promise.all(rs.map((r) => r.unregister()))).catch(() => {});
            }
            return undefined;
          }).finally(() => location.reload());
        }).catch(() => {});
      }
    } catch (e) { /* dernier recours : abandon propre */ }
    return; // on n'exécute pas le reste avec un module manquant
  }

  // Fonctions pures partagées (sync-core.js, chargé avant app.js).
  const SC = window.EloiSync;
  const V = window.EloiView;           // fonctions pures de l'écran (view-model.js)
  // Chargement OK : on lève la garde pour qu'une panne future puisse re-réparer.
  try { sessionStorage.removeItem('eloi-selfheal'); } catch (e) { /* ignore */ }

  const STORAGE_KEY = 'eloitimer.v1';

  const MONTHS = [
    'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
    'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre',
  ];

  // Jours de la semaine, index = Date.getDay() (0 = dimanche)
  const WEEKDAYS = [
    'dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi',
  ];

  // ---- Formatage à la française -----------------------------------------
  const nf2 = new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const fmtHours = (h) => nf2.format(h);
  const fmtEuro = (v) => `${nf2.format(v)} €`;
  const pad2 = (n) => String(n).padStart(2, '0');

  // ---- Taux horaire (historique daté) -----------------------------------
  // Le taux change dans le temps : on conserve une liste de taux, chacun
  // valable À PARTIR d'une date (`from`, "YYYY-MM-DD"). Le taux appliqué à
  // une journée est celui dont la date de début est la plus récente sans
  // dépasser la date de la journée. Le dernier taux s'applique indéfiniment.
  const DEFAULT_RATE = SC.DEFAULT_RATE;   // 2.66
  const EPOCH = SC.EPOCH;                  // « depuis toujours » (taux initial / migration)

  // ---- État persistant ---------------------------------------------------
  /** @type {{rates:Array<{from:string,value:number}>, entries:Object<string,{arr?:string,dep?:string}>}} */
  let state = load();
  let currentYear = new Date().getFullYear();
  let currentMonth = new Date().getMonth(); // 0-11, ou -1 pour le récap
  let lastMonth = currentMonth;  // mois retrouvé en quittant le récap
  let followedDay = '';          // jour réel suivi par l'affichage
  let lastStatusKind = '';       // dernier statut de synchro affiché

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          rates: normalizeRates(parsed.rates, parsed.rate),
          entries: parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
        };
      }
    } catch (e) {
      console.warn('Lecture du stockage impossible :', e);
    }
    return { rates: [{ from: EPOCH, value: DEFAULT_RATE }], entries: {} };
  }

  // Construction/normalisation de la liste des taux et sélection du taux daté :
  // délégués au module pur partagé (voir sync-core.js).
  // Déclarations de fonction : load() les appelle avant d'arriver ici, ce
  // qu'une `const` interdit (zone morte temporelle).
  function normalizeRates(rates, legacyRate) { return SC.normalizeRates(rates, legacyRate); }
  function sortRates(list) { return SC.sortRates(list); }

  /** Taux applicable à une date "YYYY-MM-DD". */
  function rateForDate(dateStr) {
    return SC.rateForDate(state.rates, dateStr);
  }

  /** Taux applicable à une journée (année/mois 0-11/jour). */
  function rateForDay(year, month, day) {
    return rateForDate(`${year}-${pad2(month + 1)}-${pad2(day)}`);
  }

  /** Taux en vigueur aujourd'hui (= le taux « en cours »). */
  function currentRate() {
    const now = new Date();
    return rateForDate(`${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`);
  }

  /** "YYYY-MM-DD" -> "DD/MM/YYYY" pour l'affichage. */
  function fmtDateFr(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
    return m ? `${m[3]}/${m[2]}/${m[1]}` : dateStr;
  }

  function save() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      console.warn('Sauvegarde impossible :', e);
    }
  }

  // =======================================================================
  //  Synchronisation avec la feuille Google (optionnelle, via Apps Script)
  //  Transport : JSONP (balise <script>) pour contourner le CORS.
  //  La feuille fait office de base partagée : « comme un Excel partagé ».
  //
  //  Modèle : « outbox » d'opérations UNITAIRES par champ. Chaque saisie est
  //  d'abord enregistrée localement (state + outbox), puis envoyée. Une
  //  opération n'est retirée qu'après confirmation explicite du serveur. Le
  //  serveur gère l'idempotence (par identifiant d'op) et la détection de
  //  conflit (par révision de cellule).
  // =======================================================================
  const SYNC_KEY = 'eloitimer.sync';
  const LEGACY_PENDING_KEY = 'eloitimer.pending'; // ancienne file (clés de jour)
  const OUTBOX_KEY = 'eloitimer.outbox';
  const DEVICE_KEY = 'eloitimer.device';
  const REV_KEY = 'eloitimer.rev';                // { cellKey: révision serveur connue }
  const SCHEMA_KEY = 'eloitimer.schema';
  const SCHEMA_VERSION = 2;
  const POLL_MS = 60000;                           // repli périodique
  const MAX_BACKOFF_MS = 5 * 60 * 1000;            // plafond de temporisation

  let sync = loadSync();                 // { url, year }
  const deviceId = loadDeviceId();       // identifiant persistant de l'appareil
  let outbox = loadOutbox();             // [op...] opérations en attente
  let knownRevs = loadRevs();            // révisions serveur connues par cellule
  let jsonpSeq = 0;
  let flushTimer = null;
  let retryTimer = null;
  let retryDelay = 0;
  let pollTimer = null;
  let isFlushing = false;                // écriture distante en cours
  let flushPromise = null;               // partage le flush courant entre les appelants
  let isSyncing = false;                 // cycle complet push -> pull en cours
  let syncCyclePromise = null;           // sérialise les cycles de synchronisation
  let syncCycleQueued = false;           // rejoue un cycle si un événement arrive pendant le précédent
  let lastError = false;                 // dernière tentative distante en erreur
  let justSavedUntil = 0;                // fenêtre d'affichage « Enregistré… »

  function loadSync() {
    try {
      const p = JSON.parse(localStorage.getItem(SYNC_KEY) || '{}');
      return { url: typeof p.url === 'string' ? p.url : '', year: p.year || null };
    } catch (e) {
      return { url: '', year: null };
    }
  }
  function saveSync() {
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(sync)); } catch (e) { /* quota */ }
  }
  const syncEnabled = () => !!sync.url;
  const syncedYear = () => sync.year || currentYear;

  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }

  function loadDeviceId() {
    let id = null;
    try { id = localStorage.getItem(DEVICE_KEY); } catch (e) { /* ignore */ }
    if (!id) {
      id = (window.crypto && crypto.randomUUID)
        ? crypto.randomUUID()
        : 'dev-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      try { localStorage.setItem(DEVICE_KEY, id); } catch (e) { /* ignore */ }
    }
    return id;
  }

  function loadOutbox() {
    try {
      const arr = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter((o) => o && o.id && o.field) : [];
    } catch (e) { return []; }
  }
  function saveOutbox() {
    try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(outbox)); } catch (e) { /* quota */ }
  }
  function loadRevs() {
    try {
      const o = JSON.parse(localStorage.getItem(REV_KEY) || '{}');
      return o && typeof o === 'object' ? o : {};
    } catch (e) { return {}; }
  }
  function saveRevs() {
    try { localStorage.setItem(REV_KEY, JSON.stringify(knownRevs)); } catch (e) { /* quota */ }
  }

  const outboxForYear = () => outbox.filter((o) => o.year === syncedYear());
  const removeOp = (id) => { outbox = outbox.filter((o) => o.id !== id); saveOutbox(); };

  // ---- Migration de l'ancien stockage (idempotente) ----------------------
  function runMigration() {
    let schema = 0;
    try { schema = parseInt(localStorage.getItem(SCHEMA_KEY) || '0', 10) || 0; } catch (e) { /* ignore */ }
    if (schema >= SCHEMA_VERSION) return;

    let legacy = [];
    try { legacy = JSON.parse(localStorage.getItem(LEGACY_PENDING_KEY) || '[]'); } catch (e) { legacy = []; }
    if (Array.isArray(legacy) && legacy.length) {
      const base = Date.now();
      const newOps = SC.migratePending(
        legacy, state.entries, sync.year || null, outbox,
        (i) => ({ id: newId(), deviceId, createdAt: new Date(base + i).toISOString() })
      );
      if (newOps.length) { outbox = outbox.concat(newOps); saveOutbox(); }
    }
    // On ne retire l'ancienne file qu'APRÈS avoir écrit l'outbox migrée.
    try { localStorage.removeItem(LEGACY_PENDING_KEY); } catch (e) { /* ignore */ }
    try { localStorage.setItem(SCHEMA_KEY, String(SCHEMA_VERSION)); } catch (e) { /* ignore */ }
  }

  /** Appel JSONP à l'application Web Apps Script (avec anti-cache). */
  function jsonp(params, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      if (!sync.url) return reject(new Error('URL non configurée'));
      const cb = '__eloi_cb_' + (++jsonpSeq);
      const p = Object.assign({}, params, { _: Date.now() }); // anti-cache
      const qs = Object.keys(p)
        .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(p[k]))
        .join('&');
      const sep = sync.url.indexOf('?') === -1 ? '?' : '&';
      const script = document.createElement('script');
      const timer = setTimeout(() => { cleanup(); reject(new Error('délai dépassé')); }, timeoutMs);
      function cleanup() {
        clearTimeout(timer);
        try { delete window[cb]; } catch (e) { window[cb] = undefined; }
        if (script.parentNode) script.parentNode.removeChild(script);
      }
      window[cb] = (data) => { cleanup(); resolve(data); };
      script.onerror = () => { cleanup(); reject(new Error('échec réseau')); };
      script.src = sync.url + sep + qs + '&callback=' + cb;
      document.head.appendChild(script);
    });
  }

  // ---- Enfilement d'une opération (déclenché à chaque saisie) ------------
  function enqueueOp(year, month0, day, field, value) {
    if (!syncEnabled() || year !== syncedYear()) return;
    // Une op non confirmée déjà présente pour cette cellule est remplacée par
    // la dernière valeur voulue ; un éventuel conflit sur cette cellule est
    // levé par cette nouvelle saisie explicite.
    outbox = outbox.filter((o) => !(o.year === year && o.month === month0 + 1 && o.day === day && o.field === field));
    const ck = SC.cellKey(year, month0 + 1, day, field);
    outbox.push(SC.makeOp(year, month0 + 1, day, field, value || '', knownRevs[ck] | 0, {
      id: newId(), deviceId, createdAt: new Date().toISOString(),
    }));
    saveOutbox();
    justSavedUntil = Date.now() + 1600;
    renderSyncStatus();
    scheduleSync(300);
  }

  /** Planifie un cycle COMPLET (push de l'outbox, puis pull distant). */
  function scheduleSync(delay) {
    if (!syncEnabled()) return;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(() => { syncNow(); }, delay || 0);
  }

  function scheduleRetry() {
    retryDelay = retryDelay ? Math.min(retryDelay * 2, MAX_BACKOFF_MS) : 2000;
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => { syncNow(); }, retryDelay);
  }

  function writeParams(op) {
    return {
      action: 'writeField',
      id: op.id, deviceId: op.deviceId,
      year: op.year, month: op.month, day: op.day,
      field: op.field, value: op.value,
      baseRevision: op.baseRevision,
    };
  }

  /** Fonction centrale : vide l'outbox. Les appels concurrents attendent le même flush. */
  async function flushOutbox() {
    if (!syncEnabled()) { renderSyncStatus(); return false; }
    if (flushPromise) return flushPromise;

    flushPromise = (async () => {
      const ops = SC.sortOutbox(outbox).filter((o) => o.year === syncedYear() && !o.conflict);
      if (!ops.length) return true;

      isFlushing = true;
      renderSyncStatus();
      let networkError = false;
      try {
        for (const op of ops) {
          if (!outbox.some((o) => o.id === op.id && !o.conflict)) continue;
          let res;
          try {
            res = await jsonp(writeParams(op));
          } catch (e) {
            lastError = true;
            networkError = true;
            break;
          }
          if (res && res.ok) {
            const ck = SC.cellKey(op.year, op.month, op.day, op.field);
            if (typeof res.revision === 'number') { knownRevs[ck] = res.revision; saveRevs(); }
            removeOp(op.id);
          } else if (res && res.conflict) {
            markConflict(op, res);
          } else {
            lastError = true;
            networkError = true;
            break;
          }
        }
      } finally {
        isFlushing = false;
      }

      if (networkError) scheduleRetry();
      else retryDelay = 0;

      renderSyncStatus();
      if (isConflictModalOpen()) renderConflictList();
      return !networkError;
    })();

    try {
      return await flushPromise;
    } finally {
      flushPromise = null;
    }
  }

  function markConflict(op, res) {
    const ck = SC.cellKey(op.year, op.month, op.day, op.field);
    if (typeof res.serverRevision === 'number') { knownRevs[ck] = res.serverRevision; saveRevs(); }
    outbox = outbox.map((o) => (o.id === op.id ? Object.assign({}, o, {
      conflict: {
        serverValue: res.serverValue || '',
        serverRevision: res.serverRevision || 0,
        serverDevice: res.serverDevice || '',
        serverAt: res.serverAt || '',
      },
    }) : o));
    saveOutbox();
  }

  /**
   * Récupère les données distantes et les FUSIONNE avec l'état local sans
   * jamais écraser une opération locale en attente (voir SC.mergeRemote).
   */
  async function cloudPull() {
    if (!syncEnabled()) return false;
    renderSyncStatus('sync', 'Synchronisation…');
    let data;
    try {
      data = await jsonp({ action: 'read' });
    } catch (e) {
      // Le cache local reste utilisable, mais on ne doit surtout pas afficher
      // « Synchronisé » si la lecture distante n'a pas abouti.
      lastError = true;
      renderSyncStatus();
      return false;
    }
    if (!data || !data.ok) { lastError = true; renderSyncStatus(); return false; }
    applyRemote(data);
    renderSyncStatus();
    return true;
  }

  /**
   * Cycle unique de synchronisation :
   *   1) pousser et CONFIRMER l'outbox ;
   *   2) seulement ensuite lire/fusionner la feuille distante.
   * Tous les déclencheurs passent ici afin d'éviter les courses push/pull.
   */
  async function syncNow() {
    if (!syncEnabled()) { renderSyncStatus(); return false; }
    if (syncCyclePromise) {
      syncCycleQueued = true;
      return syncCyclePromise;
    }

    isSyncing = true;
    renderSyncStatus();
    syncCyclePromise = (async () => {
      const flushOk = await flushOutbox();
      if (!flushOk) {
        lastError = true;
        return false;
      }
      const pullOk = await cloudPull();
      lastError = !pullOk;
      if (!pullOk) scheduleRetry();
      else {
        clearTimeout(retryTimer);
        retryDelay = 0;
      }
      return pullOk;
    })();

    try {
      return await syncCyclePromise;
    } finally {
      syncCyclePromise = null;
      isSyncing = false;
      renderSyncStatus();
      if (syncCycleQueued) {
        syncCycleQueued = false;
        scheduleSync(0);
      }
    }
  }

  function applyRemote(data) {
    const year = syncedYear();
    // Historique des taux (nouveau format) ; repli sur l'ancien taux unique.
    if (Array.isArray(data.rates) && data.rates.length) {
      state.rates = normalizeRates(data.rates, null);
    } else if (typeof data.rate === 'number' && data.rate > 0) {
      state.rates = normalizeRates(null, data.rate);
    }
    // Révisions serveur connues (ne jamais rabaisser une révision plus récente).
    if (data.revs && typeof data.revs === 'object') {
      Object.keys(data.revs).forEach((k) => {
        const r = data.revs[k] | 0;
        if (!(k in knownRevs) || r > knownRevs[k]) knownRevs[k] = r;
      });
      saveRevs();
    }
    // Fusion NON destructive : distant + protection des cellules en attente.
    state.entries = SC.mergeRemote(state.entries, data.months || {}, outbox, year);
    save();
    renderRatesUi();
    renderContent();
  }

  /** Propage l'historique des taux ; le serveur recalcule lui-même les montants. */
  async function pushRates() {
    if (!syncEnabled()) return;
    try {
      const res = await jsonp({ action: 'setrates', rates: JSON.stringify(state.rates) });
      if (!res || !res.ok) throw new Error('échec setrates');
      await syncNow();
    } catch (e) {
      lastError = true;
      renderSyncStatus();
    }
  }

  /** Statut forcé (message transitoire) — l'état calculé reprend ensuite la main. */
  function setSyncStatus(kind, text) {
    const elStatus = document.getElementById('sync-status');
    if (!elStatus) return;
    const alarming = (k) => k === 'off' || k === 'conflict';
    // N'annoncer que les changements utiles : la relève périodique reste muette.
    // « Synchronisation… » est transitoire : elle ne change pas l'état annoncé.
    if (kind !== 'sync') {
      if (kind !== lastStatusKind && (alarming(kind) || alarming(lastStatusKind))) announce(text);
      lastStatusKind = kind;
    }
    elStatus.className = 'sync-status ' + kind;
    elStatus.textContent = kind === 'conflict' ? `${text} ›` : text;
    elStatus.disabled = kind !== 'conflict';
  }

  function renderSyncStatus(forceKind, forceText) {
    const elStatus = document.getElementById('sync-status');
    if (!elStatus) return;
    if (!syncEnabled()) { elStatus.classList.add('hidden'); return; }
    if (forceKind) { setSyncStatus(forceKind, forceText); return; }
    let st = SC.computeSyncStatus({
      outbox: outboxForYear(),
      isFlushing: isFlushing || isSyncing,
      online: (typeof navigator.onLine === 'boolean') ? navigator.onLine : true,
      justSaved: Date.now() < justSavedUntil,
      error: lastError,
    });
    const unsent = [new Date().getFullYear(), currentYear].find(yearUnsent);
    if (st.kind === 'ok' && unsent) st = { kind: 'off', text: `Feuille ${syncedYear()} · ${unsent} non envoyée` };
    setSyncStatus(st.kind, st.text);
  }

  function isEditingTime() {
    const modal = document.getElementById('time-modal');
    return !!(modal && modal.open);
  }

  function startPolling() {
    clearInterval(pollTimer);
    if (!syncEnabled()) return;
    pollTimer = setInterval(() => {
      // Ne jamais reconstruire le tableau pendant que le sélecteur horaire est ouvert.
      if (isEditingTime()) return;
      syncNow();
    }, POLL_MS);
  }

  /** Déclencheurs de synchronisation (retour réseau, premier plan, focus). */
  function setupSyncTriggers() {
    window.addEventListener('online', () => {
      retryDelay = 0;
      renderSyncStatus();
      if (syncEnabled() && !isEditingTime()) scheduleSync(0);
    });
    window.addEventListener('offline', () => renderSyncStatus());
    window.addEventListener('focus', () => {
      if (syncEnabled() && !isEditingTime()) scheduleSync(0);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible' || !syncEnabled() || isEditingTime()) return;
      scheduleSync(0);
    });
  }

  // ---- Résolution de conflit multi-appareils ----------------------------
  const isConflictModalOpen = () => !!document.getElementById('conflict-modal').open;
  function openConflictModal() {
    if (!outbox.some((o) => o.conflict)) return;
    renderConflictList();
    document.getElementById('conflict-modal').showModal();
  }
  function closeConflictModal() {
    if (isConflictModalOpen()) document.getElementById('conflict-modal').close();
  }

  function conflictChoice(who, val, onClick) {
    return button(`${who} : ${val || '(vide)'}`, 'btn conflict-choice', onClick);
  }

  function renderConflictList() {
    const list = document.getElementById('conflict-list');
    if (!list) return;
    list.replaceChildren();
    const conflicts = outbox.filter((o) => o.conflict);
    if (!conflicts.length) { closeConflictModal(); return; }
    conflicts.forEach((op) => {
      const li = el('li', 'conflict-item');
      const label = op.field === 'dep' ? 'Départ' : 'Arrivée';
      li.appendChild(el('p', 'conflict-where', `${longDate(op.year, op.month - 1, op.day)} ${op.year} · ${label}`));
      li.appendChild(conflictChoice('Ce téléphone', op.value, () => resolveConflict(op, 'mine')));
      li.appendChild(conflictChoice('Feuille', op.conflict.serverValue, () => resolveConflict(op, 'server')));
      list.appendChild(li);
    });
  }

  function resolveConflict(op, keep) {
    const ck = SC.cellKey(op.year, op.month, op.day, op.field);
    const serverRev = op.conflict ? (op.conflict.serverRevision | 0) : (knownRevs[ck] | 0);
    if (keep === 'server') {
      // Adopter la valeur distante localement, puis retirer l'opération.
      const k = dayKey(op.year, op.month - 1, op.day);
      const entry = Object.assign({}, state.entries[k]);
      const v = op.conflict ? op.conflict.serverValue : '';
      if (v) entry[op.field] = v; else delete entry[op.field];
      if (entry.arr || entry.dep) state.entries[k] = entry; else delete state.entries[k];
      knownRevs[ck] = serverRev;
      save(); saveRevs();
      removeOp(op.id);
    } else {
      // Garder ma valeur : NOUVELLE opération basée sur la révision serveur actuelle.
      knownRevs[ck] = serverRev;
      outbox = outbox.map((o) => (o.id === op.id
        ? SC.makeOp(o.year, o.month, o.day, o.field, o.value, serverRev,
            { id: newId(), deviceId, createdAt: new Date().toISOString() })
        : o));
      saveRevs(); saveOutbox();
    }
    renderContent();
    renderConflictList();
    renderSyncStatus();
    scheduleSync(0);
  }

  // ---- Clés & calculs ----------------------------------------------------
  const dayKey = (year, month, day) => `${year}-${pad2(month + 1)}-${pad2(day)}`;

  function getEntry(year, month, day) {
    return state.entries[dayKey(year, month, day)] || {};
  }

  function setEntry(year, month, day, field, value) {
    const key = dayKey(year, month, day);
    const entry = state.entries[key] || {};
    if (value) entry[field] = value;
    else delete entry[field];
    if (entry.arr || entry.dep) state.entries[key] = entry;
    else delete state.entries[key];
    save();                                  // 1) enregistré localement d'abord
    enqueueOp(year, month, day, field, value); // 2) puis mis dans l'outbox (envoi)
  }

  // Conversion / arrondi / calcul des heures : délégués au module pur partagé
  // (sync-core.js). Le serveur (Code.gs) en tient une copie équivalente.
  const timeToHours = (value) => SC.timeToHours(value);
  const roundedTimes = (arr, dep) => SC.roundedTimes(arr, dep);
  const computeHours = (arr, dep) => SC.computeHours(arr, dep);
  const hoursToTime = (h) => SC.hoursToTime(h);

  /** Texte d'info-bulle expliquant l'arrondi appliqué à une ligne. */
  function roundInfo(arr, dep) {
    const r = roundedTimes(arr, dep);
    if (!r) return '';
    return `Arrivée comptée ${hoursToTime(r.arr)} · Départ compté ${hoursToTime(r.dep)}`;
  }

  function daysInMonth(year, month) {
    return new Date(year, month + 1, 0).getDate();
  }

  /** Totaux (heures + montant) d'un mois donné. */
  function monthTotals(year, month) {
    let hours = 0;
    let amount = 0;
    const n = daysInMonth(year, month);
    for (let day = 1; day <= n; day++) {
      const dow = new Date(year, month, day).getDay();
      if (dow === 0 || dow === 6) continue; // week-ends : non travaillés
      const { arr, dep } = getEntry(year, month, day);
      const h = computeHours(arr, dep);
      hours += h;
      amount += h * rateForDay(year, month, day); // chaque jour au taux de sa date
    }
    return { hours, amount };
  }

  // =======================================================================
  //  Rendu
  // =======================================================================
  const contentEl = document.getElementById('content');

  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const longDate = (year, month, day) =>
    `${WEEKDAYS[new Date(year, month, day).getDay()]} ${day === 1 ? '1er' : day} ${MONTHS[month].toLowerCase()}`;
  const shortDay = (year, month, day) =>
    `${cap(WEEKDAYS[new Date(year, month, day).getDay()].slice(0, 3))} ${day}`;
  const partsOf = (key) => {
    const [year, month, day] = key.split('-').map(Number);
    return { year, month: month - 1, day };
  };
  const yearUnsent = (year) => syncEnabled() && year !== syncedYear();
  const nowText = () => { const n = new Date(); return `${pad2(n.getHours())}:${pad2(n.getMinutes())}`; };
  // Synchronisation désactivée : un conflit resté en file n'a plus de sens.
  const conflictCells = () => new Set(outbox.filter((o) => o.conflict && syncEnabled())
    .map((o) => `${dayKey(o.year, o.month - 1, o.day)}-${o.field}`));
  const incompleteLabel = (n) => (n === 1 ? '1 jour incomplet' : `${n} jours incomplets`);

  function announce(text) {
    const live = document.getElementById('live');
    if (live) live.textContent = text;
  }

  /** Au changement de jour, le mois affiché suit s'il était le mois courant. */
  function followDay() {
    const today = todayKey();
    if (followedDay && followedDay !== today) {
      const was = partsOf(followedDay);
      if (currentMonth === was.month && currentYear === was.year) {
        const now = new Date();
        currentYear = now.getFullYear();
        currentMonth = now.getMonth();
      }
    }
    followedDay = today;
  }

  function renderContent() {
    const focused = document.activeElement && document.activeElement.dataset
      ? document.activeElement.dataset.key : '';
    followDay();
    if (currentMonth === -1) contentEl.replaceChildren(buildRecap());
    else {
      const now = new Date();
      const isCurrent = currentYear === now.getFullYear() && currentMonth === now.getMonth();
      contentEl.replaceChildren(isCurrent ? buildToday() : buildBackToToday(), buildMonth(currentYear, currentMonth));
    }
    // Restaurer sans faire défiler : un rendu distant ne doit pas déplacer l'écran.
    if (focused && !focusKey(focused, true)) focusTitle();
    renderSyncStatus();
  }

  function focusKey(key, preventScroll) {
    const target = contentEl.querySelector(`[data-key="${key}"]`);
    if (!target || target.disabled) return null;
    target.focus({ preventScroll: !!preventScroll });
    return target;
  }

  /** Repli quand l'élément qui avait le focus n'existe plus. */
  const focusTitle = () => focusKey('title', true);

  function yearWarning(year) {
    const box = el('div', 'alert');
    box.appendChild(el('p', null,
      `${year} n’est pas envoyée à la feuille (réglée sur ${syncedYear()}). Les saisies restent sur ce ` +
      `téléphone, et connecter une feuille ${year} les remplacerait.`));
    box.appendChild(button('Réglages de synchronisation', 'btn', openShareModal));
    return box;
  }

  // ---- Carte du jour -----------------------------------------------------
  /** « comptée 09:00 » / « compté 18:00 » */
  const countedNote = (field, value) => (value
    ? V.previewTime({ arr: field === 'arr' ? value : '', dep: field === 'dep' ? value : '', field, rate: 0 })
      .text.replace(/^(Arrivée|Départ) /, '')
    : '');

  function todayTile(year, month, day, field, conflicted) {
    const value = getEntry(year, month, day)[field] || '';
    const key = `${dayKey(year, month, day)}-${field}`;
    const conflict = conflicted.has(key);
    const note = conflict ? 'À vérifier' : countedNote(field, value);
    const tile = timeButton(year, month, day, field, conflict ? 'tile conflict' : 'tile', conflicted, `tile-${key}`);
    if (!conflict && note) tile.setAttribute('aria-label', `${tile.getAttribute('aria-label')}, ${note}`);
    tile.replaceChildren(
      el('span', 'tile-label', field === 'arr' ? 'Arrivée' : 'Départ'),
      el('span', 'tile-time', value || '--:--'),
      el('span', 'tile-note', note));
    return tile;
  }

  function buildToday() {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();
    const day = now.getDate();
    const key = dayKey(year, month, day);
    const card = el('section', 'card today');
    card.setAttribute('aria-labelledby', 'today-title');
    const title = el('h2', 'card-title', `Aujourd’hui · ${longDate(year, month, day)}`);
    title.id = 'today-title';
    card.appendChild(title);

    if (!V.isWorkday(key)) card.appendChild(el('p', 'card-note', 'Week-end, pas de saisie.'));
    else {
      const entry = getEntry(year, month, day);
      const conflicted = conflictCells();
      const tiles = el('div', 'tiles');
      tiles.appendChild(todayTile(year, month, day, 'arr', conflicted));
      tiles.appendChild(todayTile(year, month, day, 'dep', conflicted));
      card.appendChild(tiles);
      const status = V.dayState(entry);
      if (conflicted.has(`${key}-arr`) || conflicted.has(`${key}-dep`)) {
        card.appendChild(button('Résoudre le conflit', 'btn primary big', openConflictModal, 'today-action'));
      } else if (status === 'done') {
        const hours = computeHours(entry.arr, entry.dep);
        card.appendChild(el('p', 'card-result', `${fmtHours(hours)} h · ${fmtEuro(hours * rateForDay(year, month, day))}`));
        card.appendChild(el('p', 'card-note', 'Journée complète'));
      } else {
        const field = status === 'arr' ? 'dep' : 'arr';
        if (status === 'dep') card.appendChild(el('p', 'card-note', 'Arrivée manquante'));
        card.appendChild(button(field === 'arr' ? 'Noter mon arrivée' : 'Noter mon départ', 'btn primary big',
          () => openTimePicker(year, month, day, field, 'today-action'), 'today-action'));
      }
    }

    const open = V.openShift(state.entries, key);
    if (open) {
      const p = partsOf(open);
      const yesterday = new Date(year, month, day - 1).getDate() === p.day;
      const box = el('div', 'reminder');
      box.appendChild(el('p', null,
        `${yesterday ? 'Hier' : cap(longDate(p.year, p.month, p.day))} : arrivée ${state.entries[open].arr}, départ manquant`));
      box.appendChild(button('Noter ce départ', 'btn',
        () => openTimePicker(p.year, p.month, p.day, 'dep', 'open-shift'), 'open-shift'));
      card.appendChild(box);
    }
    if (yearUnsent(year)) card.appendChild(yearWarning(year));
    return card;
  }

  function buildBackToToday() {
    const now = new Date();
    return button(
      `Revenir à aujourd’hui (${longDate(now.getFullYear(), now.getMonth(), now.getDate())})`,
      'btn wide', () => {
        currentYear = now.getFullYear();
        currentMonth = now.getMonth();
        renderContent();
        focusTitle();
      }, 'back-today');
  }

  // ---- Mois --------------------------------------------------------------
  function buildStepper(title, previous, next, prevLabel, nextLabel) {
    const nav = el('div', 'stepper');
    const make = (symbol, label, action, key) => {
      const b = button(symbol, 'btn step', action || (() => {}), key);
      b.setAttribute('aria-label', label);
      b.disabled = !action;
      return b;
    };
    nav.appendChild(make('‹', prevLabel, previous, 'nav-prev'));
    const heading = el('h2', 'stepper-title', title);
    heading.setAttribute('tabindex', '-1'); // reçoit le focus après un changement de vue
    heading.dataset.key = 'title';
    nav.appendChild(heading);
    nav.appendChild(make('›', nextLabel, next, 'nav-next'));
    return nav;
  }

  const firstYear = () => new Date().getFullYear() - 3;
  const lastYear = () => new Date().getFullYear() + 3;

  function shiftMonth(delta) {
    followDay(); // le jour a pu changer depuis le dernier rendu
    const d = new Date(currentYear, currentMonth + delta, 1);
    currentYear = d.getFullYear();
    currentMonth = d.getMonth();
    renderContent();
    announce(`${MONTHS[currentMonth]} ${currentYear}`);
  }

  function totalCard(totals) {
    const card = el('div', 'card total');
    const line = el('p', 'total-line');
    line.appendChild(el('span', 'total-label', 'Total à payer'));
    line.appendChild(el('strong', 'total-amount', fmtEuro(totals.amount)));
    card.appendChild(line);
    card.appendChild(el('p', 'total-hours', `${fmtHours(totals.hours)} h`));
    return card;
  }

  function buildMonth(year, month) {
    const panel = el('section', 'month');
    const first = year === firstYear() && month === 0;
    const last = year === lastYear() && month === 11;
    panel.appendChild(buildStepper(`${MONTHS[month]} ${year}`,
      first ? null : () => shiftMonth(-1), last ? null : () => shiftMonth(1),
      'Mois précédent', 'Mois suivant'));
    const today = todayKey();
    // La carte du jour porte déjà l'avertissement de l'année courante.
    const hasCard = today.startsWith(`${year}-${pad2(month + 1)}-`);
    if (yearUnsent(year) && !hasCard) panel.appendChild(yearWarning(year));

    const incomplete = V.incompleteDays(state.entries, year, month, today);
    const total = totalCard(monthTotals(year, month));
    if (dayKey(year, month, 1) > today) total.appendChild(el('p', 'card-note', 'Mois à venir'));
    else if (incomplete.length) {
      total.appendChild(button(`${incompleteLabel(incomplete.length)} ›`, 'btn warn', () => {
        const entry = state.entries[incomplete[0]];
        const target = focusKey(`${incomplete[0]}-${entry.arr ? 'dep' : 'arr'}`);
        if (target) target.scrollIntoView({ block: 'center' });
      }, 'incomplete'));
    } else total.appendChild(el('p', 'card-note', 'Aucun jour incomplet'));
    panel.appendChild(total);

    panel.appendChild(buildDayTable(year, month, incomplete));
    panel.appendChild(button(`Récapitulatif ${year}`, 'btn wide', openRecap, 'recap'));
    return panel;
  }

  function headerRow(labels) {
    const thead = el('thead');
    const tr = el('tr');
    labels.forEach((label) => {
      const th = el('th', null, label);
      th.scope = 'col';
      tr.appendChild(th);
    });
    thead.appendChild(tr);
    return thead;
  }

  function timeButton(year, month, day, field, className, conflicted, ownKey) {
    const value = getEntry(year, month, day)[field] || '';
    const cell = `${dayKey(year, month, day)}-${field}`;
    const key = ownKey || cell;
    const b = button(value || '--:--', className, () => openTimePicker(year, month, day, field, key), key);
    let what = value ? `${value}, modifier` : 'non saisi';
    if (conflicted.has(cell)) what = `${value || 'effacé'}, à vérifier`;
    b.setAttribute('aria-label',
      `${field === 'arr' ? 'Arrivée' : 'Départ'}, ${longDate(year, month, day)}, ${what}`);
    return b;
  }

  function buildDayTable(year, month, incomplete) {
    const table = el('table', 'days');
    table.appendChild(el('caption', 'sr-only', `Saisies de ${MONTHS[month].toLowerCase()} ${year}`));
    table.appendChild(headerRow(['Jour', 'Arrivée', 'Départ', 'Durée']));
    const tbody = el('tbody');
    // Rôles explicites : à fort grossissement, le CSS met les rangées en grille.
    table.setAttribute('role', 'table');
    const today = todayKey();
    const conflicted = conflictCells();
    const n = daysInMonth(year, month);

    for (let day = 1; day <= n; day++) {
      const key = dayKey(year, month, day);
      const tr = el('tr');
      if (!V.isWorkday(key)) {
        const until = day < n && !V.isWorkday(dayKey(year, month, day + 1)) ? day + 1 : day;
        tr.className = 'weekend';
        const cell = el('th', null, `Week-end ${until > day ? `${day}–${until}` : day}`);
        cell.setAttribute('colspan', '4');
        tr.appendChild(cell);
        tbody.appendChild(tr);
        day = until;
        continue;
      }
      const entry = getEntry(year, month, day);
      if (key === today) tr.classList.add('is-today');
      if (incomplete.includes(key)) tr.classList.add('is-incomplete');

      tr.setAttribute('role', 'row');
      const head = el('th');
      head.scope = 'row';
      head.setAttribute('role', 'rowheader');
      const visible = el('span', null, key === today ? `Auj. ${day}` : shortDay(year, month, day));
      visible.setAttribute('aria-hidden', 'true');
      head.appendChild(visible);
      head.appendChild(el('span', 'sr-only', longDate(year, month, day)));
      tr.appendChild(head);

      ['arr', 'dep'].forEach((field) => {
        const cell = el('td');
        cell.setAttribute('role', 'cell');
        const b = timeButton(year, month, day, field, 'time', conflicted);
        if (conflicted.has(`${key}-${field}`)) {
          b.classList.add('conflict');
          b.appendChild(el('span', 'time-flag', 'À vérifier'));
        }
        cell.appendChild(b);
        tr.appendChild(cell);
      });

      const duration = el('td', 'duration');
      duration.setAttribute('role', 'cell');
      if (entry.arr && entry.dep) {
        const hours = computeHours(entry.arr, entry.dep);
        duration.title = roundInfo(entry.arr, entry.dep);
        duration.appendChild(el('span', 'hours', `${fmtHours(hours)} h`));
        duration.appendChild(el('span', 'amount', fmtEuro(hours * rateForDay(year, month, day))));
      } else if (incomplete.includes(key)) duration.textContent = 'Incomplet';
      else if (key === today && entry.arr) duration.textContent = 'en cours';
      else duration.textContent = '—';
      tr.appendChild(duration);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  }

  // ---- Récapitulatif annuel ----------------------------------------------
  function openRecap() {
    lastMonth = currentMonth;
    currentMonth = -1;
    history.pushState({ view: 'recap' }, '');
    renderContent();
    focusKey('recap-back');
    announce(`Récapitulatif ${currentYear}`);
    if (window.scrollTo) window.scrollTo(0, 0);
  }

  function leaveRecap() {
    if (currentMonth !== -1) return;
    currentMonth = lastMonth;
    renderContent();
    focusTitle();
    announce(`${MONTHS[currentMonth]} ${currentYear}`);
  }

  function closeRecap() {
    if (history.state && history.state.view === 'recap') history.back(); // popstate
    else leaveRecap();
  }

  function shiftYear(delta) {
    currentYear += delta;
    renderContent();
    announce(`Récapitulatif ${currentYear}`);
  }

  function buildRecap() {
    const panel = el('section', 'month');
    panel.appendChild(button('← Mois', 'btn back', closeRecap, 'recap-back'));
    panel.appendChild(buildStepper(String(currentYear),
      currentYear > firstYear() ? () => shiftYear(-1) : null,
      currentYear < lastYear() ? () => shiftYear(1) : null,
      'Année précédente', 'Année suivante'));
    if (yearUnsent(currentYear)) panel.appendChild(yearWarning(currentYear));

    const now = new Date();
    const today = todayKey();
    const months = MONTHS.map((name, idx) => monthTotals(currentYear, idx));
    panel.appendChild(totalCard(months.reduce(
      (sum, t) => ({ hours: sum.hours + t.hours, amount: sum.amount + t.amount }), { hours: 0, amount: 0 })));
    if (!Object.keys(state.entries).some((k) => k.startsWith(`${currentYear}-`))) {
      panel.appendChild(el('p', 'empty-note', `Aucune saisie en ${currentYear}`));
    }

    const table = el('table', 'recap');
    table.appendChild(el('caption', 'sr-only', `Totaux par mois de ${currentYear}`));
    table.appendChild(headerRow(['Mois', 'Heures', 'Montant']));
    const tbody = el('tbody');
    MONTHS.forEach((name, idx) => {
      const tr = el('tr');
      const head = el('th');
      head.scope = 'row';
      const notes = [];
      if (currentYear === now.getFullYear() && idx === now.getMonth()) notes.push('en cours');
      const missing = V.incompleteDays(state.entries, currentYear, idx, today).length;
      if (missing) notes.push(missing === 1 ? '1 incomplet' : `${missing} incomplets`);
      const open = button(name, 'month-link', () => { lastMonth = idx; closeRecap(); }, `month-${idx}`);
      if (notes.length) open.appendChild(el('span', 'month-note', notes.join(' · ')));
      head.appendChild(open);
      tr.appendChild(head);
      tr.appendChild(el('td', null, `${fmtHours(months[idx].hours)} h`));
      tr.appendChild(el('td', 'amount', fmtEuro(months[idx].amount)));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    panel.appendChild(table);
    return panel;
  }

  // ---- Export CSV --------------------------------------------------------
  function exportCsv() {
    const rows = [];
    const isRecap = currentMonth === -1;

    if (isRecap) {
      rows.push(['Mois', 'Total heures', 'Montant (€)']);
      let yHours = 0;
      let yAmount = 0;
      MONTHS.forEach((name, idx) => {
        const t = monthTotals(currentYear, idx);
        yHours += t.hours;
        yAmount += t.amount;
        rows.push([name, fmtHours(t.hours), fmtHours(t.amount)]);
      });
      rows.push(['TOTAL ANNÉE', fmtHours(yHours), fmtHours(yAmount)]);
    } else {
      const month = currentMonth;
      rows.push(['Date', 'Jour', 'Arrivée', 'Départ', 'Heures', 'Taux (€/h)', 'Montant (€)']);
      const n = daysInMonth(currentYear, month);
      for (let day = 1; day <= n; day++) {
        const date = new Date(currentYear, month, day);
        const entry = getEntry(currentYear, month, day);
        const hours = computeHours(entry.arr, entry.dep);
        const rate = rateForDay(currentYear, month, day);
        rows.push([
          `${pad2(day)}/${pad2(month + 1)}/${currentYear}`,
          WEEKDAYS[date.getDay()],
          entry.arr || '',
          entry.dep || '',
          fmtHours(hours),
          fmtHours(rate),
          fmtHours(hours * rate),
        ]);
      }
      const t = monthTotals(currentYear, month);
      rows.push(['TOTAL', '', '', '', fmtHours(t.hours), '', fmtHours(t.amount)]);
    }

    downloadCsv(rows, isRecap
      ? `planning-eloi-recap-${currentYear}.csv`
      : `planning-eloi-${MONTHS[currentMonth]}-${currentYear}.csv`);
  }

  /** Journées d'une année qu'aucune opération n'enverra, en CSV. */
  function exportUnsent(year) {
    const queued = {};
    outbox.forEach((o) => { queued[SC.cellKey(o.year, o.month, o.day, o.field)] = o.value; });
    const rows = [['Date', 'Arrivée', 'Départ', 'Heures']].concat(V.unsentKeys(state.entries, queued, year)
      .map((k) => {
        const e = state.entries[k];
        return [fmtDateFr(k), e.arr || '', e.dep || '', fmtHours(computeHours(e.arr, e.dep))];
      }));
    downloadCsv(rows, `planning-eloi-non-envoyees-${year}.csv`);
  }

  function downloadCsv(rows, name) {
    // CSV séparé par ; (convention FR) avec échappement des guillemets
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(';'))
      .join('\r\n');
    // Marque d'ordre des octets : les tableurs reconnaissent ainsi l'UTF-8.
    const blob = new Blob([String.fromCharCode(0xFEFF) + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ---- Petits utilitaires DOM -------------------------------------------
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(text, className, onClick, key) {
    const b = el('button', className, text);
    b.type = 'button';
    if (key) b.dataset.key = key;
    b.addEventListener('click', onClick);
    return b;
  }
  const byId = (id) => document.getElementById(id);
  const on = (id, type, fn) => byId(id).addEventListener(type, fn);
  const DIALOGS = ['settings-modal', 'share-modal', 'confirm-modal', 'rates-modal', 'time-modal', 'conflict-modal'];
  const anyDialogOpen = () => DIALOGS.some((id) => byId(id).open);
  const closeDialog = (id) => { if (byId(id).open) byId(id).close(); };

  // ---- Réglages ----------------------------------------------------------
  function openSettings() {
    byId('export-btn').textContent = currentMonth === -1
      ? `Exporter le récapitulatif ${currentYear} (CSV)`
      : `Exporter ${MONTHS[currentMonth].toLowerCase()} ${currentYear} (CSV)`;
    byId('reset-btn').textContent = `Effacer les saisies de ${currentYear}`;
    renderRatesUi();
    byId('settings-modal').showModal();
  }
  const closeSettings = () => closeDialog('settings-modal');

  // ---- Confirmation -------------------------------------------------------
  let confirmAccepted = false;
  let confirmDone = null;
  let confirmExtra = null;

  /** Résout true si l'action est confirmée, false pour toute autre fermeture. */
  function askConfirm({ title, message, okLabel, extraLabel, onExtra }) {
    byId('confirm-title').textContent = title;
    byId('confirm-message').textContent = message;
    byId('confirm-ok').textContent = okLabel;
    byId('confirm-extra').textContent = extraLabel || '';
    byId('confirm-extra').hidden = !extraLabel;
    confirmExtra = onExtra || null;
    confirmAccepted = false;
    return new Promise((resolve) => {
      confirmDone = resolve;
      byId('confirm-modal').showModal();
      byId('confirm-cancel').focus(); // choix le moins destructeur par défaut
    });
  }

  function setupConfirmModal() {
    on('confirm-cancel', 'click', () => closeDialog('confirm-modal'));
    on('confirm-ok', 'click', () => { confirmAccepted = true; closeDialog('confirm-modal'); });
    on('confirm-extra', 'click', () => { if (confirmExtra) confirmExtra(); });
    on('confirm-modal', 'close', () => {
      const done = confirmDone;
      confirmDone = null;
      if (done) done(confirmAccepted);
    });
  }

  function openResetConfirm() {
    const local = yearUnsent(currentYear) ? ' sur ce téléphone seulement' : '';
    askConfirm({
      title: `Effacer les saisies de ${currentYear}`,
      message: `Toutes les saisies de l’année ${currentYear} seront définitivement effacées${local}. ` +
        'Cette action est irréversible.',
      okLabel: 'Effacer définitivement',
    }).then((yes) => { if (yes) performReset(); });
  }

  function performReset() {
    const prefix = `${currentYear}-`;
    const clears = [];
    Object.keys(state.entries).forEach((k) => {
      if (!k.startsWith(prefix)) return;
      const entry = state.entries[k] || {};
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k);
      if (m && currentYear === syncedYear()) {
        const month0 = Number(m[2]) - 1;
        const day = Number(m[3]);
        if (entry.arr) clears.push({ month0, day, field: 'arr' });
        if (entry.dep) clears.push({ month0, day, field: 'dep' });
      }
      delete state.entries[k];
    });
    save();
    // Une réinitialisation d'une année partagée doit aussi effacer le distant :
    // chaque cellule supprimée devient une opération explicite dans l'outbox.
    clears.forEach((c) => enqueueOp(currentYear, c.month0, c.day, c.field, ''));
    renderContent();
  }

  // ---- Gestion des taux horaires (historique daté) ----------------------
  /** "YYYY-MM-DD" -> veille (jour précédent), en "YYYY-MM-DD". */
  function dayBefore(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d - 1);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  function todayKey() {
    const now = new Date();
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
  }

  /** Libellé de la période d'application d'un taux (liste triée croissante). */
  function ratePeriodLabel(sorted, i) {
    const item = sorted[i];
    const isFirst = i === 0;
    const isLast = i === sorted.length - 1;
    if (isLast) {
      // Dernier taux : ouvert indéfiniment.
      if (item.from > todayKey()) return `À partir du ${fmtDateFr(item.from)}`; // pas encore en vigueur
      if (isFirst && item.from === EPOCH) return 'Depuis le début · en cours';
      return `Depuis le ${fmtDateFr(item.from)} · en cours`;
    }
    const end = fmtDateFr(dayBefore(sorted[i + 1].from));
    if (isFirst && item.from === EPOCH) return `Jusqu'au ${end}`;
    return `Du ${fmtDateFr(item.from)} au ${end}`;
  }

  /** Met à jour l'affichage du taux en cours (Réglages) + la liste si ouverte. */
  function renderRatesUi() {
    const disp = byId('current-rate-display');
    if (disp) disp.textContent = `${fmtEuro(currentRate())}/h`;
    if (byId('rates-modal').open) renderRatesList();
  }

  function renderRatesList() {
    const list = byId('rates-list');
    list.replaceChildren();
    const sorted = sortRates(state.rates);
    const today = todayKey();
    // Indice du taux en vigueur aujourd'hui (le plus récent <= aujourd'hui).
    let activeIdx = 0;
    sorted.forEach((it, i) => { if (it.from <= today) activeIdx = i; });

    // Affichage du plus récent au plus ancien.
    for (let i = sorted.length - 1; i >= 0; i--) {
      const it = sorted[i];
      const li = el('li', i === activeIdx ? 'rate-item active' : 'rate-item');
      const info = el('div', 'rate-info');
      info.appendChild(el('span', 'rate-value', `${fmtEuro(it.value)}/h`));
      info.appendChild(el('span', 'rate-period', ratePeriodLabel(sorted, i)));
      if (i === activeIdx) info.appendChild(el('span', 'rate-badge', 'actuel'));
      li.appendChild(info);

      // Suppression (interdite s'il ne reste qu'un seul taux).
      const del = button('✕', 'btn rate-del', () => deleteRate(it.from));
      del.setAttribute('aria-label', `Supprimer le taux ${fmtEuro(it.value)} du ${fmtDateFr(it.from)}`);
      del.disabled = sorted.length <= 1;
      li.appendChild(del);
      list.appendChild(li);
    }
  }

  function setRatesFeedback(text, kind) {
    const fb = document.getElementById('rates-feedback');
    if (!fb) return;
    fb.textContent = text || '';
    fb.className = 'modal-feedback' + (kind ? ' ' + kind : '');
  }

  function addRate() {
    const valInput = document.getElementById('rate-value');
    const fromInput = document.getElementById('rate-from');
    const value = parseFloat(valInput.value);
    const from = fromInput.value; // "YYYY-MM-DD" (ou "" si non saisi)

    if (!Number.isFinite(value) || value < 0) {
      setRatesFeedback('Saisis un taux valide (€/h).', 'err');
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) {
      setRatesFeedback("Choisis une date d'entrée en vigueur.", 'err');
      return;
    }
    // Une seule entrée par date : on remplace la valeur si la date existe déjà.
    const existing = state.rates.find((r) => r.from === from);
    if (existing) existing.value = value;
    else state.rates.push({ from, value });
    state.rates = sortRates(state.rates);

    save();
    if (syncEnabled()) pushRates();
    renderContent();      // recalcule tous les montants affichés
    renderRatesUi();
    valInput.value = '';
    setRatesFeedback(`Taux ${fmtEuro(value)}/h enregistré (depuis le ${fmtDateFr(from)}).`, 'ok');
  }

  function deleteRate(from) {
    if (state.rates.length <= 1) return;
    const sorted = sortRates(state.rates);
    const i = sorted.findIndex((r) => r.from === from);
    const rate = sorted[i];
    const other = sorted[i - 1] || sorted[i + 1];
    askConfirm({
      title: `Supprimer le taux de ${fmtEuro(rate.value)}/h ?`,
      message: `Depuis le ${fmtDateFr(rate.from)}. Les journées de cette période seront recalculées à ` +
        `${fmtEuro(other.value)}/h, y compris les mois passés.`,
      okLabel: 'Supprimer le taux',
    }).then((yes) => {
      if (!yes) return;
      state.rates = sortRates(state.rates.filter((r) => r.from !== from));
      save();
      if (syncEnabled()) pushRates();
      renderContent();
      renderRatesUi();
      byId('rates-close').focus();
      setRatesFeedback('Taux supprimé.', 'info');
    });
  }

  function hintExistingRate() {
    const existing = state.rates.find((r) => r.from === byId('rate-from').value);
    setRatesFeedback(existing ? `Ce taux remplacera ${fmtEuro(existing.value)}/h à cette date.` : '', 'info');
  }

  function openRatesModal() {
    setRatesFeedback('');
    // Date par défaut = aujourd'hui, pour éviter une saisie vide.
    const fromInput = byId('rate-from');
    if (!fromInput.value) fromInput.value = todayKey();
    byId('rates-modal').showModal();
    renderRatesList();
  }

  function setupRatesModal() {
    on('rate-add', 'click', addRate);
    on('rates-close', 'click', () => closeDialog('rates-modal'));
    on('rate-from', 'input', hintExistingRate);
    on('rate-value', 'input', hintExistingRate);
  }

  // ---- Sélecteur d'horaire -------------------------------------------------
  // Journée en cours d'édition (renseignée à l'ouverture du sélecteur).
  let activeTimeCell = null;

  const pickedTime = () => {
    const h = byId('time-hours').value;
    const m = byId('time-minutes').value;
    return h && m ? `${h}:${m}` : '';
  };

  function setPicked(value) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(value || '');
    byId('time-hours').value = m ? pad2(Number(m[1])) : '';
    byId('time-minutes').value = m ? m[2] : '';
  }

  function updatePreview() {
    if (!activeTimeCell) return;
    const { year, month, day, field } = activeTimeCell;
    const entry = getEntry(year, month, day);
    const value = pickedTime();
    const preview = V.previewTime({
      arr: field === 'arr' ? value : entry.arr || '',
      dep: field === 'dep' ? value : entry.dep || '',
      field,
      rate: rateForDay(year, month, day),
    });
    byId('time-preview-text').textContent = preview.text;
    byId('time-preview-alert').textContent = preview.alert;
    byId('time-confirm').disabled = !value;
  }

  function openTimePicker(year, month, day, field, openerKey) {
    const key = dayKey(year, month, day);
    // Un champ en conflit montre les deux valeurs avant toute écriture.
    if (conflictCells().has(`${key}-${field}`)) { openConflictModal(); return; }
    const entry = getEntry(year, month, day);
    const now = nowText();
    const isToday = key === todayKey();
    const nightEnd = field === 'dep' && key === V.openShift(state.entries, todayKey()) && now < (entry.arr || '');
    activeTimeCell = { year, month, day, field, openerKey };
    byId('time-title').textContent = field === 'dep' ? 'Heure de départ' : 'Heure d’arrivée';
    byId('time-subtitle').textContent = `${cap(longDate(year, month, day))} ${year}`;
    setPicked(V.proposeTime({ value: entry[field] || '', field, isToday, nightEnd, now }));
    byId('time-now').hidden = !isToday;
    byId('time-clear').hidden = !entry[field];
    byId('time-warning').textContent = yearUnsent(year) ? `${year} n’est pas envoyée à la feuille.` : '';
    updatePreview();
    byId('time-modal').showModal();
    byId('time-hours').focus();
  }

  /** Applique (ou efface) la valeur sur la journée en cours d'édition. */
  function commitTime(value) {
    if (!activeTimeCell) return;
    const { year, month, day, field, openerKey } = activeTimeCell;
    activeTimeCell = null;
    setEntry(year, month, day, field, value);
    closeDialog('time-modal');
    renderContent();
    const cell = `${dayKey(year, month, day)}-${field}`;
    if (!focusKey(openerKey) && !focusKey(`tile-${cell}`) && !focusKey(cell)) focusTitle();
    const entry = getEntry(year, month, day);
    const label = field === 'arr' ? 'Arrivée' : 'Départ';
    const e = field === 'arr' ? 'e' : '';
    const done = entry.arr && entry.dep ? ` ${fmtHours(computeHours(entry.arr, entry.dep))} heures.` : '';
    announce(value ? `${label} enregistré${e}, ${value}.${done}` : `${label} effacé${e}.`);
  }

  function setupTimeModal() {
    const hoursSel = byId('time-hours');
    const minutesSel = byId('time-minutes');
    const fill = (select, count) => {
      const none = el('option', null, '--');
      none.value = '';
      select.appendChild(none);
      for (let i = 0; i < count; i++) {
        const opt = el('option', null, pad2(i));
        opt.value = pad2(i);
        select.appendChild(opt);
      }
    };
    fill(hoursSel, 24);
    fill(minutesSel, 60);
    hoursSel.addEventListener('change', () => {
      if (hoursSel.value && !minutesSel.value) minutesSel.value = '00';
      updatePreview();
    });
    minutesSel.addEventListener('change', updatePreview);
    [hoursSel, minutesSel].forEach((select) => select.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      byId('time-form').requestSubmit();
    }));
    // Annulation après un rendu distant : le déclencheur d'origine a été recréé.
    on('time-modal', 'close', () => {
      const cancelled = activeTimeCell;
      activeTimeCell = null;
      // Pendant « close », le focus est encore dans la fenêtre qui se ferme.
      const focus = document.activeElement;
      if (cancelled && (focus === document.body || byId('time-modal').contains(focus))) {
        setTimeout(() => {
          if (document.activeElement === document.body) focusKey(cancelled.openerKey);
        }, 0);
      }
    });
    on('time-now', 'click', () => { setPicked(nowText()); updatePreview(); });
    on('time-form', 'submit', (e) => {
      e.preventDefault();
      if (pickedTime()) commitTime(pickedTime());
    });
    on('time-clear', 'click', () => commitTime(''));
    on('time-cancel', 'click', () => closeDialog('time-modal'));
  }

  // ---- Fenêtre de partage (configuration de la synchro) -----------------
  function openShareModal() {
    closeSettings();
    const urlInput = byId('share-url');
    const yearSel = byId('share-year');
    const feedback = byId('share-feedback');

    // Liste d'années autour de l'année courante
    yearSel.replaceChildren();
    for (let y = firstYear(); y <= lastYear(); y++) {
      const opt = el('option', null, String(y));
      opt.value = String(y);
      yearSel.appendChild(opt);
    }
    urlInput.value = sync.url || '';
    yearSel.value = String(sync.year || new Date().getFullYear());
    feedback.textContent = '';
    feedback.className = 'modal-feedback';
    byId('share-disable').classList.toggle('hidden', !syncEnabled());

    byId('share-modal').showModal();
    urlInput.focus();
  }

  const closeShareModal = () => closeDialog('share-modal');

  function setupShareModal() {
    const urlInput = document.getElementById('share-url');
    const yearSel = document.getElementById('share-year');
    const feedback = document.getElementById('share-feedback');

    document.getElementById('share-cancel').addEventListener('click', closeShareModal);

    document.getElementById('share-disable').addEventListener('click', () => {
      sync = { url: '', year: null };
      saveSync();
      clearInterval(pollTimer);
      setSyncStatus('off', '');
      document.getElementById('sync-status').classList.add('hidden');
      closeShareModal();
      renderContent();
    });

    document.getElementById('share-save').addEventListener('click', async () => {
      const url = urlInput.value.trim();
      const year = Number(yearSel.value);
      if (!/^https:\/\/script\.google\.com\/.*\/exec$/.test(url)) {
        feedback.className = 'modal-feedback err';
        feedback.textContent = "L'URL doit ressembler à https://script.google.com/macros/s/…/exec";
        return;
      }
      feedback.className = 'modal-feedback info';
      feedback.textContent = 'Test de la connexion et du protocole…';
      // Applique temporairement pour tester, sans enregistrer tant que le
      // backend n'a pas prouvé qu'il supporte bien writeField (protocole v2).
      const previous = sync;
      const targetChanged = previous.url !== url || Number(previous.year) !== year;
      const unresolved = previous.url
        ? outbox.filter((o) => o.year === (previous.year || currentYear))
        : [];
      if (targetChanged && unresolved.length) {
        feedback.className = 'modal-feedback err';
        feedback.textContent = `${unresolved.length} modification(s) sont encore en attente ou en conflit. Synchronise-les avant de changer de feuille.`;
        return;
      }

      // Une feuille remplace le contenu local de son année : prévenir si des
      // journées de ce téléphone n'y ont jamais été envoyées.
      const unsent = targetChanged ? V.unsentDays(state.entries, outbox, year) : 0;
      if (unsent) {
        const yes = await askConfirm({
          title: `Remplacer les saisies de ${year} ?`,
          message: unsent === 1
            ? `1 journée de ${year} sur ce téléphone sera remplacée par le contenu de la feuille. Exporte-la d’abord pour la ressaisir.`
            : `${unsent} journées de ${year} sur ce téléphone seront remplacées par le contenu de la feuille. Exporte-les d’abord pour les ressaisir.`,
          okLabel: 'Remplacer',
          extraLabel: 'Exporter ces journées (CSV)',
          onExtra: () => exportUnsent(year),
        });
        if (!yes) {
          feedback.className = 'modal-feedback info';
          feedback.textContent = 'Connexion annulée. Rien n’a changé.';
          return;
        }
      }

      sync = { url, year };
      try {
        const ping = await jsonp({ action: 'ping' }, 15000);
        if (!ping || !ping.ok) throw new Error('connexion');
        // Requête volontairement invalide et sans écriture : un backend v2
        // répond « champ invalide », tandis qu'un ancien script ne connaît pas writeField.
        const probe = await jsonp({ action: 'writeField', field: '__protocol_probe__' }, 15000);
        if (!probe || probe.error !== 'champ invalide') throw new Error('protocole-v2');
      } catch (e) {
        sync = previous;
        feedback.className = 'modal-feedback err';
        feedback.textContent = e && e.message === 'protocole-v2'
          ? 'Le Google Apps Script déployé est trop ancien. Mets Code.gs à jour puis crée une nouvelle version du déploiement.'
          : 'Connexion impossible. Vérifie l\'URL et le déploiement (accès « Tout le monde »).';
        return;
      }

      if (targetChanged) {
        knownRevs = {};
        saveRevs();
      }
      saveSync();
      currentYear = year;
      feedback.className = 'modal-feedback ok';
      feedback.textContent = 'Connecté ! Synchronisation en cours…';
      setSyncStatus('sync', 'Synchronisation…');
      await syncNow();
      renderContent();
      startPolling();
      setTimeout(closeShareModal, 600);
    });
  }

  // ---- Changement de jour --------------------------------------------------
  /** L'application reste ouverte d'un jour à l'autre : suivre la date réelle. */
  function refreshDay() {
    if (todayKey() !== followedDay && !anyDialogOpen()) renderContent();
  }

  // ---- Démarrage ---------------------------------------------------------
  // Une URL enregistrée sans année suivrait l'année consultée : la fixer.
  if (syncEnabled() && !sync.year) sync.year = currentYear;
  runMigration(); // migre l'ancienne file `eloitimer.pending` -> outbox

  on('settings-btn', 'click', openSettings);
  on('settings-close', 'click', closeSettings);
  on('rates-btn', 'click', openRatesModal);
  on('share-btn', 'click', openShareModal);
  on('export-btn', 'click', () => { closeSettings(); exportCsv(); });
  on('reset-btn', 'click', () => { closeSettings(); openResetConfirm(); });
  on('sync-status', 'click', openConflictModal);
  on('conflict-close', 'click', closeConflictModal);
  on('conflict-modal', 'close', () => setTimeout(() => {
    // Le bouton qui avait ouvert la fenêtre a disparu avec le conflit.
    if (document.activeElement === document.body && !focusKey('today-action')) focusTitle();
  }, 0));
  // Un clic sur le fond d'une fenêtre la ferme (Échap est géré par <dialog>).
  DIALOGS.forEach((id) => on(id, 'click', (e) => { if (e.target === byId(id)) closeDialog(id); }));
  setupShareModal();
  setupConfirmModal();
  setupRatesModal();
  setupTimeModal();

  renderRatesUi();
  renderContent();
  setupSyncTriggers();
  window.addEventListener('popstate', leaveRecap);
  window.addEventListener('focus', refreshDay);
  document.addEventListener('visibilitychange', refreshDay);
  setInterval(refreshDay, 30000);

  if (syncEnabled()) {
    // L'UI s'affiche immédiatement depuis le local, puis UN SEUL cycle sérialisé
    // pousse l'outbox avant de lire/fusionner le distant. Plus de course push/pull.
    syncNow().then(startPolling);
  }
})();
