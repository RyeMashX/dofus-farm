// Interface : rendu des onglets et actions. Tout l'état vit dans `S` (store.js), sauvegardé dans le navigateur.
import { SPECIES, TYPES, TYPES_BY_SP, BANDS, GAUGES, FUELS, SIZES, OPTI_CRAFT_LEVEL, OPTI_PRICES_DEFAULT, ANIMA_PRICES_DEFAULT, NETS, ENCLOS_LEVELS, enclosFromLevel, BASE_COLORS, typeKey, bandLabel, fmtInt, gameNameCmp, childOf } from './data.js';
import {
  fmtDur, fmtTime, compose, composeText, xpRefill, lotSteps, stepStatus, buildPlan, chooseLots, summarize, pairings,
  cloneSuggestions, tree, childrenOf, outcomes, isAtypical, knownParents, prob, stdLot, levelFromXp, lotCost, filetPrice, netsFor, bestNet, markupFor, optiTable, optiPrice as optiPriceOf, fertCalc, typeValues, stdProb, lotProgress, activeGauges, gaugeNow, activeSet, MAX_ACTIVE, stepNeeds,
} from './engine.js';
import { act, load, save, newState, migrate } from './store.js';
import { parsePanel, scanPlan, stepInstructions, checkStep, mergeParsed, compare, applyScan, scanTotals } from './scan.js';
import * as cap from './capture.js';
import { mountImg } from './icons.js';
import { fuelImg } from './fuelicons.js';

let S = load();
const undoStack = [];
const ui = { view: 'taches', open: null, colSp: null, scan: null, zoneEdit: null };
let root = document;
const $ = sel => root.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Confirmation visible : bandeau vert en bas (avec Annuler) et clics bloqués un court instant,
// pour qu'un second clic ne lance pas l'action suivante qui vient de prendre la place du bouton.
let toastTimer = null, lockUntil = 0;
function done(msg, undoable = true, extra = '') {
  lockUntil = Date.now() + 1200;
  const doc = root === document ? document : root;
  doc.querySelector('.toast')?.remove();
  const el = doc.createElement('div');
  el.className = 'toast';
  el.innerHTML = `<span class="tk">✓</span><span>${esc(msg)}</span>${extra}${undoable ? '<button class="link small" data-act="toastUndo">Annuler</button>' : ''}`;
  doc.body.appendChild(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, extra ? 9000 : 3500);
}

function run(type, payload, at) {
  undoStack.push(S); if (undoStack.length > 40) undoStack.shift();
  S = act(S, type, payload, at ?? Date.now());
  save(S); render();
}

// ---- Petits rendus réutilisables ---------------------------------------------------------
const sexIcon = s => `<span class="sex-${s}">${s === 'M' ? '♂' : '♀'}</span>`;
const tname = k => esc(TYPES[k]?.name ?? k);
const ico = k => { const src = mountImg(k); return src ? `<img class="ico" alt="" loading="lazy" src="${src}">` : '<span class="ico"></span>'; };
const tico = k => `<span class="tn">${ico(k)}${tname(k)}</span>`;
const pct = p => `${Math.round(p * 100)} %`;
const kamas = n => `${fmtInt(n)} kamas`;
const GSVG = {
  E: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.6 1 3.2 9.2h4.1L6.4 15l6.4-8.2H8.7z" fill="currentColor"/></svg>',
  M: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.3S3.2 6.9 3.2 10.2a4.8 4.8 0 0 0 9.6 0C12.8 6.9 8 1.3 8 1.3z" fill="currentColor"/></svg>',
  A: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14.2S1.6 10.1 1.6 5.7A3.5 3.5 0 0 1 8 3.8a3.5 3.5 0 0 1 6.4 1.9c0 4.4-6.4 8.5-6.4 8.5z" fill="currentColor"/></svg>',
};
const gChip = g => {
  const d = GAUGES[g], cls = g.startsWith('S') ? 'S' : g;
  return `<span class="g ${cls}" title="${esc(d.label)}">${GSVG[g] ?? esc(d.icon)}</span>`;
};
// Même libellé partout : heure à laquelle l'étape est devenue prête, puis depuis combien de temps
const readySince = (st, now) => `Prête depuis ${fmtTime(st.readyAt, now)} · ${fmtDur(Math.max(0, (now - st.readyAt) / 1000))}`;
// Une jauge à activer : icône, nom, valeur à atteindre, puis les carburants à verser (image DofusDB et quantité)
const SIZES_PTS = Object.fromEntries(SIZES);
const FUEL_ART = { extrait: 'Extrait', philtre: 'Philtre', potion: 'Potion', elixir: 'Élixir' };
const SIZE_ART = { Gigantesque: 'Gigantesque', Grand: 'Grand', Normal: '', Petit: 'Petit', Minuscule: 'Minuscule' };
function fuelItems(points, fuel, g) {
  return compose(points).map(c => {
    const name = `${SIZE_ART[c.size] ? SIZE_ART[c.size] + ' ' : ''}${FUEL_ART[fuel]} ${g === 'XP' ? "d'Expérience de monture" : GAUGES[g].fuel}`;
    const src = fuelImg(fuel, g, c.size);
    // l'image ne distingue pas les tailles : on écrit la taille à côté
    return `<span class="fi" title="${esc(name)} · ${fmtInt(SIZES_PTS[c.size])} points">${src ? `<img alt="" loading="lazy" src="${src}">` : ''}<span class="fi-sz">${esc(c.size)}</span><b>x${c.n}</b></span>`;
  }).join('');
}
// Carburants d'une ligne, ajustables sur place : ▲ ▼ par taille, + pour ajouter une autre taille.
// Dès la première retouche, la liste est gardée dans ui.pq[clé de la carte][jauge] (elle survit aux rafraîchissements).
const fuelName = (fuel, g, size) => `${SIZE_ART[size] ? SIZE_ART[size] + ' ' : ''}${FUEL_ART[fuel]} ${g === 'XP' ? "d'Expérience de monture" : GAUGES[g].fuel}`;
function fuelLine(key, g, parts) {
  const items = ui.pq?.[key]?.[g] ?? parts.flatMap(p => compose(p.pts).map(c => ({ fuel: p.fuel, size: c.size, n: c.n })));
  const total = items.reduce((t, i) => t + i.n * SIZES_PTS[i.size], 0);
  const img = (fuel, size) => { const src = fuelImg(fuel, g, size); return src ? `<img alt="" loading="lazy" src="${src}">` : ''; };
  const btn = (idx, d) => `<button type="button" class="fq-b" data-act="fq" data-key="${key}" data-g="${g}" data-i="${idx}" data-d="${d}" title="${d > 0 ? 'Un de plus' : 'Un de moins'}">${d > 0 ? '▲' : '▼'}</button>`;
  const html = items.map((i, idx) => `<span class="fi fq${i.n ? '' : ' z'}" title="${esc(fuelName(i.fuel, g, i.size))} · ${fmtInt(SIZES_PTS[i.size])} points">${img(i.fuel, i.size)}<span class="fi-sz">${esc(i.size)}</span><b>x${i.n}</b><span class="fq-a">${btn(idx, 1)}${btn(idx, -1)}</span><input type="hidden" data-pour="${g}" data-pts="${SIZES_PTS[i.size]}" data-fuel="${i.fuel}" data-size="${i.size}" value="${i.n}"></span>`).join('');
  // tailles manquantes, pour chaque carburant déjà proposé (XP : par exemple Extrait et Philtre)
  const fuels = [...new Set([...items.map(i => i.fuel), ...parts.map(p => p.fuel), g === 'XP' ? S.settings.xpFuel : 'extrait'])];
  const missing = fuels.flatMap(fuel => SIZES.filter(([s]) => !items.some(i => i.fuel === fuel && i.size === s)).map(([s, pts]) => [s, pts, fuel]));
  const open = ui.pqAdd === key + '|' + g;
  const add = missing.length ? `<span class="fq-w"><button type="button" class="fq-add${open ? ' on' : ''}" data-act="fqAdd" data-key="${key}" data-g="${g}" title="Ajouter une autre taille">+</button>${open ? `<span class="fq-pop">${missing.map(([s, pts, fuel]) => `<button type="button" class="fi fq-o" data-act="fqPick" data-key="${key}" data-g="${g}" data-fuel="${fuel}" data-size="${s}" title="${esc(fuelName(fuel, g, s))}">${img(fuel, s)}<span class="fi-sz">${s}${fuels.length > 1 ? ` ${FUEL_ART[fuel]}` : ''}</span><span class="muted small">${fmtInt(pts)}</span></button>`).join('')}</span>` : ''}</span>` : '';
  return { html, add, total, edited: !!ui.pq?.[key]?.[g] };
}
function gaugeInstr(gauge, enc, refillFrom, key) {
  const d = GAUGES[gauge.g];
  if (gauge.g === 'XP') {
    const cur = refillFrom ?? enc.xpGauge;
    const f = xpRefill(cur, S.settings.xpFuel);
    if (!key) {
      const fuels = f.parts.map(p => fuelItems(p.pts, p.fuel, 'XP')).join('<span class="fi-p">+</span>');
      return `<div class="gl">${gChip('XP')}<span class="gl-n">XP</span><b class="gl-v">${fmtInt(f.cap)}</b><span class="gl-f">${fuels || '<span class="muted small">déjà pleine</span>'}</span></div>`;
    }
    const L = fuelLine(key, 'XP', f.parts);
    return `<div class="gl">${gChip('XP')}<span class="gl-n">XP</span><b class="gl-v" title="Ce que contiendra la jauge XP">${fmtInt(Math.round(cur) + L.total)}</b><span class="gl-f">${L.html || '<span class="muted small">déjà pleine</span>'}${L.add}${cur > 0 ? `<span class="muted small gl-c" title="Valeur actuelle de la jauge XP de l'enclos">actuelle ${fmtInt(Math.round(cur))}</span>` : ''}</span></div>`;
  }
  // remplir jusqu'à `dose` ; la jauge contient déjà `have`, il faut verser `pour`
  const have = gauge.have || 0, pour = gauge.pour ?? gauge.dose;
  const L = key ? fuelLine(key, gauge.g, pour > 0 ? [{ fuel: 'extrait', pts: pour }] : []) : null;
  const poured = L ? L.total : pour > 0 ? compose(pour).reduce((t, x) => t + x.pts, 0) : 0;
  // les carburants vont par 2 000 : on affiche ce que la jauge contiendra vraiment, et le besoin s'il est plus bas
  const after = poured > 0 || L?.edited ? Math.round(have) + poured : gauge.dose;
  const need = after !== Math.round(gauge.dose) && Math.abs(after - gauge.dose) > 1 ? `<span class="muted small gl-need${after < gauge.dose ? ' low' : ''}" title="Les carburants vont par 2 000 : on arrondit au-dessus">besoin ${fmtInt(gauge.dose)}</span>` : '';
  const items = L ? L.html : pour > 0 ? fuelItems(pour, 'extrait', gauge.g) : '';
  return `<div class="gl">${gChip(gauge.g)}<span class="gl-n">${esc(d.label)}</span><b class="gl-v">${fmtInt(after)}</b><span class="gl-f">${need}${items || '<span class="muted small">déjà assez</span>'}${L ? L.add : ''}${have > 0 ? `<span class="muted small gl-c" title="Ce qui reste dans la jauge de l'enclos">actuelle ${fmtInt(Math.round(have))}</span>` : ''}</span></div>`;
}
function stepInstr(enc, fromStep, toStep, refillFrom, key) {
  const band = enc.lot ? enc.lot.band : toStep.band;
  const needs = Object.fromEntries(stepNeeds(enc, band, toStep.n, Date.now()).map(n => [n.g, n]));
  const want = toStep.gauges.map(g => g.g);
  const off = fromStep ? activeSet(enc).filter(g => !want.includes(g)).map(g => gChip(g)).join('') : '';
  const on = toStep.gauges.map(g => gaugeInstr(g.g === 'XP' ? g : { ...g, ...needs[g.g] }, enc, refillFrom, key)).join('');
  return `<div class="instr">${off ? `<div class="off">Désactive ${off}puis active :</div>` : '<div class="off">Active :</div>'}${on}</div>`;
}
const filterHint = band => `<span class="flt-s"><span class="muted">Dans l'étable, filtre Sérénité</span><span class="fg" title="Sérénité actuelle des montures à placer"><span>${esc(BANDS[band].lo)} à ${esc(BANDS[band].hi)}</span></span></span>`;
// Tuile de monture : image, nom en cartouche, puis un contenu à droite (quantités, niveau, bouton…)
const sexN = (n, sx) => n ? `<b class="sex-${sx}">${n}<small>${sx === 'F' ? '♀' : '♂'}</small></b>` : '';
// Icônes des makinas : Optimakina (réussite en hausse), Animakina (sexe choisi)
const OPTI_ICO = '<svg class="mki" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor" opacity=".18"/><path d="M8 3.5v9M4.5 7 8 3.5 11.5 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const ANIMA_ICO = '<svg class="mki" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="currentColor" opacity=".18"/><circle cx="7" cy="9" r="2.6" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M9 7l3-3M9.6 4H12v2.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const mtile = (k, right = '', cls = '', attrs = '', sub = '', opti = false) => `<div class="tile${cls ? ' ' + cls : ''}" title="${tname(k)} · gen ${TYPES[k]?.gen ?? '?'}" ${attrs}>${ico(k)}${sub ? `<span class="tile-txt"><span class="lib">${tname(k)}</span><span class="tile-sub muted">${sub}</span></span>` : `<span class="lib">${tname(k)}</span>`}${opti ? `<span class="mk-i" title="Prix calculé avec une Optimakina">${OPTI_ICO}</span>` : ''}<span class="spacer"></span>${right}</div>`;
// Tuile compacte en ligne, pour un texte (couples, arbre des lignées)
// ordre alphabétique du filtre de l'étable en jeu (accents après le z)
const byName = (a, b) => gameNameCmp(tname(a), tname(b));
const mtag = (k, extra = '') => `<span class="mtag">${ico(k)}<span class="lib">${tname(k)}</span>${extra}</span>`;
// les atypiques ont leur propre tuile, avec leur nom en jeu : c'est par ce nom qu'on les retrouve dans l'étable
const groupTiles = ids => {
  const set = new Set(ids), by = {};
  const ms = S.mounts.filter(m => set.has(m.id));
  for (const g of summarize(S, ms.filter(m => !isAtypical(m)).map(m => m.id))) (by[g.type] ||= { type: g.type, gen: g.gen, F: 0, M: 0 })[g.sex] += g.n;
  const tiles = Object.values(by).map(t => ({ gen: t.gen, aty: 0, type: t.type, html: mtile(t.type, sexN(t.F, 'F') + sexN(t.M, 'M')) }));
  for (const m of ms.filter(isAtypical)) tiles.push({ gen: TYPES[m.type].gen, aty: 1, type: m.type, html: mtile(m.type, `${atyChip(m)}${sexN(1, m.sex)}`, 'tile-aty') });
  tiles.sort((a, b) => a.gen - b.gen || a.aty - b.aty || byName(a.type, b.type));
  return `<div class="tiles">${tiles.map(t => t.html).join('')}</div>`;
};
const bandOptions = sel => `<option value="">sérénité ?</option>` + BANDS.map(b => `<option value="${b.id}" ${sel === b.id ? 'selected' : ''}>${esc(bandLabel(b.id))}</option>`).join('');
const typeOptions = (sp, maxGen, sel) => TYPES_BY_SP[sp].filter(t => t.gen <= (maxGen ?? 10))
  .map(t => `<option value="${t.key}" ${sel === t.key ? 'selected' : ''}>gen ${t.gen} · ${esc(t.name)}</option>`).join('');

// Carré de génération
const gsq = g => `<span class="gsq" title="Génération ${g}">G${g}</span>`;
// Sélecteur de type de monture avec images. Un champ caché porte la valeur (id, classe), comme l'ancienne liste.
// groups : [[titre, clés]] ; un titre numérique s'affiche en carré de génération.
function typePick(id, groups, sel, { cls = '', empty = '' } = {}) {
  const cur = k => k ? `${gsq(TYPES[k].gen)}${mtag(k)}` : `<span class="muted">${empty}</span>`;
  const opt = k => `<button type="button" class="tp-o${k === sel ? ' on' : ''}" data-act="tpSel" data-v="${k}" data-g="${TYPES[k].gen}" title="${tname(k)} · gen ${TYPES[k].gen}">${ico(k)}<span class="lib">${tname(k)}</span></button>`;
  return `<div class="tpick"><input type="hidden" id="${id}" class="${cls}" value="${sel || ''}">
    <button type="button" class="tp-btn" data-act="tpOpen"><span class="tp-cur">${cur(sel)}</span><span class="tp-chev">▾</span></button>
    <div class="tp-pop" hidden>${groups.filter(([, ks]) => ks.length).map(([lab, ks]) => (typeof lab === 'number' ? `<div class="tp-g"><div class="tp-l">${gsq(lab)}</div><div class="tp-os">${ks.map(opt).join('')}</div></div>` : `<div class="tp-gt"><span class="tp-lt">${lab}</span><div class="tp-os">${ks.map(opt).join('')}</div></div>`)).join('')}</div></div>`;
}
const byGen = keys => { const g = {}; for (const k of keys) (g[TYPES[k].gen] ||= []).push(k); return Object.entries(g).sort((a, b) => a[0] - b[0]).map(([n, ks]) => [+n, ks]); };
function tpSet(pick, k) {
  const inp = pick.querySelector('input[type=hidden]');
  inp.value = k || '';
  pick.querySelector('.tp-cur').innerHTML = k ? `${gsq(TYPES[k].gen)}${mtag(k)}` : '';
  for (const o of pick.querySelectorAll('.tp-o')) o.classList.toggle('on', o.dataset.v === k);
  inp.dispatchEvent(new Event('change', { bubbles: true }));
}

// ---- Contexte calculé à chaque rendu ---------------------------------------------------
function context(now) {
  const plan = buildPlan(S);
  const encs = S.enclos.slice(0, S.settings.enclosCount);
  const empty = encs.filter(e => !e.lot).map(e => e.n);
  const lots = chooseLots(S, plan, empty);
  const pr = pairings(S, plan);
  const allClones = cloneSuggestions(S, plan), clones = allClones.filter(x => x.useful);
  const status = Object.fromEntries(encs.filter(e => e.lot).map(e => [e.n, stepStatus(e, now, S.settings)]));
  return { plan, encs, lots, pr, clones, allClones, status, now };
}

// ---- Onglet Tâches ------------------------------------------------------------------------
function viewTaches(c) {
  const out = [];
  const ready = c.encs.filter(e => e.lot && c.status[e.n].fertDone);
  for (const e of ready) out.push(stepCard(e, c));
  for (const e of c.encs.filter(e => e.lot && c.status[e.n].blocked)) out.push(`<div class="card late"><div class="title"><h2>Enclos ${e.n} · étape ${c.status[e.n].step} bloquée</h2><span class="badge bad">bloquée</span></div>
    <p class="warnline">⚠ ${esc(c.status[e.n].blocked)}.</p><p class="note">Active la bonne jauge ou recharge-la dans l'onglet Enclos.</p>
    <div class="row"><button class="secondary small" data-act="goto" data-view="enclos">Ouvrir Enclos</button></div></div>`);
  if (c.pr.couples.length) {
    out.push(`<div class="card"><div class="title"><h2>Accouplements possibles</h2><span class="badge ok">${c.pr.couples.length}</span></div>
      ${c.pr.couples.slice(0, 3).map((cp, i) => coupleBlock(cp, i, c)).join('<hr style="border:0;border-top:1px solid var(--line)">')}
      ${c.pr.couples.length > 3 ? `<div class="row"><button class="link" data-act="goto" data-view="fecondation">Voir les ${c.pr.couples.length} accouplements</button></div>` : ''}</div>`);
  }
  // Montures utiles au plan mais sans sérénité : elles ne peuvent entrer dans aucun lot
  const noBand = unknownBand(c);
  if (noBand.length) out.push(`<div class="card"><div class="title"><h2>Sérénité à renseigner</h2><span class="badge acc">${noBand.length}</span></div>
    <p class="note">Utiles au plan, mais sans sérénité connue : l'outil ne peut pas les placer dans un enclos.</p>
    ${noBand.map(m => `<div class="nb-r">${mtag(m.type, sexIcon(m.sex))}<span class="spacer"></span><select id="nb${m.id}">${bandOptions(null)}</select><button class="small primary" data-act="setBand" data-id="${m.id}">OK</button></div>`).join('')}</div>`);
  for (const l of c.lots) out.push(lotCard(l, c));
  if (c.clones.length) out.push(`<div class="card"><div class="title"><h2>Clonages à faire</h2><span class="badge ok">${c.clones.length}</span></div>
    ${groupClones(c.clones).slice(0, 4).map(cloneRow).join('')}
    ${groupClones(c.clones).length > 4 ? `<div class="row"><button class="link" data-act="goto" data-view="recyclage">Voir tous les clonages</button></div>` : ''}</div>`);
  const busy = c.encs.filter(e => e.lot && !c.status[e.n].fertDone && c.status[e.n].readyAt != null).sort((a, b) => a.n - b.n);   // ordre des enclos, comme en jeu
  if (busy.length) out.push(echeances(busy, c));
  if (!out.length) out.push(`<div class="card"><h2>Rien à faire pour l'instant</h2><p class="note">Commence par saisir des captures dans l'onglet Capture.</p></div>`);
  return out.join('');
}

