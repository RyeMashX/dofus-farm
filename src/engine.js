// Moteur d'élevage : logique pure (pas de DOM), testée dans test/engine.test.js.
import {
  TYPES, TYPES_BY_SP, BANDS, bandOf, FERT_MAX, XP_TIERS, FUELS, SIZES,
  OPTI_BONUS, OPTI_PRICES_DEFAULT, ANIMA_PRICES_DEFAULT, NETS, NET_PRICES_DEFAULT, MARKUP_DEFAULT, pairId, CHILDREN_OF,
  gameNameCmp,
} from './data.js';

// ---- Formats ---------------------------------------------------------------------------
export function fmtDur(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  if (h === 0) return `${m} min`;
  return `${h} h ${String(m).padStart(2, '0')}`;
}
export function fmtTime(ts, now = Date.now()) {
  const d = new Date(ts), n = new Date(now);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(d) - day(n)) / 86400000);
  if (diff === 0) return hm;
  if (diff === 1) return 'demain ' + hm;
  if (diff === 2) return 'après-demain ' + hm;
  if (diff === -1) return 'hier ' + hm;
  return d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }) + ' ' + hm;
}

// ---- Carburants -------------------------------------------------------------------------
// Décompose une dose (multiple de 2 000) en tailles : Gigantesques puis une taille d'appoint.
export function compose(points) {
  let rest = Math.max(0, Math.ceil(points / 2000 - 1e-9) * 2000);    // arrondi au-dessus : jamais moins que le besoin
  const out = [];
  for (const [name, size] of SIZES) {
    const n = Math.floor(rest / size);
    if (n > 0) { out.push({ size: name, n, pts: n * size }); rest -= n * size; }
  }
  return out;
}
export const composeText = (points, fuel = 'Extrait') =>
  compose(points).map(c => `${c.n} ${c.size}${c.n > 1 ? 's' : ''}`).join(' + ') + (points > 0 ? ` · ${fuel}` : '');

// ---- Jauge d'XP de l'enclos -------------------------------------------------------------
const rateAt = level => XP_TIERS.find(([floor]) => level > floor)?.[1] ?? 0;
// Vide la jauge pendant `secs` secondes à partir de `level` : chaque monture gagne ce qui est consommé.
export function xpDrain(level, secs) {
  // la jauge baisse par paliers : toutes les 10 s, 10 × le débit du tier (10, 20, 30 ou 40 points)
  let lvl = Math.max(0, level), ticks = Math.floor(Math.max(0, secs) / 10 + 1e-9), consumed = 0;
  while (ticks > 0 && lvl > 0) {
    const [floor, r] = XP_TIERS.find(([f]) => lvl > f);
    const per = 10 * r, n = Math.min(ticks, Math.ceil((lvl - floor) / per));
    const used = Math.min(lvl, n * per);
    lvl -= used; consumed += used; ticks -= n;
  }
  return { consumed, level: lvl };
}
// Temps pour consommer `pts` points depuis `level`
export function xpTimeFor(level, pts) {
  let lvl = level, need = pts, ticks = 0;
  while (need > 1e-9 && lvl > 0) {
    const [floor, r] = XP_TIERS.find(([f]) => lvl > f);
    const per = 10 * r, n = Math.ceil(Math.min(need, lvl - floor) / per), used = Math.min(lvl, n * per);
    ticks += n; lvl -= used; need -= used;
  }
  return need > 1e-9 ? Infinity : ticks * 10;
}
// Remplissage de la jauge d'XP jusqu'au plafond du carburant choisi : points par carburant (au moins cher possible)
export function xpRefill(current, fuelKey) {
  const cap = FUELS[fuelKey]?.cap ?? FUELS.philtre.cap;
  const tiers = [['extrait', 0, 80000], ['philtre', 80000, 140000], ['potion', 140000, 180000], ['elixir', 180000, 200000]];
  const parts = [];
  for (const [f, lo, hi] of tiers) {
    const top = Math.min(hi, cap);
    if (top <= lo) continue;
    const pts = Math.floor(Math.max(0, top - Math.max(current, lo)) / 2000) * 2000;
    if (pts > 0) parts.push({ fuel: f, pts });
  }
  const total = parts.reduce((s, p) => s + p.pts, 0);
  return { cap, parts, after: current + total };
}

// ---- Niveau des montures -----------------------------------------------------------------
// XP pour passer du niveau L au niveau L+1 : a·L^k. Les deux paramètres sont calés sur les deux valeurs
// exactes connues (172 668 XP cumulés au niveau 100, 867 582 au niveau 200) ; la courbe obtenue suit le
// graphique « XP par niveau » de DofusPourLesNoobs (≈ 2 000 au niveau 60, 4 000 au 100, 10 000 au 200).
const XP_A = 9.261978711552626, XP_K = 1.320581604297201;
const CUM = [0, 0];                       // CUM[L] = XP cumulée pour atteindre le niveau L
for (let L = 1; L < 200; L++) CUM[L + 1] = CUM[L] + XP_A * Math.pow(L, XP_K);
export const xpPerLevel = L => (L >= 200 ? 0 : CUM[L + 1] - CUM[L]);
export function xpForLevel(L) { return CUM[Math.max(1, Math.min(200, Math.round(L)))]; }
export function levelFromXp(xp) {
  let L = 1;
  while (L < 200 && CUM[L + 1] <= xp + 1e-6) L++;
  return L;
}

// ---- Probabilité de la génération cible ----------------------------------------------------
export const prob = (L1, L2, opti) => Math.min(1, 0.30 + 0.0015 * ((L1 || 1) + (L2 || 1)) + (opti ? OPTI_BONUS : 0));

// ---- Étape 1 des réglages : rendre une monture féconde ----------------------------------------
// Chaque jauge est remplie jusqu'au plafond du carburant choisi (Extrait 80 000, Philtre 140 000…) et l'on ne
// compte que les points consommés, au prix de leur tranche (0-80 000 : Extrait, 80-140 000 : Philtre…).
// Plus haut = plus rapide (tier) et plus cher ; le reste attend le groupe suivant.
export const FERT_KEYS = ['E', 'M', 'A', 'S+', 'S-', 'XP'];
const BAND_FUEL = [['elixir', 180000], ['potion', 140000], ['philtre', 80000], ['extrait', 0]];
const ptPrice = (settings, g, fuel) => (settings.fuelPrices?.[g]?.[fuel] ?? 0) / 10000;
// Consommer `pts` points d'une jauge qui part de `cap` : durée (s) et points par tranche
function drainFrom(cap, pts) {
  let lvl = cap, need = pts, t = 0; const by = { extrait: 0, philtre: 0, potion: 0, elixir: 0 };
  while (need > 1e-9 && lvl > 0) {
    const [floor, r] = XP_TIERS.find(([f]) => lvl > f), used = Math.min(need, lvl - floor);
    by[BAND_FUEL.find(([, f]) => f === floor)[0]] += used; t += used / r; lvl -= used; need -= used;
  }
  return { t, by };
}
// Consommation pendant une durée T, jauge rechargée à son plafond chaque fois qu'elle est vide
function drainFor(cap, T) {
  const full = drainFrom(cap, cap), by = { extrait: 0, philtre: 0, potion: 0, elixir: 0 };
  let left = T, pts = 0;
  while (left > 1e-9 && full.t > 0) {
    if (left >= full.t) { for (const k in by) by[k] += full.by[k]; pts += cap; left -= full.t; continue; }
    let lvl = cap;
    while (left > 1e-9 && lvl > 0) {
      const [floor, r] = XP_TIERS.find(([f]) => lvl > f), used = Math.min(lvl - floor, left * r);
      by[BAND_FUEL.find(([, f]) => f === floor)[0]] += used; pts += used; lvl -= used; left -= used / r;
    }
    break;
  }
  return { pts, by };
}
const costOf = (settings, g, by) => Object.entries(by).reduce((t, [f, p]) => t + p * ptPrice(settings, g, f), 0);
const tierOf = (settings, g) => settings.fuelTier?.[g] ?? (g === 'XP' ? settings.xpFuel : null) ?? 'extrait';
// Les 6 bandes de départ, en moyenne : déplacement de sérénité et marge avant d'entrer en Maturité
const AVG_BANDS = [[5000, 3000], [4000, 2000], [2000, 0], [2000, 0], [4000, 1999], [5001, 3000]];
export function fertCalc(settings) {
  const cap = g => FUELS[tierOf(settings, g)]?.cap ?? FUELS.extrait.cap;
  const fe = g => drainFrom(cap(g), FERT_MAX);
  const E = fe('E'), A = fe('A');
  // phase 2, moyenne des 6 bandes : la sérénité avance, la Maturité se remplit une fois dans sa plage
  let t2 = 0, c2 = 0;
  for (const [shift, margin] of AVG_BANDS) {
    const k = 'S+', S = drainFrom(cap(k), shift), wait = drainFrom(cap(k), margin).t;
    const Mw = drainFor(cap('M'), wait), M = drainFrom(Math.max(0, cap('M') - Mw.pts), FERT_MAX);
    t2 += Math.max(S.t, wait + M.t) / 6;
    c2 += (costOf(settings, k, S.by) + costOf(settings, 'M', Mw.by) + costOf(settings, 'M', M.by)) / 6;
  }
  const extra = Math.max(0, +(settings.xpExtraH || 0)) * 3600;
  const t1 = E.t, t3 = A.t;
  const X1 = drainFor(cap('XP'), t1), X3 = drainFor(cap('XP'), t3 + extra);
  const xp = X1.pts + X3.pts;
  const fertCost = costOf(settings, 'E', E.by) + costOf(settings, 'A', A.by) + c2;
  const xpCost = costOf(settings, 'XP', X1.by) + costOf(settings, 'XP', X3.by);
  const ov = settings.kpi || {};
  const calc = { cost: (fertCost + xpCost) / 10, time: t1 + t2 + t3 + extra, level: levelFromXp(xp) };
  return {
    phases: [t1, t2, t3, extra], xp, fertCost: fertCost / 10, xpCost: xpCost / 10, calc,
    cost: ov.cost ?? calc.cost, time: ov.time ?? calc.time, level: ov.level ?? calc.level,
  };
}
// Compatibilité : niveau standard et coût par monture, tirés de l'étape 1
export function stdLot(settings) { const f = fertCalc(settings); return { xp: f.xp, level: f.level }; }
export function lotCost(settings) { const f = fertCalc(settings); return { total: f.cost * 10, perMount: f.cost }; }
// Niveau des montures d'une génération (étape 3), par défaut le niveau de l'étape 1
export const genLevel = (settings, g) => settings.genLevel?.[g] ?? fertCalc(settings).level;
// Réussite (sans Optimakina) d'un accouplement standard : deux parents au niveau de l'étape « rendre féconde »,
// ou la valeur écrasée ; puis, génération par génération, la réussite pour obtenir une monture de cette génération
export const stdProb = settings => settings.kpi?.prob ?? prob(fertCalc(settings).level, fertCalc(settings).level);
export const genProb = (settings, g) => settings.genProb?.[g] ?? stdProb(settings);

