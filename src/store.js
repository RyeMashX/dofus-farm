// État de l'élevage et actions (pures : chaque action renvoie un nouvel état).
import { TYPES, childOf, FERT_MAX, OPTI_PRICES_DEFAULT, ANIMA_PRICES_DEFAULT, MARKUP_DEFAULT, NET_PRICES_DEFAULT, FUELS, bandOf, enclosFromLevel } from './data.js';
import { compose, xpRefill, xpDrain, levelFromXp, xpForLevel, bandAfterLot, lotSteps, gaugeNow, FERT_GAUGES, activeSet, xpActive, MAX_ACTIVE, settle, invalidate, checkpoint, stepNeeds, stepGoal } from './engine.js';
import { BANDS } from './data.js';

export const STORAGE_KEY = 'elevage-dofus-v1';

export function newState() {
  return {
    version: 1,
    nextId: 1,
    settings: {
      species: 'muldo', breederLevel: 100, enclosCount: 3, horizon: 3, xpFuel: 'philtre', optiMarkup: { ...MARKUP_DEFAULT }, net: {}, recycle: true,
      fuelPrices: {}, fuelTier: { E: 'extrait', M: 'extrait', A: 'extrait', 'S+': 'extrait', 'S-': 'extrait' }, xpExtraH: 0, kpi: {}, netMounts: {}, genLevel: {}, priceOverride: {},
      prices: { nets: JSON.parse(JSON.stringify(NET_PRICES_DEFAULT)), extrait: 0, philtre: 0, potion: 0, elixir: 0 },
      optiPrices: { muldo: { ...OPTI_PRICES_DEFAULT }, dragodinde: {}, volkorne: {} },
      animaPrices: { muldo: { ...ANIMA_PRICES_DEFAULT }, dragodinde: {}, volkorne: {} },
    },
    mounts: [],
    enclos: [1, 2, 3, 4, 5, 6].map(n => ({ n, lot: null, xpGauge: 0 })),
    created: {},
    stats: { births: 0, captures: 0, clones: 0, extractions: 0, matings: 0, matingsOk: 0 },
    matings: [],          // historique des accouplements { t, a, b, babies } : sert à mesurer l'avancement
    log: [],
  };
}

const clone = o => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));
const newMount = (s, m) => ({ id: s.nextId++, state: 'fertile', loc: 0, level: 1, xp: 0, band: null, ...m });
const log = (s, now, text) => { s.log.unshift({ ts: now, text }); s.log.length = Math.min(s.log.length, 200); };

