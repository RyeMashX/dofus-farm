// Scan : lecture du panneau de filtres du jeu (texte issu de l'OCR), plan de scan, comparaison avec l'outil.
// Tout est pur (pas de DOM) pour être testé avec des textes OCR réels.
import { SPECIES, TYPES, BANDS, bandLabel } from './data.js';
import { act } from './store.js';
import { stepStatus, lotSteps, stdLot } from './engine.js';

// ---- Normalisation et similarité --------------------------------------------------------
export const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[’'`]/g, ' ').replace(/[^a-z0-9-]+/g, ' ').replace(/\s+/g, ' ').trim();
function lev(a, b) {
  const m = a.length, n = b.length, d = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = d[0]; d[0] = i;
    for (let j = 1; j <= n; j++) { const t = d[j]; d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return d[n];
}
const sim = (a, b) => {
  if (!a || !b) return 0;
  const s = 1 - lev(a, b) / Math.max(a.length, b.length);
  // Libellé coupé sur deux lignes (« Endurance au » / « maximum »)
  const pre = b.startsWith(a) && a.length >= 8 ? 0.9 : 0;
  return Math.max(s, pre);
};

// ---- Dictionnaire des libellés du panneau ----------------------------------------------
const SECTIONS = ['niveaux', 'type', 'generation', 'fertilite', 'sexe', 'serenite', 'statistiques', 'couleurs', 'capacites'];
const ITEMS = {
  type: Object.entries(SPECIES).map(([k, v]) => [norm(v.label), k]),
  generation: Array.from({ length: 10 }, (_, i) => [`generation ${i + 1}`, i + 1]),
  fertilite: [['fertile', 'fertile'], ['sterile', 'sterile'], ['feconde', 'feconde'], ['non feconde', 'nonFeconde'], ['senile', 'senile'], ['non senile', 'nonSenile']],
  sexe: [['monture femelle', 'F'], ['monture male', 'M']],
  statistiques: [['amour au maximum', 'Amax'], ['besoin d amour', 'Abes'], ['besoin d endurance', 'Ebes'], ['besoin de maturite', 'Mbes'],
    ['endurance au maximum', 'Emax'], ['maturite au maximum', 'Mmax'], ['monture sans nom', 'anon'],
    ['serenite moyenne', 'serMoy'], ['serenite negative', 'serNeg'], ['serenite positive', 'serPos']],
  couleurs: Object.values(TYPES).flatMap(t => {
    const sp = norm(SPECIES[t.sp].label);
    const names = [t.colors.join(' et ')];
    if (t.colors.length === 2) names.push([t.colors[1], t.colors[0]].join(' et '));
    return names.map(n => [norm(sp + ' ' + n), t.key]);
  }),
};

// Valeur numérique en fin de ligne : « 2 », « (0) », « () », « o », « oO »… (les 0 sont souvent lus comme des o)
function trailingCount(tokens) {
  const last = tokens[tokens.length - 1];
  if (!last) return null;
  if (!/^[\(\[{]?[0-9oOQ]*[\)\]}]?[:.,]?$/.test(last)) return null;
  const clean = last.replace(/[()\[\]{}:.,]/g, '');
  if (clean === '' && !/[\(\[]/.test(last) && !(last === ')' && tokens.length > 2)) return null;
  if (/^[oOQ]+$/.test(clean) && tokens.length < 2) return null;
  return clean === '' ? 0 : parseInt(clean.replace(/[oOQ]/g, '0'), 10);
}
function bestMatch(label, cands) {
  const toks = label.split(' ').filter(Boolean);
  let best = null;
  for (let k = 0; k <= Math.min(3, toks.length - 1); k++) {
    const l = toks.slice(k).join(' ');
    for (const [c, v] of cands) {
      const s = sim(l, c);
      if (!best || s > best.s) best = { s, v, c };
    }
  }
  return best && best.s >= 0.72 ? best : null;
}

// Libellé coupé : début lu sur une ligne, fin sur la suivante (souvent précédée du bruit de la case à cocher)
function contMatch(pl, label, cands) {
  const lt = label.split(' ').filter(Boolean);
  let best = null;
  for (let j = 0; j <= Math.min(2, lt.length - 1); j++) {
    const m = bestMatch(pl + ' ' + lt.slice(j).join(' '), cands);
    if (m && (!best || m.s > best.s)) best = m;
  }
  // « Muldo Ébène et » : seule la fin reste à reconnaître, parmi les libellés qui commencent ainsi
  if (/ et$/.test(pl)) {
    const pt = pl.split(' ');
    for (let k = 0; k <= Math.min(3, pt.length - 2); k++) {
      const pre = pt.slice(k).join(' ') + ' ';
      const cs = cands.filter(([c]) => c.startsWith(pre));
      if (!cs.length) continue;
      const sc = [];
      for (const [c, v] of cs) for (let j = 0; j <= Math.min(2, lt.length - 1); j++) {
        const r = lt.slice(j).join(' '), e = c.slice(pre.length);
        sc.push({ s: 1 - lev(r, e) / Math.max(r.length, e.length), v, c });
      }
      sc.sort((a, b) => b.s - a.s);
      const top = sc[0], second = sc.find(x => x.v !== top.v);
      if (top.s >= 0.4 && (!second || top.s - second.s >= 0.12)) {
        const s2 = Math.max(0.75, top.s);
        if (!best || s2 > best.s) best = { s: s2, v: top.v, c: top.c };
      }
      break;
    }
  }
  return best;
}

// Lit le texte OCR du panneau de filtres
// `text` : texte OCR, ou liste de lignes { text, yellow } (yellow : part de jaune, couleur d'une case cochée ou d'un onglet actif)
export function parsePanel(text, extra = {}) {
  const out = { type: {}, generation: {}, fertilite: {}, sexe: {}, statistiques: {}, couleurs: {}, serenity: null, unread: [], seen: [], checked: {}, tab: extra.tab ?? null };
  let section = null, pending = null;
  const ranges = [], serNums = [];
  const src = Array.isArray(text) ? text : String(text).split('\n').map(t => ({ text: t, yellow: null }));
  // colonne des nombres relue à part : pour un libellé sur deux lignes, le nombre lu dans le texte n'est pas fiable
  const strip = Array.isArray(text) && text.numsRead > 0;
  for (const L of src) {
    const raw = L.text;
    const line = raw.trim();
    if (!line) continue;
    const n = norm(line);
    if (n.includes('etable') && n.includes('enclos')) continue;
    // Titre de section : un seul mot de 3 lettres ou plus. Ce qui l'accompagne (icône ⟲ d'un filtre actif, « — ») est du bruit.
    // Titre : premier mot = nom de section, écrit en MAJUSCULES (ou seul sur la ligne). Le reste est l'icône ⟲ ou « — ».
    const words = n.split(' ').filter(w => /[a-z]{3,}/.test(w));
    const firstRaw = (line.match(/[A-Za-zÀ-ÿ]{3,}/) || [''])[0];
    const upper = firstRaw.length >= 3 && firstRaw === firstRaw.toUpperCase();
    const head = words.length && (words.length === 1 || upper) ? SECTIONS.find(s => sim(words[0], s) >= 0.85) : null;
    if (head) { section = head; pending = null; if (!out.seen.includes(head)) out.seen.push(head); continue; }
    const rg = line.replace(/[—–]/g, '-').match(/de\s*(-?\s?\d{1,5})\s*[àa]\s*(-?\s?\d{1,5})/i);
    if (rg) ranges.push({ section, lo: parseInt(rg[1].replace(/\s/g, ''), 10), hi: parseInt(rg[2].replace(/\s/g, ''), 10) });
    if (section === 'serenite') {
      // Champs « de … à … » : on garde les nombres, quels que soient les cadres lus autour ([ ], |)
      for (const m of line.replace(/[—–_~]/g, '-').matchAll(/(-?)\s?(\d{3,5})/g)) serNums.push(parseInt(m[1] + m[2], 10));
      continue;
    }
    // Panneau défilé jusqu'à une liste dont le titre n'est plus visible : on la reconnaît à ses libellés
    if (!section) {
      const lab = norm(line).replace(/ [0-9o]+$/, '');
      for (const sec of Object.keys(ITEMS)) {
        const m = bestMatch(lab, ITEMS[sec]);
        if (m && m.s >= 0.85) { section = sec; if (!out.seen.includes(sec)) out.seen.push(sec); break; }
      }
    }
    if (section === 'niveaux') continue;
    if (!ITEMS[section]) continue;
    const toks = line.split(/\s+/);
    // Nombre : celui relu dans la colonne de droite (L.num) s'il existe, sinon celui en fin de ligne
    let count = L.num ?? trailingCount(toks), lt = toks;
    if (L.num != null) { while (lt.length && !/[A-Za-zÀ-ÿ]{2,}/.test(lt[lt.length - 1])) lt = lt.slice(0, -1); }
    else if (count != null) lt = toks.slice(0, -1);
    const label = norm(lt.join(' '));
    const mark = m => { if (m && L.yellow != null && (L.yellow > 0.5 || L.yellow < 0.25)) (out.checked[section] ||= {})[m.v] = L.yellow > 0.5; };
    // Ligne sans libellé : le nombre d'un libellé lu juste avant
    if (!/[a-z]{3,}/.test(label)) {
      if (count != null && pending?.m) out[section][pending.m.v] = count;
      if (count != null) pending = null;
      continue;
    }
    // Suite d'un libellé coupé sur deux lignes (« Muldo Doré et » / « Amande »)
    if (pending) {
      const comb = contMatch(pending.label, label, ITEMS[section]), own = bestMatch(label, ITEMS[section]);
      if (comb && (!own || comb.s >= own.s)) {
        const n2 = (strip ? L.num ?? null : count) ?? pending.count;
        mark(comb);
        if (n2 != null) { out[section][comb.v] = n2; pending = null; }
        else pending = { label: comb.c, count: null, m: comb };
        continue;
      }
      if (pending.m == null && pending.label) out.unread.push(pending.raw);
      pending = null;
    }
    // Libellé incomplet (finit par « et ») ou sans nombre : on attend la ligne suivante
    if (/(^| )et$/.test(label)) { pending = { label, count: strip ? L.num ?? null : count, m: null, raw: line }; continue; }
    const m = bestMatch(label, ITEMS[section]);
    if (count == null) { mark(m); pending = { label, count: null, m, raw: line }; continue; }
    if (m) { out[section][m.v] = count; mark(m); }
    else out.unread.push(line);
  }
  // Sérénité : la plage lue sous le titre SÉRÉNITÉ ; à défaut, une plage hors des niveaux (valeurs au-delà de 200)
  const r = (serNums.length >= 2 ? { lo: serNums[0], hi: serNums[1] } : null) || ranges.find(x => x.section === 'serenite') || ranges.find(x => x.section !== 'niveaux' && (Math.abs(x.lo) > 200 || Math.abs(x.hi) > 200));
  if (r) out.serenity = { lo: r.lo, hi: r.hi };
  return out;
}

// ---- Plan de scan --------------------------------------------------------------------------
// tab : onglet de filtres (étable ou enclos) ; fert : case(s) Fertilité à cocher ; sex : case Sexe ; band : bande de sérénité
export function scanPlan(state, mode, n) {
  const steps = [];
  const reserve = () => {
    // zigzag : F,M | M,F | F,M… un seul filtre à changer entre deux étapes
    for (const b of BANDS) for (const sex of (b.id % 2 ? ['M', 'F'] : ['F', 'M']))
      // Fertile seule : en jeu, les cases d'une même section s'additionnent (OU). « Fertile + Non féconde »
      // ajoutait les stériles, qui sont aussi « non fécondes ».
      steps.push({ id: `res-${b.id}-${sex}`, kind: 'reserve', tab: 'etable', fert: ['fertile'], sex, band: b.id });
  };
  if (mode === 'reserve') reserve();
  if (mode === 'complet') {
    reserve();
    const last = steps[steps.length - 1].sex;
    const s1 = last === 'F' ? ['F', 'M'] : ['M', 'F'];
    for (const sex of s1) steps.push({ id: `fec-${sex}`, kind: 'feconde', tab: 'etable', fert: ['feconde'], sex, band: null });
    for (const sex of [...s1].reverse()) steps.push({ id: `ste-${sex}`, kind: 'sterile', tab: 'etable', fert: ['sterile'], sex, band: null });
    for (const e of state.enclos.slice(0, state.settings.enclosCount)) steps.push({ id: `enc-${e.n}`, kind: 'enclos', tab: 'enclos', enclos: e.n, fert: [], sex: null, band: null });
  }
  if (mode === 'enclos') steps.push({ id: `enc-${n}`, kind: 'enclos', tab: 'enclos', enclos: n, fert: [], sex: null, band: null });
  return steps;
}
const FERT_LABEL = { fertile: 'Fertile', nonFeconde: 'Non féconde', feconde: 'Féconde', sterile: 'Stérile' };
export function stepInstructions(step) {
  const out = [];
  out.push(step.tab === 'enclos' ? `Onglet ENCLOS des filtres, enclos ${step.enclos} sélectionné à droite` : 'Onglet ETABLE des filtres');
  out.push(step.fert.length ? `Fertilité : ${step.fert.map(f => FERT_LABEL[f]).join(' + ')}` : 'Fertilité : rien de coché');
  out.push(step.sex ? `Sexe : ${step.sex === 'F' ? 'Monture femelle' : 'Monture mâle'}` : 'Sexe : rien de coché');
  const b = step.band != null ? BANDS[step.band] : null;
  out.push(b ? `Sérénité : de ${b.lo} à ${b.hi}` : 'Sérénité : de -5000 à 5000');
  return out;
}

// ---- Contrôle d'une capture ----------------------------------------------------------------
export function checkStep(step, p) {
  // errors : messages courts, un par filtre faux (affichés) ; issues : problèmes de comptes (montrés par l'indicateur Montures)
  const errors = [], issues = [], warns = [];
  const b = step.band != null ? BANDS[step.band] : { lo: -5000, hi: 5000 };
  const TAB = { etable: 'Étable', enclos: 'Enclos' };
  if (p.tab && p.tab !== step.tab) errors.push(`Onglet : ${TAB[step.tab]}, pas ${TAB[p.tab]}`);
  if (p.serenity && (Math.abs(p.serenity.lo) !== Math.abs(b.lo) || Math.abs(p.serenity.hi) !== Math.abs(b.hi))) {
    const d = [];
    if (Math.abs(p.serenity.lo) !== Math.abs(b.lo)) d.push(`${b.lo} (lu ${p.serenity.lo})`);
    if (Math.abs(p.serenity.hi) !== Math.abs(b.hi)) d.push(`${b.hi} (lu ${p.serenity.hi})`);
    errors.push(`Sérénité : ${d.join(', ')}`);
  }
  const F = p.sexe.F, M = p.sexe.M;
  const FL = { fertile: 'Fertile', nonFeconde: 'Non féconde', feconde: 'Féconde', sterile: 'Stérile' };
  const ckF = p.checked.fertilite || {}, ckS = p.checked.sexe || {};
  const wantF = new Set(step.fert);
  for (const [k, on] of Object.entries(ckF)) if (FL[k] && on !== wantF.has(k)) errors.push(`Fertilité : ${on ? 'décocher' : 'cocher'} ${FL[k]}`);
  const SX = { F: 'Femelle', M: 'Mâle' };
  if (step.sex) for (const [k, on] of Object.entries(ckS)) if (on !== (k === step.sex)) errors.push(`Sexe : ${on ? 'décocher' : 'cocher'} ${SX[k]}`);
  if (!step.sex && step.kind !== 'enclos') for (const [k, on] of Object.entries(ckS)) if (on) errors.push(`Sexe : décocher ${SX[k]}`);
  if (!errors.some(e => e.startsWith('Sexe'))) {
    if (step.sex === 'F' && M > 0) errors.push('Sexe : cocher Femelle seulement');
    if (step.sex === 'M' && F > 0) errors.push('Sexe : cocher Mâle seulement');
  }
  // Les nombres de la section Fertilité ne dépendent pas de ses propres cases (en jeu : « Stérile 13 » s'affiche même
  // décochée). Seules les cases cochées disent si le filtre est bon.
  if (!p.seen.includes('couleurs')) issues.push('Couleurs absentes');
  if (!p.serenity && step.band != null) issues.push('Sérénité illisible');
  const colorTotal = Object.values(p.couleurs).reduce((s, v) => s + v, 0);
  const sexTotal = (step.sex ? p.sexe[step.sex] : (F ?? 0) + (M ?? 0)) ?? null;
  if (sexTotal != null && (F != null || M != null) && colorTotal !== sexTotal && p.seen.includes('couleurs')) issues.push(`Montures : ${colorTotal}/${sexTotal}`);
  // Liste de contrôle progressive : « attente » tant que la partie du panneau n'a pas encore été capturée
  const items = [];
  const st = (bad, wait) => bad ? 'bad' : wait ? 'wait' : 'ok';
  const serBad = p.serenity && (Math.abs(p.serenity.lo) !== Math.abs(b.lo) || Math.abs(p.serenity.hi) !== Math.abs(b.hi));
  if (p.tab) items.push({ k: 'Onglet', s: st(p.tab !== step.tab, false), t: p.tab === 'enclos' ? 'ENCLOS' : 'ETABLE' });
  items.push({ k: 'Sérénité', s: st(serBad, !p.serenity), t: p.serenity ? `de ${p.serenity.lo} à ${p.serenity.hi}` : 'pas encore lue' });
  if (step.sex) {
    const sel = p.sexe[step.sex], other = p.sexe[step.sex === 'F' ? 'M' : 'F'];
    // Le total de la tranche (section Fertilité) remplace la ligne de l'autre sexe quand elle est illisible
    const sliceTotal = Math.max(...Object.values(p.fertilite).filter(v => typeof v === 'number'), -1);
    const viaTotal = sel != null && sliceTotal >= 0 && sel === sliceTotal;
    const ck = p.checked.sexe || {};
    const sexBad = other > 0 || (sel != null && sliceTotal >= 0 && sel < sliceTotal && other == null) || errors.some(e => e.startsWith('Sexe'));
    // Les cases cochées lues à la luminosité suffisent si les nombres sont illisibles
    const viaChecked = ck[step.sex] === true && ck[step.sex === 'F' ? 'M' : 'F'] === false;
    const wait = !viaChecked && (sel == null || (other == null && !viaTotal && !sexBad));
    items.push({ k: 'Sexe', s: st(sexBad, wait), t: sel == null && other == null ? 'pas encore lu' : `${F ?? '?'} ♀ · ${M ?? '?'} ♂${other == null && viaTotal ? ' (vérifié par le total)' : viaChecked && (sel == null || other == null) ? ' (vérifié par la case cochée)' : ''}` });
  }
  if (step.fert.length) {
    const fBad = errors.some(e => e.startsWith('Fertilité'));
    items.push({ k: 'Fertilité', s: st(fBad, !p.seen.includes('fertilite')), t: p.seen.includes('fertilite') ? (fBad ? 'mauvaise case' : 'ok') : 'pas encore lue (facultatif)' , optional: true });
  }
  const colSeen = p.seen.includes('couleurs');
  // Moins de montures que le total : liste coupée, on attend la suite ; plus que le total : erreur de lecture
  const totBad = colSeen && sexTotal != null && colorTotal > sexTotal;
  const totWait = colSeen && sexTotal != null && colorTotal < sexTotal;
  items.push({ k: 'Montures', s: st(totBad, !colSeen || totWait), t: !colSeen ? 'fais défiler jusqu\'à Couleurs puis Scanner' : `${colorTotal} lue${colorTotal > 1 ? 's' : ''}${sexTotal != null ? ` sur ${sexTotal} attendue${sexTotal > 1 ? 's' : ''}` : ''}${totBad && colorTotal < sexTotal ? ' : fais défiler et Scanner pour la suite de la liste' : ''}` });
  const blocking = items.filter(i => !i.optional);
  const state = blocking.some(i => i.s === 'bad') ? 'bad' : blocking.some(i => i.s === 'wait') ? 'wait' : 'ok';
  return { ok: !errors.length && !issues.length, errors, issues, warns, colorTotal, sexTotal, items, state };
}

// Fusionne les captures d'une même étape, dans l'ordre.
// Réglages lus (onglet, sérénité, cases cochées) : la capture la plus récente qui les montre l'emporte.
// Comptes lus (couleurs, sexe, fertilité…) : ils ne valent que pour les filtres réglés au moment de la capture, donc
//  - filtres faux : la capture remplace entièrement les comptes ;
//  - filtres qui redeviennent bons : on repart des seuls comptes de cette capture ;
//  - filtres bons (ou pas encore lus) avant et après : on cumule, la valeur la plus récente l'emporte.
const COUNTS = ['type', 'generation', 'fertilite', 'sexe', 'statistiques', 'couleurs'];
const emptyParsed = () => ({ type: {}, generation: {}, fertilite: {}, sexe: {}, statistiques: {}, couleurs: {}, serenity: null, unread: [], seen: [], checked: {}, tab: null });
function combine(base, p, keepCounts) {
  const out = emptyParsed();
  out.tab = p.tab || base.tab;
  out.serenity = p.serenity || base.serenity;
  for (const [sec, v] of Object.entries(base.checked)) out.checked[sec] = { ...v };
  for (const [sec, v] of Object.entries(p.checked || {})) Object.assign(out.checked[sec] ||= {}, v);
  out.seen = [...new Set([...base.seen.filter(x => keepCounts || !COUNTS.includes(x)), ...(p.seen || [])])];
  for (const k of COUNTS) out[k] = { ...(keepCounts ? base[k] : {}), ...p[k] };
  out.unread = [...(p.unread || [])];
  return out;
}
const filterState = (step, p) => {
  const it = checkStep(step, p).items.filter(i => i.k !== 'Montures');
  return it.some(i => i.s === 'bad') ? 'bad' : it.some(i => i.s === 'wait') ? 'wait' : 'ok';
};
export function mergeParsed(list, step = null) {
  let out = emptyParsed(), prevBad = false;
  for (const p of list) {
    const fresh = combine(out, p, false);
    if (!step) { out = combine(out, p, true); continue; }
    const hadCounts = COUNTS.some(k => Object.keys(out[k]).length);
    if (filterState(step, fresh) === 'bad' || prevBad) { out = fresh; out.reset = hadCounts; }
    else out = combine(out, p, true);
    prevBad = filterState(step, out) === 'bad';
  }
  out.captures = list.length;
  return out;
}

// ---- Comparaison et application ------------------------------------------------------------
const cls = (type, sex, extra = '') => `${type}/${sex}${extra}`;
// État de l'outil pour la même tranche que l'étape
function modelSlice(state, step) {
  const ms = state.mounts.filter(m => {
    if (step.tab === 'enclos') return m.loc === step.enclos;
    if (m.loc) return false;
    if (step.kind === 'reserve') return m.state === 'fertile' && m.sex === step.sex && m.band === step.band;
    if (step.kind === 'feconde') return m.state === 'feconde' && m.sex === step.sex;
    if (step.kind === 'sterile') return m.state === 'sterile' && m.sex === step.sex;
    return false;
  });
  const byType = {};
  for (const m of ms) byType[m.type] = (byType[m.type] || 0) + 1;
  return { ms, byType };
}

// Compare toutes les étapes lues et renvoie les écarts, plus des avertissements pour les enclos
export function compare(state, steps, results, now = Date.now()) {
  const rows = [], notes = [];
  for (const step of steps) {
    const p = results[step.id]; if (!p) continue;
    const { byType, ms } = modelSlice(state, step);
    const keys = new Set([...Object.keys(byType), ...Object.keys(p.couleurs)]);
    for (const k of keys) {
      const tool = byType[k] || 0, game = p.couleurs[k] || 0;
      if (tool !== game) rows.push({ step: step.id, kind: step.kind, type: k, sex: step.sex, band: step.band, enclos: step.enclos, tool, game });
    }
    if (step.kind === 'enclos') {
      const e = state.enclos[step.enclos - 1];
      const n = Object.values(p.couleurs).reduce((s, v) => s + v, 0);
      const toolSex = { F: ms.filter(m => m.sex === 'F').length, M: ms.filter(m => m.sex === 'M').length };
      if (p.sexe.F != null && p.sexe.F !== toolSex.F) notes.push(`Enclos ${step.enclos} : ${p.sexe.F} femelle(s) en jeu, ${toolSex.F} pour l'outil.`);
      if (p.sexe.M != null && p.sexe.M !== toolSex.M) notes.push(`Enclos ${step.enclos} : ${p.sexe.M} mâle(s) en jeu, ${toolSex.M} pour l'outil.`);
      if (!e.lot && n > 0) notes.push(`Enclos ${step.enclos} : ${n} monture(s) en jeu mais aucun lot dans l'outil. Les montures lues seront placées dans l'étable de l'outil ; sors-les en jeu ou forme le lot.`);
      if (e.lot && n > 0) {
        const st = stepStatus(e, now, state.settings), stepsDef = lotSteps(e.lot.band);
        const doneGauges = [];
        const lastDone = st.fertDone ? st.step : st.step - 1;
        for (let i = 0; i < lastDone; i++) for (const g of stepsDef[i].gauges) if (['E', 'M', 'A'].includes(g.g)) doneGauges.push(g.g);
        const statKey = { E: 'Emax', M: 'Mmax', A: 'Amax' }, label = { E: 'endurance', M: 'maturité', A: 'amour' };
        for (const g of doneGauges) {
          const v = p.statistiques[statKey[g]];
          if (v != null && v < n) notes.push(`Enclos ${step.enclos} : ${label[g]} au maximum pour ${v} monture(s) sur ${n}, alors que l'étape qui la remplit est terminée. Vérifie la dose ou attends un peu.`);
        }
        if (!doneGauges.length || notes.length === 0) notes.push(`Enclos ${step.enclos} : étape ${st.step}/3, ${st.fertDone ? 'terminée' : 'en cours'}. Jauges pleines lues : endurance ${p.statistiques.Emax ?? '?'}, maturité ${p.statistiques.Mmax ?? '?'}, amour ${p.statistiques.Amax ?? '?'} sur ${n}.`);
      }
    }
  }
  return { rows, notes };
}

// Totaux du scan pour les contrôles de cohérence : lu en jeu et enregistré dans l'outil, sur les tranches scannées
export function scanTotals(state, steps, results) {
  const mk = () => ({ total: 0, F: 0, M: 0, byType: {}, byKind: {} });
  const game = mk(), tool = mk(), slices = [];
  for (const step of steps) {
    const p = results[step.id]; if (!p) continue;
    const { ms, byType } = modelSlice(state, step);
    const n = Object.values(p.couleurs).reduce((a, v) => a + v, 0);
    game.total += n; tool.total += ms.length;
    game.byKind[step.kind] = (game.byKind[step.kind] || 0) + n;
    tool.byKind[step.kind] = (tool.byKind[step.kind] || 0) + ms.length;
    if (step.sex) game[step.sex] += n;
    else { game.F += p.sexe.F ?? 0; game.M += p.sexe.M ?? 0; }
    for (const m of ms) tool[m.sex] = (tool[m.sex] || 0) + 1;
    for (const [k, v] of Object.entries(p.couleurs)) if (v) game.byType[k] = (game.byType[k] || 0) + v;
    for (const [k, v] of Object.entries(byType)) tool.byType[k] = (tool.byType[k] || 0) + v;
    const keys = [...new Set([...Object.keys(byType), ...Object.keys(p.couleurs)])]
      .map(k => ({ type: k, game: p.couleurs[k] || 0, tool: byType[k] || 0 })).filter(r => r.game || r.tool)
      .sort((a, b) => b.game - a.game || b.tool - a.tool);
    slices.push({ step, n, tool: ms.length, rows: keys, diff: keys.some(r => r.game !== r.tool) });
  }
  return { game, tool, slices };
}

// Applique les comptes lus : l'état de l'outil s'aligne sur le jeu pour chaque tranche scannée
export function applyScan(state, steps, results, now = Date.now()) {
  let s = state;
  const stdLevel = stdLot(state.settings).level;
  for (const step of steps) {
    const p = results[step.id]; if (!p) continue;
    const { byType } = modelSlice(s, step);
    const keys = new Set([...Object.keys(byType), ...Object.keys(p.couleurs)]);
    for (const k of keys) {
      const want = p.couleurs[k] || 0;
      let have = modelSlice(s, step).ms.filter(m => m.type === k);
      if (step.kind === 'enclos') {
        // Composition d'un lot : on ajuste le type, le sexe se répartit pour coller aux totaux lus
        if (have.length > want) s = act(s, 'removeIds', { ids: have.slice(want - have.length).map(m => m.id) }, now);
        else if (have.length < want) {
          const e = s.enclos[step.enclos - 1];
          const inLot = s.mounts.filter(m => m.loc === step.enclos);
          const needF = Math.max(0, (p.sexe.F ?? 0) - inLot.filter(m => m.sex === 'F').length);
          for (let i = 0; i < want - have.length; i++) {
            const sex = i < needF ? 'F' : 'M';
            s = act(s, 'addMount', { type: k, sex, state: 'fertile', band: e.lot ? e.lot.band : null, level: 1, loc: e.lot ? step.enclos : 0, created: TYPES[k].gen === 1 }, now);
          }
        }
        continue;
      }
      if (have.length > want) s = act(s, 'removeIds', { ids: have.slice(want - have.length).map(m => m.id) }, now);
      else if (have.length < want) {
        // Réserve : on reprend d'abord les montures sans bande connue de la même couleur et du même sexe
        if (step.kind === 'reserve') {
          const loose = s.mounts.filter(m => !m.loc && m.state === 'fertile' && m.type === k && m.sex === step.sex && m.band == null).slice(0, want - have.length);
          for (const m of loose) s = act(s, 'editMount', { id: m.id, patch: { band: step.band } }, now);
          have = modelSlice(s, step).ms.filter(m => m.type === k);
        }
        for (let i = have.length; i < want; i++) {
          const st = step.kind === 'reserve' ? 'fertile' : step.kind;
          s = act(s, 'addMount', { type: k, sex: step.sex, state: st, band: step.band, level: st === 'feconde' ? stdLevel : 1, created: TYPES[k].gen === 1 }, now);
        }
      }
    }
  }
  return act(s, 'log', { text: `Scan appliqué (${steps.length} capture(s))` }, now);
}

const KIND = { reserve: 'réserve', feconde: 'fécondes', sterile: 'stériles' };
export const describeRow = r => `${TYPES[r.type]?.name ?? r.type} ${r.sex === 'F' ? '♀' : r.sex === 'M' ? '♂' : ''}, ${r.kind === 'reserve' ? `B${r.band + 1} (${bandLabel(r.band)})` : r.kind === 'enclos' ? 'enclos ' + r.enclos : KIND[r.kind]}`;