// ---- Plan d'un lot (3 étapes) --------------------------------------------------------------
export function lotSteps(bandId) {
  const b = BANDS[bandId];
  const first = b.sign < 0 ? 'E' : 'A', last = b.sign < 0 ? 'A' : 'E';
  return [
    { n: 1, gauges: [{ g: first, dose: FERT_MAX }, { g: 'XP' }], dur: FERT_MAX, xp: true },
    { n: 2, gauges: [{ g: b.sign < 0 ? 'S+' : 'S-', dose: b.shift }, { g: 'M', dose: b.bleue }], dur: b.bleue, xp: false },
    { n: 3, gauges: [{ g: last, dose: FERT_MAX }, { g: 'XP' }], dur: FERT_MAX, xp: true },
  ];
}
export function bandAfterLot(bandId) {
  const b = BANDS[bandId];
  return b.sign < 0 ? [b.lo + b.shift, b.hi + b.shift] : [b.lo - b.shift, b.hi - b.shift];
}

// ---- Jauges de l'enclos et gains des montures -----------------------------------------------
// Simulation par paliers de 10 s. Chaque jauge active de l'enclos (s'il y a des montures) perd 10 × le débit
// de son tier ; chaque monture gagne ce que la jauge perd, si sa sérénité est dans la plage de la jauge.
// Sérénité + et − déplacent la sérénité d'autant. Le groupe est suivi par ses deux extrêmes de sérénité
// (lo et hi) : la monture la plus lente est toujours l'un des deux.
// Point de reprise : enc.sim = { t, g: { E, M, A, S+, S- }, lo: { s, E, M, A }, hi: {…}, doneAt }.
export const FERT_GAUGES = ['E', 'M', 'A', 'S+', 'S-'];
export const ZONES = { E: [-5000, -1], M: [-2000, 2000], A: [0, 5000] };
export const MAX_ACTIVE = 2;
const TICK = 10;
export function activeSet(enc) {
  if (enc.active) return enc.active;
  if (!enc.lot) return [];
  return lotSteps(enc.lot.band)[enc.lot.step - 1].gauges.map(g => g.g);
}
export const xpActive = enc => activeSet(enc).includes('XP');
export function activeGauges(enc) {
  if (!enc.lot || !enc.lot.ids.length) return [];          // sans monture, rien ne consomme
  return activeSet(enc).filter(g => g !== 'XP');
}
const inZone = (g, v) => v >= ZONES[g][0] && v <= ZONES[g][1];
const cloneSim = x => ({ t: x.t, doneAt: x.doneAt ?? null, g: { ...x.g }, lo: { ...x.lo }, hi: { ...x.hi } });
// Objectif de l'étape en cours : jauges des montures à 20 000, et déplacement de sérénité à l'étape 2
export function stepGoal(band, step) {
  const b = BANDS[band], gs = lotSteps(band)[step - 1].gauges.map(g => g.g);
  const goal = { stats: gs.filter(g => g in ZONES) };
  // étape 2 : toutes les montures doivent finir dans la plage de la jauge de l'étape 3
  // (Amour : sérénité ≥ 0 pour une bande négative ; Endurance : ≤ -1 pour une bande positive)
  if (step === 2) goal.shift = b.sign < 0 ? { ext: 'lo', to: ZONES.A[0], dir: 1 } : { ext: 'hi', to: ZONES.E[1], dir: -1 };
  return goal;
}
function goalMet(sim, goal) {
  for (const g of goal.stats) if (Math.min(sim.lo[g], sim.hi[g]) < FERT_MAX) return false;
  if (goal.shift) { const v = sim[goal.shift.ext].s; if (goal.shift.dir > 0 ? v < goal.shift.to : v > goal.shift.to) return false; }
  return true;
}
// Étape 2, sérénité non relevée en jeu : les bords du groupe sont ceux de la bande, une estimation.
// Un surplus de Sérénité (jauge un peu trop remplie) pousserait ce bord estimé hors de la Maturité et
// bloquerait tout le lot pour quelques points. Tant que ce bord n'a pas été saisi, on suppose qu'il
// s'arrête à la limite de la Maturité. Une valeur saisie (setSer) est prise telle quelle.
export function serCap(enc) {
  const lot = enc.lot; if (!lot || lot.step !== 2) return null;
  const up = BANDS[lot.band].sign < 0, ext = up ? 'hi' : 'lo';
  if (lot.serKnown?.[ext]) return null;
  return { up, lim: up ? ZONES.M[1] : ZONES.M[0] };
}
function applyCap(sim, cap) {
  if (!cap) return;
  if (cap.up) { if (sim.hi.s > cap.lim) sim.hi.s = Math.max(cap.lim, sim.lo.s); }
  else if (sim.lo.s < cap.lim) sim.lo.s = Math.min(cap.lim, sim.hi.s);
}
// Avance la simulation de n paliers. Renvoie false si plus rien ne bouge.
function tickN(sim, act, n, goal, cap) {
  for (let i = 0; i < n; i++) {
    let moved = false;
    for (const k of act) {
      const v = sim.g[k]; if (!(v > 0)) continue;
      // constaté en jeu : une jauge ne baisse plus quand toutes les montures sont au maximum de cette jauge
      if (k in ZONES && sim.lo[k] >= FERT_MAX && sim.hi[k] >= FERT_MAX) continue;
      // constaté en jeu (05/12) : elle ne baisse pas non plus quand aucune monture n'est dans sa plage de sérénité
      if (k in ZONES && (sim.hi.s < ZONES[k][0] || sim.lo.s > ZONES[k][1])) continue;
      const r = XP_TIERS.find(([f]) => v > f)[1], c = Math.min(TICK * r, v);
      sim.g[k] = v - c; moved = true;
      if (k === 'S+' || k === 'S-') { const d = k === 'S+' ? c : -c; for (const e of [sim.lo, sim.hi]) e.s = Math.max(-5000, Math.min(5000, e.s + d)); applyCap(sim, cap); }
      else for (const e of [sim.lo, sim.hi]) if (inZone(k, e.s)) e[k] = Math.min(FERT_MAX, e[k] + c);
    }
    sim.t += TICK * 1000;
    if (goal && sim.doneAt == null && goalMet(sim, goal)) sim.doneAt = sim.t;
    if (!moved) return false;
  }
  return true;
}
// Point de reprise d'un enclos (lots créés avant la simulation : reconstruit à partir de l'étape en cours)
export function checkpoint(enc) {
  if (enc.sim) return enc.sim;
  const g = Object.fromEntries(FERT_GAUGES.map(k => [k, enc.g?.[k]?.v ?? 0]));
  if (!enc.lot) return { t: 0, g, lo: { s: 0, E: 0, M: 0, A: 0 }, hi: { s: 0, E: 0, M: 0, A: 0 }, doneAt: null };
  const lot = enc.lot, b = BANDS[lot.band], steps = lotSteps(lot.band);
  const st = { E: 0, M: 0, A: 0 };
  steps.forEach((x, i) => { if (i + 1 < lot.step) for (const d of x.gauges) if (d.g in st) st[d.g] = FERT_MAX; });
  for (const d of steps[lot.step - 1].gauges) if (d.g !== 'XP' && !enc.g?.[d.g]) g[d.g] = d.dose;
  const sh = lot.step > 2 ? (b.sign < 0 ? b.shift : -b.shift) : 0;
  return { t: lot.stepStart, g, lo: { s: b.lo + sh, ...st }, hi: { s: b.hi + sh, ...st }, doneAt: null };
}
// État simulé d'un enclos à l'instant `now` (mémorisé par objet enclos)
const SIMC = new WeakMap();
export function simulate(enc, now) {
  const key = Math.floor(now / 10000);
  const c = SIMC.get(enc); if (c && c.key === key) return c.sim;
  const cp = checkpoint(enc), sim = cloneSim(cp), cap = serCap(enc);
  if (enc.lot) {
    applyCap(sim, cap);
    const goal = stepGoal(enc.lot.band, enc.lot.step);
    if (sim.doneAt == null && goalMet(sim, goal)) sim.doneAt = sim.t;
    const n = Math.max(0, Math.floor((now - sim.t) / (TICK * 1000)));
    if (!tickN(sim, activeGauges(enc), n, goal, cap)) sim.t = cp.t + n * TICK * 1000;
  } else sim.t = now;
  SIMC.set(enc, { key, sim });
  return sim;
}
export const gaugeNow = (enc, g, now) => simulate(enc, now).g[g] ?? 0;
// Fige l'état simulé à `now` comme nouveau point de reprise (avant toute modification)
export function settle(enc, now) {
  const sim = cloneSim(simulate(enc, now));
  sim.t = now; enc.sim = sim; delete enc.g; SIMC.delete(enc);
  return sim;
}
export const invalidate = enc => SIMC.delete(enc);
// Quand l'objectif de l'étape sera atteint, en gardant les jauges actives telles quelles
function forecast(enc, sim, goal) {
  const f = cloneSim(sim), act = activeGauges(enc), cap = serCap(enc);
  for (let guard = 0; guard < 40000; guard += 200) {
    if (f.doneAt != null) return { at: f.doneAt };
    if (!tickN(f, act, 200, goal, cap)) return f.doneAt != null ? { at: f.doneAt } : { at: null };
  }
  return { at: null };
}
// Pourquoi l'objectif ne peut plus avancer
function blockReason(enc, sim, goal) {
  const act = activeGauges(enc);
  for (const g of goal.stats) {
    if (Math.min(sim.lo[g], sim.hi[g]) >= FERT_MAX) continue;
    const label = { E: 'Endurance', M: 'Maturité', A: 'Amour' }[g];
    if (!act.includes(g)) return `${label} désactivée`;
    if (!(sim.g[g] > 0)) return `jauge ${label} vide`;
    const lacking = FERT_MAX - Math.min(sim.lo[g], sim.hi[g]);
    if ([sim.lo, sim.hi].some(e => !inZone(g, e.s))) return `${label} : montures hors de sa plage`;
    if (sim.g[g] >= lacking) continue;                          // assez de carburant : ce n'est pas elle qui bloque
    return `jauge ${label} insuffisante : il manque ${Math.round(lacking - sim.g[g]).toLocaleString('fr-FR')}`;
  }
  if (goal.shift) {
    const k = goal.shift.dir > 0 ? 'S+' : 'S-', label = goal.shift.dir > 0 ? 'Sérénité +' : 'Sérénité −';
    if (!act.includes(k)) return `${label} désactivée`;
    if (!(sim.g[k] > 0)) return `jauge ${label} vide`;
  }
  return 'aucune jauge utile active';
}

