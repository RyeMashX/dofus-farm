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
  assert.match(r.errors[0], /Sérénité : -4001 \(lu -4000\)/);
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
  assert.match(r.issues.join(' '), /Couleurs absentes/);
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
  // La dernière capture l'emporte : une sérénité mal réglée puis corrigée devient bonne
  const faux = parsePanel(SCAN_CHARLES.replace('-4001', '-4002'));
  assert.equal(checkStep(step, mergeParsed([faux, parsePanel(ETABLE_BAS)])).state, 'bad');
  const r3 = checkStep(step, mergeParsed([faux, parsePanel(ETABLE_BAS), parsePanel(SCAN_CHARLES)]));
  assert.equal(r3.state, 'ok', JSON.stringify(r3.items));
  // Exemple de Charles : capture 1 → Pourpre 2 ; capture 2 → Pourpre 1, la valeur relue remplace la précédente
  const m = mergeParsed([{ ...parsePanel(ETABLE_BAS), couleurs: { 'muldo:Pourpre': 2 } }, { ...parsePanel(''), couleurs: { 'muldo:Pourpre': 1 }, serenity: { lo: -5000, hi: -4001 } }]);
  assert.equal(m.couleurs['muldo:Pourpre'], 1);
  assert.deepEqual(m.serenity, { lo: -5000, hi: -4001 });
});

// Lecture réelle dans le navigateur d'une capture de Charles, panneau défilé à mi-hauteur.
// ■ = ligne en jaune dans le jeu (case cochée, titre de filtre actif, onglet actif).
const NAVIGATEUR = `■ ETABLE     ENCLOS
□ (Q Génération 1          2
■ FERTILITÉ         DRE
■ [R Fertile         2
□  [A Non féconde      2
□   (G Non sénile         2
■ SEXE            ou
■ [M ® Monture femelle 2
□ (D d Monture mâle   )
■  SÉRÉNITÉ        O0
□  de  [-5000]  à  |-4001|
□ @ e @
□ STATISTIQUES          —
□ (Q Besoin d'amour       2
□ (] Sérénité moyenne     0
□ COULEURS             —`.split('\n').map(l => ({ text: l.slice(2), yellow: l[0] === '■' ? 0.6 : 0.02 }));

test('lecture navigateur : titres bruités, sérénité entre cadres, cases cochées et onglet repérés au jaune', () => {
  const p = parsePanel(NAVIGATEUR, { tab: 'etable' });
  assert.deepEqual(p.serenity, { lo: -5000, hi: -4001 });
  assert.deepEqual(p.sexe, { F: 2, M: 0 });
  assert.equal(p.fertilite.nonFeconde, 2);
  assert.deepEqual(p.checked.fertilite, { fertile: true, nonFeconde: false, nonSenile: false });
  assert.deepEqual(p.checked.sexe, { F: true, M: false });
  assert.equal(p.statistiques.serMoy, 0, 'une ligne « Sérénité moyenne » ne doit pas être prise pour un titre');
  const step = scanPlan(newState(), 'reserve')[0];
  const r = checkStep(step, p);
  assert.equal(r.state, 'wait');
  assert.deepEqual(r.items.map(i => [i.k, i.s]), [['Onglet', 'ok'], ['Sérénité', 'ok'], ['Sexe', 'ok'], ['Fertilité', 'ok'], ['Montures', 'wait']]);
  // Mauvais onglet, mâle coché à la place de femelle : refusé
  const bad = parsePanel(NAVIGATEUR.map(l => l.text.includes('Monture') ? { ...l, yellow: l.text.includes('mâle') ? 0.6 : 0 } : l), { tab: 'enclos' });
  const rb = checkStep(step, bad);
  assert.equal(rb.state, 'bad');
  assert.ok(rb.errors.some(e => /Onglet : Étable, pas Enclos/.test(e)));
  assert.ok(rb.errors.some(e => /Sexe : cocher Femelle/.test(e)));
});

test('sexe vérifié par les cases cochées quand les nombres sont illisibles (vidéo dégradée)', () => {
  const lines = [['FERTILITÉ a', 1], ['M Fertile 3', 1], ['[A Non féconde 3', 0], ['(Q Non sénile 3', 0], ['SEXE 2', 0.7], ['(0 © Monturefemelle 0', 0.1], ['; & & Monture mâle z', 1], ['; SÉRÉNITÉ BI', 0.8], ['de -5000 à 4001', null], ['COULEURS -—', 0], ['(3 Muldo Indigo 1', 0.1], ['(D Muldo Orchidée 2', 0.1]]
    .map(([text, yellow]) => ({ text, yellow }));
  const step = scanPlan(newState(), 'reserve').find(s => s.band === 0 && s.sex === 'M');
  const r = checkStep(step, parsePanel(lines, { tab: 'etable' }));
  assert.equal(r.state, 'ok', JSON.stringify(r.items));
});