// Bande d'une monture après ce que les jauges de sérénité de l'enclos ont réellement déplacé
function movedBand(enc, band) {
  if (band == null) return band;
  const s0 = enc.lot.serStart || [BANDS[enc.lot.band].lo, BANDS[enc.lot.band].hi], d = enc.sim.lo.s - s0[0], b = BANDS[band];
  // sérénité de départ de la monture : sa bande, resserrée par ce qu'on sait du groupe (valeur saisie)
  let lo = Math.max(b.lo, s0[0]), hi = Math.min(b.hi, s0[1]);
  if (lo > hi) { lo = b.lo; hi = b.hi; }
  return bandOf(Math.max(-5000, Math.min(5000, Math.round((lo + hi) / 2 + d))));
}
// Fige l'enclos à l'instant `at` (fin ou annulation d'un lot) : les jauges gardent ce qu'il en reste
function freezeGauges(enc, at) { settle(enc, at); enc.sim.doneAt = null; delete enc.active; invalidate(enc); }
// Verse ce qu'il faut pour l'étape `step` (les jauges déjà remplies au-delà ne sont pas vidées)
// `real` : points réellement versés par jauge, saisis dans la tâche (sinon la proposition de l'outil)
function pourStep(enc, step, at, real) {
  const needs = stepNeeds(enc, enc.lot.band, step, at);
  // on verse des carburants entiers (multiples de 2 000) : la jauge reçoit ce qui est réellement versé
  for (const n of needs) if (n.g !== 'XP') {
    const poured = real?.[n.g] ?? compose(n.pour).reduce((t, c) => t + c.pts, 0);
    enc.sim.g[n.g] = (enc.sim.g[n.g] || 0) + poured;
  }
  enc.sim.doneAt = null; delete enc.active; invalidate(enc);
}
export function act(state, type, p = {}, now = Date.now()) {
  const s = clone(state);
  const enc = p.n ? s.enclos[p.n - 1] : null;
  switch (type) {
    case 'capture': {
      for (let i = 0; i < (p.n || 1); i++) s.mounts.push(newMount(s, { type: p.type, sex: p.sex, band: p.band ?? null, origin: 'capture' }));
      s.created[p.type] ||= now;
      s.stats.captures += p.n || 1;
      log(s, now, `${p.n || 1} capture(s) : ${TYPES[p.type].name} ${p.sex === 'M' ? '♂' : '♀'}`);
      break;
    }
    case 'addMount': {
      s.mounts.push(newMount(s, { type: p.type, sex: p.sex, band: p.band ?? null, state: p.state || 'fertile', level: p.level || 1, xp: xpForLevel(p.level || 1), origin: p.origin || 'manuel', loc: p.loc || 0, ...(p.parents ? { parents: p.parents } : {}), ...(p.code ? { code: p.code } : {}) }));
      if (p.loc && s.enclos[p.loc - 1].lot) s.enclos[p.loc - 1].lot.ids.push(s.nextId - 1);
      // une monture ajoutée à la main ou par un scan ne valide pas la Collection : seules les naissances comptent
      if (p.created === true) s.created[p.type] ||= now;
      break;
    }
    case 'removeMount': s.mounts = s.mounts.filter(m => m.id !== p.id); break;
    case 'removeIds': {
      const ids = new Set(p.ids);
      s.mounts = s.mounts.filter(m => !ids.has(m.id));
      for (const e of s.enclos) if (e.lot) e.lot.ids = e.lot.ids.filter(id => !ids.has(id));
      break;
    }
    case 'log': log(s, now, p.text); break;
    case 'editMount': { const m = s.mounts.find(x => x.id === p.id); if (m) Object.assign(m, p.patch); break; }
    case 'startLot': {
      const ids = new Set(p.ids);
      const ms = s.mounts.filter(m => ids.has(m.id));
      for (const m of ms) m.loc = p.n;
      // jauge XP : ce qui a été versé (saisi dans la tâche), sinon la recharge proposée. Une seule fois !
      enc.xpGauge = p.poured?.XP != null ? Math.min(200000, (enc.xpGauge || 0) + p.poured.XP) : xpRefill(enc.xpGauge, s.settings.xpFuel).after;
      const left = checkpoint(enc).g, b = BANDS[p.band];
      enc.lot = { band: p.band, ids: [...ids], step: 1, stepStart: now, xp: 0, xp0: Math.min(...ms.map(m => m.xp || 0)), startedAt: now };
      // montures neuves : jauges à 0, sérénité dans la bande ; l'enclos garde ce qui restait dans ses jauges
      enc.sim = { t: now, g: { ...left }, lo: { s: b.lo, E: 0, M: 0, A: 0 }, hi: { s: b.hi, E: 0, M: 0, A: 0 }, doneAt: null };
      enc.lot.serStart = [b.lo, b.hi];
      delete enc.g; invalidate(enc);
      pourStep(enc, 1, now, p.poured);
      log(s, now, `Enclos ${p.n} : lot de ${ms.length} montures (étape 1)`);
      break;
    }
    case 'forceStep': {
      // terminée en jeu plus tôt que prévu : on cale le lot sur l'objectif de l'étape (stats à 20 000 et, à l'étape 2,
      // sérénité arrivée), sans toucher aux jauges. La tâche « Fait » apparaît ensuite comme d'habitude.
      const lot = enc.lot; if (!lot) break;
      settle(enc, now);
      const sim = enc.sim, goal = stepGoal(lot.band, lot.step);
      for (const g of goal.stats) { sim.lo[g] = FERT_MAX; sim.hi[g] = FERT_MAX; }
      if (goal.shift) {
        const e = sim[goal.shift.ext], d = goal.shift.dir > 0 ? Math.max(0, goal.shift.to - e.s) : Math.min(0, goal.shift.to - e.s);
        for (const x of [sim.lo, sim.hi]) x.s = Math.max(-5000, Math.min(5000, x.s + d));
      }
      sim.doneAt = now; invalidate(enc);
      log(s, now, `Enclos ${p.n} : étape ${lot.step} marquée terminée en jeu`);
      break;
    }
    case 'advance': {
      const lot = enc.lot; if (!lot) break;
      const at = p.at ?? now;
      const elapsed = Math.max(0, (at - (lot.xpFrom ?? lot.stepStart)) / 1000);
      if (xpActive(enc)) {
        const d = xpDrain(enc.xpGauge, elapsed);
        lot.xp += d.consumed; enc.xpGauge = d.level;
      }
      if (lot.step < 3) {
        settle(enc, at);
        lot.step++; lot.stepStart = at; delete lot.xpFrom;
        pourStep(enc, lot.step, at, p.poured);
        if (p.poured?.XP != null) enc.xpGauge = Math.min(200000, (enc.xpGauge || 0) + p.poured.XP);
        else if (lot.step === 3) enc.xpGauge = xpRefill(enc.xpGauge, s.settings.xpFuel).after;
        log(s, at, `Enclos ${p.n} : étape ${lot.step}`);
      } else {
        settle(enc, at);
        for (const m of s.mounts.filter(m => lot.ids.includes(m.id))) {
          m.loc = 0; m.state = 'feconde'; m.xp = (m.xp || 0) + lot.xp;
          m.level = p.level || levelFromXp(m.xp); m.band = movedBand(enc, m.band);
        }
        log(s, at, `Enclos ${p.n} : lot terminé, ${lot.ids.length} montures fécondes`);
        freezeGauges(enc, at); enc.lot = null; invalidate(enc);
      }
      break;
    }
    case 'cancelLot': {
      if (!enc.lot) break;
      for (const m of s.mounts.filter(m => enc.lot.ids.includes(m.id))) m.loc = 0;
      log(s, now, `Enclos ${p.n} : montures retirées`);
      freezeGauges(enc, now); enc.lot = null; invalidate(enc);
      break;
    }
    case 'setStep': {
      if (!enc.lot) break;
      settle(enc, now);
      if (enc.lot.step !== p.step) delete enc.lot.xpFrom;
      enc.lot.step = p.step; enc.lot.stepStart = p.stepStart ?? enc.lot.stepStart;
      pourStep(enc, p.step, now);
      break;
    }
    case 'toggleGauge': {
      // Active ou désactive une jauge (2 actives au plus). On fige d'abord tout à l'instant présent.
      const cur = [...activeSet(enc)], on = cur.includes(p.g);
      if (!on && cur.length >= MAX_ACTIVE) break;
      settle(enc, now);
      if (enc.lot && xpActive(enc)) {
        const from = enc.lot.xpFrom ?? enc.lot.stepStart, d = xpDrain(enc.xpGauge, Math.max(0, (now - from) / 1000));
        enc.lot.xp += d.consumed; enc.xpGauge = d.level;
      }
      if (enc.lot) enc.lot.xpFrom = now;
      enc.active = on ? cur.filter(g => g !== p.g) : [...cur, p.g]; invalidate(enc);
      log(s, now, `Enclos ${p.n} : jauge ${p.g} ${on ? 'désactivée' : 'activée'}`);
      break;
    }
    case 'lotRemove': {
      if (!enc.lot) break;
      const m = s.mounts.find(x => enc.lot.ids.includes(x.id) && x.type === p.type && x.sex === p.sex);
      if (!m) break;
      // sa sérénité a bougé avec le groupe : on décale sa bande d'autant (ses gains, eux, ne sont pas suivis)
      settle(enc, now);
      m.band = movedBand(enc, m.band);
      m.loc = 0; enc.lot.ids = enc.lot.ids.filter(id => id !== m.id); invalidate(enc);
      log(s, now, `Enclos ${p.n} : ${TYPES[m.type].name} ${m.sex === 'M' ? '♂' : '♀'} remis à l'étable`);
      break;
    }
    case 'lotAdd': {
      if (!enc.lot || enc.lot.ids.length >= 10) break;
      const m = s.mounts.find(x => !x.loc && x.state === 'fertile' && x.type === p.type && x.sex === p.sex && (x.band ?? -1) === (p.band ?? -1));
      if (!m) break;
      // une monture neuve repart de zéro : le groupe est aussi lent qu'elle
      settle(enc, now);
      for (const e of [enc.sim.lo, enc.sim.hi]) { e.E = 0; e.M = 0; e.A = 0; }
      if (m.band != null) { enc.sim.lo.s = Math.min(enc.sim.lo.s, BANDS[m.band].lo); enc.sim.hi.s = Math.max(enc.sim.hi.s, BANDS[m.band].hi); }
      enc.sim.doneAt = null; invalidate(enc);
      m.loc = p.n; enc.lot.ids.push(m.id);
      log(s, now, `Enclos ${p.n} : ${TYPES[m.type].name} ${m.sex === 'M' ? '♂' : '♀'} ajouté depuis l'étable`);
      break;
    }
    case 'setSer': {
      // bords relevés en jeu (p.lo et/ou p.hi ; ancien format : p.which + p.value). La valeur lue prime sur la bande.
      if (!enc.lot) break;
      settle(enc, now);
      const sim = enc.sim, s0 = enc.lot.serStart || [BANDS[enc.lot.band].lo, BANDS[enc.lot.band].hi];
      const d = sim.lo.s - s0[0], cl = x => Math.max(-5000, Math.min(5000, Math.round(x)));
      let lo = p.lo ?? (p.which === 'lo' ? p.value : null), hi = p.hi ?? (p.which === 'hi' ? p.value : null);
      if (lo != null && hi != null && lo > hi) [lo, hi] = [hi, lo];
      const kn = (enc.lot.serKnown ||= {});
      if (lo != null) { sim.lo.s = cl(lo); if (sim.hi.s < sim.lo.s) sim.hi.s = sim.lo.s; kn.lo = true; }
      if (hi != null) { sim.hi.s = cl(hi); if (sim.lo.s > sim.hi.s) sim.lo.s = sim.hi.s; kn.hi = true; }
      enc.lot.serStart = [sim.lo.s - d, sim.hi.s - d];
      sim.doneAt = null; invalidate(enc);
      log(s, now, `Enclos ${p.n} : sérénité ${[lo != null ? `la plus basse ${cl(lo)}` : '', hi != null ? `la plus haute ${cl(hi)}` : ''].filter(Boolean).join(', ')}`);
      break;
    }
    case 'setGauge': {
      settle(enc, now);
      enc.sim.g[p.g] = Math.max(0, Math.min(200000, p.value)); invalidate(enc);
      log(s, now, `Enclos ${p.n} : jauge ${p.g} à ${p.value}`);
      break;
    }
    case 'setXpGauge': {
      // Valeur lue en jeu maintenant. Pendant une étape d'XP, on encaisse d'abord l'XP déjà gagnée depuis
      // la dernière valeur connue, puis la consommation repart de la nouvelle valeur à partir de maintenant.
      const v = Math.max(0, Math.min(200000, p.value)), lot = enc.lot;
      if (lot && xpActive(enc)) {
        const from = lot.xpFrom ?? lot.stepStart;
        lot.xp += xpDrain(enc.xpGauge, Math.max(0, (now - from) / 1000)).consumed;
        lot.xpFrom = now;
      }
      enc.xpGauge = v;
      log(s, now, `Enclos ${p.n} : jauge XP à ${v}`);
      break;
    }
    case 'mate': {
      const a = s.mounts.find(m => m.id === p.aId), b = s.mounts.find(m => m.id === p.bId);
      if (!a || !b) break;
      a.state = b.state = 'sterile';
      delete s.batch;   // ancienne liste figée, plus utilisée
      for (const bb of p.babies || []) {
        s.mounts.push(newMount(s, { type: bb.type, sex: bb.sex, band: bb.band ?? null, origin: 'naissance', parents: [a.type, b.type], ...(bb.code ? { code: bb.code } : {}) }));
        s.created[bb.type] ||= now;
        s.stats.births++;
      }
      s.stats.matings++;
      if (p.target && (p.babies || []).some(x => x.type === p.target)) s.stats.matingsOk++;
      (s.matings ||= []).push({ t: now, a: a.type, b: b.type, target: p.target || childOf(a.type, b.type), babies: (p.babies || []).map(x => x.type) });
      if (s.matings.length > 3000) s.matings.splice(0, s.matings.length - 3000);
      log(s, now, `Accouplement ${TYPES[a.type].name} × ${TYPES[b.type].name} → ${(p.babies || []).map(x => TYPES[x.type].name).join(', ') || '?'}${p.opti ? ' (Optimakina)' : ''}`);
      break;
    }
    case 'clone': {
      const a = s.mounts.find(m => m.id === p.aId), b = s.mounts.find(m => m.id === p.bId);
      if (!a || !b) break;
      const keep = p.keep === 'b' ? b : a;
      s.mounts = s.mounts.filter(m => m.id !== a.id && m.id !== b.id);
      // le clone naît toujours niveau 1 (confirmé en jeu)
      // le clone garde la généalogie et le nom de la monture clonée (constaté en jeu)
      s.mounts.push(newMount(s, { type: keep.type, sex: keep.sex, band: p.band ?? null, level: 1, xp: 0, origin: 'clone', ...(keep.parents ? { parents: [...keep.parents] } : {}), ...(keep.code ? { code: keep.code } : {}) }));
      s.stats.clones++;
      log(s, now, `Clonage → ${TYPES[keep.type].name}`);
      break;
    }
    case 'removeMounts': {
      const match = s.mounts.filter(m => m.type === p.type && m.sex === p.sex && m.state === p.state && !m.loc && (m.band ?? null) === (p.band ?? null));
      const drop = new Set(match.slice(-(p.n || 1)).map(m => m.id));
      s.mounts = s.mounts.filter(m => !drop.has(m.id));
      if (drop.size) log(s, now, `${drop.size} ${TYPES[p.type].name} ${p.sex === 'M' ? '♂' : '♀'} retirée(s) de l'étable`);
      break;
    }
    case 'extract': {                                  // seules les gen 2 et plus s'extraient
      const m = s.mounts.find(x => x.id === p.id);
      if (!m || (TYPES[m.type]?.gen ?? 1) < 2) break;
      s.mounts = s.mounts.filter(x => x.id !== p.id); s.stats.extractions++; break;
    }
    case 'setPath': {
      const keys = p.path.split('.'), last = keys.pop();
      let o = s.settings;
      for (const k of keys) o = (o[k] ??= {});
      if (p.value == null || p.value === '') delete o[last]; else o[last] = p.value;
      if (p.path === 'fuelTier.XP') s.settings.xpFuel = p.value;
      if (p.path === 'breederLevel') s.settings.enclosCount = enclosFromLevel(p.value);
      break;
    }
    case 'settings': Object.assign(s.settings, p); if (p.breederLevel != null) s.settings.enclosCount = enclosFromLevel(p.breederLevel); break;
    case 'optiPrice': ((s.settings.optiPrices[p.sp] ||= {})[p.gen] = p.price); break;
    case 'setCreated': if (p.value) s.created[p.type] ||= now; else delete s.created[p.type]; break;
    default: throw new Error('Action inconnue : ' + type);
  }
  // une naissance, un clonage ou une généalogie déclarée peuvent créer une atypique : elle reçoit son code
  s.lastAty = syncAtyCodes(s).map(m => m.id);
  return s;
}