// État de l'étape en cours d'un enclos
export function stepStatus(enc, now, settings) {
  const lot = enc.lot;
  if (!lot) return null;
  const steps = lotSteps(lot.band), st = steps[lot.step - 1];
  const elapsed = (now - lot.stepStart) / 1000;
  const sim = simulate(enc, now), goal = stepGoal(lot.band, lot.step);
  const fertDone = sim.doneAt != null;
  const fc = fertDone ? { at: sim.doneAt } : forecast(enc, sim, goal);
  const readyAt = fc.at, blocked = !fertDone && readyAt == null ? blockReason(enc, sim, goal) : null;
  const out = { step: lot.step, st, elapsed, fertDone, readyAt, blocked, remaining: readyAt == null ? Infinity : Math.max(0, (readyAt - now) / 1000) };
  if (xpActive(enc)) {
    const xpT0 = lot.xpFrom ?? lot.stepStart, xel = Math.max(0, (now - xpT0) / 1000);
    const nowXp = xpDrain(enc.xpGauge, xel).consumed;
    // Référence : la jauge XP de l'enclos vidée entièrement (au-delà, plus aucun gain)
    const refXp = enc.xpGauge, emptyIn = xpTimeFor(enc.xpGauge, enc.xpGauge);
    const base = (lot.xp0 || 0) + (lot.xp || 0);
    const after3 = lot.step === 1 ? stdSecond(settings) : 0; // XP encore à venir à l'étape 3
    out.xp = {
      now: nowXp, ref: refXp, refAt: xpT0 + emptyIn * 1000,
      levelNow: levelFromXp(base + nowXp + after3), levelRef: levelFromXp(base + refXp + after3),
      gaugeNow: xpDrain(enc.xpGauge, xel).level,
    };
  }
  return out;
}
// Avancement d'un lot : gains de la monture la plus lente, sérénité du groupe, niveaux
export function lotProgress(enc, now, settings) {
  const lot = enc.lot; if (!lot) return null;
  const st = stepStatus(enc, now, settings), b = BANDS[lot.band], sim = simulate(enc, now);
  const val = { E: Math.min(sim.lo.E, sim.hi.E), M: Math.min(sim.lo.M, sim.hi.M), A: Math.min(sim.lo.A, sim.hi.A) };
  const goal = stepGoal(lot.band, lot.step), s0 = lot.serStart || [b.lo, b.hi];
  const moved = Math.abs(sim.lo.s - s0[0]);
  const left = b.sign < 0 ? Math.max(0, ZONES.A[0] - sim.lo.s) : Math.max(0, sim.hi.s - ZONES.E[1]);
  const d = b.sign < 0 ? left : -left, total = moved + left;
  const parts = goal.stats.map(g => val[g] / FERT_MAX);
  if (goal.shift) parts.push(total ? moved / total : 1);
  return {
    st, val, ser: [sim.lo.s, sim.hi.s], serTarget: [sim.lo.s + d, sim.hi.s + d], serMoving: lot.step === 2 && left > 0,
    serStart: s0, serDir: b.sign < 0 ? 1 : -1,
    stepFrac: st.fertDone ? 1 : Math.min(...parts, 1),
    xpGauge: st.xp ? st.xp.gaugeNow : enc.xpGauge,
    lv: xpLevels(enc, st, settings),
    shiftDone: moved, shift: total, bandFrom: bandOf(Math.round((s0[0] + s0[1]) / 2)), bandTo: bandOf(Math.round((sim.lo.s + sim.hi.s) / 2 + d)),
  };
}
// Ce qu'il faut dans chaque jauge pour l'étape `step` : ce qui manque à la monture la plus lente, plus la marge
// d'entrée dans la plage (Maturité de l'étape 2), et le déplacement de sérénité restant
export function stepNeeds(enc, band, step, now) {
  const lot = enc.lot;
  const sim = lot ? simulate(enc, now) : null, b = BANDS[band];
  return lotSteps(band)[step - 1].gauges.map(d => {
    if (d.g === 'XP') return { g: 'XP' };
    const have = sim ? sim.g[d.g] : (checkpoint(enc).g[d.g] ?? 0);
    let target = d.dose;
    if (sim) {
      const lo = sim.lo.s, hi = sim.hi.s;
      if (d.g in ZONES) {
        // marge : le temps que la monture la plus éloignée entre dans la plage (la sérénité bouge au même rythme)
        const [zlo, zhi] = ZONES[d.g], margin = step === 2 ? Math.max(0, zlo - lo, hi - zhi) : 0;
        target = Math.max(0, FERT_MAX - Math.min(sim.lo[d.g], sim.hi[d.g])) + margin;
      }
      if (d.g === 'S+') target = Math.max(0, ZONES.A[0] - lo);
      if (d.g === 'S-') target = Math.max(0, hi - ZONES.E[1]);
    }
    return { g: d.g, dose: target, have, pour: Math.max(0, target - have) };
  });
}
// Niveaux du lot : au départ, maintenant, à la fin de l'étape (fenêtre de 12 h) et à la fécondation
function xpLevels(enc, st, settings) {
  const lot = enc.lot, base = (lot.xp0 || 0) + (lot.xp || 0);
  const now = st.xp ? st.xp.now : 0, endStep = st.xp ? st.xp.ref : 0;
  const later = lot.step < 3 ? stdSecond(settings) : 0;
  return {
    start: levelFromXp(lot.xp0 || 0), now: levelFromXp(base + now),
    endStep: levelFromXp(base + endStep), final: levelFromXp(base + endStep + later),
    xpStep: st.xp != null,
  };
}
const stdSecond = settings => FUELS[settings.xpFuel]?.cap ?? FUELS.philtre.cap;

// ---- Inventaire -----------------------------------------------------------------------------
export function inventory(state, sp) {
  const inv = {};
  const get = k => (inv[k] ||= { etable: { M: 0, F: 0 }, lot: { M: 0, F: 0 }, feconde: { M: 0, F: 0 }, sterile: { M: 0, F: 0 } });
  for (const m of state.mounts) {
    if (sp && TYPES[m.type]?.sp !== sp) continue;
    const c = get(m.type);
    if (m.state === 'sterile') c.sterile[m.sex]++;
    else if (m.state === 'feconde') c.feconde[m.sex]++;
    else if (m.loc) c.lot[m.sex]++;
    else c.etable[m.sex]++;
  }
  return inv;
}
const tot = o => (o ? o.M + o.F : 0);

