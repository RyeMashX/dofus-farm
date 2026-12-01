import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePanel, checkStep, scanPlan, compare, applyScan, mergeParsed } from '../src/scan.js';
import { newState, act } from '../src/store.js';

// Textes réellement produits par l'OCR sur les captures de Charles (après inversion des couleurs)
const ETABLE_BAS = `STATISTIQUES =
[O Besoin d'amour 2
(O Besoin d'endurance: 2
(O Besoin de maturité 2
(O Monture sans nom 2
[O Sérénité moyenne o
(O Sérénité négative 2
(O Sérénité positive o
COULEURS =
OO Muldo Doré oO
(O Muldo Indigo o
(O Muldo Orchidée 1
[(O Muldo Pourpre 1
(O Muldo Ébène oO
CAPACITÉS =
[O Sans capacité 2`;
const ETABLE_HAUT = `TYPE —
(O Muldo 2
GÉNÉRATION —
[9 Génération 1 2
FERTILITÉ —
(Q Fertile 2
[9 Non féconde 2
[7 Non sénile 2
SEXE D
(A ? Monture femelle 2
(O &d Monture mâle 0
SÉRÉNITÉ D
de -5000 à -4000
eee`;
const ENCLOS = `STATISTIQUES —
;
(O Amour au maximum 0
(O Besoin d'amour 2
(O Besoin d'endurance 2
( Besoin de maturité 2
Oo Endurance au 0
maximum
(O Maturité au maximum 0
(O Monture sans nom 2
(O Sérénité moyenne 2
(O Sérénité négative (o)
(O Sérénité positive 2
COULEURS —
(GO Muldo Indigo 1
(O Muldo Orchidée 1
CAPACITÉS —
(O Sans capacité 2`;
const PANNEAU_COMPLET = `SEXE on
(A ? Monture femelle 2

(DO d Monture mâle 0
SÉRÉNITÉ on
de -5000 à  -4000

@ e @

| STATISTIQUES —
| [A Besoin d'amour 2
[D Besoin d'endurance 2
[Q Besoin de maturité 2
(Q Monture sans nom 2
[] Sérénité moyenne 0
[ Sérénité négative 2
[{] Sérénité positive 0
COULEURS —
| (O Muldo Doré ()
[] Muldo Indigo 0
(O Muldo Orchidée 1
[] Muldo Pourpre 1
(O Muldo Ébène ()
CAPACITÉS —`;

test('lecture du panneau : couleurs, zéros lus « o » ou « () », libellés coupés', () => {
  const p = parsePanel(ETABLE_HAUT + '\n' + ETABLE_BAS);
  assert.deepEqual(p.couleurs, { 'muldo:Doré': 0, 'muldo:Indigo': 0, 'muldo:Orchidée': 1, 'muldo:Pourpre': 1, 'muldo:Ebène': 0 });
  assert.deepEqual(p.sexe, { F: 2, M: 0 });
  assert.deepEqual(p.serenity, { lo: -5000, hi: -4000 });
  assert.equal(p.fertilite.nonFeconde, 2);
  assert.equal(p.statistiques.serNeg, 2);
  const e = parsePanel(ENCLOS);
  assert.equal(e.statistiques.Emax, 0);
  assert.equal(e.statistiques.serNeg, 0);
  assert.deepEqual(e.couleurs, { 'muldo:Indigo': 1, 'muldo:Orchidée': 1 });
  const c = parsePanel(PANNEAU_COMPLET);
  assert.equal(c.couleurs['muldo:Doré'], 0);
  assert.equal(c.couleurs['muldo:Pourpre'], 1);
  assert.deepEqual(c.serenity, { lo: -5000, hi: -4000 });
});

test('contrôle : la borne -4000 est refusée pour la bande -5000 à -4001', () => {
  const plan = scanPlan(newState(), 'reserve');
  assert.equal(plan.length, 12);
  const step = plan.find(s => s.band === 0 && s.sex === 'F');
  const r = checkStep(step, parsePanel(PANNEAU_COMPLET));
  assert.ok(!r.ok);
  assert.match(r.errors[0], /attendue de -5000 à -4001/);
  const ok = checkStep(step, parsePanel(PANNEAU_COMPLET.replace('-4000', '-4001')));
  assert.ok(ok.ok, ok.errors.join(' / '));
});

test('scan de la réserve : l\'outil s\'aligne sur le jeu', () => {
  let s = newState();
  s = act(s, 'capture', { type: 'muldo:Doré', sex: 'F', band: 0, n: 3 });
  const plan = scanPlan(s, 'reserve');
  const step = plan.find(x => x.band === 0 && x.sex === 'F');
  const results = { [step.id]: parsePanel(PANNEAU_COMPLET.replace('-4000', '-4001')) };
  const cmp = compare(s, [step], results);
  assert.equal(cmp.rows.length, 3); // Doré 3→0, Orchidée 0→1, Pourpre 0→1
  const s2 = applyScan(s, [step], results);
  const inBand = s2.mounts.filter(m => m.band === 0 && m.sex === 'F');
  assert.equal(inBand.length, 2);
  assert.deepEqual(inBand.map(m => m.type).sort(), ['muldo:Orchidée', 'muldo:Pourpre']);
});

// Mise en page réelle du premier scan de Charles : titres avec l'icône ⟲ d'un filtre actif, section Couleurs hors capture
const SCAN_CHARLES = `ETABLE ENCLOS
Q Rechercher une monture
NIVEAUX —
de 1 à 200
TYPE —
(O Muldo 2
GÉNÉRATION —
(O Génération 1 2
FERTILITÉ —
(O Fertile 2
(Q Non féconde 2
(G Non sénile 2
SEXE O0
(4 © Monture femelle 2
(O &d Monture mâle 0)
SÉRÉNITÉ 0
de -5000 à -4001
STATISTIQUES —`;

test('titres de section suivis de l\'icône d\'un filtre actif ; capture sans Couleurs refusée', () => {
  const p = parsePanel(SCAN_CHARLES);
  assert.deepEqual(p.sexe, { F: 2, M: 0 });
  assert.deepEqual(p.serenity, { lo: -5000, hi: -4001 });
  assert.equal(p.unread.length, 0, p.unread.join(' | '));
  const step = scanPlan(newState(), 'reserve')[0];
  const r = checkStep(step, p);
  assert.ok(!r.ok);
  assert.match(r.errors.join(' '), /Couleurs absente/);
  // Deuxième capture après défilement : les lectures se cumulent
  assert.equal(r.state, 'wait'); // filtres vérifiés, montures pas encore lues : on attend la capture suivante
  assert.deepEqual(r.items.map(i => i.s), ['ok', 'ok', 'ok', 'wait']);
  const r2 = checkStep(step, mergeParsed([p, parsePanel(ETABLE_BAS)]));
  assert.ok(r2.ok, r2.errors.join(' / '));
  assert.equal(r2.state, 'ok');
  // Ligne « Monture mâle » illisible : le total de la section Fertilité suffit à vérifier le filtre
  const sansMale = parsePanel(SCAN_CHARLES.replace('(O &d Monture mâle 0)', '(O &d ~~~'));
  const r4 = checkStep(step, mergeParsed([sansMale, parsePanel(ETABLE_BAS)]));
  assert.equal(r4.items.find(i => i.k === 'Sexe').s, 'ok');
  // Filtres changés entre deux captures : refusé
  const r3 = checkStep(step, mergeParsed([p, parsePanel(ETABLE_BAS), parsePanel(SCAN_CHARLES.replace('-4001', '-2001'))]));
  assert.equal(r3.state, 'bad');
});