// carburants saisis dans la carte : points versés par jauge (null si la carte n'est pas en mode saisie)
function readPoured(card) {
  const ins = card?.querySelectorAll('[data-pour]'); if (!ins?.length) return null;
  const out = {};
  for (const i of ins) out[i.dataset.pour] = (out[i.dataset.pour] || 0) + Math.max(0, Math.round(+i.value || 0)) * +i.dataset.pts;
  return out;
}
const unknownBand = c => S.mounts.filter(m => m.state === 'fertile' && !m.loc && m.band == null && TYPES[m.type]?.sp === c.plan.sp && (c.plan.allocated[m.type] || 0) > 0);
function stepCard(e, c) {
  const st = c.status[e.n], lot = e.lot, steps = lotSteps(lot.band);
  const late = (c.now - st.readyAt) / 1000;
  // Avancer maintenant ou attendre que la jauge XP soit vide : niveau et réussite (partenaire de référence niv 100)
  let xp = '';
  const base = (lot.xp0 || 0) + (lot.xp || 0), lvNow = st.xp ? st.xp.levelNow : levelFromXp(base);
  // Étape 1 : pas de choix. Passer à l'étape 2 ne perd pas d'XP (la jauge XP reste pleine de ce qui n'a pas coulé et
  // l'étape 3 la recharge) ; attendre ne vaut le coup qu'en fin de cycle, jauge rechargée, quand elle coule le plus vite.
  if (st.xp && st.step === 3) {
    const waiting = c.now < st.xp.refAt, L0 = st.xp.levelNow, L1 = st.xp.levelRef;
    const pr = L => `${(prob(L, 100) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
    const what = st.step === 3 ? 'Niveau' : 'Niveau final';
    const opt = (cls, title, L, extra) => `<div class="wo ${cls}"><div class="wo-h">${title}</div>
      <div class="wo-r"><span class="muted">${what}</span><b>${L}</b>${extra ? `<span class="delta">+${L - L0}</span>` : ''}</div>
      <div class="wo-r"><span class="muted">Réussite</span><b>${pr(L)}</b>${extra ? `<span class="delta">+${((prob(L, 100) - prob(L0, 100)) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} pt</span>` : ''}</div></div>`;
    xp = waiting && L1 > L0
      ? `<div class="waitbox">${opt('wo-now', 'Avancer maintenant', L0, false)}${opt('wo-later', `Attendre ${fmtTime(st.xp.refAt, c.now)} <span class="muted">· ${fmtDur((st.xp.refAt - c.now) / 1000)}</span>`, L1, true)}</div>
        <p class="note">Réussite avec un partenaire de niveau 100, sans Optimakina. Attendre : jusqu'à ce que la jauge XP soit vide.</p>`
      : `<div class="waitbox one">${opt('wo-now', 'Jauge XP vide', L0, false)}</div>`;
  }
  const head = `<div class="title"><h2>Enclos ${e.n} · étape ${st.step} → ${st.step < 3 ? st.step + 1 : 'sortie'}</h2><span class="badge ${late > 3600 ? 'acc' : 'ok'}">${readySince(st, c.now)}</span></div>`;
  let body;
  if (st.step < 3) {
    const next = steps[st.step];
    const refillFrom = next.n === 3 ? (st.xp ? st.xp.gaugeNow : e.xpGauge) : undefined;
    body = stepInstr(e, st.step, next, refillFrom ?? (st.xp ? st.xp.gaugeNow : e.xpGauge), `e${e.n}s${st.step}`);
  } else {
    body = `<p>Les ${lot.ids.length} montures sont fécondes : sors-les dans l'étable.</p>
      <div class="row small"><label>Niveau en jeu <input class="num" type="number" min="1" max="200" id="lvl${e.n}" value="${lvNow}" title="Prérempli avec le niveau estimé : corrige-le si le jeu affiche autre chose"></label></div>`;
  }
  return `<div class="card ${late > 3600 ? 'late' : 'ready'}">${head}${body}${groupTiles(lot.ids)}${xp}
    <div class="row"><button class="primary" data-act="advance" data-n="${e.n}">${ui.open === 'at' + e.n ? 'Fait à' : 'Fait'}</button>
    ${ui.open === 'at' + e.n ? `<input type="time" id="at${e.n}" title="Heure à laquelle tu l'as fait en jeu">` : `<button class="link small" data-act="toggle" data-k="at${e.n}" title="Si tu l'as fait en jeu plus tôt, donne l'heure réelle">fait plus tôt ?</button>`}<span class="spacer"></span>
    <button class="link small" data-act="scanStart" data-mode="enclos" data-n="${e.n}">vérifier (scan)</button>
</div></div>`;
}

function lotCard(l, c) {
  if (l.band == null) return `<div class="card dim"><h2>Enclos ${l.n} vide</h2><p class="note">Aucune monture utile à rendre féconde pour l'instant. Voir Capture.</p></div>`;
  const steps = lotSteps(l.band), e = S.enclos[l.n - 1];
  return `<div class="card"><div class="title"><h2>Enclos ${l.n} : montures à placer</h2><span class="badge">${l.ids.length}/10</span></div>
    <div class="row">${filterHint(l.band)}</div>${groupTiles(l.ids)}
    ${l.ids.length < 6 ? `<p class="note">Enclos à moitié vide : le carburant coûte autant que pour 10 montures. Si tu peux attendre, capture d'abord d'autres montures de cette bande.</p>` : ''}
    ${l.partners ? `<p class="note">Dont ${l.partners} partenaire${l.partners > 1 ? 's' : ''} de fécondes qui attendent déjà : ${l.partners > 1 ? 'elles débloqueront' : 'elle débloquera'} des accouplements dès la fin du lot.</p>` : ''}
    ${l.needed < l.ids.length ? `<p class="note">Dont ${l.ids.length - l.needed} en complément : pas utiles tout de suite, mais rendues fécondes sans surcoût.</p>` : ''}
    ${stepInstr({ ...e, lot: null }, 0, { ...steps[0], band: l.band }, e.xpGauge, `l${l.n}b${l.band}`)}
    <div class="row"><button class="primary" data-act="startLot" data-n="${l.n}">Montures placées</button>
    <span class="muted small">Fécondes au plus tôt : ${fmtTime(c.now + steps.reduce((t, s) => t + s.dur, 0) * 1000, c.now)}</span></div></div>`;
}

function coupleBlock(cp, i, c, n = 1) {
  const key = 'mate' + cp.a.id + '-' + cp.b.id;
  const open = ui.open === key;
  // une atypique se reconnaît à son nom : pas besoin du niveau
  const par = m => mtag(m.type, `${sexIcon(m.sex)}${isAtypical(m) ? atyChip(m) : n > 1 ? '' : `<span class="muted small">niv ${m.level}</span>`}`);
  const oc = cp.outcomes, many = oc && (oc.atypical || oc.list.length > 1);
  const pc = p => `${Math.round(p * 100)} %`;
  const k = v => kamas(Math.round(v));
  // décision : une seule makina par accouplement. Optimakina (réussite) ou Animakina (sexe du bébé), la plus rentable
  const mk = cp.makina || {}, need = mk.need, sx = x => x === 'F' ? 'femelle' : 'mâle';
  const net = (g, p2) => Math.round(g - p2);
  const optiOk = cp.price != null && cp.p0 < 1, animaOk = need && mk.animaPrice != null;
  // une seule recommandation : rien, Optimakina ou Animakina, avec la réussite qui en découle
  const rec = mk.pick === 'anima' ? `<span class="cp-rec anima">${ANIMA_ICO}Animakina <b class="sex-${need.sex}">${sx(need.sex)}</b></span><span class="cp-p">${pc(cp.p0)} de réussite</span>`
    : mk.pick === 'opti' ? `<span class="cp-rec opti">${OPTI_ICO}Optimakina</span><span class="cp-p">${pc(cp.p1)} de réussite <span class="muted">au lieu de ${pc(cp.p0)}</span></span>`
    : `<span class="cp-rec none">Sans makina</span><span class="cp-p">${pc(cp.p0)} de réussite</span>`;
  // le pourquoi, replié
  const lines = [];
  if (cp.p0 >= 1) lines.push('Réussite déjà à 100 % : l\'Optimakina ne sert à rien.');
  else if (cp.price == null) lines.push('Optimakina : prix inconnu, renseigne-le dans ⚙.');
  else lines.push(`${OPTI_ICO}<b>Optimakina</b> : réussite ${pc(cp.p0)} → ${pc(cp.p1)}. Gain ${fmtInt(Math.round(cp.saving))} <span class="muted">(+${Math.round(cp.dp * 100)} points × ${k(cp.redo)} pour refaire un ${esc(tname(cp.target))} × (1 + ${cp.markup ?? 0} % de pénibilité))</span>, prix ${fmtInt(Math.round(cp.price))} : ${cp.price < cp.saving ? `<span class="ok-t">rentable (+${fmtInt(net(cp.saving, cp.price))})</span>` : '<span class="no-t">pas rentable</span>'}.`);
  const ms = c?.plan?.missSex?.[cp.target];
  if (!need) lines.push(`${ANIMA_ICO}<b>Animakina</b> : inutile, ${ms && ms.F && ms.M ? `il manque encore ${ms.F} femelle${ms.F > 1 ? 's' : ''} et ${ms.M} mâle${ms.M > 1 ? 's' : ''} ${esc(tname(cp.target))} : chaque bébé sert, quel que soit son sexe` : `le plan n'attend plus de ${esc(tname(cp.target))} d'un sexe précis`}.`);
  else if (mk.animaPrice == null) lines.push(`${ANIMA_ICO}<b>Animakina</b> : ${esc(need.why)}. Prix inconnu, renseigne-le dans ⚙.`);
  else lines.push(`${ANIMA_ICO}<b>Animakina</b> : ${esc(need.why)}. Gain ${fmtInt(Math.round(mk.animaSaving))} <span class="muted">(réussite ${pc(cp.p0)} × ½ × ${k(cp.redo)} × (1 + ${cp.markup ?? 0} %))</span>, prix ${fmtInt(Math.round(mk.animaPrice))} : ${mk.animaPrice < mk.animaSaving ? `<span class="ok-t">rentable (+${fmtInt(net(mk.animaSaving, mk.animaPrice))})</span>` : '<span class="no-t">pas rentable</span>'}.`);
  if (optiOk && animaOk && cp.price < cp.saving && mk.animaPrice < mk.animaSaving) lines.push(`Les deux sont rentables mais une seule makina par accouplement : on garde celle qui rapporte le plus, l'${mk.pick === 'anima' ? 'Animakina' : 'Optimakina'}.`);
  return `<div class="cp" data-ck="${key}" data-target="${cp.target}">
    ${oc?.atypical ? `<div class="cp-aty"><span class="badge aty-b" title="Un des parents porte un ancêtre de génération égale ou plus haute que lui : les bébés possibles changent">${ATY_ICO} lignée atypique</span>${cp.atyGain != null ? `<span class="muted small" title="${esc(`Ce que la lignée atypique rapporte en plus : gain de cet accouplement ≈ ${k(cp.atyDet?.withAty ?? cp.atyGain)}, moins celui qu'aurait une monture ordinaire du même type avec ce partenaire ≈ ${k(cp.atyDet?.plain ?? 0)}. Gain = chance de chaque bébé × sa valeur (bonus pour un type jamais obtenu), moins la valeur du partenaire consommé. Vérifie les chances dans la fenêtre d'accouplement du jeu`)}">surplus ≈ ${k(cp.atyGain)}</span>` : ''}</div>` : ''}
    <div class="cp-line">${n > 1 ? `<span class="cp-n" title="${n} accouplements identiques à faire">${n}×</span>` : ''}${par(cp.a)}<span class="muted">×</span>${par(cp.b)}<span class="cpl-to">→</span>${gsq(cp.gen)}${many ? outcomeList(oc, cp.use) : mtag(cp.target)}</div>
    <div class="cp-reco">${rec}</div>
    <details class="cp-why"><summary>Pourquoi ?</summary>${lines.map(l => `<p>${l}</p>`).join('')}</details>
    <div class="row"><button class="ok small" data-act="toggle" data-k="${key}">${open ? 'Fermer' : 'Enregistrer le résultat'}</button><span class="spacer"></span>
      <button class="small ${ui.open === 'gen' + key ? 'primary' : 'secondary'} gen-btn" data-act="toggle" data-k="gen${key}" title="Parents de ces deux montures, tels que le jeu les affiche">${ATY_ICO} Généalogie</button></div>
    ${ui.open === 'gen' + key ? genPanel(cp, key) : ''}
    ${open ? mateForm(cp.a, cp.b, cp.target, cp.use, mk.pick === 'anima' ? need.sex : need?.sex) : ''}</div>`;
}

// Ordre d'affichage des montures dans toute l'application : génération, atypique ou non, type, sexe (♀ puis ♂),
// statut (fertile, féconde, stérile), sérénité, niveau (le plus haut d'abord)
const ST_ORD = { fertile: 0, feconde: 1, sterile: 2 };
const mountCmp = (a, b) => TYPES[a.type].gen - TYPES[b.type].gen || (isAtypical(a) - isAtypical(b))
  || gameNameCmp(TYPES[a.type].name, TYPES[b.type].name) || (a.sex === b.sex ? 0 : a.sex === 'F' ? -1 : 1)
  || (ST_ORD[a.state] ?? 9) - (ST_ORD[b.state] ?? 9) || (a.band ?? 9) - (b.band ?? 9) || (b.level || 1) - (a.level || 1);
const stLabel = s => s === 'feconde' ? 'féconde' : s === 'sterile' ? 'stérile' : 'fertile';
const HOME_ICO = '<svg class="mki" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 7.5 8 3l5.5 4.5M4 6.5V13h8V6.5M6.5 13V9.5h3V13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// Icône « lignée atypique » : une branche qui remonte
const ATY_ICO = '<svg class="mki" viewBox="0 0 16 16" aria-hidden="true"><path d="M5 1.5c0 3.5 6 3.5 6 6.5s-6 3-6 6.5M11 1.5c0 3.5-6 3.5-6 6.5s6 3 6 6.5M6.2 3.6h3.6M6.2 12.4h3.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
// pastille verte d'une atypique : son nom en jeu (code A1, A2… donné par l'outil)
const atyChip = m => `<span class="aty-n" title="${esc(`Lignée atypique : parents ${knownParents(m).map(tname).join(' et ')}. Son nom en jeu : ${m.code || '?'}`)}">${esc(m.code || '?')}</span>`;
// message après une action qui a créé des atypiques : le nom à leur donner en jeu
// (une pastille par atypique dans le message, qui reste affiché plus longtemps)
const doneAty = (base, ids) => {
  const ms = (ids || []).map(id => S.mounts.find(m => m.id === id)).filter(Boolean);
  done(base, true, ms.length ? `<span class="toast-aty">Atypique : renomme-la ${ms.map(m => atyChip(m)).join(' ')} en jeu</span>` : '');
};
// « Indigo et Amande 35,7 % · Pourpre et Amande 35,7 % »
const outcomeList = (o, opti) => {
  const f = opti && o.p < 1 ? Math.min(1, o.p + 0.2) / o.p : 1;
  return o.list.map(x => `<span class="oc-i">${mtag(x.k)}<b class="small">${(x.p * f * 100).toFixed(1).replace('.', ',')} %</b></span>`).join('');
};
// Généalogie des deux parents d'un accouplement : une ligne par monture, les colonnes alignées
function genPanel(cp, key) {
  const sp = TYPES[cp.a.type].sp, all = byGen(TYPES_BY_SP[sp].map(t => t.key));
  const row = m => { const kp = knownParents(m); return `<div class="gen-r">${gsq(TYPES[m.type].gen)}<span class="gen-m">${mtag(m.type, sexIcon(m.sex))}${isAtypical(m) ? atyChip(m) : ''}</span>
    ${typePick('gpa' + m.id, all, kp[0], { empty: 'Parent 1' })}<span class="muted">×</span>${typePick('gpb' + m.id, all, kp[1], { empty: 'Parent 2' })}
    <span>${kp.length ? `<button class="icob" data-act="clearParents" data-id="${m.id}" title="Effacer : lignée normale">✕</button>` : ''}</span></div>`; };
  return `<div class="form gen-p"><p class="muted small">Inconnus : l'outil suppose une lignée normale.</p>${row(cp.a)}${row(cp.b)}
    <div class="row small"><span class="spacer"></span><button class="small primary" data-act="genSave" data-ids="${cp.a.id},${cp.b.id}" data-ck="${key}" data-target="${cp.target}">Enregistrer</button></div></div>`;
}
function mateForm(a, b, target, opti, wantSex) {
  const oc = outcomes(a, b);
  const kids = oc.list.map(x => x.k);
  // Bébé possible : un type de l'arbre des parents ou un croisement entre deux de ces types. L'outil ne garde
  // pas les vrais ancêtres de chaque monture : on les déduit des recettes. Les plus probables d'abord, puis tous
  // les autres types jusqu'à la génération des parents + 1, pour pouvoir saisir n'importe quel résultat.
  const maxGen = Math.max(TYPES[a.type].gen, TYPES[b.type].gen) + 1;
  const sp = TYPES[a.type].sp;
  const seen = new Set(kids), take = ks => { const o = [...new Set(ks)].filter(k => !seen.has(k)); o.forEach(k => seen.add(k)); return o; };
  const up = ks => ks.filter(k => TYPES[k].gen >= 2).flatMap(k => TYPES[k].recipes.flat());
  const par = take([a.type, b.type]);
  const g1 = up([a.type, b.type]), grand = take(g1);
  const great = take(up(g1));
  const anc = [...new Set([a.type, b.type, ...g1, ...up(g1)])];
  const cross = take(anc.flatMap((x, i) => anc.slice(i).flatMap(y => childrenOf(x, y))).filter(k => TYPES[k].gen <= maxGen));
  const rest = take(TYPES_BY_SP[sp].filter(t => t.gen <= maxGen).map(t => t.key));
  const babyGroups = [['Cible', kids], ['Parents', par], ['Grands-parents', grand], ['Arrière-grands-parents', great], ['Autres croisements de la lignée', cross], ['Autres types', rest]].filter(([, ks]) => ks.length);
  const first = kids.includes(target) ? target : kids[0] ?? target;
  // un bébé de génération égale ou plus basse qu'un parent est atypique : son nom en jeu, prêt à recopier
  const pg = Math.max(TYPES[a.type].gen, TYPES[b.type].gen), codes = nextCodes(2);
  const babyCard = n => {
    const def = n === 1 ? first : '';
    const aty = def && TYPES[def].gen <= pg;
    return `<div class="baby${n === 2 ? ' b2' : ''}"${n === 2 ? ' hidden' : ''}>
      <div class="baby-h"><span class="baby-ic">${def ? ico(def) : '<span class="ico"></span>'}</span><b>Bébé ${n}</b>${n === 2 ? `<span class="baby-hint">Reproducteur</span><button class="icob" data-act="baby2x" title="Retirer le bébé 2">✕</button>` : ''}</div>
      ${typePick('bt' + n, babyGroups, def, { cls: 'baby-type' })}
      <div class="baby-r"><div class="sexseg">${['F', 'M'].map(x => `<label><input type="radio" name="bs${n}" value="${x}" ${x === (n === 1 && wantSex ? wantSex : 'M') ? 'checked' : ''}><span class="sex-${x}">${x === 'M' ? '♂' : '♀'}</span></label>`).join('')}</div>
        <select id="bb${n}" class="baby-band">${bandOptions(null)}</select></div>
      <div class="baby-aty" data-pg="${pg}"${aty ? '' : ' hidden'}><span class="muted small" title="Bébé atypique : un parent de génération égale ou plus haute. Donne-lui ce nom en jeu">Atypique, nom en jeu</span><input class="aty-in" id="bn${n}" value="${codes[n - 1]}" maxlength="20"></div></div>`;
  };
  return `<div class="form mate" data-a="${a.id}" data-b="${b.id}" data-target="${target || ''}">
    ${oc.list.length ? `<p class="note">Chances${opti ? ' avec Optimakina' : ''} : ${outcomeList(oc, opti)}${oc.unsure ? ' <span class="muted">(cas non vérifié en jeu)</span>' : ''}</p>` : ''}
    <div class="babies">${babyCard(1)}${babyCard(2)}</div>
    <div class="mate-foot"><button class="secondary small baby-add" data-act="baby2" title="Une monture avec la capacité Reproducteur peut donner deux bébés">+ Bébé 2</button>
      <span class="spacer"></span><button class="primary" data-act="mate">Valider la naissance</button></div></div>`;
}