// ---- Valeur d'une monture et règle de l'Optimakina ---------------------------------------
// Prix du filet multiplicateur de l'espèce (une capture = 2 montures)
export function netPrice(settings, k, sp) {
  const n = NETS.find(x => x.k === k), v = settings.prices?.nets?.[k], d = NET_PRICES_DEFAULT[k];
  return n.shared ? (v ?? d ?? 0) : (v?.[sp] ?? d?.[sp] ?? 0);
}
// Filets utilisables au niveau d'éleveur, et le moins cher par monture capturée
export function netsFor(settings, sp) {
  const L = settings.breederLevel ?? 100;
  return NETS.map(n => { const price = netPrice(settings, n.k, sp), mounts = settings.netMounts?.[n.k] || n.mounts; return { ...n, mounts, price, perMount: price / mounts, ok: L >= n.level && price > 0 }; });
}
// Filet utilisé : celui choisi dans les réglages s'il est disponible, sinon le moins cher par monture
export function bestNet(settings, sp) {
  const ok = netsFor(settings, sp).filter(n => n.ok).sort((a, b) => a.perMount - b.perMount);
  const pick = typeof settings.net === 'object' ? settings.net?.[sp] : settings.net;
  return ok.find(n => n.k === pick) || ok[0] || { k: null, label: 'aucun filet', mounts: 1, price: 0, perMount: 0 };
}
export const filetPrice = (settings, sp) => bestNet(settings, sp).perMount * 2;   // compat : prix pour 2 montures
// Pénibilité de refaire une monture de la génération visée (en %), réglable par génération
export function markupFor(settings, gen) {
  const m = settings.optiMarkup;
  if (typeof m === 'number') return m;
  return m?.[gen] ?? MARKUP_DEFAULT[gen] ?? 0;
}
export function optiPrice(settings, sp, gen) {
  // prix inconnu = null : l'Optimakina n'est alors jamais conseillée
  const v = settings.optiPrices?.[sp]?.[gen] ?? (sp === 'muldo' ? OPTI_PRICES_DEFAULT[gen] : null);
  return v > 0 ? v : null;
}
export function animaPrice(settings, sp, gen) {
  const v = settings.animaPrices?.[sp]?.[gen] ?? (sp === 'muldo' ? ANIMA_PRICES_DEFAULT[gen] : null);
  return v > 0 ? v : null;
}
// Sexe imposé pour un bébé du type k : seulement quand il ne manque plus qu'un seul sexe de ce type. Tant que
// les deux sexes manquent, chaque bébé sert quel que soit son sexe : une Animakina n'économise rien, et mieux
// vaut la garder pour la fin, quand l'un des deux sexes est complet.
export function sexNeed(state, plan, k) {
  const ms = plan.missSex?.[k];
  if (!ms || (ms.F > 0) === (ms.M > 0)) return null;
  const sex = ms.F > 0 ? 'F' : 'M', n = ms[sex];
  return { sex, why: `il ne manque plus que des ${sex === 'F' ? 'femelles' : 'mâles'} ${TYPES[k].name} (${n}) : un bébé de l'autre sexe ne servirait pas au plan` };
}
// Une seule makina par accouplement. Animakina : sans elle, une chance sur deux d'avoir le mauvais sexe,
// et il faudra refaire un bébé de ce type : gain = réussite × ½ × coût de refaire × (1 + pénibilité).
// On garde la makina dont le gain net (gain − prix) est le plus grand, s'il est positif.
export function makinaChoice(oc, need, animaP, markup) {
  const opti = oc.use && oc.price != null ? oc.saving - oc.price : -Infinity;   // prix inconnu : pas d'Optimakina
  const animaSaving = need ? oc.p0 * 0.5 * oc.redo * (1 + Math.max(0, markup) / 100) : 0;
  const anima = need && animaP != null && animaP < animaSaving ? animaSaving - animaP : -Infinity;
  const pick = Math.max(opti, anima) > 0 ? (anima > opti ? 'anima' : 'opti') : null;
  return { pick, animaSaving, animaPrice: animaP, need };
}
// Coût attendu d'un accouplement réussi, avec et sans Optimakina
// Règle de Charles : l'Optimakina vaut le coup si son prix est inférieur au gain de probabilité
// multiplié par le coût de refaire une monture du type visé en cas d'échec.
// Refaire une monture du type visé = refaire les deux parents (perdus) et retenter : (Va + Vb) / p0 + carburant.
export function optiChoice({ gen, L1, L2, parentsValue, price, fert = 0, markup = 0, p0: p0in, share = 1 }) {
  const p0 = p0in ?? prob(L1, L2, false) * share, p1 = p0in != null ? Math.min(1, p0 + OPTI_BONUS) : prob(L1, L2, true) * share;
  const dp = p1 - p0;
  const redo = parentsValue / p0 + fert;
  const saving = dp * redo * (1 + Math.max(0, markup) / 100);   // un échec coûte aussi du temps et de la peine
  const known = price != null;
  return { p0, p1, dp, redo, saving, use: known && dp > 0 && price < saving, costNo: parentsValue / p0, costYes: known ? (parentsValue + price) / p1 : Infinity };
}
// Valeur « en kamas » d'une monture féconde : capture ou parents, carburant, échecs et Optimakina éventuelle
export function typeValues(sp, settings) {
  // N : prix d'une monture neuve (pas encore féconde) ; V = N + carburant pour la rendre féconde
  const L = genLevel(settings, 1), N = {}, V = {}, opti = {}, calcN = {};
  const { perMount: fert } = lotCost(settings), g1 = bestNet(settings, sp).perMount, over = settings.priceOverride || {};
  // Recyclage : un parent consommé devient stérile ; deux stériles de même génération donnent un clone fertile
  // (l'un des deux, 50/50). En moyenne chaque parent rend un demi-clone, à refaire féconder.
  const use = x => parentUse(settings, V, x, fert);
  for (const t of TYPES_BY_SP[sp]) {
    if (t.gen === 1) calcN[t.key] = g1;
    else {
      let best = Infinity, bestOpti = false;
      for (const [a, b] of t.recipes) {
        const c = optiChoice({ gen: t.gen, p0: genProb(settings, t.gen), parentsValue: use(a) + use(b), price: optiPrice(settings, sp, t.gen), fert, markup: markupFor(settings, t.gen) });
        const v = c.use ? c.costYes : c.costNo;
        if (v < best) { best = v; bestOpti = c.use; }
      }
      calcN[t.key] = best; opti[t.key] = bestOpti;
    }
    N[t.key] = over[t.key] ?? calcN[t.key];
    V[t.key] = N[t.key] + fert;
  }
  return { N, V, calcN, opti, L, fert };
}

// ---- Tableau de décision de l'Optimakina (réglages) -------------------------------------------
// Pour chaque génération : réussite sans et avec Optimakina (parents au niveau standard), et pour chaque type
// le gain attendu de l'Optimakina comparé à son prix.
// Coût d'utiliser un parent : sa valeur, ou avec recyclage la moitié (plus le carburant du clone rendu)
export const parentUse = (settings, V, x, fert) => settings.recycle === false ? V[x] : 0.5 * V[x] + 0.5 * fert;
export function optiTable(settings, sp) {
  const T = typeValues(sp, settings), { V, L } = T, fert = lotCost(settings).perMount;
  const use = x => parentUse(settings, V, x, fert);
  const med = a => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor((b.length - 1) / 2)] : 0; };
  const rows = [];
  for (let g = 2; g <= 10; g++) {
    const ts = TYPES_BY_SP[sp].filter(t => t.gen === g);
    if (!ts.length) continue;
    const price = optiPrice(settings, sp, g), markup = markupFor(settings, g);
    const items = ts.map(t => {
      let best = null;
      for (const [a, b] of t.recipes) {
        const c = optiChoice({ gen: g, p0: genProb(settings, g), parentsValue: use(a) + use(b), price, fert, markup });
        const cost = c.use ? c.costYes : c.costNo;
        if (!best || cost < best.cost) best = { ...c, cost, recipe: [a, b] };
      }
      // gain d'une Animakina sur un accouplement où le sexe compte (même règle qu'à l'accouplement)
      const animaSaving = best.p0 * 0.5 * best.redo * (1 + Math.max(0, markup) / 100);
      return { k: t.key, ...best, animaSaving, N: T.N[t.key], calcN: T.calcN[t.key], over: settings.priceOverride?.[t.key] != null };
    });
    rows.push({ gen: g, p0: items[0].p0, p1: items[0].p1, price, markup, items, nUse: items.filter(i => i.use).length, redo: med(items.map(i => i.redo)), saving: med(items.map(i => i.saving)), animaSaving: med(items.map(i => i.animaSaving)), animaPrice: animaPrice(settings, sp, g),
      costNo: med(items.map(i => i.costNo)), costYes: med(items.map(i => i.costYes)), N: med(items.map(i => i.N)), pOver: settings.genProb?.[g] != null });
  }
  return { L, rows, fert };
}