export function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return newState();
    return migrate(JSON.parse(raw));
  } catch { return newState(); }
}
// Atypiques : un parent de génération égale ou plus haute. Chacune reçoit un code court (A1, A2…) à reporter en
// jeu comme nom de la monture, pour la retrouver sans hésiter.
const atyp = m => Array.isArray(m?.parents) && m.parents.some(k => (TYPES[k]?.gen ?? 0) >= (TYPES[m.type]?.gen ?? 99));
function nextAtyCode(s) {
  const used = new Set(s.mounts.map(m => m.code).filter(Boolean));
  let n = s.atyNext || 1;
  while (used.has('A' + n)) n++;
  s.atyNext = n + 1;
  return 'A' + n;
}
// donne un code aux atypiques qui n'en ont pas, retire celui des montures redevenues ordinaires ; renvoie les nouveaux
export function syncAtyCodes(s) {
  const fresh = [];
  for (const m of s.mounts) {
    if (atyp(m) && !m.code) { m.code = nextAtyCode(s); fresh.push(m); }
    else if (!atyp(m) && m.code) delete m.code;
  }
  return fresh;
}

export function migrate(s) {
  const base = newState();
  const settings = { ...base.settings, ...(s.settings || {}) };
  const old = (s.settings || {}).prices || {};
  settings.prices = { ...base.settings.prices, ...old };
  // filets : prix par type de filet et par espèce (reprend les anciens prix du filet multiplicateur)
  const on = old.nets || {}, D = NET_PRICES_DEFAULT;
  settings.prices.nets = {
    universel: on.universel ?? D.universel,
    multi: { ...D.multi, ...(old.filets || {}), ...(old.filet > 0 && !old.filets ? { muldo: old.filet } : {}), ...(on.multi || {}) },
    renf: { ...D.renf, ...(on.renf || {}) }, multiRenf: { ...D.multiRenf, ...(on.multiRenf || {}) },
  };
  delete settings.prices.filet; delete settings.prices.filets;
  // niveau d'éleveur : déduit des enclos si absent ; les enclos suivent le niveau
  if (settings.breederLevel == null) settings.breederLevel = 100;
  settings.enclosCount = enclosFromLevel(settings.breederLevel);
  // filet et pénibilité : par espèce et par génération (anciennes valeurs uniques abandonnées)
  if (typeof settings.net !== 'object' || settings.net === null) settings.net = {};
  if (typeof settings.optiMarkup !== 'object' || settings.optiMarkup === null) settings.optiMarkup = {};
  if (settings.recycle == null) settings.recycle = true;
  // prix des carburants par jauge (reprend les anciens prix uniques), carburant max par jauge
  if (!settings.fuelPrices || !Object.keys(settings.fuelPrices).length) {
    const pr = settings.prices || {};
    settings.fuelPrices = Object.fromEntries(['E', 'M', 'A', 'S+', 'S-', 'XP'].map(g => [g, { extrait: pr.extrait || 0, philtre: pr.philtre || 0, potion: pr.potion || 0, elixir: pr.elixir || 0 }]));
  }
  settings.fuelTier = { E: 'extrait', M: 'extrait', A: 'extrait', 'S+': 'extrait', 'S-': 'extrait', XP: settings.xpFuel || 'philtre', ...(settings.fuelTier || {}) };
  settings.xpFuel = settings.fuelTier.XP;
  for (const k of ['kpi', 'netMounts', 'genLevel', 'genProb', 'priceOverride']) if (typeof settings[k] !== 'object' || settings[k] === null) settings[k] = {};
  // prix des Animakina : des valeurs saisies (blanches) comme ceux des Optimakina, pas des valeurs calculées
  settings.animaPrices ||= {};
  if (!settings.animaPrices.muldo || !Object.keys(settings.animaPrices.muldo).length) settings.animaPrices.muldo = { ...ANIMA_PRICES_DEFAULT };
  // pénibilité par génération : une valeur de départ, pas un calcul, donc saisie (blanche)
  settings.optiMarkup = { ...MARKUP_DEFAULT, ...(settings.optiMarkup || {}) };
  if (settings.xpExtraH == null) settings.xpExtraH = 0;
  // les Optimakina dragodinde et volkorne n'ont pas les prix des muldos : on retire la copie par défaut
  const same = o => o && Object.keys(OPTI_PRICES_DEFAULT).every(g => o[g] === OPTI_PRICES_DEFAULT[g]);
  settings.optiPrices = { muldo: {}, dragodinde: {}, volkorne: {}, ...(settings.optiPrices || {}) };
  for (const sp of ['dragodinde', 'volkorne']) if (same(settings.optiPrices[sp])) settings.optiPrices[sp] = {};
  // historique des accouplements : reconstitué une fois depuis le journal (les 200 dernières lignes)
  if (!Array.isArray(s.matings)) {
    const byName = {};
    for (const [k, t] of Object.entries(TYPES)) if (t.sp === settings.species) byName[t.name] = k;
    s.matings = [];
    for (const e of [...(s.log || [])].reverse()) {
      const m = /^Accouplement (.+?) × (.+?) → (.*?)( \(Optimakina\))?$/.exec(e.text || '');
      if (!m || !byName[m[1]] || !byName[m[2]]) continue;
      s.matings.push({ t: e.ts, a: byName[m[1]], b: byName[m[2]], target: childOf(byName[m[1]], byName[m[2]]), babies: m[3].split(', ').map(n => byName[n]).filter(Boolean) });
    }
  }
  const out = { ...base, ...s, settings, stats: { ...base.stats, ...(s.stats || {}) } };
  syncAtyCodes(out);
  return out;
}
export function save(s) { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(s)); } catch {} }
export const FUEL_LABEL = k => FUELS[k]?.label ?? k;