// ---- Onglet Enclos ------------------------------------------------------------------------
function viewEnclos(c) {
  const cards = c.encs.map(e => {
    if (!e.lot) return `<div class="card dim"><div class="title"><h2>Enclos ${e.n}</h2><span class="badge">vide</span></div>
      ${encGauges(e, c)}</div>`;
    return lotView(e, c);
  }).join('');
  return cards + etableCard(c);
}
// Enclos avec un lot : frise des 3 étapes, puis l'évolution de toutes les barres
function lotView(e, c) {
  const pr = lotProgress(e, c.now, S.settings), st = pr.st, steps = lotSteps(e.lot.band);
  const pctW = (v, max) => `${Math.max(0, Math.min(100, v / max * 100)).toFixed(1)}%`;
  // Frise des étapes
  const frise = `<div class="frise">${steps.map((s, i) => {
    const n = i + 1, etat = n < st.step || (n === st.step && st.fertDone) ? 'fait' : n === st.step ? 'cours' : 'avenir';
    const fill = etat === 'fait' ? 1 : etat === 'cours' ? pr.stepFrac : 0;
    return `<div class="fz ${etat}"><div class="fz-h"><span class="fz-n">${n}</span>${s.gauges.map(g => gChip(g.g)).join('')}</div><div class="fz-b"><i style="width:${pctW(fill, 1)}"></i></div></div>`;
  }).join('')}</div>`;
  // Barres des montures
  const bar = g => {
    const v = pr.val[g], full = v >= 20000;
    return `<div class="bl">${gChip(g)}<span class="bl-n">${esc(GAUGES[g].label)}</span><div class="bl-b"><i style="width:${pctW(v, 20000)};background:${GAUGES[g].color}"></i></div><span class="bl-v${full ? ' ok' : ''}">${full ? '✓' : fmtInt(v)}</span></div>`;
  };
  // Sérénité : axe -5 000 à 5 000. Trois couloirs teintés = plages de l'Endurance, de la Maturité et de l'Amour.
  // Pendant la transition : position de départ en fantôme, cible en pointillés, lot en plein.
  const X = v => pctW(v + 5000, 10000), W = (lo, hi) => pctW(hi - lo, 10000);
  const B = i => 'B' + (i + 1);
  const [f0, f1] = pr.serStart, [slo, shi] = pr.ser, [tlo, thi] = pr.serTarget;
  const moving = st.step === 2, arrived = st.step === 3 || (moving && !pr.serMoving);
  // sérénité réelle du groupe, relevée en jeu : la plus basse et la plus haute (un champ vide garde l'estimation)
  const serEd = ui.open === 'ser' + e.n, kn = e.lot.serKnown || {};
  const serInp = (id, lab, val, known) => `<label class="serf"><span>${lab}</span><input class="num" type="number" min="-5000" max="5000" id="${id}" value="${known ? val : ''}" placeholder="${val}"><em>${known ? 'saisie' : 'estimée'}</em></label>`;
  const serForm = serEd ? `<div class="form serform"><p class="note">Sérénité relevée en jeu sur les montures du groupe. Un champ vide garde l'estimation.</p>
    <div class="serf-r">${serInp('serlo', 'La plus basse', slo, kn.lo)}${serInp('serhi', 'La plus haute', shi, kn.hi)}<button class="small primary" data-act="setSer" data-n="${e.n}">Enregistrer</button></div></div>` : '';
  const lane = (g, lo, hi, row) => `<i class="sl-z" style="left:${X(lo)};width:${W(lo, hi)};top:${row * 33.3}%;background:${GAUGES[g].color}"><span>${GSVG[g]}</span></i>`;
  const serHead = moving && !arrived ? `<b>${B(pr.bandFrom)} → ${B(pr.bandTo)}</b><span class="muted">${fmtInt(pr.shiftDone)} / ${fmtInt(pr.shift)}</span>`
    : `<b>${B(arrived ? pr.bandTo : pr.bandFrom)}</b><span class="muted">${fmtInt(slo)} à ${fmtInt(shi)}</span>${kn.lo && kn.hi ? '' : `<span class="est" title="${kn.lo || kn.hi ? 'Un seul bord saisi, l\'autre vient de la bande' : 'Bornes de la bande, pas la sérénité réelle du groupe'} : clique le crayon pour saisir">${kn.lo || kn.hi ? 'en partie estimée' : 'estimée'}</span>`}`;
  const serene = `<div class="blk"><div class="blk-h"><span class="g S" title="Sérénité">±</span><span class="bl-n">Sérénité</span><span class="spacer"></span>${serHead}${st.step <= 2 ? `<button class="eg-e" data-act="toggle" data-k="ser${e.n}" title="Saisir la sérénité réelle du groupe">${ICO_EDIT}</button>` : ''}</div>${serForm}
    <div class="sl-ax">${lane('E', -5000, -1, 0)}${lane('M', -2000, 2000, 1)}${lane('A', 0, 5000, 2)}
      ${moving ? `<i class="sl-from" style="left:${X(f0)};width:${W(f0, f1)}"></i><i class="sl-to" style="left:${X(tlo)};width:${W(tlo, thi)}"></i>` : ''}
      <i class="sl-cur" style="left:${X(slo)};width:${W(slo, shi)}"></i></div>
    <div class="sl-tk">${[-5000, -2000, 0, 2000, 5000].map(v => `<span style="left:${X(v)}">${v === 0 ? 0 : (v / 1000) + ' k'}</span>`).join('')}</div></div>`;
  // XP : niveau actuel, fin d'étape et fécondation sur une même barre ; jauge de l'enclos en dessous
  const L = pr.lv, span = Math.max(1, L.final - L.start), P = v => pctW(v - L.start, span);
  // Les niveaux sont posés sur la barre : « actuel » au-dessus de la partie pleine, « jauge vide » sous la fin
  // des hachures, « fécondation » au bout. Une étiquette proche d'un bord s'aligne sur ce bord.
  const fr = x => Math.max(0, Math.min(1, (x - L.start) / span));
  const lab = (x, html, cls) => { const f = fr(x); const al = f < 0.15 ? 'al-l' : f > 0.85 ? 'al-r' : ''; return `<span class="lvl ${cls} ${al}" style="left:${(f * 100).toFixed(1)}%">${html}</span>`; };
  const showEnd = L.xpStep && L.endStep > L.now && L.endStep < L.final;
  const xpb = `<div class="blk"><div class="blk-h">${gChip('XP')}<span class="bl-n">Niveau</span></div>
    <div class="lvg"><div class="lvw">
      <div class="lvr top">${lab(L.now, `<span class="muted">actuel</span> <b>${L.now}</b>`, '')}</div>
      <div class="lvb"><i class="lvb-e" style="width:${P(L.endStep)}"></i><i class="lvb-n" style="width:${P(L.now)}"></i>${showEnd ? `<b class="lvk" style="left:${P(L.endStep)}"></b>` : ''}<b class="lvk now" style="left:${P(L.now)}"></b></div>
      <div class="lvr bot">${!showEnd || fr(L.endStep) > 0.3 ? lab(L.start, `${L.start}`, 'muted') : ''}${showEnd ? lab(L.endStep, `<span class="muted">jauge vide</span> <b>${L.endStep}</b>`, '') : ''}</div>
    </div><div class="lvfin" title="Niveau prévu à la fécondation (jauge vidée à chaque étape d'XP)"><b>${L.final}</b><span>fécondation</span></div></div></div>`;
  return `<div class="card ${st.fertDone ? 'ready' : ''}"><div class="title"><h2>Enclos ${e.n}</h2></div>
    ${encGauges(e, c)}
    <div class="lotbox"><div class="lotbox-h"><b>Montures</b><span class="muted small">${e.lot.ids.length}</span><span class="spacer"></span><span class="badge ${st.blocked ? 'bad' : st.fertDone ? 'ok' : 'info'}">étape ${st.step}/3</span></div>
      <div class="row small">${st.blocked ? `<span class="warnline" style="margin:0">⚠ Bloquée : ${esc(st.blocked)}</span>` : `<span class="nowrap">${st.fertDone ? `<b class="ok">${readySince(st, c.now)}</b>` : `Prête <b>${fmtTime(st.readyAt, c.now)}</b> <span class="muted">· ${fmtDur(st.remaining)}</span>`}</span>`}${!st.fertDone ? `<span class="spacer"></span><button class="link small" data-act="forceStep" data-n="${e.n}" title="L'étape est déjà finie en jeu : la tâche « Fait » apparaît tout de suite">terminée en jeu ?</button>` : ''}</div>
      ${frise}
      <div class="bars" title="Estimation pour la monture la plus lente du lot">${bar('E')}${bar('M')}${bar('A')}${serene}${xpb}</div>
      ${ui.open === 'mm' + e.n ? lotEdit(e) : groupTiles(e.lot.ids)}
      <div class="row"><button class="small secondary" data-act="toggle" data-k="mm${e.n}">${ui.open === 'mm' + e.n ? 'Terminer' : 'Ajouter / retirer'}</button><span class="spacer"></span>${ui.open === 'mm' + e.n ? `<button class="small danger" data-act="cancelLot" data-n="${e.n}">Tout retirer</button>` : ''}</div></div></div>`;
}
// Prochaines échéances : frise horaire commune. Barre jusqu'à « prête », puis zone hachurée jusqu'à la fin
// de la fenêtre d'XP (attendre jusque-là fait encore gagner des niveaux).
function echeances(busy, c) {
  const H = 3600e3, t0 = c.now;
  const ends = busy.flatMap(e => { const st = c.status[e.n]; return [st.readyAt, st.xp ? st.xp.refAt : st.readyAt]; });
  const t1 = Math.ceil((Math.max(...ends) + 0.5 * H) / H) * H;
  const span = t1 - t0, X = t => `${Math.max(0, Math.min(100, (t - t0) / span * 100)).toFixed(2)}%`;
  const step = span > 16 * H ? 6 * H : span > 8 * H ? 3 * H : H;
  const hm = t => { const d = new Date(t); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  // graduations alignées sur l'heure locale (21:00, 00:00, 03:00…) ; minuit affiche le jour
  const ticks = [], h = step / H, d0 = new Date(t0);
  d0.setMinutes(0, 0, 0); d0.setHours(Math.ceil((d0.getHours() + (t0 > d0.getTime() ? 1 : 0)) / h) * h);
  for (let t = d0.getTime(); t < t1; t += step) ticks.push(t);
  const isMid = t => new Date(t).getHours() === 0;
  const tickLbl = t => isMid(t) ? `<b>${new Date(t).toLocaleDateString('fr-FR', { weekday: 'short' })}</b>` : hm(t);
  const rows = busy.map(e => {
    const st = c.status[e.n], steps = lotSteps(e.lot.band);
    // XP dès que la jauge XP est active, quelle que soit l'étape (on peut l'activer à la main)
    const xpEnd = st.xp && st.xp.refAt > st.readyAt ? st.xp.refAt : null;
    return `<div class="ech-r"><div class="ech-l"><b>Enclos ${e.n}</b><span class="ech-s" title="Jauges actives">${activeSet(e).map(g => gChip(g)).join('')}<span class="muted">${st.step}/3</span></span></div>
      <div class="ech-t">${ticks.map(t => `<i class="ech-g${isMid(t) ? ' mid' : ''}" style="left:${X(t)}"></i>`).join('')}
        <i class="ech-b" style="width:${X(st.readyAt)}"></i>${xpEnd ? `<i class="ech-x" style="left:${X(st.readyAt)};width:calc(${X(xpEnd)} - ${X(st.readyAt)})" title="Jauge XP vide à ${hm(xpEnd)} : jusque-là, le lot gagne encore de l'XP"></i>` : ''}
        <span class="ech-m" style="left:${X(st.readyAt)}" title="Étape ${st.step} prête">${hm(st.readyAt)}</span>
        ${xpEnd ? `<span class="ech-xm${(xpEnd - t0) / span > 0.9 ? ' end' : ''}" style="left:${X(xpEnd)}" title="Jauge XP vide">${hm(xpEnd)}</span>` : ''}</div>
      <div class="ech-d">${fmtDur(st.remaining)}<button class="ech-ok" data-act="forceStep" data-n="${e.n}" title="Étape ${st.step} déjà terminée en jeu : afficher la tâche « Fait » maintenant">✓</button></div></div>`;
  }).join('');
  return `<div class="card"><h2>Prochaines échéances</h2>
    <div class="ech">
      <div class="ech-r ech-ax"><div></div><div class="ech-t0">${ticks.map(t => `<span style="left:${X(t)}">${tickLbl(t)}</span>`).join('')}</div><div></div></div>
      ${rows}</div><div class="ech-leg muted small"><span><i class="lg-b"></i>en cours</span><span><i class="lg-d"></i>prête</span><span><i class="lg-x"></i>XP jusqu'à jauge vide</span></div></div>`;
}
// Jauges de l'enclos : valeur actuelle de chacune, avec un bouton pour la corriger (valeur lue en jeu)
const ICO_EDIT = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.3 2.3a1.6 1.6 0 0 1 2.3 2.3L5.4 12.8 2.5 13.5l.7-2.9z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>';
function encGauges(e, c) {
  const act = activeSet(e), full = act.length >= MAX_ACTIVE;
  const val = g => g === 'XP' ? curXp(e) : gaugeNow(e, g, c.now);
  const order = ['A', 'E', 'M', 'S+', 'S-', 'XP'];
  const open = order.find(g => ui.open === `gv${e.n}-${g}`);
  // Jauge active alors que les montures ne sont pas dans sa plage de sérénité : elles n'en profitent pas
  const ZONE = { E: [-5000, -1], M: [-2000, 2000], A: [0, 5000] };
  const ser = e.lot ? lotProgress(e, c.now, S.settings).ser : null;
  const hors = g => {
    if (!ser || !ZONE[g] || !act.includes(g)) return null;
    const [zlo, zhi] = ZONE[g], [lo, hi] = ser;
    if (hi < zlo || lo > zhi) return 'tout';
    if (lo < zlo || hi > zhi) return 'partie';
    return null;
  };
  const warns = ['E', 'M', 'A'].filter(hors).map(g => `<p class="warnline">⚠ ${esc(GAUGES[g].label)} active, mais les montures sont entre ${fmtInt(ser[0])} et ${fmtInt(ser[1])} : ${hors(g) === 'tout' ? 'aucune' : 'une partie seulement'} n'est dans sa plage (${fmtInt(ZONE[g][0])} à ${fmtInt(ZONE[g][1])})${hors(g) === 'tout' ? ' : la jauge est en pause, elle ne baisse pas' : ''}.</p>`).join('');
  const cell = g => {
    const on = act.includes(g), off = !on && full;
    const tip = on ? `${GAUGES[g].label} active : clique pour la désactiver` : off ? `Déjà ${MAX_ACTIVE} jauges actives : désactive-en une d'abord` : `Clique pour activer ${GAUGES[g].label}`;
    return `<div class="eg-c${on ? ' on' : ''}${hors(g) ? ' hors' : ''}${open === g ? ' sel' : ''}"><button class="gsw${on ? ' on' : ''}" data-act="toggleGauge" data-n="${e.n}" data-g="${g}" title="${esc(tip)}" ${off ? 'disabled' : ''}>${gChip(g)}</button><span class="eg-v">${fmtInt(Math.round(val(g)))}</span><button class="eg-e" data-act="toggle" data-k="gv${e.n}-${g}" title="Modifier : valeur lue en jeu">${ICO_EDIT}</button></div>`;
  };
  const form = open ? `<div class="form row small">${gChip(open)}<label>${esc(GAUGES[open].label)} en jeu maintenant <input class="num" type="number" min="0" max="200000" step="10" id="gv" value="${Math.round(val(open))}"></label><button class="small primary" data-act="setGauge" data-n="${e.n}" data-g="${open}">Enregistrer</button></div>` : '';
  return `<div class="sec-h">Jauges de l'enclos <span class="sec-s">${act.length}/${MAX_ACTIVE} actives</span></div><div class="egs">${order.map(cell).join('')}</div>${warns}${form}`;
}
// Modifier les montures d'un enclos : retirer vers l'étable, ajouter depuis l'étable (10 au plus)
function lotEdit(e) {
  const ids = new Set(e.lot.ids), inLot = {}, inEt = {};
  for (const m of S.mounts) {
    if (ids.has(m.id)) (inLot[m.type + '|' + m.sex] ||= { type: m.type, sex: m.sex, n: 0 }).n++;
    else if (!m.loc && m.state === 'fertile' && TYPES[m.type]) (inEt[`${m.type}|${m.sex}|${m.band ?? ''}`] ||= { type: m.type, sex: m.sex, band: m.band, n: 0 }).n++;
  }
  const full = e.lot.ids.length >= 10, b0 = e.lot.band;
  const rm = Object.values(inLot).map(g => mtile(g.type, `${sexN(g.n, g.sex)}<button class="small secondary" data-act="lotRemove" data-n="${e.n}" data-type="${g.type}" data-sex="${g.sex}" title="Remettre une monture dans l'étable">Retirer</button>`)).join('');
  const tileEt = g => mtile(g.type, `${sexN(g.n, g.sex)}<button class="small secondary" data-act="lotAdd" data-n="${e.n}" data-type="${g.type}" data-sex="${g.sex}" data-band="${g.band ?? ''}" ${full ? 'disabled' : ''}>Ajouter</button>`, g.band === b0 ? '' : 'dim', '', g.band == null ? 'sérénité ?' : `${isF(g) ? '' : SPECIES[TYPES[g.type].sp].label + ' · '}B${g.band + 1}${g.band === b0 ? '' : ' · autre bande'}`);
  const all = Object.values(inEt).sort((a, b) => (a.band ?? 9) - (b.band ?? 9) || a.type.localeCompare(b.type));
  const focus = S.settings.species, isF = g => TYPES[g.type].sp === focus;
  const same = all.filter(g => g.band === b0 && isF(g)), other = all.filter(g => !(g.band === b0 && isF(g)));
  const et = same.map(tileEt).join('') + (other.length ? `<details class="det"><summary>Autres bandes et autres espèces · ${other.reduce((n, g) => n + g.n, 0)}</summary><div class="tiles wide">${other.map(tileEt).join('')}</div></details>` : '');
  return `<div class="sec-h">Dans l'enclos · ${e.lot.ids.length}/10</div><div class="tiles wide">${rm || '<p class="note">Aucune monture.</p>'}</div>
    <div class="sec-h">Dans l'étable${full ? ' · enclos plein' : ''}</div><div class="tiles wide">${et || '<p class="note">Aucune monture fertile dans l\'étable.</p>'}</div>`;
}
// Valeur actuelle de la jauge XP d'un enclos (consommation déduite pendant une étape d'XP)
const curXp = e => { if (!e.lot) return e.xpGauge; const st = stepStatus(e, Date.now(), S.settings); return st.xp ? st.xp.gaugeNow : e.xpGauge; };
function xpGaugeForm(e) {
  return `<div class="form"><div class="row small"><label>Jauge XP de l'enclos, valeur en jeu maintenant <input class="num" type="number" min="0" max="200000" step="1000" id="xpg" value="${Math.round(curXp(e))}"></label><button class="small primary" data-act="setXpGauge" data-n="${e.n}">Enregistrer</button></div>
    <p class="note">Après une recharge, tape la valeur affichée sur la jauge de l'enclos. L'XP déjà gagnée est conservée, et le calcul repart de cette valeur.</p></div>`;
}
// Étable en matrice : une ligne par type (image + nom), une colonne par bande de sérénité puis fécondes et stériles.
// Chaque case : ♀ en haut, ♂ en bas ; le fond s'intensifie avec le nombre.
function etableCard(c) {
  // Toutes les espèces présentes : l'espèce de la stratégie d'abord, puis les autres
  const focus = S.settings.species;
  const sps = Object.keys(SPECIES).filter(sp => sp === focus || S.mounts.some(m => !m.loc && TYPES[m.type]?.sp === sp))
    .sort((a, b) => (a === focus ? -1 : b === focus ? 1 : 0));
  const total = S.mounts.filter(m => !m.loc).length;
  const multi = sps.length > 1;
  return `<div class="card"><div class="title"><h2 style="white-space:nowrap">Étable${multi ? ` <span class="muted small" style="font-weight:500">${total}</span>` : ` · ${SPECIES[focus].plural}`}</h2><button class="small ${ui.open === 'addm' ? 'primary' : 'secondary'}" data-act="toggle" data-k="addm">${ui.open === 'addm' ? 'Terminer' : 'Modifier'}</button></div>
    ${sps.map(sp => etMatrix(sp, multi, sp === focus)).join('')}${ui.open === 'addm' ? etableEdit() : ''}</div>${atypicalCard()}`;
}
// Montures à lignée atypique (un parent de génération égale ou plus haute) : à part, en tableau
function atypicalCard() {
  const sp = S.settings.species;
  const ms = S.mounts.filter(m => !m.loc && TYPES[m.type]?.sp === sp && isAtypical(m)).sort(mountCmp);
  const head = `<div class="aty-t aty-h"><span>Nom</span><span>Gen</span><span>Type</span><span>Statut</span><span>Sérénité</span><span>Niveau</span><span>Parents</span><span></span></div>`;
  const rows = ms.map(m => `<div class="aty-t"><input class="aty-in" value="${esc(m.code || '')}" data-aname="${m.id}" maxlength="20" title="Son nom en jeu : modifie-le s'il est déjà nommé autrement">${gsq(TYPES[m.type].gen)}<span>${mtag(m.type, sexIcon(m.sex))}</span>
      <span class="small">${stLabel(m.state)}</span><span class="small">${m.state === 'fertile' && m.band != null ? 'B' + (m.band + 1) : '<span class="muted">-</span>'}</span><span class="small">${m.level || 1}</span>
      <span class="aty-p">${knownParents(m).map(k => mtag(k)).join('<span class="muted">×</span>')}</span>
      <span class="aty-a"><button class="icob" data-act="clearParents" data-id="${m.id}" title="Replacer dans l'étable : effacer sa généalogie, elle redevient une monture ordinaire">${HOME_ICO}</button><button class="icob" data-act="delMount" data-id="${m.id}" title="Supprimer cette monture">✕</button></span></div>`).join('');
  const open = ui.open === 'atyAdd';
  const btn = `<button class="small ${open ? 'primary' : 'secondary'}" data-act="toggle" data-k="atyAdd">${open ? 'Fermer' : 'Déclarer'}</button>`;
  const body = ms.length ? `<p class="note">Hors des recettes normales : leurs bébés partent vers d'autres types. L'outil leur cherche un partenaire dans Accouplement.</p><div class="aty-scroll">${head}${rows}</div>`
    : `<p class="note">Aucune. Une monture née d'un accouplement raté (un parent de génération égale ou plus haute qu'elle) apparaîtra ici.</p>`;
  return `<div class="card aty-card"><div class="title"><h2>${ATY_ICO} Lignées atypiques${ms.length ? ` <span class="muted small" style="font-weight:500">${ms.length}</span>` : ''}</h2>${btn}</div>${body}${open ? atyForm(sp) : ''}</div>`;
}
// Déclarer une monture atypique : une existante de l'étable, ou une nouvelle
function atyForm(sp) {
  const f = ui.atyF ||= { existing: true, sex: 'F', state: 'feconde', band: null, level: 1 };
  const seg = (k, opts) => `<span class="fg seg-in">${opts.map(([val, l]) => `<button type="button" class="${String(f[k]) === String(val) ? 'on' : ''}" data-act="atySeg" data-k="${k}" data-v="${val}">${l}</button>`).join('')}</span>`;
  const types = TYPES_BY_SP[sp].map(t => t.key), all = types;
  const match = f.existing && f.type ? S.mounts.filter(m => !m.loc && m.type === f.type && m.sex === f.sex && m.state === f.state && !isAtypical(m) && (f.state !== 'fertile' || f.band == null || m.band === f.band)).length : null;
  return `<div class="form aty-f">
    <label class="row small"><input type="checkbox" id="atyEx" ${f.existing ? 'checked' : ''}> Prendre une monture existante de l'étable</label>
    <div class="aty-fg">
      <span class="muted small">Monture</span><div class="row small">${typePick('atyT', byGen(types), f.type, { empty: 'Type de muldo' })}${seg('sex', [['F', '<b class="sex-F">♀</b>'], ['M', '<b class="sex-M">♂</b>']])}</div>
      <span class="muted small">Statut</span><div class="row small">${seg('state', [['fertile', 'fertile'], ['feconde', 'féconde'], ['sterile', 'stérile']])}
        ${f.state === 'fertile' ? `<select id="atyB">${bandOptions(f.band)}</select>` : ''}${!f.existing ? `<label class="small">niv <input class="num tiny" type="number" id="atyL" value="${f.level || 1}" min="1" max="200"></label>` : ''}</div>
      <span class="muted small">Nom en jeu</span><div class="row small"><input id="atyName" class="aty-in" value="${esc(f.name || nextCode())}" maxlength="20" title="Le nom à donner à la monture en jeu, ou celui qu'elle porte déjà"></div>
      <span class="muted small">Parents</span><div class="row small">${typePick('atyPa', byGen(all), f.pa, { empty: 'Parent 1' })}<span class="muted">×</span>${typePick('atyPb', byGen(all), f.pb, { empty: 'Parent 2' })}</div>
    </div>
    <div class="row small">${match != null ? `<span class="muted small">${match ? `${match} correspondante${match > 1 ? 's' : ''} dans l'étable` : 'Aucune correspondante dans l\'étable'}</span>` : ''}<span class="spacer"></span><button class="small primary" data-act="atySave">Enregistrer</button></div>
    <p class="note">Les parents tels que le jeu les affiche dans la fiche de la monture (Généalogie).</p></div>`;
}
// prochain code libre (A1, A2…), comme celui que l'outil donnera
const nextCodes = k => { const used = new Set(S.mounts.map(m => m.code).filter(Boolean)); const out = []; let n = S.atyNext || 1; while (out.length < k) { if (!used.has('A' + n)) out.push('A' + n); n++; } return out; };
const nextCode = () => { const used = new Set(S.mounts.map(m => m.code).filter(Boolean)); let n = S.atyNext || 1; while (used.has('A' + n)) n++; return 'A' + n; };
// garde les choix du formulaire avant un nouveau rendu
function atyGrab() {
  const f = ui.atyF ||= {};
  if ($('#atyName')) f.name = $('#atyName').value.trim();
  if ($('#atyT')) f.type = $('#atyT').value || f.type;
  if ($('#atyPa')) f.pa = $('#atyPa').value || f.pa;
  if ($('#atyPb')) f.pb = $('#atyPb').value || f.pb;
  if ($('#atyB')) f.band = $('#atyB').value === '' ? null : +$('#atyB').value;
  if ($('#atyL')) f.level = +$('#atyL').value || 1;
}
function etMatrix(sp, multi, isFocus) {
  const all = S.mounts.filter(m => !m.loc && TYPES[m.type]?.sp === sp && !isAtypical(m));   // les atypiques ont leur section
  const unk = all.some(m => m.state === 'fertile' && m.band == null);
  const cols = [...BANDS.map(b => ({ id: 'b' + b.id, h: 'B' + (b.id + 1), t: bandLabel(b.id), f: m => m.state === 'fertile' && m.band === b.id })),
    ...(unk ? [{ id: 'b?', h: '?', t: 'Sérénité inconnue', f: m => m.state === 'fertile' && m.band == null }] : []),
    { id: 'fec', h: 'Féc.', t: 'Fécondes', f: m => m.state === 'feconde' },
    { id: 'ste', h: 'Stér.', t: 'Stériles', f: m => m.state === 'sterile' }];
  const firstSt = cols.find(x => x.id === 'fec' || x.id === 'ste'); if (firstSt) firstSt.sep = true;
  const cnt = ms => ({ F: ms.filter(m => m.sex === 'F').length, M: ms.filter(m => m.sex === 'M').length });
  // mode : 'c' case normale, 'f' ligne de total (zéros affichés), 's' somme ♀ + ♂ en un seul nombre
  const cell = (ms, col, mode = 'c') => {
    const n = cnt(ms), tot = n.F + n.M;
    const heat = mode === 'c' && tot ? Math.min(0.08 + tot * 0.06, 0.4) : 0;
    const tip = `${esc(col.t)} : ${n.F} ♀, ${n.M} ♂`;
    if (mode === 's') return `<div class="ec tt sum" title="${tip}">${tot}</div>`;
    const v = (k, x) => mode === 'f' ? `<span class="sex-${k}${x ? '' : ' nul'}">${x}</span>` : `<span class="sex-${k}">${x || ''}</span>`;
    return `<div class="ec${tot || mode === 'f' ? '' : ' z'}${col.sep ? ' sep' : ''}${mode === 'f' ? ' tt' : ''}" title="${tip}" style="${heat ? `--h:${heat}` : ''}">${tot || mode === 'f' ? v('F', n.F) + v('M', n.M) : ''}</div>`;
  };
  const types = TYPES_BY_SP[sp].filter(t => all.some(m => m.type === t.key)).sort((a, b) => a.gen - b.gen || gameNameCmp(a.name, b.name));
  const grid = `grid-template-columns: minmax(min-content, 1fr) repeat(${cols.length}, minmax(21px, 26px)) minmax(26px, 30px)`;
  const head = `<div class="eg-r eg-h"><div></div>${cols.map(col => `<div class="${col.sep ? 'sep' : ''}" title="${esc(col.t)}">${col.h}</div>`).join('')}<div>Total</div></div>`;
  const row = t => {
    const ms = all.filter(m => m.type === t.key);
    return `<div class="eg-r"><div class="eg-t" title="${tname(t.key)} · gen ${t.gen}">${gsq(t.gen)}${ico(t.key)}<span class="nm">${tname(t.key)}</span></div>
      ${cols.map(col => cell(ms.filter(col.f), col)).join('')}${cell(ms, { t: 'Total' }, 's')}</div>`;
  };
  const foot = `<div class="eg-sep"></div><div class="eg-r eg-f"><div class="eg-t"><span class="nm">Total</span></div>${cols.map(col => cell(all.filter(col.f), col, 'f')).join('')}${cell(all, { t: 'Total' }, 's')}</div>`;
  const n = cnt(all);
  const count = `${all.length} · <span class="sex-F">${n.F} ♀</span> <span class="sex-M">${n.M} ♂</span>`;
  return `${multi ? `<div class="sp-h"><b>${SPECIES[sp].plural}</b><span class="muted small">${count}</span>${isFocus ? '<span class="badge info">stratégie</span>' : ''}</div>` : `<div class="muted small" style="margin-top:-4px">${count}</div>`}
    ${types.length ? `<div class="eg" style="${grid}">${head}${types.map(row).join('')}${foot}</div>` : '<p class="note">Aucune monture.</p>'}`;
}
// Modifier l'étable : retirer des montures (une à la fois) ou en créer de nouvelles
function etableEdit() {
  const f0 = ui.newM ||= { sex: 'M', state: 'fertile' };
  const sp = f0.sp || S.settings.species, groups = {};
  for (const m of S.mounts) if (!m.loc)
    (groups[`${m.state}|${m.type}|${m.sex}|${m.band ?? ''}`] ||= { state: m.state, type: m.type, sex: m.sex, band: m.band ?? null, n: 0, lv: [] }).n++, groups[`${m.state}|${m.type}|${m.sex}|${m.band ?? ''}`].lv.push(m.level || 1);
  const ST = [['fertile', 'Fertiles'], ['feconde', 'Fécondes'], ['sterile', 'Stériles']];
  const sec = ([st, lbl]) => {
    const focus = S.settings.species, spo = k => TYPES[k].sp === focus ? 0 : 1;
    const gs = Object.values(groups).filter(g => g.state === st).sort((a, b) => spo(a.type) - spo(b.type) || TYPES[a.type].sp.localeCompare(TYPES[b.type].sp) || mountCmp(a, b));
    if (!gs.length) return '';
    const n = gs.reduce((t, g) => t + g.n, 0);
    return `<details class="det"${st === 'fertile' ? ' open' : ''}><summary>${lbl} · ${n}</summary><div class="tiles wide">${gs.map(g => mtile(g.type,
      `${sexN(g.n, g.sex)}<button class="small secondary" data-act="etRemove" data-type="${g.type}" data-sex="${g.sex}" data-state="${g.state}" data-band="${g.band ?? ''}" title="Retirer une monture de l'étable">Retirer</button>`,
      '', '', [g.band == null ? (st === 'fertile' ? 'sérénité ?' : '') : `B${g.band + 1}`, st !== 'fertile' ? `niv ${Math.max(...g.lv)}` : ''].filter(Boolean).join(' · '))).join('')}</div></details>`;
  };
  const seg = (id, opts, sel) => `<span class="fg seg-in" data-seg="${id}">${opts.map(([v, l]) => `<button type="button" class="${v === sel ? 'on' : ''}" data-act="segPick" data-seg="${id}" data-v="${v}">${l}</button>`).join('')}</span>`;
  const f = ui.newM ||= { sex: 'M', state: 'fertile' };
  const create = `<div class="form"><div class="sec-h" style="margin:0 0 6px">Créer des montures</div>
    <div class="row small"><select id="amsp" title="Espèce">${Object.entries(SPECIES).map(([k, x]) => `<option value="${k}" ${k === sp ? 'selected' : ''}>${x.plural}</option>`).join('')}</select>${typePick('amt', byGen(TYPES_BY_SP[sp].map(t => t.key)), TYPES_BY_SP[sp].some(t => t.key === f.type) ? f.type : TYPES_BY_SP[sp][0].key)}</div>
    <div class="row small">${seg('sex', [['M', '<b class="sex-M">♂</b>'], ['F', '<b class="sex-F">♀</b>']], f.sex)}${seg('state', [['fertile', 'fertile'], ['feconde', 'féconde'], ['sterile', 'stérile']], f.state)}</div>
    <div class="row small"><select id="amb">${bandOptions(f.band ?? null)}</select><label>niv <input class="num tiny" type="number" id="aml" value="${f.level || 1}" min="1" max="200"></label><label>quantité <input class="num tiny" type="number" id="amn" value="1" min="1" max="50"></label><button class="small primary" data-act="addMount">Créer</button></div>
    <p class="note">Pour une correction. Les nouvelles captures se saisissent plutôt par le scan ou dans Capture.</p></div>`;
  return `<div class="et-edit">${ST.map(sec).join('') || '<p class="note">Étable vide.</p>'}${create}</div>`;
}

// ---- Onglet Scan ---------------------------------------------------------------------------
function viewScan(c) {
  const sc = ui.scan, on = cap.isActive(), zone = cap.getZone();
  const cur = sc && !sc.compare ? sc.steps[sc.idx] : null;
  const head = `<div class="card"><div class="row"><h2>Plan de scan</h2>${sc ? `<span class="muted small">${esc(sc.label)}</span><div class="spacer"></div><button class="link small" data-act="scanAbort">abandonner</button>` : ''}</div>
    <div class="row">
      <button class="cta-cap${on ? ' on' : ''}" data-act="${on ? 'capStop' : 'capStart'}" ${cap.canCapture() ? '' : 'disabled'} title="Choisis la fenêtre du jeu dans la boîte de partage du navigateur">${on ? 'Capture en cours · arrêter' : 'Capturer le jeu'}</button>
      <button class="primary${sc?.busy ? ' busy' : ''}" data-act="scanShot" ${on && zone && cur && !sc.busy ? '' : 'disabled'} title="Lit le panneau de filtres et l'ajoute à la capture en cours">Scanner</button>
      <div class="spacer"></div>
      <button class="secondary small" data-act="zoneEdit" ${on ? '' : 'disabled'} title="Indiquer où se trouve le panneau de filtres">Zones</button>
    </div>
    ${!on || !zone || !sc ? `<div class="muted small">${!on ? 'Partage la fenêtre Dofus (pas l\'écran entier). Sans partage, colle une capture du panneau (Cmd+V).' : !zone ? 'Clique sur Zones et encadre le panneau de filtres, de « FILTRES » au bas de la section Couleurs.' : 'Choisis un scan ci-dessous.'}</div>` : ''}
    ${sc ? `<div class="chips" style="margin-top:6px">${sc.steps.map((s, i) => `<span class="chip ${sc.results[s.id] ? 'ok' : ''}" data-act="scanGoto" data-i="${i}" style="${i === sc.idx && !sc.compare ? 'outline:1px solid var(--accent)' : ''}">${esc(stepShort(s))}</span>`).join('')}</div>` : ''}
    ${cur ? scanStep(sc, cur) : ''}
    ${ui.zoneEdit ? `<div class="modal"><div class="modal-box"><div class="row"><h2>Zone : panneau de filtres</h2><div class="spacer"></div><button class="secondary small" data-act="zoneCancel">Annuler</button></div>
      <p class="muted small">Encadre le panneau de filtres, de « FILTRES » jusqu'au bas de la section Couleurs. Replie avant les sections Niveaux, Type, Génération et Capacités. Glisse pour dessiner.${zone ? ' La zone actuelle est en jaune.' : ''}</p>
      <div class="zones-wrap"><canvas id="zonecv"></canvas></div></div></div>` : ''}</div>`;
  if (!sc) return head + `<div class="card"><h2>Lancer un scan</h2>
    <div class="cta-grid">
      <button class="cta main" data-act="scanStart" data-mode="reserve"><span class="t">Réserve de l'étable</span><span class="s">12 captures · après des captures ou des naissances</span></button>
      <button class="cta" data-act="scanStart" data-mode="complet"><span class="t">Scan complet</span><span class="s">${scanPlan(S, 'complet').length} captures · tout remettre à plat</span></button>
    </div>
    <div class="row"><span class="muted small">Vérifier un lot :</span>${c.encs.map(e => `<button class="cta small" data-act="scanStart" data-mode="enclos" data-n="${e.n}">Enclos ${e.n}${e.lot ? ` · étape ${e.lot.step}` : ''}</button>`).join('')}</div></div>`;
  const done = sc.steps.filter(s => sc.results[s.id]).length;
  let tail = '';
  if (sc.compare || done === sc.steps.length) {
    const cmp = compare(S, sc.steps, sc.results, c.now);
    tail = scanSummary(cmp, scanTotals(S, sc.steps, sc.results), sc);
  } else if (done > 0) tail = `<div class="row"><button class="link small" data-act="scanCompare">Comparer maintenant (${done} capture${done > 1 ? 's' : ''} validée${done > 1 ? 's' : ''})</button></div>`;
  return head + tail;
}
// Résumé du scan : KPIs lus en jeu (avec l'enregistré de l'outil si différent), puis détail par tranche replié
function scanSummary(cmp, t, sc) {
  const SCOPE = { reserve: 'Étable · fertiles non fécondes', complet: 'Étable et enclos', enclos: 'Enclos ' + (sc.steps[0]?.enclos ?? '') };
  const part = t.slices.length < sc.steps.length ? ` · ${t.slices.length}/${sc.steps.length} captures` : '';
  const G = t.game, O = t.tool;
  const was = (g, o) => g !== o ? `<span class="was">avant ${o}</span>` : '';
  const kpi = (v, l, o) => `<div class="kpi${v !== o ? ' dif' : ''}"><div class="v">${v}</div><div class="l">${l}</div>${was(v, o)}</div>`;
  const KL = { reserve: 'Réserve', feconde: 'Fécondes', sterile: 'Stériles', enclos: 'Enclos' };
  const kinds = Object.keys(G.byKind);
  const types = [...new Set([...Object.keys(G.byType), ...Object.keys(O.byType)])]
    .map(k => [k, G.byType[k] || 0, O.byType[k] || 0]).sort((a, b) => byName(a[0], b[0]));
  const caseT = ([k, g, o]) => `<div class="case mt${g !== o ? ' dif' : ''}${g ? '' : ' vide'}" title="${tname(k)}"><div class="hd">${ico(k)}<span class="lib">${tname(k)}</span></div><span class="val">${g}${was(g, o)}</span></div>`;
  const nDiff = t.slices.filter(x => x.diff).length;
  const slice = x => `<div class="sl${x.diff ? ' dif' : ''}"><div class="sl-h"><b>${esc(stepShort(x.step))}</b>${x.step.band != null ? `<span class="muted">${esc(bandLabel(x.step.band))}</span>` : ''}<span class="spacer"></span><span class="sl-n">${x.n}${was(x.n, x.tool)}</span></div>
      ${x.rows.length ? `<div class="cases mts">${x.rows.map(r => caseT([r.type, r.game, r.tool])).join('')}</div>` : ''}</div>`;
  return `<div class="card"><div class="row"><h2>Résultat du scan</h2><span class="muted small">${SCOPE[sc.mode]}${part}</span><span class="spacer"></span>${cmp.rows.length ? `<span class="warn small">${cmp.rows.length} écart${cmp.rows.length > 1 ? 's' : ''} avec l'outil</span>` : '<span class="ok small">Aligné avec l\'outil</span>'}</div>
    <div class="kpis k3">${kpi(G.total, 'Montures', O.total)}${kpi(G.F, '<b class="sex-F">♀</b> Femelles', O.F)}${kpi(G.M, '<b class="sex-M">♂</b> Mâles', O.M)}</div>
    ${kinds.length > 1 ? `<div class="kpis k4">${kinds.map(k => kpi(G.byKind[k], KL[k], O.byKind[k] || 0)).join('')}</div>` : ''}
    <h3 class="sub">Par type · ${types.filter(x => x[1]).length}</h3>
    <div class="cases mts">${types.map(caseT).join('')}</div>
    ${cmp.notes.map(n => `<p class="note">${esc(n)}</p>`).join('')}
    <details class="det"><summary>Détail par tranche${nDiff ? `&nbsp;·&nbsp;<span class="warn">${nDiff} avec écart</span>` : ''}</summary>${t.slices.map(slice).join('')}</details>
    <div class="row">${cmp.rows.length ? '<button class="primary" data-act="scanApply">Aligner l\'outil sur le jeu</button>' : ''}<button class="secondary small" data-act="scanAbort">Fermer</button></div></div>`;
}
// Filtres à régler : une ligne de résumé. Plusieurs cases d'un même filtre forment un groupe segmenté.
// Ce qui change depuis la capture précédente est mis en avant (cartouche jaune, comme les libellés de l'outil de craft).
function filterCard(step, prev, idx, total) {
  const diff = (a, b) => !!prev && JSON.stringify(a) !== JSON.stringify(b);
  const b = step.band != null ? BANDS[step.band] : { lo: -5000, hi: 5000 };
  const pb = prev ? (prev.band != null ? BANDS[prev.band] : { lo: -5000, hi: 5000 }) : null;
  const FL = { fertile: 'Fertile', nonFeconde: 'Non féconde', feconde: 'Féconde', sterile: 'Stérile' };
  const grp = (parts, changed, title) => `<span class="fg${changed ? ' chg' : ''}" title="${title}">${parts.map(x => `<span>${x}</span>`).join('')}</span>`;
  const items = [
    grp([step.tab === 'enclos' ? `Enclos ${step.enclos}` : 'Étable'], diff(step.tab + step.enclos, prev && prev.tab + prev.enclos), 'Onglet du panneau de filtres'),
    step.fert.length ? grp(step.fert.map(f => FL[f]), diff(step.fert, prev?.fert), 'Fertilité : cases à cocher') : '',
    step.sex ? grp([step.sex === 'F' ? '<b class="sex-F">♀</b> Femelle' : '<b class="sex-M">♂</b> Mâle'], diff(step.sex, prev?.sex), 'Sexe : case à cocher') : (prev?.sex ? grp(['Sexe libre'], true, 'Sexe : aucune case') : ''),
    grp([`${b.lo} à ${b.hi}`], diff([b.lo, b.hi], pb && [pb.lo, pb.hi]), 'Sérénité : valeurs à taper'),
  ].join('');
  return `<div class="flt2"><span class="n">${idx + 1}/${total}</span>${items}</div>`;
}
// Lecture d'une étape : captures fusionnées, puis correction manuelle éventuelle des quantités
function stepParsed(sc, cur) {
  const p = mergeParsed(sc.pending[cur.id] || [], cur);
  const man = sc.manual?.[cur.id];
  if (man) { p.couleurs = { ...man }; if (!p.seen.includes('couleurs')) p.seen.push('couleurs'); p.manual = true; }
  return p;
}
function scanStep(sc, cur) {
  const pend = sc.pending[cur.id] || [];
  const parsed = stepParsed(sc, cur);
  const chk = checkStep(cur, parsed);
  const any = pend.length || parsed.manual;
  const state = any ? chk.state : 'wait';
  const filters = filterCard(cur, sc.idx > 0 ? sc.steps[sc.idx - 1] : null, sc.idx, sc.steps.length);
  const icon = { ok: '✓', wait: '…', bad: '✗' };
  const title = !any ? 'Enregistré : rien pour l\'instant' : { ok: 'Enregistré : tout est lu', wait: 'Enregistré : à compléter', bad: 'Enregistré : à corriger' }[state];
  const filterItems = chk.items.filter(it => it.k !== 'Montures');
  const mont = chk.items.find(it => it.k === 'Montures');
  const colors = Object.entries(parsed.couleurs).sort((a, b) => byName(a[0], b[0]));
  const tag = parsed.manual ? '<span class="tag faire">corrigé à la main</span>' : any ? `<span class="muted small">${pend.length} capture${pend.length > 1 ? 's' : ''}</span>` : '';
  const montures = sc.edit
    ? editForm(colors)
    : (colors.some(([, v]) => v > 0) ? `<div class="cases mts">${colors.filter(([, v]) => v > 0).map(([k, v]) => `<div class="case mt" title="${tname(k)}"><div class="hd">${ico(k)}<span class="lib">${tname(k)}</span></div><span class="val">${v}</span></div>`).join('')}</div>
`
      : (colors.length && !chk.errors.length ? '<p class="muted small">Aucune monture.</p>' : ''));
  const buttons = sc.edit
    ? '<button class="primary small" data-act="editSave">Valider</button><button class="secondary small" data-act="editClose">Fermer</button>'
    : `${any && state === 'ok' ? '<button class="primary small" data-act="scanValidate">Valider · étape suivante</button>' : any ? '<button class="secondary small" data-act="scanValidate" title="Enregistrer malgré tout ce qui a été lu">Valider quand même</button>' : ''}
       <button class="secondary small" data-act="editOpen">${parsed.manual || colors.length ? 'Modifier' : 'Saisir à la main'}</button>${any ? '<button class="link small" data-act="scanRedo">tout refaire</button>' : ''}`;
  const inline = chk.items.map(it => `<span class="${it.s}" title="${esc(it.t)}"><b>${icon[it.s]}</b>${it.k === 'Montures' ? `Montures ${chk.colorTotal}${chk.sexTotal != null && chk.colorTotal !== chk.sexTotal ? '/' + chk.sexTotal : ''}` : it.k}</span>`).join('');
  return filters + `<div class="lect ${state === 'ok' ? 'ok-bloc' : state === 'bad' ? 'bad-bloc' : ''}">
    <div class="row chk-row"><div class="chk-inline">${inline}</div><div class="spacer"></div>${tag}</div>
    ${chk.errors.length && any ? `<div class="errs">${chk.errors.map(e => `<div>${esc(e)}</div>`).join('')}</div>` : ''}
    ${parsed.reset && !chk.errors.length && !parsed.manual && !sc.edit && !parsed.seen.includes('couleurs') ? '<div class="warn small">Filtres changés : rescanne les couleurs.</div>' : ''}
    ${montures}
    <div class="row">${buttons}</div>
    ${sc.preview && !sc.edit ? `<details class="more"><summary>dernière capture lue</summary><img src="${sc.preview}" style="max-width:100%;border:1px solid var(--line);border-radius:4px;margin-top:4px">${sc.raw ? `<pre class="brut" id="raw">${esc(sc.raw)}</pre>` : ''}</details>` : ''}
  </div>` + (sc.error ? `<p class="bad small">${esc(sc.error)}</p>` : '');
}
// Mode modifier : une ligne par type, cartouche à gauche, quantité à droite (comme l'outil de craft)
function editForm(colors) {
  const sp = S.settings.species;
  const present = new Set(colors.map(([k]) => k));
  const rows = colors.length ? colors : TYPES_BY_SP[sp].filter(t => t.gen === 1).map(t => [t.key, 0]);
  return `<div class="edl">${rows.map(([k, v]) => `<label class="edl-l">${ico(k)}<span class="lib">${tname(k)}</span><input class="num" inputmode="numeric" data-ed="${k}" value="${v}"></label>`).join('')}</div>
    <div class="row small">${typePick('ed-add', byGen(TYPES_BY_SP[sp].filter(t => !present.has(t.key)).map(t => t.key)), '', { empty: '+ ajouter un type' })}</div>`;
}
function stepShort(s) {
  if (s.kind === 'enclos') return `Enclos ${s.enclos}`;
  if (s.kind === 'reserve') return `B${s.band + 1} ${s.sex === 'F' ? '♀' : '♂'}`;
  return `${s.kind === 'feconde' ? 'Fécondes' : 'Stériles'} ${s.sex === 'F' ? '♀' : '♂'}`;
}
async function scanImage(canvas) {
  const sc = ui.scan, cur = sc.steps[sc.idx];
  sc.busy = true; sc.error = null; render();
  try {
    const pre = cap.preprocess(canvas);
    sc.preview = pre.toDataURL('image/png');
    const data = await cap.ocr(pre);
    const lines = cap.readLines(canvas, data, pre.scale);
    try { await cap.readCounts(pre, data, lines); } catch { /* sans relecture des nombres, on garde ceux du texte */ }
    sc.raw = lines.length ? lines.map(l => `${l.yellow == null ? '·' : l.yellow > 0.5 ? '■' : l.yellow < 0.25 ? '□' : '?'} ${l.lum != null ? Math.round(l.lum) : '   '} ${l.text}${l.num != null ? `  [${l.num}]` : ''}`).join('\n') + (lines.tab ? `\nonglet actif : ${lines.tab}` : '') : data.text;
    (sc.pending[cur.id] ||= []).push(parsePanel(lines.length ? lines : data.text, { tab: lines.tab ?? null }));
  } catch (e) { sc.error = 'Lecture impossible : ' + e.message; }
  sc.busy = false; render();
}
function setupZoneCanvas() {
  const cv = $('#zonecv'); if (!cv || !ui.zoneEdit) return;
  const frame = ui.zoneEdit.frame;
  cv.width = frame.width; cv.height = frame.height;
  const g = cv.getContext('2d');
  const draw = () => {
    g.drawImage(frame, 0, 0);
    const z = ui.zoneEdit.rect || ui.zoneEdit.current;
    if (z) { g.strokeStyle = '#f0b84a'; g.lineWidth = Math.max(2, frame.width / 300); g.strokeRect(z.x * cv.width, z.y * cv.height, z.w * cv.width, z.h * cv.height); }
  };
  draw();
  let start = null;
  const pos = ev => { const r = cv.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height }; };
  cv.onmousedown = ev => { start = pos(ev); };
  cv.onmousemove = ev => { if (!start) return; const p = pos(ev); ui.zoneEdit.rect = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) }; draw(); };
  cv.onmouseup = () => {
    start = null;
    const z = ui.zoneEdit?.rect;
    if (z && z.w > 0.02 && z.h > 0.02) { cap.setZone(z); ui.zoneEdit = null; render(); }
  };
}

// ---- Onglet Lignées -------------------------------------------------------------------------
function viewLignees(c) {
  const p = c.plan, sp = p.sp;
  if (p.g0 == null) return `<div class="card"><h2>Collection ${SPECIES[sp].plural} complète</h2></div>`;
  const nodeHtml = (n, top) => {
    const t = TYPES[n.k];
    const tags = [];
    if (n.created) tags.push('<span class="badge ok">créé</span>');
    if (n.feconde) tags.push(`<span class="badge ok">${n.feconde} féconde${n.feconde > 1 ? 's' : ''}</span>`);
    if (n.lot) tags.push(`<span class="badge info">${n.lot} en enclos</span>`);
    if (n.etable) tags.push(`<span class="badge">${n.etable} en étable</span>`);
    if (n.sterile && p.recycle) tags.push(`<span class="badge" title="Stériles à cloner (un clone pour deux stériles)">${n.sterile} stérile${n.sterile > 1 ? 's' : ''}</span>`);
    if (n.jobs > 1e-6) tags.push(`<span class="badge acc" title="≈ ${n.attempts.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} accouplements prévus pour ${Math.ceil(n.jobs - 1e-6)} naissance(s), réussite estimée ${pct(p.pStd(n.k))}">à naître : ${Math.ceil(n.jobs - 1e-6)}</span>`);
    if (n.capture > 1e-6) tags.push(`<span class="badge bad">à capturer : ${Math.ceil(n.capture - 1e-6)}</span>`);
    const line = `<span class="node">${gsq(t.gen)}${mtag(n.k)}${tags.join('')}</span>`;
    if (!n.children.length) return `<div class="${top ? '' : 'tree'}">${line}</div>`;
    // plusieurs recettes : la principale en arbre, les autres en une ligne chacune
    const alts = n.alts?.length ? `<div class="tree alts"><span class="muted small">${n.main} couple${n.main > 1 ? 's' : ''} avec la recette ci-dessus, et aussi :</span>${n.alts.map(a => `<div class="alt">${mtag(a.r[0])}<span class="cl-x">×</span>${mtag(a.r[1])}<span class="muted small">${a.n} couple${a.n > 1 ? 's' : ''}</span></div>`).join('')}</div>` : '';
    return `<details ${top ? '' : 'open'} class="${top ? '' : 'tree'}"><summary>${line}</summary>${n.children.map(ch => nodeHtml(ch, false)).join('')}${alts}</details>`;
  };
  const byGen = {};
  for (const k of p.targets) (byGen[TYPES[k].gen] ||= []).push(k);
  const gens = Object.keys(byGen).map(Number).sort((a, b) => a - b);
  const created = TYPES_BY_SP[sp].filter(t => (S.created || {})[t.key]).length;
  return `<div class="card"><h2>Cibles actuelles</h2>
    <p class="note">Les types pas encore créés des générations ${p.g0} à ${p.g0 + p.H - 1} (horizon réglable dans ⚙). Collection : ${created}/${TYPES_BY_SP[sp].length}. Niveau prévu en sortie de lot : ${p.L}.</p>
    <p class="note">Déplie une cible pour voir le chemin jusqu'aux montures disponibles. Les quantités comptent en couples (un mâle et une femelle des bons types) et prévoient assez d'essais pour réussir chaque naissance avec ${pct(p.conf)} de chances (réglable dans ⚙), avec une réussite de ${pct(prob(p.L, p.L, false))} sans Optimakina, ${pct(prob(p.L, p.L, true))} avec. Les stériles ne comptent pas comme stock ; les clones à venir couvrent environ la moitié des parents manquants.</p></div>`
    + gens.map(g => `<div class="card"><h3 class="gh">${gsq(g)}Génération ${g}</h3>${byGen[g].map(k => nodeHtml(tree(p, S, k), true)).join('')}</div>`).join('')
    + laterGens(p, sp, gens.length ? Math.max(...gens) : 0);
}
// Générations au-delà de l'horizon : recettes seulement (pas encore de quantités), repliées
function laterGens(p, sp, after) {
  const byGen = {};
  for (const t of TYPES_BY_SP[sp]) if (t.gen > after) (byGen[t.gen] ||= []).push(t);
  const gs = Object.keys(byGen).map(Number).sort((a, b) => a - b);
  if (!gs.length) return '';
  const line = t => `<div class="later"><span class="node">${mtag(t.key)}${(S.created || {})[t.key] ? '<span class="badge ok">créé</span>' : ''}</span>
    ${(t.recipes || []).length ? `<span class="later-r"><span class="muted">←</span>${t.recipes.map(r => `${mtag(r[0])}<span class="muted">×</span>${mtag(r[1])}`).join('<span class="muted small">ou</span>')}</span>` : ''}</div>`;
  return `<div class="card"><h3>Plus tard · générations ${gs[0]} à ${gs[gs.length - 1]}</h3>
    <p class="note">Hors de l'horizon : les recettes seulement. Les quantités apparaîtront quand ces générations deviendront des cibles.</p>
    ${gs.map(g => `<details class="det"><summary><span class="gh">${gsq(g)}Génération ${g} · ${byGen[g].length} types</span></summary>${byGen[g].map(line).join('')}</details>`).join('')}</div>`;
}

// ---- Onglet Capture -------------------------------------------------------------------------
function viewCapture(c) {
  const p = c.plan, sp = p.sp, colors = BASE_COLORS(sp);
  const needs = colors.map(col => {
    const k = typeKey(sp, [col]);
    const inv = p.inv[k];
    const have = inv ? inv.etable.M + inv.etable.F + inv.lot.M + inv.lot.F + inv.feconde.M + inv.feconde.F : 0;
    const need = Math.ceil((p.capture[k] || 0) - 1e-6);
    // le plan dit de quel sexe il manque des montures (pour former ses couples)
    const nM = p.captureSex?.[k]?.M || 0, nF = Math.max(0, need - nM);
    return { k, col, need, nM, nF, have, created: !!(S.created || {})[k], prio: p.prio[k] || 0 };
  }).sort((a, b) => b.need - a.need);
  const total = needs.reduce((s, n) => s + n.need, 0);
  const sum = `<div class="card"><h2>À capturer</h2>
    <p class="note">Pour les cibles des générations ${p.g0 ?? '-'} à ${(p.g0 ?? 0) + p.H - 1}, en comptant les échecs prévus. À droite, le nombre à capturer par sexe : celui qui manque pour former les couples prévus.</p>
    <div class="tiles">${needs.map(n => mtile(n.k, n.need ? `${sexN(n.nF, 'F')}${sexN(n.nM, 'M')}` : '<span class="ok small">✓</span>', n.need ? '' : 'dim', '', `${n.have} en réserve`)).join('')}</div>
    <p class="note">Total : <b>${total}</b> montures, soit environ <b>${Math.ceil(total / bestNet(S.settings, sp).mounts)}</b> × ${esc(bestNet(S.settings, sp).label)}.</p></div>`;
  const scanCard = `<div class="card"><h2>Après une session de capture</h2><p class="note">Le plus simple : scanne la réserve de l'étable (12 captures du panneau de filtres). L'outil se met à jour tout seul.</p><div class="row"><button class="primary small" data-act="scanStart" data-mode="reserve">Scanner la réserve · 12</button></div></div>`;
  const form = `<div class="card"><h2>Saisie manuelle (secours)</h2>
    <p class="note">Dans l'étable : filtre Type ${esc(SPECIES[sp].label)} et Génération 1, puis le filtre Sérénité bande par bande. Compte chaque couleur et chaque sexe, et note-les dans la colonne de la bande.</p>
    <table class="grid capt"><tr><th colspan="2"></th>${BANDS.map(b => `<th title="${esc(bandLabel(b.id))}">B${b.id + 1}<br><span class="muted small">${esc(b.lo)}<br>${esc(b.hi)}</span></th>`).join('')}</tr>
    ${colors.flatMap(col => ['M', 'F'].map(sx => `<tr class="${sx === 'M' ? 'tm1' : 'tm2'}">${sx === 'M' ? `<td class="tdm" rowspan="2">${ico(typeKey(sp, [col]))}<span class="tdm-n">${esc(col)}</span></td>` : ''}<td class="tds">${sexIcon(sx)}</td>${BANDS.map(b => { const key = `${col}|${sx}|${b.id}`; return `<td><input class="num tiny" type="number" min="0" data-cap="${esc(key)}" value="${esc(capDraft()[key] ?? '')}"></td>`; }).join('')}</tr>`)).join('')}
    </table><div class="row"><button class="primary" data-act="saveCaptures">Enregistrer les captures</button><span class="muted small" id="capmsg"></span></div></div>`;
  return sum + scanCard + form;
}

// Saisie manuelle des captures : gardée à chaque frappe (et dans le navigateur), pour qu'un rafraîchissement de
// la page ou un rechargement ne vide pas ce qui est déjà noté
const CAP_KEY = 'elevage-capdraft';
const capDraft = () => { if (!ui.capDraft) { try { ui.capDraft = JSON.parse(localStorage.getItem(CAP_KEY) || '{}'); } catch { ui.capDraft = {}; } } return ui.capDraft; };
const capDraftSet = (key, val) => {
  const d = capDraft();
  if (val === '' || val == null) delete d[key]; else d[key] = val;
  try { Object.keys(d).length ? localStorage.setItem(CAP_KEY, JSON.stringify(d)) : localStorage.removeItem(CAP_KEY); } catch { /* stockage indisponible */ }
};

// Prix manquants pour juger l'Optimakina : la liste exacte, pour savoir quoi remplir dans ⚙
const missingPrices = () => {
  const s = S.settings, sp = s.species, out = [];
  if (!bestNet(s, sp).price) out.push(`un filet pour les ${SPECIES[sp].plural.toLowerCase()}`);
  const ord = ['extrait', 'philtre', 'potion', 'elixir'];
  const gs = ['E', 'M', 'A', 'S+', 'S-', 'XP'].filter(g => ord.slice(0, ord.indexOf(s.fuelTier?.[g] || 'extrait') + 1).some(f => !(s.fuelPrices?.[g]?.[f] > 0)));
  if (gs.length) out.push(`carburants (${gs.map(g => GAUGES[g].label).join(', ')})`);
  const noOpti = [2, 3, 4, 5, 6, 7, 8, 9, 10].filter(g => TYPES_BY_SP[sp].some(t => t.gen === g) && optiPriceOf(s, sp, g) == null);
  if (noOpti.length) out.push(`Optimakina gen ${noOpti.join(', ')}`);
  return out;
};
const pricesMissing = () => missingPrices().length > 0;

// ---- Onglet Accouplement ------------------------------------------------------------------
// Regroupe les accouplements identiques qui se suivent (même cible, mêmes types et sexes, même makina)
function groupCouples(couples) {
  const out = [];
  const key = cp => [cp.target, cp.a.type, cp.a.sex, cp.b.type, cp.b.sex, cp.makina?.pick || ''].join('/');
  for (const cp of couples) {
    const last = out[out.length - 1];
    if (last && key(last[0]) === key(cp)) last[1]++; else out.push([cp, 1]);
  }
  return out;
}
function viewFecondation(c) {
  const { couples, idle } = c.pr;
  const list = couples.length
    ? `<div class="card" id="cp-list"><div class="title"><h2 title="Classés par priorité : d'abord les types qui manquent pour compléter la génération en cours, puis ce qui fait avancer la génération la plus haute">Accouplements à faire</h2><span class="badge ok">${couples.length}</span></div>
      ${pricesMissing() ? `<p class="note" style="color:var(--accent)">Prix à renseigner dans ⚙ pour juger l'Optimakina : ${esc(missingPrices().join(', '))}.</p>` : ''}
      ${groupCouples(couples).map(([cp, n], i) => coupleBlock(cp, i, c, n)).join('<hr style="border:0;border-top:1px solid var(--line)">')}</div>`
    : `<div class="card"><h2>Aucun accouplement prêt</h2><p class="note">Il faut deux montures fécondes de sexe opposé formant un couple utile.</p></div>`;
  const idleHtml = idle.length ? `<div class="card"><h2>Fécondes en attente</h2><p class="note">Fécondes sans partenaire utile pour l'instant.</p>${groupTiles(idle.map(m => m.id))}
    <div class="row"><button class="small secondary" data-act="toggle" data-k="free">Accouplement libre</button></div>${ui.open === 'free' ? freeMateForm() : ''}</div>` : '';
  const stats = `<div class="card"><h2>Compteurs</h2><div class="kpis">
    <div class="kpi"><div class="v">${S.stats.births}</div><div class="l">naissances (succès : 1 000)</div><div class="bar"><i style="width:${Math.min(100, S.stats.births / 10)}%"></i></div></div>
    <div class="kpi"><div class="v">${S.stats.matings ? pct(S.stats.matingsOk / S.stats.matings) : '-'}</div><div class="l">réussite des accouplements${S.stats.matings ? ` <span class="muted">(${S.stats.matingsOk} sur ${S.stats.matings})</span>` : ''}</div></div></div></div>`;
  return list + idleHtml + stats;
}
function freeMateForm() {
  const fec = S.mounts.filter(m => m.state === 'feconde' && !m.loc).sort(mountCmp);
  const opt = fec.map(m => `<option value="${m.id}">${tname(m.type)} ${m.sex === 'M' ? '♂' : '♀'} niv ${m.level}</option>`).join('');
  const a = +(ui.freeA || fec[0]?.id), b = +(ui.freeB || fec[1]?.id);
  const ma = fec.find(m => m.id === a), mb = fec.find(m => m.id === b);
  return `<div class="form"><div class="row small"><select id="fa">${opt}</select> × <select id="fb">${opt}</select><button class="small" data-act="freePick">Choisir</button></div>
    ${ma && mb && ui.freeA ? mateForm(ma, mb, outcomes(ma, mb).list[0]?.k ?? childrenOf(ma.type, mb.type)[0], false) : ''}</div>`;
}

// ---- Onglet Clonage (et extraction des stériles en trop) ----------------------------------------------------------------------
// Paires identiques regroupées (même type et même sexe des deux côtés) : une ligne « ×n »
function groupClones(list) {
  const by = new Map();
  for (const cl of list) {
    const g = m => m.type + m.sex + knownParents(m).join('+') + (m.code || '');   // généalogie ou nom en jeu différents : pas regroupées
    const k = [g(cl.a), g(cl.b)].sort().join('|') + cl.useful + cl.both;
    by.has(k) ? by.get(k).n++ : by.set(k, { ...cl, n: 1 });
  }
  return [...by.values()];
}
// Une ligne de clonage (compacte), avec la saisie du résultat quand on clique « Fait »
function cloneRow(cl) {
  const key = 'cl' + cl.a.id + '-' + cl.b.id, open = ui.open === key;
  // même type et même sexe : rien à choisir, sauf si les généalogies ou les noms en jeu diffèrent
  // (le clone garde la généalogie et le nom de la monture clonée : deux atypiques jumelles se distinguent par leur nom)
  const sameGen = knownParents(cl.a).join('+') === knownParents(cl.b).join('+');
  const same = cl.a.type === cl.b.type && cl.a.sex === cl.b.sex && sameGen && (cl.a.code || '') === (cl.b.code || '');
  const lin = m => isAtypical(m) ? atyChip(m) : '';
  const side = (m, v) => `<label class="cl-o"><input type="radio" name="ck${key}" value="${v}" ${v === 'a' ? 'checked' : ''}><span class="cl-ob">${mtag(m.type, sexIcon(m.sex))}${lin(m)}${!sameGen && cl.a.type === cl.b.type ? `<span class="muted small">${knownParents(m).length ? knownParents(m).map(tname).join(' × ') : 'lignée normale'}</span>` : ''}</span></label>`;
  const half = cl.useful && !cl.both && !same;
  return `<div class="clr${open ? ' open' : ''}"><div class="cl-p">${gsq(cl.gen)}<span class="cl-m">${mtag(cl.a.type, sexIcon(cl.a.sex))}${lin(cl.a)}</span><span class="cl-x">+</span><span class="cl-m">${mtag(cl.b.type, sexIcon(cl.b.sex))}${lin(cl.b)}</span>
      <span class="cl-n">${cl.n > 1 ? `<b title="${cl.n} paires identiques">×${cl.n}</b>` : ''}${half ? '<span class="cl-h" title="Un seul des deux types sert au plan : une chance sur deux">½</span>' : ''}</span>
      <button class="small ${open || !cl.useful ? 'secondary' : 'ok'}" data-act="toggle" data-k="${key}" title="J'ai fait ce clonage en jeu : indiquer le résultat">${open ? 'Annuler' : 'Cloné'}</button></div>
    ${open ? `<div class="form cl-f" data-a="${cl.a.id}" data-b="${cl.b.id}" data-key="${key}">
      ${same ? `<input type="hidden" name="ck${key}" value="a">` : `<div class="cl-os"><span class="muted small">Ressortie :</span>${side(cl.a, 'a')}${side(cl.b, 'b')}</div>`}
      <div class="row small"><select class="cb">${bandOptions(null)}</select><span class="muted small">niveau 1</span>
        <span class="spacer"></span><button class="small primary" data-act="clone">Valider</button></div></div>` : ''}</div>`;
}
function viewRecyclage(c) {
  const all = c.allClones, ok = groupClones(all.filter(x => x.useful)), idle = groupClones(all.filter(x => !x.useful));
  const nSt = S.mounts.filter(m => m.state === 'sterile' && TYPES[m.type]?.sp === c.plan.sp).length;
  const why = !nSt ? 'Aucune stérile pour l\'instant.' : !all.length ? 'Pas deux stériles de même génération.' : 'Aucun utile : tes fertiles couvrent le plan.';
  const sug = `<div class="card"><div class="title"><h2>Clonages conseillés</h2>${ok.length ? `<span class="badge ok">${c.clones.length}</span>` : ''}<span class="spacer"></span>${S.stats.clones ? `<span class="muted small" title="Clonages enregistrés depuis le début">${S.stats.clones} faits</span>` : ''}${infoBtn('icl')}</div>
    ${infoBox('icl', `<ul><li>Deux stériles de même génération donnent une monture fertile : l'une des deux, au hasard (couleur et sexe).</li>
      <li>Le clone repasse par un enclos pour redevenir féconde.</li>
      <li>Une paire est conseillée si le plan a besoin d'un des deux types. Les autres sont rangées dans « Paires possibles ».</li>
      <li>Les parents deviennent stériles après un accouplement.</li></ul>`)}
    ${ok.length ? ok.map(cloneRow).join('') : `<p class="empty-why">${why}</p>`}
    ${idle.length ? `<details class="cl-idle"><summary>Paires possibles&nbsp;<span class="muted">(${all.length - c.clones.length})</span></summary>${idle.map(cloneRow).join('')}</details>` : ''}</div>`;
  const st = S.mounts.filter(m => m.state === 'sterile');
  const groups = {};
  for (const m of st) (groups[m.type + '/' + m.sex] ||= []).push(m);
  const list = `<div class="card"><h2>Stériles · extraction</h2>${st.length ? `<div class="tiles wide">${Object.values(groups).sort((a, b) => TYPES[b[0].type].gen - TYPES[a[0].type].gen).map(g => mtile(g[0].type, `${sexN(g.length, g[0].sex)}${TYPES[g[0].type].gen >= 2 ? `<button class="small secondary" data-act="extract" data-id="${g[0].id}" title="Extraire une monture">Extraire</button>` : '<span class="ext-no" title="Une gen 1 ne peut pas être extraite">—</span>'}`)).join('')}</div>
    <p class="note">Gen 2 et plus seulement, et seulement si elle est en trop : elle disparaît contre des ressources.</p>` : '<p class="note">Aucune monture stérile.</p>'}</div>`;
  return sug + list;
}

// ---- Onglet Collection ------------------------------------------------------------------
// ---- Onglet Stratégie : ce que le plan veut faire, génération par génération, une ligne par type -------------
// Statut d'une monture dans un couple prévu : une pastille-icône
const ST_ICO = {
  pret: '<svg viewBox="0 0 12 12"><circle cx="6" cy="6" r="5.2" fill="#3f9d55"/><path d="M3.4 6.2l1.8 1.8 3.4-3.6" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  enclos: '<svg viewBox="0 0 12 12"><rect x=".8" y=".8" width="10.4" height="10.4" rx="2.5" fill="#3d7fc4"/><path d="M3.5 3v6M6 3v6M8.5 3v6M2.5 5h7M2.5 7.5h7" stroke="#fff" stroke-width="1" stroke-linecap="round"/></svg>',
  etable: '<svg viewBox="0 0 12 12"><rect x=".8" y=".8" width="10.4" height="10.4" rx="2.5" fill="#c08a22"/><path d="M2.7 6L6 3l3.3 3v3.2H2.7z" fill="#fff"/><rect x="5" y="6.6" width="2" height="2.6" fill="#c08a22"/></svg>',
  naitre: '<svg viewBox="0 0 12 12"><rect x=".8" y=".8" width="10.4" height="10.4" rx="2.5" fill="#4a4e58"/><ellipse cx="6" cy="6.6" rx="2.6" ry="3.2" fill="none" stroke="#e8e8e8" stroke-width="1.1"/></svg>',
  capturer: '<svg viewBox="0 0 12 12"><rect x=".8" y=".8" width="10.4" height="10.4" rx="2.5" fill="#4a4e58"/><circle cx="6" cy="6" r="3.1" fill="none" stroke="#e8e8e8" stroke-width="1"/><path d="M3.8 3.8l4.4 4.4M8.2 3.8L3.8 8.2M6 2.9v6.2M2.9 6h6.2" stroke="#e8e8e8" stroke-width=".7"/></svg>',
};
const ST_LAB = { pret: 'féconde', enclos: 'en enclos', etable: 'en étable', naitre: 'à faire naître', capturer: 'à capturer' };
const stIco = (st, title = ST_LAB[st]) => `<span class="sti" title="${esc(title)}">${ST_ICO[st]}</span>`;
const stOfM = m => m.state === 'feconde' ? 'pret' : m.loc ? 'enclos' : 'etable';
// un parent dans un couple : image + pastille de statut + sexe (le nom est déjà dans l'en-tête de la recette)
function cpParent(id, type, sexHint) {
  const m = id != null ? S.mounts.find(x => x.id === id) : null;
  const st = m ? stOfM(m) : TYPES[type].gen === 1 ? 'capturer' : 'naitre';
  const sx = m ? m.sex : sexHint;
  const tip = `${tname(type)}${sx ? (sx === 'F' ? ' ♀' : ' ♂') : ''} · ${ST_LAB[st]}${m?.loc ? ` ${m.loc}` : ''}${m ? ` · niv ${m.level || 1}` : ''}`;
  return { key: `${st}${sx || ''}`, html: `<span class="cpp st-${st}" title="${esc(tip)}">${ico(type)}${stIco(st, tip)}${sx ? `<b class="sex-${sx}">${sx === 'F' ? '♀' : '♂'}</b>` : ''}</span>` };
}
// accouplements où ce type a servi de parent pour une monture des générations de l'horizon : les cibles des
// générations passées ne comptent plus quand l'horizon avance
const usedIn = (k, g0, g1) => (S.matings || []).reduce((n, m) => {
  const g = TYPES[m.target || childOf(m.a, m.b)]?.gen;
  return g >= g0 && g <= g1 ? n + (m.a === k) + (m.b === k) : n;
}, 0);
// barre : déjà utilisées, puis ton stock par statut, puis ce qui manque
const SB = [['used', 'déjà utilisée'], ['stock', 'en stock'], ['both', 'les deux parents en stock'], ['one', 'un seul parent en stock'], ['none', 'aucun parent en stock, ou à capturer']];
function viewStrategie(c) {
  const p = c.plan, sp = p.sp, g1 = p.g0 + p.H - 1;
  const rows = TYPES_BY_SP[sp].filter(t => (p.jobs[t.key] || 0) > 0 || (p.capture[t.key] || 0) > 0 || p.targets.includes(t.key));
  const byG = {};
  for (const t of rows) (byG[t.gen] ||= []).push(t.key);
  const gens = Object.keys(byG).map(Number).sort((a, b) => a - b);          // l'action du moment d'abord
  const row = k => {
    const t = TYPES[k], cs = p.couples?.[k] || [], key = 'st-' + k, open = ui.open === key;
    const isT = p.targets.includes(k);
    const uses = Object.entries(p.usedFor?.[k] || {}).sort((a, b) => b[1] - a[1]);
    // nécessaires = déjà utilisées pour les générations de l'horizon + encore à fournir (une par couple prévu
    // où il sert de parent, ou 1 pour une cible) ; à faire naître = nécessaires - utilisées - en stock
    const used = usedIn(k, p.g0, g1);
    const rest = uses.reduce((s2, [, n]) => s2 + n, 0) || (isT ? 1 : 0);
    const res = S.mounts.filter(m => m.type === k && p.reserved?.has(m.id));
    const mx = p.missSex?.[k] || { F: 0, M: 0, any: 0, stock: 0 };
    const missing = mx.F + mx.M + mx.any, anyN = isT && !uses.length ? 1 : 0;
    // ce qui manque, selon qu'on est proche de l'obtenir : les deux parents en stock, un seul, aucun
    // (réparti comme les accouplements prévus pour ce type) ; une gen 1 se capture
    const by = { used, stock: mx.stock, both: 0, one: 0, none: 0 };
    if (t.gen === 1) by.none = missing;
    else if (missing) {
      const cls = { both: 0, one: 0, none: 0 };
      for (const x of cs) cls[x.a != null && x.b != null ? 'both' : x.a != null || x.b != null ? 'one' : 'none']++;
      const tot = cls.both + cls.one + cls.none;
      if (!tot) by.none = missing;
      else {
        const raw = ['both', 'one', 'none'].map(c2 => [c2, missing * cls[c2] / tot]);
        for (const [c2, r] of raw) by[c2] = Math.floor(r);
        let left = missing - raw.reduce((n, [c2]) => n + by[c2], 0);
        for (const [c2] of [...raw].sort((x, y) => (y[1] % 1) - (x[1] % 1))) if (left > 0 && raw.find(z => z[0] === c2)[1] % 1) { by[c2]++; left--; }
      }
    }
    const bar = `<div class="stbar">${SB.map(([s2, l]) => by[s2] ? `<i class="sb-${s2}" style="flex:${by[s2]}" title="${by[s2]} ${s2 === 'none' ? (t.gen === 1 ? 'à capturer' : 'sans parent en stock') : l}"></i>` : '').join('')}</div>`;
    const cap1 = t.gen === 1, make = cap1 ? (p.capture[k] || 0) : (p.jobs[k] || 0);
    const sexes = missing ? ` <span class="kx">${mx.F ? `<b class="sex-F">${mx.F}♀</b> ` : ''}${mx.M ? `<b class="sex-M">${mx.M}♂</b> ` : ''}${mx.any ? `<b class="muted" title="Sexe indifférent">${mx.any}⚥</b>` : ''}</span>` : '';
    const kpis = `<span class="kp" title="Montures de ce type pour les générations ${p.g0} à ${g1} : une par accouplement où elle sert de parent${isT && anyN ? ', et une pour la cible elle-même' : ''}, en comptant celles déjà utilisées"><b>${used + rest}</b> nécessaire${used + rest > 1 ? 's' : ''}</span>
      <span class="kp${missing ? '' : ' kp-ok'}" title="${missing ? `Nécessaires, moins celles déjà utilisées (${used}) et ton stock (${mx.stock}).${p.recycle && make < missing ? ` Le clonage des parents en rendra environ la moitié : ${make} ${cap1 ? 'captures' : `naissances (${cs.length} accouplements)`} prévues.` : ''}` : 'Tout est déjà là'}"><b>${missing}</b> manquant${missing > 1 ? 's' : ''}${sexes}</span>`;
    const recs = Object.entries(p.recipesUsed?.[k] || {}).sort((a, b) => b[1] - a[1]);
    const recBlock = ([r, n]) => {
      const [A, B] = r.split('+'), list = cs.filter(x => x.r.join('+') === r);
      const groups = new Map();
      for (const x of list) {
        const pa = cpParent(x.a, A, x.a == null && x.b != null ? opp(S.mounts.find(m => m.id === x.b)?.sex) : null);
        const pb = cpParent(x.b, B, x.b == null && x.a != null ? opp(S.mounts.find(m => m.id === x.a)?.sex) : null);
        const g = pa.key + '|' + pb.key;
        groups.has(g) ? groups.get(g).n++ : groups.set(g, { pa, pb, n: 1, st: x.st });
      }
      const order = { pret: 0, enclos: 1, etable: 2, naitre: 3 };
      const chips = [...groups.values()].sort((x, y) => order[x.st] - order[y.st]).map(g => `<span class="cpl">${g.pa.html}<span class="cl-x">×</span>${g.pb.html}${g.n > 1 ? `<b class="cl-n">×${g.n}</b>` : ''}</span>`).join('');
      return `<div class="st-recb"><div class="st-rh">${ico(A)}<span>${esc(tname(A))}</span><span class="cl-x">×</span>${ico(B)}<span>${esc(tname(B))}</span><span class="spacer"></span><b>${n}</b><span class="muted small">accouplement${n > 1 ? 's' : ''}</span></div><div class="st-cpls">${chips}</div></div>`;
    };
    const detail = open ? `${uses.length ? `<div class="st-sec"><span class="st-lab">Sert à</span><div class="st-chips">${uses.map(([ch, n]) => `<button class="st-u link-u" data-act="recOf" data-k="${ch}">${ico(ch)}${esc(tname(ch))} <b>${n}</b></button>`).join('')}</div></div>` : ''}
      ${recs.length ? `<div class="st-sec"><span class="st-lab">Accouplements prévus</span>${recs.map(recBlock).join('')}</div>` : ''}
      ${!uses.length && !recs.length ? '<p class="muted small">Rien de plus à prévoir.</p>' : ''}` : '';
    return `<div class="st-row${open ? ' open' : ''}"><div class="st-h" data-act="toggle" data-k="${key}">${mtag(k)}${isT ? '<span class="badge acc">cible</span>' : ''}<span class="st-k">${kpis}</span><span class="st-chev">▾</span></div>${bar}${detail}</div>`;
  };
  const legend = `<div class="st-leg">${SB.map(([s, l]) => `<span><i class="sw sb-${s}"></i>${l}</span>`).join('')}</div>`;
  const maxG = Math.max(...TYPES_BY_SP[sp].map(t => t.gen));
  const strip = Array.from({ length: maxG }, (_, i) => i + 1).map(g => `<span class="hz ${g < p.g0 ? 'done' : g <= g1 ? 'on' : 'off'}" title="Génération ${g}${g < p.g0 ? ' : complète' : g <= g1 ? ' : dans l\'horizon' : ''}">G${g}${g < p.g0 ? ' ✓' : ''}</span>`).join('');
  const intro = `<div class="card"><div class="st-top"><h2>Stratégie</h2><span class="spacer"></span>${infoBtn('st-info')}</div>
    <div class="hz-row">${strip}</div>
    <p class="note">Objectif : générations <b>${p.g0} à ${g1}</b>. Clique un type pour voir à quoi il sert.</p>
    ${ui.open === 'st-info' ? `<div class="note st-more"><p>L'outil vise les ${p.H} générations à partir de la première pas encore complète (horizon réglable dans ⚙). Un type déjà obtenu peut rester dans la liste : il sert encore de parent pour la suite. Quand la génération ${p.g0} sera complète, l'objectif passera à ${p.g0 + 1} à ${g1 + 1} et les montures utilisées pour la génération ${p.g0} ne compteront plus.</p>
    <p><b>Nécessaires</b> : montures de ce type pour les générations visées, y compris celles déjà utilisées comme parent. Une cible qui sert ensuite de parent ne compte pas une fois de plus : seules les cibles de la dernière génération visée comptent pour une. <b>Manquantes</b> : ce qui reste une fois retirées les déjà utilisées et ton stock ; les montures en trop ne sont pas comptées. La barre range les manquantes selon les accouplements prévus pour les obtenir : les deux parents déjà en stock, un seul, ou aucun.</p></div>` : ''}
    ${legend}</div>`;
  return intro + gens.map(g => `<div class="card"><h3 class="gh">${gsq(g)}${g === 1 ? 'Captures' : `Génération ${g}`}<span class="muted small">${byG[g].length} type${byG[g].length > 1 ? 's' : ''}</span></h3>${byG[g].sort((a, b) => (p.jobs[b] || p.capture[b] || 0) - (p.jobs[a] || p.capture[a] || 0)).map(row).join('')}</div>`).join('');
}
const opp = sx => sx === 'M' ? 'F' : sx === 'F' ? 'M' : null;
const pStdOf = (p, k) => p.pStd ? p.pStd(k) : 0.5;

// ---- Onglet Recettes : toutes les façons d'obtenir un type, avec ton stock pour chaque parent ---------------
function stockOf(k) {
  const o = { F: { pret: 0, enclos: 0, etable: 0 }, M: { pret: 0, enclos: 0, etable: 0 }, sterile: 0 };
  for (const m of S.mounts) if (m.type === k) { if (m.state === 'sterile') o.sterile++; else o[m.sex][m.state === 'feconde' ? 'pret' : m.loc ? 'enclos' : 'etable']++; }
  return o;
}
function viewRecettes(c) {
  const p = c.plan, sp = p.sp;
  const k = ui.recType && TYPES[ui.recType]?.sp === sp ? ui.recType : (p.targets[0] || TYPES_BY_SP[sp].find(t => t.gen === 2)?.key);
  const t = TYPES[k];
  const pick = typePick('recpick', byGen(TYPES_BY_SP[sp].filter(x => x.gen >= 2).map(x => x.key)), k, { cls: 'rec-type' });
  const st = stockOf(k), tot = s => s.pret + s.enclos + s.etable;
  const sexLine = (s, sx) => `<span class="rs-s"><b class="sex-${sx}">${sx === 'F' ? '♀' : '♂'} ${tot(s)}</b>${tot(s) ? `<span class="muted small">${[s.pret ? `${s.pret} féc.` : '', s.enclos ? `${s.enclos} encl.` : '', s.etable ? `${s.etable} étab.` : ''].filter(Boolean).join(' · ')}</span>` : ''}</span>`;
  const usedIn = TYPES_BY_SP[sp].filter(x => x.recipes.some(r => r.includes(k)));
  const planned = p.recipesUsed?.[k] || {};
  const rec = ([A, B]) => {
    const a = stockOf(A), b = stockOf(B);
    const now = A === B ? Math.min(a.M.pret, a.F.pret) : Math.min(a.M.pret, b.F.pret) + Math.min(a.F.pret, b.M.pret);
    const all = A === B ? Math.min(tot(a.M), tot(a.F)) : Math.min(tot(a.M), tot(b.F)) + Math.min(tot(a.F), tot(b.M));
    const n = planned[[A, B].join('+')] || planned[[B, A].join('+')] || 0;
    const par = (x, s) => `<div class="rc-p">${gsq(TYPES[x].gen)}${mtag(x)}<div class="rc-s">${sexLine(s.F, 'F')}${sexLine(s.M, 'M')}${s.sterile ? `<span class="muted small">${s.sterile} stérile${s.sterile > 1 ? 's' : ''}</span>` : ''}</div></div>`;
    return { n, now, all, html: `<div class="rc${n ? ' on' : ''}">${n ? `<span class="badge ok rc-b">plan : ${n} couple${n > 1 ? 's' : ''}</span>` : ''}
      ${par(A, a)}<div class="rc-x">×</div>${par(B, b)}
      <div class="rc-f"><span><b>${now}</b> couple${now > 1 ? 's' : ''} prêt${now > 1 ? 's' : ''}</span><span class="muted">${all} possible${all > 1 ? 's' : ''} en comptant enclos et étable</span></div></div>` };
  };
  const rs = t.recipes.map(rec).sort((x, y) => y.n - x.n || y.all - x.all);
  return `<div class="card"><h2>Recettes</h2><p class="note">Toutes les façons d'obtenir un type, et ce que tu as pour chacune. Choisis un type :</p>${pick}</div>
    <div class="card"><div class="title"><h3 class="gh">${gsq(t.gen)}${mtag(k)}</h3>${p.targets.includes(k) ? '<span class="badge acc">cible</span>' : ''}</div>
      <div class="rc-me"><span class="muted">Tu en as</span> ${sexLine(st.F, 'F')}${sexLine(st.M, 'M')}${st.sterile ? `<span class="muted small">${st.sterile} stérile${st.sterile > 1 ? 's' : ''}</span>` : ''}</div>
      ${p.jobs[k] ? `<p class="note">Le plan prévoit <b>${p.jobs[k]}</b> naissance${p.jobs[k] > 1 ? 's' : ''} en <b>${p.attempts[k]}</b> couples.</p>` : ''}
      ${usedIn.length ? `<div class="st-for"><span class="muted">Sert à faire</span> ${usedIn.map(x => `<button class="st-u link-u" data-act="recOf" data-k="${x.key}">${esc(x.name)}</button>`).join('')}</div>` : ''}
    </div>
    <div class="card"><h3>${t.recipes.length} recette${t.recipes.length > 1 ? 's' : ''}</h3>${rs.map(r => r.html).join('')}</div>`;
}

function viewCollection() {
  const sp = ui.colSp || S.settings.species;
  const types = TYPES_BY_SP[sp];
  const byGen = {};
  for (const t of types) (byGen[t.gen] ||= []).push(t);
  const done = types.filter(t => (S.created || {})[t.key]).length;
  return `<div class="card"><div class="title"><h2>Collection</h2><select id="colsp">${Object.entries(SPECIES).map(([k, v]) => `<option value="${k}" ${k === sp ? 'selected' : ''}>${v.plural}</option>`).join('')}</select></div>
    <p class="note">${done}/${types.length} types créés. Un clic sur une tuile corrige l'état (créé / pas créé).</p>
    <div class="bar"><i style="width:${(100 * done / types.length).toFixed(1)}%"></i></div></div>`
    + Object.entries(byGen).map(([g, ts]) => {
      const d = ts.filter(t => (S.created || {})[t.key]).length;
      return `<div class="card"><h3 class="gh">${gsq(g)}Génération ${g} · ${d}/${ts.length}</h3><div class="tiles col">${ts.map(t => { const ok = (S.created || {})[t.key]; return mtile(t.key, ok ? '<b class="ok">✓</b>' : '', ok ? 'done' : 'todo', `data-act="toggleCreated" data-k="${t.key}"`); }).join('')}</div></div>`;
    }).join('');
}

const NET_SHORT = { universel: 'Universel', multi: 'Multi', renf: 'Renforcé', multiRenf: 'Multi renf.' };
// ---- Réglages -----------------------------------------------------------------------------------
// ---- Réglages : général, puis la chaîne de calcul en 4 étapes ---------------------------------
// Chaque champ s'enregistre dès qu'il change (data-set = chemin du réglage). Un champ vidé reprend la valeur calculée.
const setInp = (path, value, ph, cls = '', kind = 'num') => `<input class="num ${cls}" type="number" min="0" data-set="${path}" data-kind="${kind}" value="${value ?? ''}" placeholder="${ph ?? ''}">`;
const infoBtn = k => `<button class="ibtn${ui.open === k ? ' on' : ''}" data-act="toggle" data-k="${k}" title="Comment c'est calculé">i</button>`;
const infoBox = (k, html) => ui.open === k ? `<div class="infobox">${html}</div>` : '';
const FUEL_SHORT = { extrait: 'Extrait', philtre: 'Philtre', potion: 'Potion', elixir: 'Élixir' };
const FUEL_ORDER = ['extrait', 'philtre', 'potion', 'elixir'];
const FUEL_TINY = { extrait: 'Ext.', philtre: 'Phil.', potion: 'Pot.', elixir: 'Élix.' };
const hm = sec => fmtDur(sec);
// Valeur calculée, écrasable : tuile avec la valeur retenue ; « manuel ↺ » si elle est écrasée (clic : retour au calcul)
const ICO_RESET = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 6.2A5 5 0 1 1 3 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M2.6 2.8v3.6h3.6" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
// bouton « revenir à la valeur calculée », place réservée même quand il est caché (pas de décalage)
const resetBtn = (path, on, tip = 'Revenir à la valeur calculée') => `<button class="icob rst${on ? '' : ' hid'}" data-act="unset" data-path="${path}" title="${esc(tip)}" ${on ? '' : 'tabindex="-1"'}>${ICO_RESET}</button>`;
function kpiTile(label, path, calc, over, show, kind = 'num', toInput = x => Math.round(x)) {
  const k = 'kpi-' + path, isOver = over != null, editing = ui.open === k;
  return `<div class="kpi2${isOver ? ' over' : ''}"><div class="k2-h"><span class="k2-l">${label}</span>
      ${isOver ? resetBtn(path, true, `Valeur calculée : ${show(calc)}`) : `<button class="icob" data-act="toggle" data-k="${k}" title="Écraser la valeur calculée">${ICO_EDIT}</button>`}</div>
    ${editing && !isOver ? setInp(path, '', toInput(calc), '', kind) : `<div class="k2-v">${show(isOver ? over : calc)}</div>`}
    ${isOver ? '<span class="k2-m">valeur manuelle</span>' : ''}</div>`;
}
function viewSettings() {
  const s = S.settings, sp = s.species, L = s.breederLevel ?? 100;
  const gen = `<div class="card"><h2>Réglages</h2>
    <div class="row"><label title="Les tâches et la stratégie ne portent que sur cette espèce ; l'étable et le scan montrent toutes les espèces">Espèce de la stratégie <select data-set="species" data-kind="str">${Object.entries(SPECIES).map(([k, x]) => `<option value="${k}" ${k === sp ? 'selected' : ''}>${x.plural}</option>`).join('')}</select></label></div>
    <div class="row"><label>Niveau d'éleveur ${setInp('breederLevel', L, '', '', 'int')}</label>
      <span class="muted small">${enclosFromLevel(L)} enclos · filets : ${NETS.filter(n => L >= n.level).map(n => NET_SHORT[n.k].toLowerCase()).join(', ')}</span></div>
    <div class="row"><label>Horizon des cibles <select data-set="horizon" data-kind="int">${[1, 2, 3, 4, 5].map(n => `<option ${n === s.horizon ? 'selected' : ''}>${n}</option>`).join('')}</select> générations</label></div>
    <div class="row"><label title="Pour chaque naissance voulue, l'outil prépare assez de couples pour y arriver avec cette probabilité, échecs compris">Confiance du plan <select data-set="planConf" data-kind="num">${[[0.6, '60 %'], [0.7, '70 %'], [0.8, '80 %'], [0.9, '90 %'], [0.95, '95 %']].map(([x, l]) => `<option value="${x}" ${Math.abs(x - (s.planConf ?? 0.8)) < 1e-6 ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <span class="muted small">plus haut : plus de couples préparés d'avance, moins d'attente après un échec</span></div>
    </div>`;
  const intro = `<div class="card steps-intro"><h2>Prix des montures et Optimakina</h2>
    <p class="muted">L'outil estime ce que coûte chaque monture et s'il vaut la peine d'utiliser une Optimakina, en trois étapes qui s'enchaînent. Chaque champ s'enregistre dès qu'il change ; un résultat calculé peut être écrasé (crayon) puis rétabli (flèche).</p>
    <ol class="steps"><li><b>Monture neuve de génération 1</b><span>prix d'une capture, selon le filet</span></li>
      <li><b>Rendre une monture féconde</b><span>carburant, temps, niveau atteint et réussite d'un accouplement</span></li>
      <li><b>Prix par génération et Optimakina</b><span>de la gen 2 à la gen 10, chaque génération à partir de la précédente</span></li></ol></div>`;
  return gen + intro + stepG1(s) + stepFert(s) + stepGens(s) + `
    <div class="card"><h2>Sauvegarde</h2><div class="row"><button data-act="export">Exporter (JSON)</button><label class="small"><input type="file" id="import" accept="application/json" class="hidden"><span class="link" style="cursor:pointer" data-act="pickImport">Importer…</span></label>
    <span class="spacer"></span><button class="danger small" data-act="reset">Tout effacer</button></div></div>
    <div class="card"><h2>Journal</h2><ul class="plain log">${S.log.slice(0, 40).map(l => `<li>${fmtTime(l.ts)} · ${esc(l.text)}</li>`).join('') || '<li>vide</li>'}</ul></div>`;
}
// Étape 1 : rendre une monture féconde
function stepFert(s) {
  const G = ['E', 'M', 'A', 'S+', 'S-', 'XP'], f = fertCalc(s), tier = g => s.fuelTier?.[g] || 'extrait';
  const used = (g, fu) => FUEL_ORDER.indexOf(fu) <= FUEL_ORDER.indexOf(tier(g));
  const table = `<table class="grid fuelt"><tr><th></th>${G.map(g => `<th title="${esc(GAUGES[g].label)}">${gChip(g)}</th>`).join('')}</tr>
    ${FUEL_ORDER.map(fu => `<tr><td class="small">${FUEL_SHORT[fu]}</td>${G.map(g => `<td class="${used(g, fu) ? '' : 'off'}">${setInp(`fuelPrices.${g}.${fu}`, s.fuelPrices?.[g]?.[fu] || '', '', 'tiny')}</td>`).join('')}</tr>`).join('')}
    <tr class="tierrow"><td class="small">Jusqu'à</td>${G.map(g => `<td><select data-set="fuelTier.${g}" data-kind="str" title="Carburant le plus fort utilisé pour ${esc(GAUGES[g].label)}">${FUEL_ORDER.map(fu => `<option value="${fu}" ${fu === tier(g) ? 'selected' : ''}>${FUEL_TINY[fu]}</option>`).join('')}</select></td>`).join('')}</tr></table>`;
  const ph = f.phases;
  return `<div class="card"><div class="title"><h2>2 · Rendre une monture féconde</h2>${infoBtn('i1')}</div>
    ${infoBox('i1', `<p>Prix d'un <b>Gigantesque</b> (10 000 points) de chaque carburant, pour chaque jauge, et carburant le plus fort utilisé (« Jusqu'à »).</p>
      <ul><li>La jauge est remplie jusqu'au plafond du carburant choisi : Extrait 80 000, Philtre 140 000, Potion 180 000, Élixir 200 000. Au-dessus de 80 000 elle débite plus vite (tiers : 10, 20, 30, 40 points toutes les 10 s).</li>
      <li>On ne paie que les <b>points consommés</b>, au prix de leur tranche : jusqu'à 80 000 au prix de l'Extrait, de 80 000 à 140 000 au prix du Philtre… Le reste attend le groupe suivant (la jauge ne baisse plus quand les montures sont au maximum).</li>
      <li><b>Phase 1</b> : Endurance (ou Amour) jusqu'à 20 000. <b>Phase 2</b> : sérénité déplacée et Maturité 20 000 (moyenne des 6 bandes de départ). <b>Phase 3</b> : la dernière jauge à 20 000.</li>
      <li>L'<b>XP</b> se charge pendant les phases 1 et 3, plus le temps dédié à l'XP, jauge rechargée à son plafond quand elle est vide.</li>
      <li>Les 10 montures d'un enclos se partagent le carburant : coût par monture = coût de l'enclos ÷ 10.</li>
      <li>Le <b>niveau atteint</b> sert de niveau standard (montures fécondes ajoutées) ; la <b>réussite</b> d'un accouplement entre deux montures de ce niveau sert de base à l'étape 3.</li></ul>`)}
    ${table}
    <div class="row small"><label>Temps dédié à l'XP ${setInp('xpExtraH', s.xpExtraH || '', '0', 'tiny')} h</label><span class="muted">en plus des phases 1 et 3, seule l'XP tourne</span></div>
    <div class="phs"><span>Phase 1 <b>${hm(ph[0])}</b></span><span>Phase 2 <b>${hm(ph[1])}</b></span><span>Phase 3 <b>${hm(ph[2])}</b></span>${ph[3] ? `<span>XP seule <b>${hm(ph[3])}</b></span>` : ''}</div>
    <div class="kpis2">
      ${kpiTile('Coût par monture', 'kpi.cost', f.calc.cost, s.kpi?.cost, x => kamas(Math.round(x)))}
      ${kpiTile('Temps minimum', 'kpi.time', f.calc.time, s.kpi?.time, x => fmtDur(x), 'h', x => Math.round(x / 360) / 10)}
      ${kpiTile('Niveau atteint', 'kpi.level', f.calc.level, s.kpi?.level, x => `niv ${x}`, 'int')}
      ${kpiTile('Réussite sans makina', 'kpi.prob', prob(f.level, f.level), s.kpi?.prob, x => `${(x * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`, 'pct', x => Math.round(x * 1000) / 10)}
    </div>
    <p class="note">Dont fécondité ${kamas(Math.round(f.fertCost))} et XP ${kamas(Math.round(f.xpCost))} par monture, ${fmtInt(Math.round(f.xp))} XP. Réussite : 30 % + 0,15 % × (niveau + niveau), deux parents au niveau atteint.</p></div>`;
}
// Étape 2 : prix d'une monture neuve de génération 1
function stepG1(s) {
  const sp = ui.optSp || s.species, L = s.breederLevel ?? 100, bn = bestNet(s, sp);
  const spSel = `<span class="fg seg-in">${Object.entries(SPECIES).map(([x, d]) => `<button type="button" class="${x === sp ? 'on' : ''}" data-act="optSp" data-sp="${x}">${esc(d.plural)}</button>`).join('')}</span>`;
  const nets = `<table class="grid nets"><tr><th>Filet</th><th title="Montures par filet">Mont.</th>${Object.entries(SPECIES).map(([k, x]) => `<th>${esc(x.label)}</th>`).join('')}</tr>
    ${NETS.map(n => `<tr class="${L >= n.level ? '' : 'dim'}"><td>${esc(NET_SHORT[n.k])}<br><span class="muted small">niv ${n.level}</span></td><td>${setInp(`netMounts.${n.k}`, s.netMounts?.[n.k] || '', n.mounts, 'tiny')}</td>${n.shared
      ? `<td colspan="3" class="allsp">${setInp(`prices.nets.${n.k}`, s.prices?.nets?.[n.k] || '', '')} <span class="muted small">toutes espèces</span></td>`
      : Object.keys(SPECIES).map(k => `<td>${setInp(`prices.nets.${n.k}.${k}`, s.prices?.nets?.[n.k]?.[k] || '', '')}</td>`).join('')}</tr>`).join('')}</table>`;
  const picks = `<div class="netpicks">${Object.entries(SPECIES).map(([k, x]) => { const cur = bestNet(s, k).k;
    return `<div class="netpick"><span class="np-l">${esc(x.label)}</span><span class="fg seg-in">${netsFor(s, k).filter(n => n.ok).map(n => `<button type="button" class="${n.k === cur ? 'on' : ''}" data-act="netPick" data-sp="${k}" data-k="${n.k}" title="${esc(n.label)}">${esc(NET_SHORT[n.k])}<small>${fmtInt(Math.round(n.perMount))}/m</small></button>`).join('')}</span></div>`; }).join('')}</div>`;
  const g1 = TYPES_BY_SP[sp].filter(t => t.gen === 1);
  return `<div class="card"><div class="title"><h2>1 · Monture neuve de génération 1</h2>${infoBtn('i2')}</div>
    ${infoBox('i2', `<p>Prix d'un filet ÷ montures obtenues par filet = prix d'une monture capturée. Les montures par filet sont modifiables (valeurs par défaut : universel 1, multiplicateur 2, renforcé 4, multiplicateur renforcé 8). Les filets au-dessus de ton niveau d'éleveur sont grisés.</p><p>Le prix calculé vaut pour toutes les couleurs de génération 1 ; tu peux l'écraser couleur par couleur (champ vide = valeur calculée).</p>`)}
    ${nets}<div class="sec-h" style="margin-top:8px">Filet utilisé</div>${picks}
    <div class="row" style="margin-top:8px">${spSel}</div>
    <div class="tiles prices">${g1.map(t => mtile(t.key, `${setInp(`priceOverride.${t.key}`, s.priceOverride?.[t.key] ?? '', Math.round(bn.perMount), 'tiny')}${resetBtn(`priceOverride.${t.key}`, s.priceOverride?.[t.key] != null)}`)).join('')}</div></div>`;
}
// Étape 3 : prix par génération et Optimakina. Génération après génération : la décision pour la gen g utilise
// les prix de la gen g-1, puis donne le prix de la gen g, qui sert à la gen g+1.
function stepGens(s) {
  const sp = ui.optSp || s.species, T = optiTable(s, sp), base = stdProb(s);
  const pc = x => `${Math.round(x * 100)} %`;
  const kk = v => !isFinite(v) ? '—' : v >= 1e5 ? `${Math.round(v / 1000)} k` : fmtInt(Math.round(v));
  const verdict = r => r.price == null ? '<span class="vd na">prix ?</span>' : r.p0 >= 1 ? '<span class="vd na">inutile</span>'
    : r.nUse === r.items.length ? '<span class="vd ok">Oui</span>' : r.nUse === 0 ? '<span class="vd no">Non</span>' : `<span class="vd part">${r.nUse}/${r.items.length}</span>`;
  const stop = 'onclick="event.stopPropagation()"';
  const row = r => `<details class="opr o5"><summary><span class="op-g">${gsq(r.gen)}</span>
      <span class="op-i" ${stop}>${setInp(`genProb.${r.gen}`, r.pOver ? Math.round(s.genProb[r.gen] * 1000) / 10 : '', Math.round(base * 1000) / 10, 'tiny', 'pct')}${resetBtn(`genProb.${r.gen}`, r.pOver)}</span>
      <span class="op-i" ${stop}>${setInp(`optiPrices.${sp}.${r.gen}`, s.optiPrices?.[sp]?.[r.gen] ?? '', sp === 'muldo' ? OPTI_PRICES_DEFAULT[r.gen] : '', 'tiny')}</span>
      <span class="op-i" ${stop}>${setInp(`animaPrices.${sp}.${r.gen}`, s.animaPrices?.[sp]?.[r.gen] ?? '', sp === 'muldo' ? ANIMA_PRICES_DEFAULT[r.gen] : '', 'tiny')}</span>
      <span class="op-i" ${stop}>${setInp(`optiMarkup.${r.gen}`, s.optiMarkup?.[r.gen] ?? '', markupFor(s, r.gen), 'tiny')}</span>
      <span class="op-n gn${r.price != null && r.saving > r.price ? ' up' : ''}" title="Gain moyen d'une Optimakina sur un accouplement de gen ${r.gen} : ${Math.round((r.p1 - r.p0) * 100)} points × coût de refaire × (1 + pénibilité). Vert : supérieur à son prix">${kk(r.saving)}</span>
      <span class="op-n gn${r.animaPrice != null && r.animaSaving > r.animaPrice ? ' up' : ''}" title="Gain moyen d'une Animakina quand il ne manque plus qu'un sexe : réussite × ½ × coût de refaire × (1 + pénibilité). Vert : supérieur à son prix">${kk(r.animaSaving)}</span>
      <span class="op-n${r.nUse ? '' : ' sel'}">${kk(r.costNo)}</span><span class="op-n${r.nUse ? ' sel' : ''}">${kk(r.costYes)}</span>${verdict(r)}</summary>
    <div class="op-d"><p class="note">Réussite ${pc(r.p0)} sans, ${pc(r.p1)} avec Optimakina. Prix d'une gen ${r.gen} neuve, type par type (le prix retenu sert à la génération suivante) :</p>
    <div class="tiles prices">${r.items.map(i => mtile(i.k, `${setInp(`priceOverride.${i.k}`, i.over ? s.priceOverride[i.k] : '', Math.round(i.calcN), 'tiny')}${resetBtn(`priceOverride.${i.k}`, i.over)}`, '', '', '', i.use)).join('')}</div></div></details>`;
  return `<div class="card"><div class="title"><h2>3 · Prix par génération et makinas · ${esc(SPECIES[sp].plural)}</h2>${infoBtn('i3')}</div>
    ${infoBox('i3', `<p>Le calcul avance <b>de génération en génération</b> : pour la gen 2, on part des prix de la gen 1 (étape 1) ; on décide s'il faut une Optimakina ; cela donne le prix de la gen 2, qui sert à calculer la gen 3, et ainsi de suite. Il n'y a donc pas de boucle.</p>
      <ul><li><b>Parents</b> : prix neuf + carburant pour les rendre féconds (étape 2). Avec le clonage, un parent rend en moyenne un demi-clone : il ne compte que pour la moitié de son prix neuf, plus le carburant.</li>
      <li><b>Coût d'une monture neuve</b> : <b>sans makina</b> = coût des deux parents ÷ réussite ; <b>avec Optimakina</b> = (coût des deux parents + prix de l'Optimakina) ÷ (réussite + 20 points). L'icône ${OPTI_ICO} sur un type signale que son prix est calculé avec une Optimakina.</li><li><b>Gain par accouplement</b> : ce qu'une makina évite de perdre en moyenne sur un accouplement de cette génération. En vert quand il dépasse son prix.</li>
      <li><b>Décision</b> : on met l'Optimakina si son prix est inférieur à ce qu'elle évite : 20 points × coût de refaire la monture en cas d'échec × (1 + pénibilité). Avec une pénibilité, elle peut être retenue même si elle coûte un peu plus en kamas : c'est le prix du temps perdu à refaire.</li>
      <li><b>Animakina</b> : elle choisit le sexe du bébé. Elle n'est proposée que quand il ne manque plus qu'un seul sexe d'un type (tant que les deux manquent, chaque bébé sert). Gain = réussite × ½ × coût de refaire × (1 + pénibilité). Une seule makina par accouplement : si les deux valent le coup, l'outil conseille celle dont le gain moins le prix est le plus grand. Son prix ne change pas les coûts de ce tableau.</li>
      <li><b>Réussite</b> : par défaut celle de l'étape 2 (${pc(base)}), modifiable génération par génération.</li>
      <li>Le prix retenu (en gras) devient le prix neuf de la génération ; un prix écrasé à la main est repris tel quel par les générations suivantes.</li></ul>`)}
    <div class="row"><label class="chk"><input type="checkbox" data-set="recycle" data-kind="bool" ${s.recycle !== false ? 'checked' : ''}> Les stériles sont toujours clonés</label></div>
    <div class="op-scroll"><div class="op-in"><div class="op-grp"><span></span><span class="og-p">Prix des makinas</span><span class="og-g">Gain par accouplement</span><span class="og-c">Coût d'une monture neuve</span><span></span></div>
    <div class="op-h5"><span></span><span>Gen</span><span>Réussite %</span><span>${OPTI_ICO} Opti</span><span>${ANIMA_ICO} Anima</span><span>Pénib. %</span><span>${OPTI_ICO} Opti</span><span>${ANIMA_ICO} Anima</span><span>sans makina</span><span>avec ${OPTI_ICO}</span><span title="Optimakina conseillée pour fabriquer cette génération">Opti ?</span></div>
    ${T.rows.map(row).join('')}</div></div>
    <p class="note">Prix : médiane des types de la génération, en kamas pour une monture neuve. Clique une ligne pour le détail par type.</p></div>`;
}
// ---- Rendu général -------------------------------------------------------------------------
const VIEWS = { scan: viewScan, taches: viewTaches, enclos: viewEnclos, lignees: viewLignees, strategie: viewStrategie, recettes: viewRecettes, capture: viewCapture, fecondation: viewFecondation, recyclage: viewRecyclage, collection: viewCollection, settings: viewSettings };
function render() {
  const now = Date.now();
  const c = context(now);
  const main = $('#main');
  const scroll = (root.scrollingElement || document.documentElement).scrollTop;
  // Les sections repliables gardent leur état d'un rendu à l'autre (le rafraîchissement auto les refermait)
  const detKeys = () => { const seen = {}; return [...main.querySelectorAll('details')].map(d => {
    const k = ui.view + '|' + (d.querySelector('summary')?.textContent || '').replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 80);
    seen[k] = (seen[k] || 0) + 1; return [d, k + '|' + seen[k]]; }); };
  const det = (ui.det ||= {});
  for (const [d, k] of detKeys()) det[k] = d.open;
  main.innerHTML = VIEWS[ui.view](c);
  for (const [d, k] of detKeys()) if (k in det) d.open = det[k];
  (root.scrollingElement || document.documentElement).scrollTop = scroll;
  root.body.className = 'view-' + ui.view + (root !== document ? ' pip' : '');
  const readyN = c.encs.filter(e => e.lot && (c.status[e.n].fertDone || c.status[e.n].blocked)).length + c.lots.filter(l => l.band != null).length + (c.pr.couples.length ? 1 : 0) + (c.clones.length ? 1 : 0) + (unknownBand(c).length ? 1 : 0);
  for (const b of root.querySelectorAll('#tabs button')) {
    b.classList.toggle('on', b.dataset.view === ui.view);
    if (b.dataset.view === 'taches') b.innerHTML = 'Tâches' + (readyN ? `<span class="cnt">${readyN}</span>` : '');
  }
  $('#settings-btn').classList.toggle('on', ui.view === 'settings');
  $('#species-badge').textContent = SPECIES[S.settings.species].plural + ' · ' + S.settings.enclosCount + ' enclos';
  $('#undo').disabled = !undoStack.length;
  setupZoneCanvas();
}

// Heure saisie « à HH:MM » → horodatage (aujourd'hui, ou hier si dans le futur)
function atFrom(id) {
  const v = $(id)?.value;
  if (!v) return undefined;
  const [h, m] = v.split(':').map(Number);
  const d = new Date(); d.setHours(h, m, 0, 0);
  if (d.getTime() > Date.now() + 60e3) d.setDate(d.getDate() - 1);
  return d.getTime();
}

function onClick(ev) {
  const t = ev.target.closest('[data-act], #tabs button, #settings-btn, #undo');
  const root = ev.currentTarget;
  // sélecteur de type : un seul ouvert, fermé par un clic ailleurs
  for (const p of root.querySelectorAll?.('.tp-pop:not([hidden])') ?? []) if (!p.closest('.tpick').contains(ev.target)) p.hidden = true;
  if (ui.pqAdd && !ev.target.closest('.fq-w')) { ui.pqAdd = null; if (!t) { render(); return; } }
  if (t?.dataset.act === 'tpOpen') { const p = t.closest('.tpick').querySelector('.tp-pop'); p.hidden = !p.hidden; return; }
  if (t?.dataset.act === 'tpSel') { const pk = t.closest('.tpick'); pk.querySelector('.tp-pop').hidden = true; tpSet(pk, t.dataset.v); return; }
  if (!t) return;
  if (t.dataset.act === 'toastUndo') { if (undoStack.length) { S = undoStack.pop(); save(S); render(); } t.closest('.toast')?.remove(); return; }
  if (Date.now() < lockUntil && t.dataset.act) return;
  if (t.closest('#tabs') && t.dataset.view) { lockUntil = 0; ui.view = t.dataset.view; ui.open = null; render(); return; }
  if (t.id === 'settings-btn') { ui.view = ui.view === 'settings' ? 'taches' : 'settings'; render(); return; }
  if (t.id === 'undo') { if (undoStack.length) { S = undoStack.pop(); save(S); render(); } return; }
  const a = t.dataset.act, n = +t.dataset.n;
  const c = () => context(Date.now());
  switch (a) {
    case 'goto': ui.view = t.dataset.view; ui.open = null; render(); break;
    case 'recOf': ui.recType = t.dataset.k; ui.view = 'recettes'; ui.open = null; render(); break;
    case 'toggle': ui.open = ui.open === t.dataset.k ? null : t.dataset.k; render(); break;
    case 'setBand': { const b = $('#nb' + t.dataset.id).value; if (b === '') break; run('editMount', { id: +t.dataset.id, patch: { band: +b } }); done('Sérénité enregistrée'); break; }
    case 'forceStep': {
      const st = c().status[n];
      if (!confirm(`Enclos ${n} : l'étape ${st?.step ?? ''} est déjà terminée en jeu ?\nL'outil considère les montures arrivées au bout de l'étape et affiche la tâche « Fait ».`)) break;
      run('forceStep', { n }); done(`Enclos ${n} : étape terminée`); break;
    }
    case 'fq': case 'fqPick': {
      const { key, g } = t.dataset, card = t.closest('.card');
      const items = ui.pq?.[key]?.[g] ?? [...card.querySelectorAll(`input[data-pour="${g}"]`)].map(x => ({ fuel: x.dataset.fuel, size: x.dataset.size, n: +x.value }));
      if (a === 'fq') { const it = items[+t.dataset.i]; it.n = Math.max(0, Math.min(99, it.n + +t.dataset.d)); }
      else { items.push({ fuel: t.dataset.fuel, size: t.dataset.size, n: 1 }); ui.pqAdd = null; }
      ((ui.pq ||= {})[key] ||= {})[g] = items; render(); break;
    }
    case 'fqAdd': { const k = t.dataset.key + '|' + t.dataset.g; ui.pqAdd = ui.pqAdd === k ? null : k; render(); break; }
    case 'advance': {
      const lvl = +($('#lvl' + n)?.value || 0) || undefined, poured = readPoured(t.closest('.card'));
      ui.pq = {}; ui.pqAdd = null;
      run('advance', { n, at: atFrom('#at' + n), level: lvl, poured }, atFrom('#at' + n));
      done(`Enclos ${n} : étape validée`);
      break;
    }
    case 'startLot': {
      const l = c().lots.find(x => x.n === n);
      if (l && l.band != null) { const poured = readPoured(t.closest('.card')); ui.pq = {}; ui.pqAdd = null; run('startLot', { n, band: l.band, ids: l.ids, poured }); done(`Enclos ${n} : ${l.ids.length} montures placées`); }
      break;
    }
    case 'cancelLot': if (confirm(`Retirer les montures de l'enclos ${n} ? Elles retournent dans l'étable (leurs jauges gardent leur avancement en jeu, mais l'outil ne le suit plus).`)) { run('cancelLot', { n }); done(`Enclos ${n} : montures retirées`); } break;
    case 'toggleGauge': run('toggleGauge', { n, g: t.dataset.g }); break;
    case 'lotRemove': run('lotRemove', { n, type: t.dataset.type, sex: t.dataset.sex }); break;
    case 'lotAdd': run('lotAdd', { n, type: t.dataset.type, sex: t.dataset.sex, band: t.dataset.band === '' ? null : +t.dataset.band }); break;
    case 'setSer': {
      const rd = id => { const x = $(id).value; return x === '' ? null : +x; }, lo = rd('#serlo'), hi = rd('#serhi');
      if (lo == null && hi == null) { ui.open = null; render(); break; }
      run('setSer', { n, lo, hi }); ui.open = null; render(); done(`Enclos ${n} : sérénité enregistrée`); break;
    }
    case 'setGauge': {
      const g = t.dataset.g, value = +$('#gv').value;
      if (g === 'XP') run('setXpGauge', { n, value }); else run('setGauge', { n, g, value });
      ui.open = null; render(); done(`Enclos ${n} : ${GAUGES[g].label} à ${fmtInt(value)}`); break;
    }
    case 'setXpGauge': run('setXpGauge', { n, value: +$('#xpg').value }); ui.open = null; render(); done(`Enclos ${n} : jauge XP mise à jour`); break;
    case 'baby2': case 'baby2x': {
      const f = t.closest('.form'), card = f.querySelector('.baby.b2'), sel = f.querySelector('#bt2'), on = a === 'baby2';
      card.hidden = !on; f.querySelector('.baby-add').hidden = on;
      tpSet(sel.closest('.tpick'), on ? sel.closest('.tpick').querySelector('.tp-o')?.dataset.v : '');
      break;
    }
    case 'mate': {
      const f = t.closest('.form');
      const babies = [];
      for (const i of [1, 2]) {
        const type = f.querySelector('#bt' + i).value; if (!type) continue;
        const band = f.querySelector('#bb' + i).value;
        const ab = f.querySelector('#bn' + i), code = ab && !ab.closest('.baby-aty').hidden ? ab.value.trim() : '';
        babies.push({ type, sex: f.querySelector(`input[name=bs${i}]:checked`).value, band: band === '' ? null : +band, ...(code ? { code } : {}) });
      }
      if (babies.some(b => b.band == null) && !confirm('Sérénité du bébé non renseignée : il ne pourra pas être placé dans un lot tant qu\'elle manque. Continuer ?')) return;
      ui.open = null; ui.freeA = ui.freeB = null;
      run('mate', { aId: +f.dataset.a, bId: +f.dataset.b, babies, target: f.dataset.target || null });
      doneAty('Accouplement enregistré', S.lastAty);
      break;
    }
    case 'freePick': ui.freeA = $('#fa').value; ui.freeB = $('#fb').value; render(); break;
    case 'clearParents': run('editMount', { id: +t.dataset.id, patch: { parents: undefined } }); done('Replacée parmi les montures ordinaires'); break;
    case 'delMount': { const m = S.mounts.find(x => x.id === +t.dataset.id); run('removeMount', { id: +t.dataset.id }); done(`${m ? tname(m.type) + ' ' : ''}supprimée`); break; }
    case 'atySeg': atyGrab(); ui.atyF[t.dataset.k] = t.dataset.v; render(); break;
    case 'atySave': {
      atyGrab();
      const f = ui.atyF;
      if (!f.type || !f.pa || !f.pb) { done('Choisis le type et les deux parents', false); break; }
      if (f.existing) {
        const m = S.mounts.filter(x => !x.loc && x.type === f.type && x.sex === f.sex && x.state === f.state && !isAtypical(x) && (f.state !== 'fertile' || f.band == null || x.band === f.band)).sort(mountCmp)[0];
        if (!m) { done('Aucune monture correspondante dans l\'étable', false); break; }
        run('editMount', { id: m.id, patch: { parents: [f.pa, f.pb], code: f.name || undefined } });
      } else {
        run('addMount', { type: f.type, sex: f.sex, state: f.state, band: f.state === 'fertile' ? f.band : null, level: f.level || 1, parents: [f.pa, f.pb], code: f.name || undefined });
      }
      const nm = f.name || S.mounts.find(x => x.id === S.lastAty?.[0])?.code;
      ui.open = null; ui.atyF = { ...f, pa: null, pb: null, name: '' }; render(); done(`${tname(f.type)} ${f.sex === 'M' ? '♂' : '♀'} déclarée${nm ? ` : ${nm} en jeu` : ''}`); break;
    }
    case 'genSave': {
      const ids = t.dataset.ids.split(',').map(Number), ck = t.dataset.ck, before = t.dataset.target;
      undoStack.push(S);
      const fresh = [];
      for (const id of ids) {
        const x = $('#gpa' + id)?.value, y = $('#gpb' + id)?.value;
        if (x && y) { S = act(S, 'editMount', { id, patch: { parents: [x, y] } }); fresh.push(...S.lastAty); }
      }
      save(S); ui.open = null; render(); doneAty('Généalogie enregistrée', fresh);
      // l'accouplement a changé (autre partenaire, autre cible) : retour en haut de la liste
      const el = $(`[data-ck="${ck}"]`);
      if (!el || el.dataset.target !== before) $('#cp-list')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      break;
    }
    case 'setParents': {
      const id = t.dataset.pick ? +$('#' + t.dataset.pick).value : +t.dataset.id, sfx = t.dataset.pick ? 'new' : id;
      const x = $('#gpa' + sfx).value, y = $('#gpb' + sfx).value;
      if (t.dataset.pick) ui.open = null;
      run('editMount', { id, patch: { parents: x && y ? [x, y] : undefined } }); done(x && y ? 'Généalogie enregistrée' : 'Généalogie effacée'); break;
    }
    case 'clone': {
      const f = t.closest('.form'), band = f.querySelector('.cb').value;
      const keep = f.querySelector(`input[name="ck${f.dataset.key}"]:checked, input[type=hidden][name="ck${f.dataset.key}"]`)?.value || 'a';
      ui.open = null;
      run('clone', { aId: +f.dataset.a, bId: +f.dataset.b, keep, band: band === '' ? null : +band });
      doneAty('Clonage enregistré', S.lastAty);
      break;
    }
    case 'extract': run('extract', { id: +t.dataset.id }); break;
    case 'capStart': cap.start().then(render).catch(e => alert('Partage refusé ou impossible : ' + e.message)); break;
    case 'capStop': cap.stop(); render(); break;
    case 'zoneEdit': try { ui.zoneEdit = { frame: cap.grab(), rect: null, current: cap.getZone() }; render(); } catch (e) { alert(e.message); } break;
    case 'zoneSave': if (ui.zoneEdit?.rect?.w > 0.02) { cap.setZone(ui.zoneEdit.rect); ui.zoneEdit = null; render(); } else alert('Encadre d\'abord le panneau.'); break;
    case 'zoneCancel': ui.zoneEdit = null; render(); break;
    case 'scanStart': {
      const mode = t.dataset.mode;
      ui.scan = { mode, label: mode === 'enclos' ? 'enclos ' + n : mode === 'reserve' ? 'de la réserve' : 'complet', steps: scanPlan(S, mode, n), idx: 0, results: {}, pending: {}, busy: false, compare: false };
      ui.view = 'scan'; render(); break;
    }
    case 'scanAbort': ui.scan = null; render(); break;
    case 'scanGoto': ui.scan.idx = +t.dataset.i; ui.scan.compare = false; ui.scan.edit = false; render(); break;
    case 'scanShot': if (!ui.scan.busy) { try { scanImage(cap.crop(cap.grab(), cap.getZone())); } catch (e) { alert(e.message); } } break;
    case 'scanRedo': { const id = ui.scan.steps[ui.scan.idx].id; delete ui.scan.pending[id]; if (ui.scan.manual) delete ui.scan.manual[id]; ui.scan.preview = null; ui.scan.edit = false; render(); break; }
    case 'editOpen': ui.scan.edit = true; render(); break;
    case 'fltToggle': ev.preventDefault(); ui.fltOpen = !ui.fltOpen; render(); break;
    case 'editClose': ui.scan.edit = false; render(); break;
    case 'editSave': {
      const sc = ui.scan, id = sc.steps[sc.idx].id, vals = {};
      for (const i of root.querySelectorAll('[data-ed]')) vals[i.dataset.ed] = Math.max(0, parseInt(i.value, 10) || 0);
      (sc.manual ||= {})[id] = vals; sc.edit = false; render(); break;
    }
    case 'scanValidate': {
      const sc = ui.scan, cur = sc.steps[sc.idx];
      sc.results[cur.id] = stepParsed(sc, cur);
      sc.edit = false;
      sc.preview = null;
      const next = sc.steps.findIndex((s, i) => i > sc.idx && !sc.results[s.id]);
      if (next >= 0) sc.idx = next; else sc.compare = true;
      render(); break;
    }
    case 'scanCompare': ui.scan.compare = true; render(); break;
    case 'scanApply': {
      const sc = ui.scan;
      const steps = sc.steps.filter(s => sc.results[s.id]);
      undoStack.push(S); S = applyScan(S, steps, sc.results); save(S);
      ui.scan = null; render(); done('Outil aligné sur le jeu'); break;
    }
    case 'saveCaptures': {
      const sp = S.settings.species; let total = 0;
      const inputs = [...root.querySelectorAll('[data-cap]')].filter(i => +i.value > 0);
      if (!inputs.length) { $('#capmsg').textContent = 'Rien à enregistrer.'; return; }
      undoStack.push(S);
      for (const i of inputs) {
        const [col, sex, band] = i.dataset.cap.split('|');
        S = act(S, 'capture', { type: typeKey(sp, [col]), sex, band: +band, n: +i.value });
        total += +i.value;
      }
      ui.capDraft = {}; try { localStorage.removeItem(CAP_KEY); } catch { /* rien */ }
      save(S); render(); $('#capmsg').textContent = `${total} captures enregistrées.`; done(`${total} captures enregistrées`);
      break;
    }
    case 'optSp': ui.optSp = t.dataset.sp; render(); break;
    case 'unset': run('setPath', { path: t.dataset.path, value: null }); ui.open = null; render(); break;
    case 'netPick': run('settings', { net: { ...(typeof S.settings.net === 'object' ? S.settings.net : {}), [t.dataset.sp]: t.dataset.k } }); break;
    case 'segPick': { (ui.newM ||= {})[t.dataset.seg] = t.dataset.v; ui.newM.type = $('#amt')?.value; render(); break; }
    case 'addMount': {
      const nb = Math.max(1, Math.min(50, +$('#amn').value || 1)), band = $('#amb').value, f = ui.newM || { sex: 'M', state: 'fertile' };
      const type = $('#amt').value, level = +$('#aml').value || 1;
      Object.assign(f, { type, band: band === '' ? null : +band, level });
      undoStack.push(S);
      for (let i = 0; i < nb; i++) S = act(S, 'addMount', { type, sex: f.sex, state: f.state, band: band === '' ? null : +band, level });
      save(S); render(); done(`${nb} ${TYPES[type].name} ${f.sex === 'M' ? '♂' : '♀'} créée${nb > 1 ? 's' : ''}`); break;
    }
    case 'etRemove': {
      const d = t.dataset;
      run('removeMounts', { type: d.type, sex: d.sex, state: d.state, band: d.band === '' ? null : +d.band, n: 1 });
      done(`${TYPES[d.type].name} ${d.sex === 'M' ? '♂' : '♀'} retirée de l'étable`); break;
    }
    case 'toggleCreated': {
      const k = t.dataset.k, v = !(S.created || {})[k];
      if (confirm(`${v ? 'Marquer' : 'Retirer'} ${TYPES[k].name} ${v ? 'comme créé' : 'des types créés'} ?`)) run('setCreated', { type: k, value: v });
      break;
    }
    case 'export': {
      const blob = new Blob([JSON.stringify(S, null, 1)], { type: 'application/json' });
      const url = URL.createObjectURL(blob), aEl = document.createElement('a');
      aEl.href = url; aEl.download = `elevage-dofus-${new Date().toISOString().slice(0, 10)}.json`; aEl.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000); break;
    }
    case 'pickImport': $('#import').click(); break;
    case 'reset': if (confirm('Effacer toutes les données de l\'élevage dans ce navigateur ? Exporte avant si besoin.')) { undoStack.push(S); S = newState(); save(S); render(); } break;
  }
}
function onChange(ev) {
  if (ev.target.id === 'colsp') { ui.colSp = ev.target.value; render(); }
  if (ev.target.dataset?.aname) { const val = ev.target.value.trim(); if (val) { run('editMount', { id: +ev.target.dataset.aname, patch: { code: val } }); done('Nom enregistré'); } return; }
  if (ev.target.id === 'atyEx') { atyGrab(); ui.atyF.existing = ev.target.checked; render(); return; }
  // naissance : l'image du bébé suit le type choisi
  if (ev.target.classList.contains('rec-type') && ev.target.value) { ui.recType = ev.target.value; render(); return; }
  if (ev.target.classList.contains('baby-type')) {
    const card = ev.target.closest('.baby'), k = ev.target.value;
    card.classList.toggle('empty', !k);
    card.querySelector('.baby-ic').innerHTML = k ? ico(k) : '<span class="ico"></span>';
    const ab = card.querySelector('.baby-aty');
    if (ab) ab.hidden = !(k && TYPES[k].gen <= +ab.dataset.pg);
  }
  // Réglages : enregistrement immédiat du champ (vide = retour à la valeur calculée)
  const ds = ev.target.dataset;
  if (ds.set) {
    const el = ev.target, raw = el.value;
    const value = ds.kind === 'bool' ? el.checked : ds.kind === 'str' ? raw : raw === '' ? null
      : ds.kind === 'int' ? Math.round(+raw) : ds.kind === 'h' ? +raw * 3600 : ds.kind === 'pct' ? +raw / 100 : +raw;
    run('setPath', { path: ds.set, value });
    if (ds.set.startsWith('kpi.')) ui.open = null;
    return;
  }
  // Création de montures : la génération filtre les types, le type choisi fixe la génération
  if (ev.target.id === 'amsp') { const f = (ui.newM ||= { sex: 'M', state: 'fertile' }); f.sp = ev.target.value; f.type = null; f.gen = null; render(); }
  if (ev.target.id === 'amg') { const f = (ui.newM ||= { sex: 'M', state: 'fertile' }); f.gen = ev.target.value ? +ev.target.value : null; if (f.type && f.gen && TYPES[f.type].gen !== f.gen) f.type = null; render(); }
  if (ev.target.id === 'amt') { const f = (ui.newM ||= { sex: 'M', state: 'fertile' }); f.type = ev.target.value; f.gen = TYPES[f.type].gen; render(); }
  if (ev.target.id === 'ed-add' && ev.target.value && ui.scan) {
    const sc = ui.scan, id = sc.steps[sc.idx].id, vals = {};
    for (const i of root.querySelectorAll('[data-ed]')) vals[i.dataset.ed] = Math.max(0, parseInt(i.value, 10) || 0);
    vals[ev.target.value] = 0; (sc.manual ||= {})[id] = vals; render();
  }
  if (ev.target.id === 'import') {
    const f = ev.target.files[0]; if (!f) return;
    f.text().then(txt => { try { undoStack.push(S); S = migrate(JSON.parse(txt)); save(S); render(); } catch (e) { alert('Fichier illisible : ' + e.message); } });
  }
}
function onPaste(ev) {
  if (!ui.scan || ui.scan.compare || ui.scan.edit || ui.view !== 'scan') return;
  const item = [...(ev.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (!item) return;
  ev.preventDefault();
  cap.fromBlob(item.getAsFile()).then(scanImage);
}
function onInput(ev) { if (ev.target.dataset?.cap) capDraftSet(ev.target.dataset.cap, ev.target.value); }
function bind(doc) { doc.addEventListener('click', onClick); doc.addEventListener('input', onInput); doc.addEventListener('change', onChange); doc.addEventListener('paste', onPaste); }
bind(document);

// ---- Fenêtre flottante (Document Picture-in-Picture, Chrome/Edge) ----------------
const pipBtn = document.querySelector('#pip');
const ICONE_PIP = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="8" y="8" width="5" height="4" rx=".8" fill="currentColor"/></svg>';
const ICONE_RAMENER = '<svg class="ic" viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M11.5 5.5 6.5 10.5M6.5 6.5v4h4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const iconePip = on => { pipBtn.innerHTML = on ? ICONE_RAMENER : ICONE_PIP; pipBtn.classList.toggle('on', on); pipBtn.title = on ? 'Ramener l\'outil dans la page' : 'Fenêtre flottante : l\'outil reste au-dessus du jeu (Chrome, Edge)'; };
iconePip(false);
if ('documentPictureInPicture' in window) pipBtn.classList.remove('hidden');
pipBtn.onclick = async () => {
  if (root !== document) { window.documentPictureInPicture.window?.close(); return; }
  let pip;
  try { pip = await window.documentPictureInPicture.requestWindow({ width: 400, height: 800 }); }
  catch (e) { alert('Fenêtre flottante indisponible : ' + e.message); return; }
  for (const ss of document.styleSheets) {
    try { const st = pip.document.createElement('style'); st.textContent = [...ss.cssRules].map(r => r.cssText).join('\n'); pip.document.head.appendChild(st); }
    catch { const link = pip.document.createElement('link'); link.rel = 'stylesheet'; link.href = ss.href; pip.document.head.appendChild(link); }
  }
  pip.document.title = 'Élevage Dofus';
  const parts = ['header.top', 'main'].map(sel => document.querySelector(sel));
  const placeholder = document.createElement('div');
  placeholder.className = 'card pip-placeholder';
  placeholder.innerHTML = '<p>L\'outil est ouvert dans la fenêtre flottante.</p><p class="muted small">Ferme-la pour le ramener ici.</p>';
  document.body.insertBefore(placeholder, document.querySelector('footer'));
  parts.forEach(el => pip.document.body.appendChild(el));
  root = pip.document; bind(pip.document);
  iconePip(true); render();
  pip.addEventListener('pagehide', () => {
    parts.forEach(el => document.body.insertBefore(el, placeholder));
    placeholder.remove(); root = document; iconePip(false); render();
  });
};

// Rafraîchit les échéances toutes les 30 s (sans toucher à un formulaire ouvert)
cap.onChange(render);
setInterval(() => { if (!ui.open && !ui.zoneEdit && !ui.scan?.busy && !(root.activeElement && /INPUT|SELECT/.test(root.activeElement.tagName))) render(); }, 30000);
window.addEventListener('storage', e => { if (e.key === 'elevage-dofus-v1') { S = load(); render(); } });
render();

// ---- Nouvelle version en ligne (même bandeau que l'outil de craft) ----------------------
// GitHub Pages laisse le navigateur garder la page 10 min : on compare la version chargée
// (suffixe ?v= posé au déploiement) à celle en ligne, et on propose de recharger.
const versionChargee = new URL(import.meta.url).searchParams.get('v');
async function verifierVersion() {
  if (!versionChargee) return; // en local : pas de suffixe, pas de vérification
  try {
    const html = await (await fetch(`index.html?nocache=${Date.now()}`, { cache: 'no-store' })).text();
    const enLigne = html.match(/ui\.js\?v=([a-f0-9]+)/)?.[1];
    if (enLigne && enLigne !== versionChargee) {
      // bandeau sur la page et, si elle est ouverte, dans la fenêtre flottante
      for (const doc of [document, window.documentPictureInPicture?.window?.document].filter(Boolean)) {
        if (doc.querySelector('#maj')) continue;
        const b = doc.createElement('div');
        b.id = 'maj'; b.className = 'maj';
        b.innerHTML = 'Nouvelle version disponible <button class="primary small">Recharger</button>';
        b.querySelector('button').onclick = () => { window.documentPictureInPicture?.window?.close(); location.reload(); };
        doc.body.prepend(b);
      }
    }
  } catch {}
}
verifierVersion();
setInterval(verifierVersion, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) verifierVersion(); });
window.addEventListener('focus', verifierVersion);