// ---- Plan global : cibles, besoins, captures --------------------------------------------
// Part des cibles (types pas encore créés dans l'horizon), remonte les recettes jusqu'à l'inventaire,
// et en déduit ce qu'il faut faire naître, rendre fécond ou capturer.
export function buildPlan(state) {
  const s = state.settings, sp = s.species, H = Math.max(1, s.horizon || 3);
  const created = state.created || {};
  const types = TYPES_BY_SP[sp];
  const inv = inventory(state, sp);
  const { V, opti, L } = typeValues(sp, s);
  const pStd = k => Math.min(1, genProb(s, TYPES[k].gen) + (opti[k] ? OPTI_BONUS : 0));
  const uncreated = types.filter(t => !created[t.key]);
  const g0 = uncreated.length ? Math.min(...uncreated.map(t => t.gen)) : null;
  const targets = g0 == null ? [] : uncreated.filter(t => t.gen <= g0 + H - 1).sort((a, b) => b.gen - a.gen).map(t => t.key);

  // ---- Plan en couples (refonte du 05/12) ------------------------------------------------------
  // On part des cibles et on descend génération par génération. Pour faire naître b montures d'un type, on
  // prévoit n couples, le plus petit n qui donne au moins b naissances avec une probabilité ≥ confiance.
  // Chaque couple = un mâle d'un parent × une femelle de l'autre (ou l'inverse), pris d'abord dans le stock réel
  // (fécondes, en enclos, fertiles de l'étable : jamais les stériles ni les clones à venir), sexe compris.
  // Ce qui manque devient une demande de naissance (avec son sexe) sur le type parent, ou une capture en gen 1.
  const conf = Math.min(0.99, Math.max(0.5, s.planConf ?? 0.8));
  const recycle = s.recycle !== false;
  const allocated = {}, fromSterile = {}, jobs = {}, attempts = {}, capture = {}, captureSex = {}, prio = {}, recipeOf = {}, sexBirths = {};
  const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
  const reserved = new Set();
  // stock : fécondes d'abord (prêtes), puis en enclos, puis l'étable
  const rank = m => m.state === 'feconde' ? 0 : m.loc ? 1 : 2;
  const pool = {};
  for (const m of [...state.mounts].sort((x, y) => rank(x) - rank(y) || (y.level || 1) - (x.level || 1))) {
    if (TYPES[m.type]?.sp !== sp || m.state === 'sterile') continue;
    if (atySpecial(m)) continue;          // lignée atypique utile : ses bébés partent ailleurs (voir outcomes)
    ((pool[m.type] ||= { M: [], F: [] })[m.sex] ||= []).push(m);
  }
  const has = (k, sx) => (pool[k]?.[sx]?.length || 0);
  // `late` : pour un couple dont le partenaire reste à faire naître, l'accouplement est loin : on prend la monture
  // la moins prête (étable) et on laisse les fécondes aux accouplements faisables tout de suite
  const takeM = (k, sx, late = false) => { const m = late ? pool[k][sx].pop() : pool[k][sx].shift(); reserved.add(m.id); add(allocated, k, 1); return m; };
  const demand = {};                                     // k -> { M, F, any } : naissances ou captures à prévoir
  const want = (k, sx, root) => { prio[k] = Math.max(prio[k] || 0, root); (demand[k] ||= { M: 0, F: 0, any: 0 })[sx || 'any']++; };
  const opp = sx => sx === 'M' ? 'F' : 'M';
  const couplesFor = (b, p) => {
    if (b <= 0) return 0;
    if (p >= 1) return b;
    for (let n = b; n < b * 20 + 20; n++) {
      // P(au moins b réussites sur n)
      let q = 0, c = 1;
      for (let i = 0; i <= n; i++) { if (i >= b) q += c * p ** i * (1 - p) ** (n - i); c = c * (n - i) / (i + 1); }
      if (q >= conf) return n;
    }
    return Math.ceil(b / p);
  };
  // recette : celle qui forme le plus de couples (ou de demi-couples) avec le stock, puis la moins chère
  const formable = ([A, B]) => A === B ? Math.min(has(A, 'M'), has(A, 'F')) : Math.min(has(A, 'M'), has(B, 'F')) + Math.min(has(A, 'F'), has(B, 'M'));
  const half = ([A, B]) => has(A, 'M') + has(A, 'F') + has(B, 'M') + has(B, 'F');
  // « faisabilité » d'un type avec le stock actuel, en descendant les recettes : 1 s'il est en stock, sinon
  // la meilleure de ses recettes (la moyenne de ses deux parents, un peu moins à chaque génération descendue).
  // Ainsi, sans aucun gen 2, un Roux passera par Doré et Pourpre × Doré et Ebène si tu n'as pas d'Indigo.
  const ready = (x, d, seen = new Set()) => {
    if (has(x, 'M') + has(x, 'F') > 0) return 1;
    if (TYPES[x].gen === 1 || d <= 0 || seen.has(x)) return 0;
    const s2 = new Set(seen).add(x);
    return 0.9 * Math.max(0, ...TYPES[x].recipes.map(([A, B]) => (ready(A, d - 1, s2) + ready(B, d - 1, s2)) / 2));
  };
  const feas = ([A, B]) => ready(A, 3) + ready(B, 3);
  const bestRecipe = k => [...TYPES[k].recipes].sort((x, y) => formable(y) - formable(x) || half(y) - half(x) || feas(y) - feas(x) || (V[x[0]] + V[x[1]]) - (V[y[0]] + V[y[1]]))[0];
  // Ce qui manque après le stock : chaque accouplement (réussi ou non) laisse deux stériles, qui donnent un clone
  // de l'un des deux parents. Ces clones n'existent pas encore : ils ne comptent pas dans le stock, mais avec le
  // clonage ils couvrent environ la moitié des parents qui manquent. On ne prévoit donc qu'une naissance sur deux.
  // Chaque couple choisit sa recette : toutes les recettes d'un type sont permises (un Roux peut se faire avec
  // Doré et Pourpre × Doré et Indigo, Doré et Orchidée × Doré et Ebène, etc.). D'abord un couple complet déjà en
  // stock, puis un parent en stock dont on prévoit le partenaire, sinon la recette la moins chère.
  const recipesUsed = {}, couples = {}, usedFor = {}, deferred = [];
  // état d'un parent dans un couple prévu : prêt (féconde), en enclos, dans l'étable (à rendre féconde), à faire naître
  const stOf = m => m ? (m.state === 'feconde' ? 'pret' : m.loc ? 'enclos' : 'etable') : 'naitre';
  const worst = (a, b) => ['naitre', 'etable', 'enclos', 'pret'].find(x => x === a || x === b);
  const requireCouples = (k, n, root) => {
    const miss = {}, used = (recipesUsed[k] ||= {});
    const want = (t, sx) => { prio[t] = Math.max(prio[t] || 0, root); const o = (miss[t] ||= { M: 0, F: 0 }); o[sx]++; };
    // à quoi servira chaque parent : un couple de k = une monture de chaque parent
    const note = (r, ma = null, mb = null, sa = null, sb = null) => {
      const key = r.join('+'); used[key] = (used[key] || 0) + 1;
      for (const t of r) add((usedFor[t] ||= {}), k, 1);
      (couples[k] ||= []).push({ r, a: ma?.id ?? null, b: mb?.id ?? null, sa, sb, st: worst(stOf(ma), stOf(mb)) });
    };
    for (let i = 0; i < n; i++) {
      const rs = TYPES[k].recipes;
      // 1. un couple complet dans le stock, la recette où il reste le plus de montures
      const fulls = rs.flatMap(([A, B]) => (A === B ? [['M', 'F']] : [['M', 'F'], ['F', 'M']]).filter(([x, y]) => has(A, x) && has(B, y)).map(([x, y]) => ({ A, B, x, y, left: has(A, x) + has(B, y) })));
      const full = fulls.sort((p, q) => q.left - p.left)[0];
      if (full) { const ma = takeM(full.A, full.x), mb = takeM(full.B, full.y); note([full.A, full.B], ma, mb, full.x, full.y); continue; }
      // 2. un seul parent en stock : on prévoit son partenaire, du sexe opposé (le partenaire le moins cher)
      const ones = rs.flatMap(([A, B]) => [[A, B], [B, A]].flatMap(([t, o]) => ['M', 'F'].filter(x => has(t, x)).map(x => ({ t, o, x, r: [A, B], left: has(t, x) }))));
      const one = ones.sort((p, q) => q.left - p.left || (V[p.o] || 0) - (V[q.o] || 0))[0];
      if (one) {
        // parent gen 1 : on ne le réserve qu'à la fin, pour laisser d'abord le stock aux accouplements faisables
        // tout de suite (gen 2) ; s'il n'en reste plus, il faudra le capturer
        if (TYPES[one.t].gen === 1) { want(one.o, opp(one.x)); note(one.r, null, null, ...(one.r[0] === one.t ? [one.x, opp(one.x)] : [opp(one.x), one.x])); deferred.push({ t: one.t, x: one.x, c: couples[k].at(-1), first: one.r[0] === one.t, root }); continue; }
        const m = takeM(one.t, one.x, true); want(one.o, opp(one.x)); note(one.r, one.r[0] === one.t ? m : null, one.r[0] === one.t ? null : m, ...(one.r[0] === one.t ? [one.x, opp(one.x)] : [opp(one.x), one.x])); continue;
      }
      // 3. rien : les deux parents à prévoir, sexes alternés, avec la recette la moins chère
      const [A, B] = bestRecipe(k), sx = i % 2 ? 'F' : 'M';
      want(A, sx); want(B, opp(sx)); note([A, B], null, null, sx, opp(sx));
    }
    // recette affichée : la plus utilisée
    const top = Object.entries(used).sort((p, q) => q[1] - p[1])[0];
    if (top) recipeOf[k] = top[0].split('+');
    const f = recycle ? 0.5 : 1;
    for (const [t, o] of Object.entries(miss)) {
      const d = (demand[t] ||= { M: 0, F: 0, any: 0 });
      // arrondi sur le total, puis réparti : arrondir chaque sexe séparément ajoutait parfois une naissance
      // (3 ♂ + 3 ♀ → 2 + 2 au lieu de 3), et le plan sautait d'un cran au moindre changement de sexe
      const H = Math.ceil((o.M + o.F) * f);
      let m = Math.floor(o.M * f), fe = Math.floor(o.F * f);
      while (m + fe < H) { if (o.M * f - m >= o.F * f - fe && m < o.M) m++; else if (fe < o.F) fe++; else m++; }
      d.M += m; d.F += fe;
    }
  };
  for (const k of targets) want(k, null, TYPES[k].gen);
  const gens = [...new Set(types.map(t => t.gen))].sort((a, b) => b - a);
  // Compléter d'abord la génération en cours : ses types encore jamais obtenus réservent leurs parents avant
  // la chaîne des générations suivantes (sinon les Amandes et les Roux partent tous vers la G5 et la G6, et les
  // G4 manquantes restent sans parents)
  const g0Done = new Set();
  const process = (k, g) => {
    const d = demand[k];
    // une cible qui sert aussi de parent : sa naissance est déjà comprise dans celles des parents
    if (targets.includes(k) && d.M + d.F > 0 && d.any > 0) d.any--;
    // déjà traitée en premier (génération en cours) : une naissance est déjà prévue
    if (g0Done.has(k) && d.M + d.F > 0) { if (d.M >= d.F) d.M--; else d.F--; }
    // le stock d'abord (sexe demandé, puis n'importe lequel)
    for (const sx of ['M', 'F']) while (d[sx] > 0 && has(k, sx)) { takeM(k, sx); d[sx]--; }
    while (d.any > 0 && (has(k, 'M') || has(k, 'F'))) { takeM(k, has(k, 'M') >= has(k, 'F') ? 'M' : 'F'); d.any--; }
    const b = d.M + d.F + d.any;
    if (b <= 0) return;
    const sb = sexBirths[k] ||= { M: 0, F: 0, any: 0 };
    sb.M += d.M; sb.F += d.F; sb.any += d.any;
    if (g === 1) { add(capture, k, b); captureSex[k] = { M: d.M + Math.ceil(d.any / 2), F: d.F + Math.floor(d.any / 2) }; return; }
    const n = couplesFor(b, pStd(k));
    add(jobs, k, b); add(attempts, k, n);
    requireCouples(k, n, prio[k] || g);
  };
  for (const k of targets.filter(k => TYPES[k].gen === g0 && TYPES[k].gen >= 2)) {
    process(k, TYPES[k].gen);
    demand[k] = { M: 0, F: 0, any: 0 };
    g0Done.add(k);
  }
  for (const g of gens) {
    if (g === 1) for (const d of deferred) {
      if (has(d.t, d.x)) { const m = takeM(d.t, d.x, true); d.c[d.first ? 'a' : 'b'] = m.id; d.c.st = worst(stOf(m), 'naitre'); }
      else { prio[d.t] = Math.max(prio[d.t] || 0, d.root); (demand[d.t] ||= { M: 0, F: 0, any: 0 })[d.x]++; }
    }
    const ks = Object.keys(demand).filter(k => TYPES[k].gen === g).sort((a, b) => (prio[b] || 0) - (prio[a] || 0));
    for (const k of ks) process(k, g);
  }
  // Gen 2 et plus « à garder sous la main » : parents dans n'importe quelle recette d'une cible ou d'un type
  // que le plan fait naître, même si la recette retenue en prend une autre
  const potential = {};
  for (const k of new Set([...targets, ...Object.keys(jobs)])) for (const r of TYPES[k].recipes) for (const x of r) if (TYPES[x].gen >= 2) potential[x] = true;
  // Montures de l'étable à rendre fécondes en priorité : ce qui est réservé, moins ce qui est déjà fécond ou en enclos
  // montures de l'étable réservées par le plan : celles à rendre fécondes (les lots les prennent en priorité)
  const fromEtable = {};
  for (const m of state.mounts) if (reserved.has(m.id) && m.state === 'fertile' && !m.loc) add(fromEtable, m.type, 1);
  // montures manquantes de chaque type par sexe : places des couples prévus par sexe, moins le stock réservé
  // de ce sexe ; une cible qui ne sert de parent à rien compte pour une, de sexe indifférent
  const missSex = {};
  for (const t of types) {
    const k = t.key, slots = { M: 0, F: 0 };
    for (const list of Object.values(couples)) for (const x of list) {
      if (x.r[0] === k && x.sa) slots[x.sa]++;
      if (x.r[1] === k && x.sb) slots[x.sb]++;
    }
    const rest = Object.values(usedFor[k] || {}).reduce((a, b) => a + b, 0) || (targets.includes(k) ? 1 : 0);
    if (!rest) continue;
    const have = { M: 0, F: 0 };
    for (const m of state.mounts) if (m.type === k && reserved.has(m.id)) have[m.sex]++;
    const o = { F: Math.max(0, slots.F - have.F), M: Math.max(0, slots.M - have.M) };
    o.any = Math.max(0, rest - slots.M - slots.F - Math.max(0, have.F - slots.F) - Math.max(0, have.M - slots.M));
    o.stock = rest - o.F - o.M - o.any;
    missSex[k] = o;
  }
  return { sp, g0, H, conf, targets, jobs, attempts, capture, captureSex, allocated, fromSterile, recycle, prio, fromEtable, recipeOf, recipesUsed, couples, usedFor, V, opti, L, inv, pStd, potential, reserved, sexBirths, missSex };
}

