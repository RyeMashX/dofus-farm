// Moteur d'élevage : logique pure (pas de DOM), testée dans test/engine.test.js.
import {
  TYPES, TYPES_BY_SP, BANDS, bandOf, FERT_MAX, XP_TIERS, FUELS, SIZES,
  OPTI_BONUS, OPTI_PRICES_DEFAULT, pairId, CHILDREN_OF,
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
  let rest = Math.max(0, Math.round(points / 2000) * 2000);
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

// Niveau atteint par un lot standard : deux étapes d'XP de 12 h avec la jauge remplie au plafond du carburant
export function stdLot(settings) {
  const cap = FUELS[settings.xpFuel]?.cap ?? FUELS.philtre.cap;
  const xp = 2 * cap;                              // XP des étapes 1 et 3, jauge vidée à chaque fois
  return { xp, level: levelFromXp(xp) };
}

// ---- Coût d'un lot standard à partir des prix (Gigantesques, 10 000 points) --------------------
// Fécondité : 60 000 points + décalage moyen (4 000) + marge moyenne de la Bleue (2 000), en Extraits.
// XP : deux recharges complètes de la jauge (vidée à chaque étape d'XP), réparties par carburant selon le tier.
export function lotCost(settings) {
  const pr = settings.prices || {};
  const per = f => (pr[f] ?? 0) / 10000;
  const cap = FUELS[settings.xpFuel]?.cap ?? FUELS.philtre.cap;
  const pts = { extrait: 66000, philtre: 0, potion: 0, elixir: 0 };
  const bands = [['elixir', 180000], ['potion', 140000], ['philtre', 80000], ['extrait', 0]];
  let lvl = cap, t = Infinity;
  while (lvl > 0) {
    const [floor, r] = XP_TIERS.find(([f]) => lvl > f);
    const dt = Math.min(t, (lvl - floor) / r), used = dt * r;
    pts[bands.find(([, f]) => floor === f)[0]] += 2 * used;
    lvl -= used; t -= dt;
  }
  const total = Object.entries(pts).reduce((s, [f, p]) => s + p * per(f), 0);
  return { pts, total, perMount: total / 10 };
}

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

// ---- Jauges de l'enclos (hors XP) -----------------------------------------------------------
// enc.g[g] = { v, at } : valeur v connue à l'instant at. Une jauge active dans l'étape en cours se vide
// (1 point par seconde en tier 1) ; une jauge inactive garde sa valeur. Sans enregistrement (lots anciens),
// la jauge active vaut la dose de l'étape au départ de l'étape.
export const FERT_GAUGES = ['E', 'M', 'A', 'S+', 'S-'];
// Jauges actives (2 au plus, XP comprise) : choix manuel s'il existe, sinon celles de l'étape en cours
export const MAX_ACTIVE = 2;
export function activeSet(enc) {
  if (enc.active) return enc.active;
  if (!enc.lot) return [];
  return lotSteps(enc.lot.band)[enc.lot.step - 1].gauges.map(g => g.g);
}
export const xpActive = enc => activeSet(enc).includes('XP');
// Les jauges ne se vident que s'il y a des montures dans l'enclos
export function activeGauges(enc) {
  if (!enc.lot) return [];
  return activeSet(enc).filter(g => g !== 'XP');
}
export function gaugeRec(enc, g) {
  if (enc.g?.[g]) return enc.g[g];
  if (!enc.lot) return { v: 0, at: 0 };
  const d = lotSteps(enc.lot.band)[enc.lot.step - 1].gauges.find(x => x.g === g);
  return d ? { v: d.dose, at: enc.lot.stepStart } : { v: 0, at: 0 };
}
export function gaugeNow(enc, g, now) {
  const r = gaugeRec(enc, g);
  return activeGauges(enc).includes(g) ? xpDrain(r.v, Math.max(0, (now - r.at) / 1000)).level : r.v;
}
// Heure à laquelle les jauges actives de l'étape seront vides (l'étape est alors terminée)
function gaugesEmptyAt(enc) {
  const act = activeGauges(enc);
  if (!act.length) return null;
  return Math.max(...act.map(g => { const r = gaugeRec(enc, g); return r.at + xpTimeFor(r.v, r.v) * 1000; }));
}

// État de l'étape en cours d'un enclos
export function stepStatus(enc, now, settings) {
  const lot = enc.lot;
  if (!lot) return null;
  const steps = lotSteps(lot.band), st = steps[lot.step - 1];
  const elapsed = (now - lot.stepStart) / 1000;
  const readyAt = gaugesEmptyAt(enc) ?? lot.stepStart + st.dur * 1000;
  const fertDone = now >= readyAt;
  const out = { step: lot.step, st, elapsed, fertDone, readyAt, remaining: Math.max(0, (readyAt - now) / 1000) };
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
// Avancement estimé d'un lot : jauges des montures (la plus lente du lot), sérénité, jauge XP de l'enclos.
// Les jauges de l'enclos versent 1 point par seconde ; la Maturité de l'étape 2 ne monte qu'une fois la monture
// entrée dans sa plage, d'où le retard (dose - 20 000) pour la plus éloignée.
export function lotProgress(enc, now, settings) {
  const lot = enc.lot; if (!lot) return null;
  const st = stepStatus(enc, now, settings), steps = lotSteps(lot.band), b = BANDS[lot.band];
  const val = { E: 0, M: 0, A: 0 };
  // durée réelle de l'étape : jusqu'à ce que ses jauges soient vides (tient compte des corrections)
  const dur = Math.max(1, (st.readyAt - lot.stepStart) / 1000), frac = Math.min(1, Math.max(0, st.elapsed / dur));
  steps.forEach((s, i) => {
    for (const g of s.gauges) if (g.g in val) {
      if (i + 1 < lot.step) val[g.g] = FERT_MAX;
      else if (i + 1 === lot.step) val[g.g] = Math.max(0, Math.min(FERT_MAX, Math.floor((frac * dur - Math.max(0, dur - FERT_MAX)) / 10) * 10));
    }
  });
  const moved = lot.step > 2 ? b.shift : lot.step === 2 ? Math.min(b.shift, Math.floor(st.elapsed / 10) * 10) : 0;
  const d = b.sign < 0 ? moved : -moved;
  const target = bandAfterLot(lot.band);
  return {
    st, val, ser: [b.lo + d, b.hi + d], serTarget: target, serMoving: lot.step === 2 && moved < b.shift,
    stepFrac: frac,
    xpGauge: st.xp ? st.xp.gaugeNow : enc.xpGauge,
    lv: xpLevels(enc, st, settings),
    shiftDone: moved, shift: b.shift, bandFrom: lot.band, bandTo: bandOf(target[0]),
  };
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
export function optiPrice(settings, sp, gen) {
  return settings.optiPrices?.[sp]?.[gen] ?? OPTI_PRICES_DEFAULT[gen] ?? 0;
}
// Coût attendu d'un accouplement réussi, avec et sans Optimakina
// Règle de Charles : l'Optimakina vaut le coup si son prix est inférieur au gain de probabilité
// multiplié par le coût de refaire une monture du type visé en cas d'échec.
// Refaire une monture du type visé = refaire les deux parents (perdus) et retenter : (Va + Vb) / p0 + carburant.
export function optiChoice({ gen, L1, L2, parentsValue, price, fert = 0 }) {
  const p0 = prob(L1, L2, false), p1 = prob(L1, L2, true);
  const dp = p1 - p0;
  const redo = parentsValue / p0 + fert;
  const saving = dp * redo;
  return { p0, p1, dp, redo, saving, use: dp > 0 && price < saving, costNo: parentsValue / p0, costYes: (parentsValue + price) / p1 };
}
// Valeur « en kamas » d'une monture féconde : capture ou parents, carburant, échecs et Optimakina éventuelle
export function typeValues(sp, settings) {
  const L = stdLot(settings).level, V = {}, opti = {};
  const { perMount: fert } = lotCost(settings), g1 = (settings.prices?.filet ?? 0) / 2;
  for (const t of TYPES_BY_SP[sp]) {
    if (t.gen === 1) { V[t.key] = g1 + fert; continue; }
    let best = Infinity, bestOpti = false;
    for (const [a, b] of t.recipes) {
      const c = optiChoice({ gen: t.gen, L1: L, L2: L, parentsValue: V[a] + V[b], price: optiPrice(settings, sp, t.gen), fert });
      const v = c.use ? c.costYes : c.costNo;
      if (v < best) { best = v; bestOpti = c.use; }
    }
    V[t.key] = best + fert; opti[t.key] = bestOpti;
  }
  return { V, opti, L };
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
  const pStd = k => prob(L, L, opti[k]);
  const uncreated = types.filter(t => !created[t.key]);
  const g0 = uncreated.length ? Math.min(...uncreated.map(t => t.gen)) : null;
  const targets = g0 == null ? [] : uncreated.filter(t => t.gen <= g0 + H - 1).sort((a, b) => b.gen - a.gen).map(t => t.key);

  const avail = {}, allocated = {}, jobs = {}, attempts = {}, capture = {}, prio = {}, recipeOf = {};
  for (const [k, c] of Object.entries(inv)) avail[k] = tot(c.etable) + tot(c.lot) + tot(c.feconde);
  const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };

  const bestRecipe = k => {
    let best = null, bestCost = Infinity;
    for (const r of TYPES[k].recipes) {
      const cost = r.reduce((s2, x) => s2 + V[x] * ((avail[x] || 0) >= 1 ? 0.25 : 1), 0);
      if (cost < bestCost) { bestCost = cost; best = r; }
    }
    return best;
  };
  const need = (k, q, root) => {
    prio[k] = Math.max(prio[k] || 0, root);
    const take = Math.min(avail[k] || 0, q);
    if (take > 0) { avail[k] -= take; add(allocated, k, take); q -= take; }
    if (q <= 1e-9) return;
    const t = TYPES[k];
    if (t.gen === 1) { add(capture, k, q); return; }
    const r = recipeOf[k] || (recipeOf[k] = bestRecipe(k));
    const att = q / pStd(k);
    add(jobs, k, q); add(attempts, k, att);
    need(r[0], att, root); need(r[1], att, root);
  };
  for (const k of targets) {
    if ((jobs[k] || 0) > 0 || (capture[k] || 0) > 0 || (allocated[k] || 0) > 0) continue;
    need(k, 1, TYPES[k].gen);
  }
  // Montures de l'étable à rendre fécondes en priorité : ce qui est réservé, moins ce qui est déjà fécond ou en enclos
  const fromEtable = {};
  for (const [k, a] of Object.entries(allocated)) {
    const c = inv[k];
    const ahead = tot(c?.feconde) + tot(c?.lot);
    const n = Math.min(tot(c?.etable), Math.max(0, Math.round(a - ahead + 1e-6)));
    if (n > 0) fromEtable[k] = n;
  }
  return { sp, g0, H, targets, jobs, attempts, capture, allocated, prio, fromEtable, recipeOf, V, opti, L, inv, pStd };
}

// ---- Choix des lots -------------------------------------------------------------------------
// Pour chaque enclos vide : la bande de sérénité qui couvre le plus de besoins prioritaires.
export function chooseLots(state, plan, enclosNs) {
  const pool = state.mounts.filter(m => m.state === 'fertile' && !m.loc && m.band != null);
  const used = new Set();
  const needLeft = { ...plan.fromEtable };
  const sexAhead = {};
  for (const [k, c] of Object.entries(plan.inv)) sexAhead[k] = { M: c.feconde.M + c.lot.M, F: c.feconde.F + c.lot.F };
  const out = [];
  for (const n of enclosNs) {
    let best = null;
    for (const b of BANDS) {
      const cand = pool.filter(m => !used.has(m.id) && m.band === b.id);
      if (!cand.length) continue;
      const byType = {};
      for (const m of cand) (byType[m.type] ||= []).push(m);
      const keys = Object.keys(byType).filter(k => (needLeft[k] || 0) > 0)
        .sort((x, y) => (plan.prio[y] || 0) - (plan.prio[x] || 0) || TYPES[y].gen - TYPES[x].gen);
      const pick = [], sx = {};
      let score = 0;
      for (const k of keys) {
        const list = byType[k], want = Math.min(needLeft[k], list.length, 10 - pick.length);
        const cnt = { ...(sexAhead[k] || { M: 0, F: 0 }) };
        const rem = { M: list.filter(m => m.sex === 'M'), F: list.filter(m => m.sex === 'F') };
        for (let i = 0; i < want; i++) {
          const sex = (cnt.M <= cnt.F && rem.M.length) || !rem.F.length ? 'M' : 'F';
          const m = rem[sex].shift(); if (!m) break;
          pick.push(m); cnt[sex]++; score += 1 + (plan.prio[k] || 0) / 10;
        }
        sx[k] = cnt;
        if (pick.length >= 10) break;
      }
      if (!pick.length) continue;
      const fillers = cand.filter(m => !pick.includes(m))
        .sort((x, y) => (TYPES[x.type].sp === plan.sp ? 0 : 1) - (TYPES[y.type].sp === plan.sp ? 0 : 1) || TYPES[x.type].gen - TYPES[y.type].gen);
      const fill = fillers.slice(0, 10 - pick.length);
      score += fill.length * 0.05;
      if (!best || score > best.score) best = { n, band: b.id, score, ids: [...pick, ...fill].map(m => m.id), needed: pick.length, sx };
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
  return Object.values(g).sort((a, b) => b.gen - a.gen || a.type.localeCompare(b.type) || a.sex.localeCompare(b.sex));
}

// ---- Accouplements ----------------------------------------------------------------------------
export function pairings(state, plan) {
  const s = state.settings, sp = plan.sp;
  const fec = state.mounts.filter(m => m.state === 'feconde' && !m.loc && TYPES[m.type]?.sp === sp)
    .sort((a, b) => (b.level || 1) - (a.level || 1));
  const byKS = {};
  for (const m of fec) (byKS[m.type + '/' + m.sex] ||= []).push(m);
  const take = (k, sex) => byKS[k + '/' + sex]?.[0];
  const cands = [];
  for (const [k, att] of Object.entries(plan.attempts)) {
    const t = TYPES[k];
    const want = Math.max(1, Math.round(att));
    for (const r of t.recipes) cands.push({ k, r, want, score: (plan.prio[k] || 0) * 10 + ((state.created || {})[k] ? 0 : 5) + t.gen });
  }
  cands.sort((a, b) => b.score - a.score);
  const done = {}, out = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const c of cands) {
      if ((done[c.k] || 0) >= c.want) continue;
      const [a, b] = c.r;
      let pa = null, pb = null;
      for (const [sa, sb] of [['M', 'F'], ['F', 'M']]) {
        const x = take(a, sa), y = take(b, sb);
        if (x && y) { pa = x; pb = y; break; }
      }
      if (!pa) continue;
      byKS[pa.type + '/' + pa.sex].shift(); byKS[pb.type + '/' + pb.sex].shift();
      done[c.k] = (done[c.k] || 0) + 1;
      const gen = TYPES[c.k].gen;
      const oc = optiChoice({ gen, L1: pa.level, L2: pb.level, parentsValue: plan.V[pa.type] + plan.V[pb.type], price: optiPrice(s, sp, gen), fert: lotCost(s).perMount });
      out.push({ target: c.k, gen, a: pa, b: pb, ...oc, price: optiPrice(s, sp, gen), optiName: `Optimakina ${capital(sp)} de Génération ${gen}` });
      progress = true;
    }
  }
  const usedIds = new Set(out.flatMap(c => [c.a.id, c.b.id]));
  const idle = fec.filter(m => !usedIds.has(m.id));
  return { couples: out, idle };
}
const capital = s => s[0].toUpperCase() + s.slice(1);
export const childrenOf = (a, b) => CHILDREN_OF[pairId(a, b)] || [];

// ---- Clonage ----------------------------------------------------------------------------------
// Deux stériles de même génération donnent une monture fertile, l'une des deux au hasard.
export function cloneSuggestions(state, plan) {
  const sp = plan.sp;
  const demand = k => (plan.jobs[k] || 0) + (plan.capture[k] || 0);
  const useful = k => (demand(k) > 1e-6 ? plan.V[k] : 0);
  const st = state.mounts.filter(m => m.state === 'sterile' && TYPES[m.type]?.sp === sp);
  const byGen = {};
  for (const m of st) (byGen[TYPES[m.type].gen] ||= []).push(m);
  const out = [];
  for (const list of Object.values(byGen)) {
    const sorted = [...list].sort((a, b) => useful(b.type) - useful(a.type));
    while (sorted.length >= 2) {
      const a = sorted.shift(), b = sorted.shift();
      const value = (useful(a.type) + useful(b.type)) / 2;
      if (value <= 0) break;
      out.push({ a, b, value, gen: TYPES[a.type].gen, both: useful(a.type) > 0 && useful(b.type) > 0 });
    }
  }
  return out.sort((x, y) => y.value - x.value);
}

// ---- Cibles et arbre (onglet Lignées) -----------------------------------------------------
export function tree(plan, state, k, depth = 0, seen = new Set()) {
  const t = TYPES[k], c = plan.inv[k];
  const node = {
    k, gen: t.gen, created: !!(state.created || {})[k],
    etable: tot(c?.etable), lot: tot(c?.lot), feconde: tot(c?.feconde),
    jobs: plan.jobs[k] || 0, attempts: plan.attempts[k] || 0, capture: plan.capture[k] || 0, children: [],
  };
  const r = plan.recipeOf[k];
  if (r && depth < 8 && !seen.has(k)) {
    const s2 = new Set(seen); s2.add(k);
    node.children = r.map(x => tree(plan, state, x, depth + 1, s2));
  }
  return node;
}