test('comptes lus avec de mauvais filtres effacés quand les filtres sont corrigés', () => {
  const step = scanPlan(newState(), 'reserve').find(s => s.band === 0 && s.sex === 'F');
  // Capture 1 : sérénité fausse, 2 Pourpre lus → rouge
  const c1 = { ...parsePanel(SCAN_CHARLES.replace('-4001', '-4002')), couleurs: { 'muldo:Pourpre': 2 }, seen: ['sexe', 'serenite', 'couleurs'] };
  let m = mergeParsed([c1], step);
  assert.equal(checkStep(step, m).state, 'bad');
  // Capture 2 : sérénité corrigée, section Couleurs pas sur la capture → les 2 Pourpre ne doivent pas rester
  const c2 = parsePanel(SCAN_CHARLES);
  m = mergeParsed([c1, c2], step);
  assert.deepEqual(m.couleurs, {});
  assert.ok(m.reset);
  assert.equal(checkStep(step, m).items.find(i => i.k === 'Montures').s, 'wait');
  // Capture 3 : section Couleurs avec les bons filtres → 1 Pourpre, et on cumule ensuite
  const c3 = { ...parsePanel(''), couleurs: { 'muldo:Pourpre': 1, 'muldo:Orchidée': 1 }, seen: ['couleurs'] };
  m = mergeParsed([c1, c2, c3], step);
  assert.deepEqual(m.couleurs, { 'muldo:Pourpre': 1, 'muldo:Orchidée': 1 });
  assert.equal(checkStep(step, m).state, 'ok', JSON.stringify(checkStep(step, m).items));
  // Capture 4 : filtres de nouveau faux → tout est réécrasé par cette capture
  const c4 = { ...parsePanel(SCAN_CHARLES.replace('-4001', '-2001')), couleurs: { 'muldo:Doré': 3 }, seen: ['serenite', 'couleurs'] };
  m = mergeParsed([c1, c2, c3, c4], step);
  assert.deepEqual(m.couleurs, { 'muldo:Doré': 3 });
});

test('réserve : Fertile seule ; les nombres des cases décochées (Stérile 13) ne sont pas une erreur', () => {
  const raw = `■ ETABLE       ENCLOS
□ GÉNÉRATION             +
■ FERTILITÉ         0
■ M Fertile              1
□ (C) Féconde             0
□ M Non féconde          14
□ (CO stérile              13
□ (I Non sénile           14
■ SEXE            o—
□ ( 2 Monture femelle    0
■ M et Monture mâle    14`;
  const lines = raw.split('\n').map(l => ({ text: l.slice(2), yellow: l[0] === '■' ? 0.9 : 0.05 }));
  const step = scanPlan(newState(), 'reserve').find(s => s.band === 2 && s.sex === 'M');
  assert.deepEqual(step.fert, ['fertile']);
  const r = checkStep(step, parsePanel(lines, { tab: 'etable' }));
  assert.equal(r.items.find(i => i.k === 'Fertilité').s, 'ok');
  // « Non féconde » cochée en plus : elle ajoute les stériles, il faut la décocher
  const r2 = checkStep(step, parsePanel(lines.map(l => l.text.includes('Non féconde') ? { ...l, yellow: 0.9 } : l), { tab: 'etable' }));
  assert.ok(r2.errors.includes('Fertilité : décocher Non féconde'));
});

test('scan : libellés sur deux lignes, nombres relus dans la colonne, liste sans titre visible', () => {
  // OCR réel (panneau défilé jusqu'aux couleurs) ; num : nombre relu dans la colonne de droite
  const L = (text, num) => ({ text, yellow: null, num });
  const p = parsePanel([
    L('ETABLE         ENCLOS'),
    L('(O Muldo Amande        0', 0), L('(GO Muldo Doré           1', 1),
    L('Muldo Doré et', 0), L('Q  Amande                  “'),
    L('[ Muldo Doré et Indigo 1', 1),
    L('Muldo Doré et'), L('OJ orchidée                  9', 0),
    L('Muldo Orchidée et'), L('0  Pourpre'), L('1', 1),
    L('Muldo Ébène et'), L('(1)  Bniirnre                   0', 0),
  ]);
  assert.deepEqual(p.couleurs, { 'muldo:Amande': 0, 'muldo:Doré': 1, 'muldo:Doré|Amande': 0, 'muldo:Doré|Indigo': 1, 'muldo:Doré|Orchidée': 0, 'muldo:Orchidée|Pourpre': 1, 'muldo:Ebène|Pourpre': 0 });
  assert.deepEqual(p.unread, []);
});

test('scan : nombre de la colonne manquant sur un libellé en deux lignes, le « 9 » du texte est ignoré', () => {
  const L = (text, num) => ({ text, yellow: null, num });
  const lines = [L('COULEURS'), L('(7 Muldo Doré et Indigo 0', 0), L('Muldo Doré et'), L('Q Orchidée           9'), L('Muldo Doré et'), L('Q Pourpre', 0)];
  lines.numsRead = 2;
  const p = parsePanel(lines);
  assert.equal(p.couleurs['muldo:Doré|Orchidée'], undefined);
  assert.equal(p.couleurs['muldo:Doré|Pourpre'], 0);
});