// ---- Choix des lots -------------------------------------------------------------------------
// Pour chaque enclos vide : la bande de sérénité qui couvre le plus de besoins prioritaires.
export function chooseLots(state, plan, enclosNs) {
  // espèce de la stratégie uniquement : le panachage se fait à la main dans l'enclos
  const pool = state.mounts.filter(m => m.state === 'fertile' && !m.loc && m.band != null && TYPES[m.type]?.sp === plan.sp);
  const used = new Set();
  const needLeft = { ...plan.fromEtable };
  const sexAhead = {};
  for (const [k, c] of Object.entries(plan.inv)) sexAhead[k] = { M: c.feconde.M + c.lot.M, F: c.feconde.F + c.lot.F };
  // Partenaires de fécondes qui attendent : dans un couple prévu, l'un est déjà féconde et l'autre attend en
  // étable. Les rendre fécondes d'abord, sinon la féconde reste immobilisée sans accouplement possible.
  const byId = new Map(state.mounts.map(m => [m.id, m]));
  const ready = m => m && m.state === 'feconde' && !m.loc;
  const partners = new Set();
  for (const [k, list] of Object.entries(plan.couples || {})) for (const x of list) {
    const a = byId.get(x.a), b = byId.get(x.b);
    if (ready(a) && b && b.state === 'fertile' && !b.loc) partners.add(b.id);
    if (ready(b) && a && a.state === 'fertile' && !a.loc) partners.add(a.id);
    // parents prévus pour un type qui manque encore à la génération en cours : à rendre fécondes en premier aussi
    if (TYPES[k].gen === plan.g0 && !(state.created || {})[k]) for (const m of [a, b]) if (m && m.state === 'fertile' && !m.loc) partners.add(m.id);
  }
  // atypiques : elles-mêmes, et leur meilleur partenaire s'il n'y en a pas déjà un de fécond (priorité la plus haute)
  const atyIds = new Set();
  const free = state.mounts.filter(m => !m.loc && m.state !== 'sterile' && TYPES[m.type]?.sp === plan.sp);
  for (const m of free.filter(atySpecial)) {
    const best = atyBest(state, plan, { ...m, level: m.level || 1 }, free.map(o => ({ ...o, level: Math.max(o.level || 1, 60) })));
    if (!best) continue;
    if (m.state === 'fertile') { partners.add(m.id); atyIds.add(m.id); }
    if (best.o.state === 'fertile') { partners.add(best.o.id); atyIds.add(best.o.id); }
  }
  const out = [];
  for (const n of enclosNs) {
    let best = null;
    for (const b of BANDS) {
      const cand = pool.filter(m => !used.has(m.id) && m.band === b.id);
      if (!cand.length) continue;
      const byType = {};
      for (const m of cand) (byType[m.type] ||= []).push(m);
      // ordre : utiles gen 2+ (la plus haute génération d'abord), puis gen 2+ « à garder » (2 par type au plus,
      // un de chaque sexe si possible), puis gen 1 utiles ; le reste complète l'enclos, plus haute génération d'abord
      const byPrio = (x, y) => (plan.prio[y] || 0) - (plan.prio[x] || 0) || TYPES[y].gen - TYPES[x].gen;
      const useful = Object.keys(byType).filter(k => (needLeft[k] || 0) > 0);
      const tiers = [
        ...useful.filter(k => TYPES[k].gen >= 2).sort(byPrio).map(k => [k, needLeft[k], 1 + (plan.prio[k] || 0) / 10]),
        ...Object.keys(byType).filter(k => TYPES[k].gen >= 2 && plan.potential?.[k] && !(needLeft[k] > 0))
          .sort((x, y) => TYPES[y].gen - TYPES[x].gen).map(k => [k, 2, 0.5]),
        ...useful.filter(k => TYPES[k].gen === 1).sort(byPrio).map(k => [k, needLeft[k], 1 + (plan.prio[k] || 0) / 10]),
      ];
      const pick = [], sx = {};
      let score = 0;
      const nl = {};
      for (const m of cand.filter(m => partners.has(m.id)).sort((x, y) => atyIds.has(y.id) - atyIds.has(x.id)).slice(0, 10)) {
        pick.push(m); score += atyIds.has(m.id) ? 40 : 20; nl[m.type] = (nl[m.type] || 0) + 1;
        (sx[m.type] ||= { ...(sexAhead[m.type] || { M: 0, F: 0 }) })[m.sex]++;
      }
      for (const [k, need0, w] of tiers) {
        const list = byType[k].filter(m => !pick.includes(m)), need = need0 - (nl[k] || 0);
        if (need <= 0) continue;
        const want = Math.min(need, list.length, 10 - pick.length);
        const cnt = { ...(sx[k] || sexAhead[k] || { M: 0, F: 0 }) };
        const rem = { M: list.filter(m => m.sex === 'M'), F: list.filter(m => m.sex === 'F') };
        // montures réservées par le plan d'abord : elles ont le bon sexe pour former les couples prévus
        const res = list.filter(m => plan.reserved?.has(m.id));
        for (let i = 0; i < want; i++) {
          let m = res.shift();
          if (m) { rem[m.sex] = rem[m.sex].filter(x => x !== m); }
          else {
            const sex = (cnt.M <= cnt.F && rem.M.length) || !rem.F.length ? 'M' : 'F';
            m = rem[sex].shift();
          }
          if (!m) break;
          pick.push(m); cnt[m.sex]++; score += w;
        }
        sx[k] = cnt;
        if (pick.length >= 10) break;
      }
      if (!pick.length) continue;
      pick.partners = pick.filter(m => partners.has(m.id)).length;
      const fillers = cand.filter(m => !pick.includes(m))
        .sort((x, y) => (TYPES[x.type].sp === plan.sp ? 0 : 1) - (TYPES[y.type].sp === plan.sp ? 0 : 1) || TYPES[y.type].gen - TYPES[x.type].gen);
      const fill = fillers.slice(0, 10 - pick.length);
      score += fill.length * 0.05;
      if (!best || score > best.score) best = { n, band: b.id, score, ids: [...pick, ...fill].map(m => m.id), needed: pick.length, partners: pick.partners, sx };
    }
    if (!best) { out.push({ n, band: null, ids: [] }); continue; }
    for (const id of best.ids) used.add(id);
    for (const m of state.mounts.filter(m => best.ids.includes(m.id))) {
      if ((needLeft[m.type] || 0) > 0) needLeft[m.type]--;
      (sexAhead[m.type] ||= { M: 0, F: 0 })[m.sex]++;
    }
    out.push(best);
  }
  return out;
}
// Regroupe une liste d'ids en lignes « 3 × Doré ♂ »
export function summarize(state, ids) {
  const g = {};
  for (const m of state.mounts) if (ids.includes(m.id)) {
    const key = m.type + '/' + m.sex;
    (g[key] ||= { type: m.type, sex: m.sex, gen: TYPES[m.type].gen, n: 0 }).n++;
  }
  // ordre de l'application : génération, type, sexe (♀ puis ♂)
  return Object.values(g).sort((a, b) => a.gen - b.gen || gameNameCmp(TYPES[a.type].name, TYPES[b.type].name) || a.sex.localeCompare(b.sex));
}

// ---- Accouplements ----------------------------------------------------------------------------
// ---- Bébés possibles d'un accouplement, d'après la généalogie --------------------------------------------
// Règle observée en jeu : on prend la génération la plus haute parmi les deux montures et leurs parents (GX).
// La cible est la génération GX+1, avec la chance habituelle (niveaux, Optimakina). Elle se partage entre les
// croisements « un type côté A × un type côté B » qui donnent une GX+1, au prorata du nombre de croisements qui
// mènent à chacune. Le reste part dans « Autres » (parents, ancêtres, croisements plus bas).
// Parents inconnus (monture capturée, clonée ou antérieure à la généalogie) : on suppose une lignée normale.
export const knownParents = m => (Array.isArray(m?.parents) ? m.parents.filter(k => TYPES[k]) : []);
// parents connus, sinon ceux de la recette quand le type n'en a qu'une (lignée normale)
const parentsOf = m => { const k = knownParents(m); if (k.length) return k; const r = TYPES[m.type]?.recipes; return r?.length === 1 ? [...r[0]] : []; };
export const isAtypical = m => knownParents(m).some(k => TYPES[k].gen >= (TYPES[m.type]?.gen ?? 99));
export function outcomes(a, b, opti = false) {
  const A = [a.type, ...parentsOf(a)], B = [b.type, ...parentsOf(b)];
  const GX = Math.max(...[...A, ...B].map(k => TYPES[k].gen));
  const w = {};
  for (const x of A) for (const y of B) for (const k of childrenOf(x, y)) if (TYPES[k].gen === GX + 1) w[k] = (w[k] || 0) + 1;
  const p = prob(a.level, b.level, opti);
  let tot = Object.values(w).reduce((s, n) => s + n, 0), unsure = false;
  if (!tot) {                                    // aucun croisement n'atteint GX+1 : cas non vérifié en jeu
    for (const k of childrenOf(a.type, b.type)) w[k] = 1;
    tot = Object.keys(w).length; unsure = true;
  }
  const list = Object.entries(w).map(([k, n]) => ({ k, p: p * n / tot })).sort((x, y) => y.p - x.p);
  return { gen: list.length ? TYPES[list[0].k].gen : GX + 1, p, list, unsure, atypical: isAtypical(a) || isAtypical(b) };
}
// Gain attendu d'un accouplement : chance de chaque bébé × sa valeur (bonus si le type n'a jamais été obtenu),
// moins la valeur du partenaire consommé. Pour une atypique, le meilleur partenaire parmi `cands` (sexe opposé).
// Valeur attendue d'un accouplement : chance de chaque bébé × sa valeur (bonus 1,5 pour un type jamais obtenu),
// moins la valeur du partenaire consommé
function coupleValue(state, plan, m, o) {
  const s = state.settings, fert = lotCost(s).perMount, V = plan.V || {};
  const oc = outcomes(m, o);
  let g = 0, top = null;
  if (!oc.unsure) for (const x of oc.list) {
    const val = x.p * (V[x.k] || 0) * ((state.created || {})[x.k] ? 1 : 1.5);
    g += val;
    if (!top || val > top.val) top = { k: x.k, val };
  }
  return { g: g - parentUse(s, V, o.type, fert), oc, k: top?.k };
}
// La même monture sans sa généalogie : ce que donnerait une monture ordinaire du même type
const plain = m => ({ type: m.type, sex: m.sex, level: m.level, state: m.state });
// Surplus d'une atypique avec un partenaire : son gain moins celui qu'aurait une monture ordinaire du même type
// avec ce partenaire (un accouplement que le plan peut faire sans elle). 0 si l'atypicité ne change rien.
export function atyGain(state, plan, m, o) {
  const a = coupleValue(state, plan, m, o), b = coupleValue(state, plan, plain(m), o);
  return { gain: a.g - Math.max(0, b.g), withAty: a.g, plain: Math.max(0, b.g), oc: a.oc, k: a.k };
}
export function atyBest(state, plan, m, cands) {
  let best = null;
  for (const o of cands) {
    if (o === m || o.id === m.id || o.sex === m.sex || TYPES[o.type]?.sp !== TYPES[m.type]?.sp || isAtypical(o)) continue;
    const r = atyGain(state, plan, m, o);
    if (!r.oc.list.length || r.oc.unsure) continue;
    if (!best || r.gain > best.gain) best = { ...r, o };
  }
  return best && best.gain > 0 ? best : null;
}
// Une atypique a-t-elle un intérêt propre ? Oui si, avec au moins un type de partenaire, elle donne un bébé
// qu'une monture ordinaire du même type ne donnerait pas (ou avec plus de chance). Sinon on la traite comme ordinaire.
export function atySpecial(m) {
  if (!isAtypical(m)) return false;
  const sp = TYPES[m.type]?.sp;
  for (const [t, T] of Object.entries(TYPES)) {
    if (T.sp !== sp) continue;
    const o = { type: t, level: 1 }, a = outcomes(m, o);
    if (a.unsure || !a.list.length) continue;
    const b = outcomes(plain(m), o), pb = b.unsure ? {} : Object.fromEntries(b.list.map(x => [x.k, x.p]));
    if (a.list.some(x => x.p > (pb[x.k] || 0) + 1e-9)) return true;
  }
  return false;
}

// Part de la cible dans les bébés de la génération visée (1 pour un accouplement normal)
export const shareOf = (a, b, k) => { const o = outcomes(a, b); const x = o.list.find(y => y.k === k); return x && o.p ? x.p / o.p : 0; };

// Un accouplement conseillé : réussite, makina, coût
function makeCouple(state, plan, k, pa, pb) {
  const s = state.settings, sp = plan.sp, gen = TYPES[k].gen;
  const fert = lotCost(s).perMount;
  const share = shareOf(pa, pb, k);
  const oc = optiChoice({ gen, L1: pa.level, L2: pb.level, parentsValue: parentUse(s, plan.V, pa.type, fert) + parentUse(s, plan.V, pb.type, fert), price: optiPrice(s, sp, gen), fert, markup: markupFor(s, gen), share });
  const mk = makinaChoice({ ...oc, price: optiPrice(s, sp, gen) }, sexNeed(state, plan, k), animaPrice(s, sp, gen), markupFor(s, gen));
  // une seule makina : si l'Animakina rapporte plus, l'Optimakina n'est plus conseillée
  return { target: k, gen, a: pa, b: pb, share, outcomes: outcomes(pa, pb), ...oc, use: mk.pick === 'opti', makina: mk, markup: markupFor(s, gen), price: optiPrice(s, sp, gen), optiName: `Optimakina ${capital(sp)} de Génération ${gen}` };
}

// Accouplements à faire avec les fécondes du moment, recalculés à chaque fois depuis la stratégie. Un parent
// rare va, un par un, à la cible à laquelle il manque le plus de montures : la répartition reste la même d'un
// calcul à l'autre quand un accouplement réussit comme prévu (14/14 avec 4 Amandes donne 2 + 2 ; après une
// réussite, 13/14 avec 3 Amandes donne 1 + 2), et elle s'adapte si un bébé n'a pas le sexe ou le type attendu.
export function pairings(state, plan) {
  const sp = plan.sp;
  const fec = state.mounts.filter(m => m.state === 'feconde' && !m.loc && TYPES[m.type]?.sp === sp)
    .sort((a, b) => (b.level || 1) - (a.level || 1));
  // Atypiques d'abord : hors de la stratégie globale, leurs accouplements passent avant la répartition normale
  // (le plan est recalculé après, il tient compte de leurs bébés). Partenaire : le meilleur gain attendu.
  const picks = [], usedAty = new Set();
  const spec = fec.filter(atySpecial), bestOf = new Map(spec.map(m => [m.id, atyBest(state, plan, m, fec)?.gain ?? 0]));
  for (const m of spec.sort((x, y) => bestOf.get(y.id) - bestOf.get(x.id))) {
    if (usedAty.has(m.id)) continue;
    const best = atyBest(state, plan, m, fec.filter(o => !usedAty.has(o.id)));
    if (!best) continue;
    usedAty.add(m.id); usedAty.add(best.o.id);
    const [pa, pb] = m.sex === 'M' ? [m, best.o] : [best.o, m];
    picks.push({ phase: -1, rank: -best.gain, k: best.k, a: pa, b: pb, gain: best.gain, det: { withAty: best.withAty, plain: best.plain } });
  }
  const byKS = {};
  for (const m of fec) if (!atySpecial(m) && !usedAty.has(m.id)) (byKS[m.type + '/' + m.sex] ||= []).push(m);
  const take = (k, sex) => byKS[k + '/' + sex]?.[0];
  const cands = [];
  for (const [k, att] of Object.entries(plan.attempts)) {
    const t = TYPES[k];
    const want = Math.max(1, Math.round(att));
    for (const r of t.recipes) cands.push({ k, r, want, score: (plan.prio[k] || 0) * 10 + ((state.created || {})[k] ? 0 : 5) + t.gen });
  }
  cands.sort((a, b) => b.score - a.score);
  // D'abord compléter la première génération incomplète : pour chaque type encore jamais obtenu de cette
  // génération, assez d'essais pour en avoir un (au niveau de confiance du plan), avant le reste
  const conf = plan.conf ?? 0.8;
  const nOne = k => { const p = Math.max(0.01, Math.min(1, plan.pStd?.(k) ?? 0.5)); return p >= 1 ? 1 : Math.max(1, Math.ceil(Math.log(1 - conf) / Math.log(1 - p))); };
  const first = cands.filter(c => TYPES[c.k].gen === plan.g0 && !(state.created || {})[c.k])
    .map(c => ({ ...c, want: Math.min(c.want, nOne(c.k)) }))
    .sort((a, b) => TYPES[a.k].name.localeCompare(TYPES[b.k].name) || b.score - a.score);
  // Répartition des fécondes : à chaque pas, l'accouplement possible dont la cible manque le plus (manquantes de
  // la stratégie moins ce qui est déjà attribué) ; à égalité, la plus prioritaire. Puis regroupement par cible.
  const missing = k => { const o = plan.missSex?.[k]; return o ? o.F + o.M + o.any : null; };
  const done = {};
  for (const [phase, list] of [[0, first], [1, cands]]) {
    for (;;) {
      let best = null;
      for (const c of list) {
        if ((done[c.k] || 0) >= c.want) continue;
        const [a, b] = c.r;
        let pa = null, pb = null;
        for (const [sa, sb] of [['M', 'F'], ['F', 'M']]) {
          const x = take(a, sa), y = take(b, sb);
          if (x && y) { pa = x; pb = y; break; }
        }
        if (!pa) continue;
        const left = (missing(c.k) ?? c.want) - (done[c.k] || 0);
        if (!best || left > best.left) best = { c, pa, pb, left };
      }
      if (!best) break;
      const { c, pa, pb } = best;
      byKS[pa.type + '/' + pa.sex].shift(); byKS[pb.type + '/' + pb.sex].shift();
      done[c.k] = (done[c.k] || 0) + 1;
      picks.push({ phase, rank: list.findIndex(x => x.k === c.k) * 1000 + list.indexOf(c), k: c.k, a: pa, b: pb });
    }
  }
  picks.sort((x, y) => x.phase - y.phase || x.rank - y.rank);
  const couples = picks.map(p => ({ ...makeCouple(state, plan, p.k, p.a, p.b), ...(p.gain != null ? { atyGain: p.gain, atyDet: p.det } : {}) }));
  const usedIds = new Set(couples.flatMap(c => [c.a.id, c.b.id]));
  return { couples, idle: fec.filter(m => !usedIds.has(m.id)) };
}
const capital = s => s[0].toUpperCase() + s.slice(1);
export const childrenOf = (a, b) => CHILDREN_OF[pairId(a, b)] || [];

// ---- Clonage ----------------------------------------------------------------------------------
// Deux stériles de même génération donnent une monture fertile, l'une des deux au hasard.
// Paires de stériles de même génération (espèce de la stratégie). Une paire est utile si l'un des deux types
// sert au plan : à faire naître (jobs), à capturer, ou déjà compté sur un clone (fromSterile, avec le recyclage).
// Toutes les paires sont renvoyées, les utiles d'abord (useful), pour pouvoir expliquer pourquoi rien n'est conseillé.
export function cloneSuggestions(state, plan) {
  const sp = plan.sp;
  const demand = k => (plan.jobs[k] || 0) + (plan.capture[k] || 0);
  const useful = k => (demand(k) > 1e-6 ? plan.V[k] || 1 : 0);
  const st = state.mounts.filter(m => m.state === 'sterile' && !m.loc && TYPES[m.type]?.sp === sp);
  const byGen = {};
  for (const m of st) (byGen[TYPES[m.type].gen] ||= []).push(m);
  // Appariement stable : il ne dépend que des stériles présentes, pas du plan, pour que les autres paires ne
  // bougent pas quand on en fait une. D'abord même type et même sexe (résultat certain), puis même type,
  // puis les restes deux à deux par ordre alphabétique.
  const nm = m => TYPES[m.type].name;
  const byName = (x, y) => gameNameCmp(nm(x), nm(y)) || x.sex.localeCompare(y.sex) || x.id - y.id;
  const out = [];
  const push = (a, b) => {
    if (byName(b, a) < 0) [a, b] = [b, a];
    const value = (useful(a.type) + useful(b.type)) / 2;
    out.push({ a, b, value, useful: value > 0, gen: TYPES[a.type].gen, both: useful(a.type) > 0 && useful(b.type) > 0 });
  };
  for (const list of Object.values(byGen)) {
    const rest = [];
    const byType = {};
    for (const m of [...list].sort(byName)) (byType[m.type] ||= []).push(m);
    for (const ms of Object.values(byType)) {
      const F = ms.filter(m => m.sex === 'F'), M = ms.filter(m => m.sex === 'M');
      while (F.length >= 2) push(F.shift(), F.shift());
      while (M.length >= 2) push(M.shift(), M.shift());
      if (F.length && M.length) push(F.shift(), M.shift());
      rest.push(...F, ...M);
    }
    rest.sort(byName);
    while (rest.length >= 2) push(rest.shift(), rest.shift());
  }
  return out.sort((x, y) => (y.useful - x.useful) || y.gen - x.gen || byName(x.a, y.a) || byName(x.b, y.b));
}

// ---- Cibles et arbre (onglet Lignées) -----------------------------------------------------
export function tree(plan, state, k, depth = 0, seen = new Set()) {
  const t = TYPES[k], c = plan.inv[k];
  const node = {
    k, gen: t.gen, created: !!(state.created || {})[k],
    etable: tot(c?.etable), lot: tot(c?.lot), feconde: tot(c?.feconde), sterile: tot(c?.sterile),
    jobs: plan.jobs[k] || 0, attempts: plan.attempts[k] || 0, capture: plan.capture[k] || 0, children: [],
  };
  const r = plan.recipeOf[k];
  if (r && depth < 8 && !seen.has(k)) {
    const s2 = new Set(seen); s2.add(k);
    node.children = r.map(x => tree(plan, state, x, depth + 1, s2));
  }
  // autres recettes utilisées pour une partie des couples
  const key = r?.join('+');
  node.alts = Object.entries(plan.recipesUsed?.[k] || {}).filter(([kk]) => kk !== key).map(([kk, n]) => ({ r: kk.split('+'), n }));
  node.main = key ? plan.recipesUsed?.[k]?.[key] || 0 : 0;
  return node;
}
