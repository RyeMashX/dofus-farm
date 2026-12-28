import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPES, TYPES_BY_SP, BANDS } from '../src/data.js';
import { lotCost, xpPerLevel, compose, xpDrain, xpRefill, levelFromXp, xpForLevel, prob, stdLot, lotSteps, bandAfterLot, buildPlan, chooseLots, pairings, optiChoice, stepStatus, summarize, outcomes, isAtypical, atySpecial, atyGain } from '../src/engine.js';
import { newState, act } from '../src/store.js';

test('catalogue : nombres de types par espèce', () => {
  assert.equal(TYPES_BY_SP.muldo.length, 120);
  assert.equal(TYPES_BY_SP.dragodinde.length, 66);
  assert.equal(TYPES_BY_SP.volkorne.length, 120);
});

test('doses en tailles de carburant', () => {
  assert.deepEqual(compose(22000).map(c => [c.size, c.n]), [['Gigantesque', 2], ['Minuscule', 1]]);
  assert.deepEqual(compose(6000).map(c => [c.size, c.n]), [['Normal', 1]]);
});

test('jauge d\'XP : 12 h aux Philtres ≈ 73 000, aux Potions ≈ 100 000', () => {
  assert.ok(Math.abs(xpDrain(140000, 43200).consumed - 73200) < 50);
  assert.ok(Math.abs(xpDrain(180000, 43200).consumed - 99733) < 50);
  assert.deepEqual(xpRefill(66800, 'philtre').parts, [{ fuel: 'extrait', pts: 12000 }, { fuel: 'philtre', pts: 60000 }]);
  assert.deepEqual(xpRefill(0, 'philtre').parts, [{ fuel: 'extrait', pts: 80000 }, { fuel: 'philtre', pts: 60000 }]);
});

test('niveaux : points connus', () => {
  assert.equal(levelFromXp(19), 2);
  assert.equal(levelFromXp(172668), 100);
  assert.equal(levelFromXp(867582), 200);
  assert.equal(levelFromXp(xpForLevel(150)), 150);
  assert.ok(stdLot({ xpFuel: 'potion' }).level > stdLot({ xpFuel: 'extrait' }).level);
});

test('probabilité : 30 % + 0,15 %/niveau + 20 % Optimakina, plafonnée', () => {
  assert.equal(prob(100, 100, true), 0.8);
  assert.equal(prob(200, 134, true), 1);
  assert.equal(prob(200, 200, true), 1);
});

test('plan de lot : chaque monture reste dans la plage de la jauge qu\'elle remplit', () => {
  for (const b of BANDS) {
    const [lo, hi] = bandAfterLot(b.id);
    if (b.sign < 0) { assert.ok(lo >= 0 && hi <= 2000, `bande ${b.id} : amour`); }
    else { assert.ok(lo >= -2000 && hi <= -1, `bande ${b.id} : endurance`); }
    // Pendant l'étape 2, la monture la plus éloignée doit avoir 20 000 de maturité
    const far = b.sign < 0 ? b.lo : b.hi;
    const delay = Math.max(0, Math.abs(far) - 2000);
    assert.ok(b.bleue - delay >= 20000, `bande ${b.id} : maturité`);
    assert.equal(lotSteps(b.id).length, 3);
  }
});

test('scénario : captures → lot → 3 étapes → accouplement → naissance', () => {
  let s = newState();
  const t0 = Date.UTC(2026, 11, 1, 7, 0);
  // Pas encore de capture : il faut capturer les 5 couleurs
  let plan = buildPlan(s);
  assert.equal(plan.g0, 1);
  assert.ok(Object.keys(plan.capture).length === 5);
  // 2 Doré ♂, 2 Pourpre ♀ en bande 2, 1 Indigo ♀ en bande 4
  s = act(s, 'capture', { type: 'muldo:Doré', sex: 'M', band: 2, n: 2 }, t0);
  s = act(s, 'capture', { type: 'muldo:Pourpre', sex: 'F', band: 2, n: 2 }, t0);
  s = act(s, 'capture', { type: 'muldo:Indigo', sex: 'F', band: 4, n: 1 }, t0);
  assert.ok(s.created['muldo:Doré']);
  plan = buildPlan(s);
  assert.equal(plan.g0, 1); // Ebène et Orchidée pas encore capturés
  const lots = chooseLots(s, plan, [1]);
  assert.equal(lots[0].band, 2);
  assert.equal(lots[0].ids.length, 4);
  s = act(s, 'startLot', { n: 1, band: 2, ids: lots[0].ids }, t0);
  let enc = s.enclos[0];
  assert.equal(enc.xpGauge, 140000);
  let st = stepStatus(enc, t0 + 3600e3, s.settings);
  assert.equal(st.fertDone, false);
  st = stepStatus(enc, t0 + 20000e3, s.settings);
  assert.equal(st.fertDone, true);
  s = act(s, 'advance', { n: 1 }, t0 + 12 * 3600e3);
  s = act(s, 'advance', { n: 1 }, t0 + 24 * 3600e3);
  s = act(s, 'advance', { n: 1 }, t0 + 36 * 3600e3);
  const fec = s.mounts.filter(m => m.state === 'feconde');
  assert.equal(fec.length, 4);
  assert.ok(fec[0].level > 80 && fec[0].level < 100, 'niveau ~90 aux Philtres');
  plan = buildPlan(s);
  const { couples } = pairings(s, plan);
  assert.ok(couples.some(c => c.target === 'muldo:Doré|Pourpre'));
  const c = couples.find(c => c.target === 'muldo:Doré|Pourpre');
  s = act(s, 'mate', { aId: c.a.id, bId: c.b.id, babies: [{ type: 'muldo:Doré|Pourpre', sex: 'F', band: 3 }], opti: true }, t0 + 37 * 3600e3);
  assert.ok(s.created['muldo:Doré|Pourpre']);
  assert.equal(s.mounts.filter(m => m.state === 'sterile').length, 2);
  assert.equal(s.stats.births, 1);
});

test('Optimakina : choisie quand elle fait baisser le coût attendu', () => {
  const cheap = optiChoice({ gen: 3, L1: 90, L2: 90, parentsValue: 60000, price: 8498 });
  assert.ok(cheap.use);
  const pricey = optiChoice({ gen: 2, L1: 90, L2: 90, parentsValue: 10000, price: 6077 });
  assert.ok(!pricey.use);
});

test('courbe d\'XP : valeurs exactes aux niveaux 100 et 200, forme du graphique DPLN', () => {
  assert.ok(Math.abs(xpForLevel(100) - 172668) < 1);
  assert.ok(Math.abs(xpForLevel(200) - 867582) < 1);
  assert.ok(Math.abs(xpPerLevel(60) - 2000) < 150);
  assert.ok(Math.abs(xpPerLevel(100) - 4000) < 150);
  assert.ok(Math.abs(xpPerLevel(199) - 10000) < 300);
});

test('rendre féconde : phases, XP accumulée pendant les phases 1 et 3, coût des points consommés par tranche', async () => {
  const { fertCalc } = await import('../src/engine.js');
  const P = { extrait: 2500, philtre: 10000, potion: 20000, elixir: 40000 };
  const s = { fuelPrices: Object.fromEntries(['E', 'M', 'A', 'S+', 'S-', 'XP'].map(g => [g, { ...P }])), fuelTier: { XP: 'extrait' } };
  let f = fertCalc(s);
  assert.equal(f.phases[0], 20000);                 // Endurance 20 000 points à 1 point/s
  assert.equal(f.xp, 40000);                        // XP : 2 × 20 000 s à 1 point/s
  assert.equal(f.xpCost, 40000 * 0.25 / 10);        // 1 000 par monture
  // Amour jusqu'aux Philtres : la jauge part de 140 000, 20 000 points en tier 2 (deux fois plus vite, prix Philtre)
  f = fertCalc({ ...s, fuelTier: { XP: 'extrait', A: 'philtre' } });
  assert.equal(f.phases[2], 10000);
  // valeurs écrasées
  assert.equal(fertCalc({ ...s, kpi: { level: 150 } }).level, 150);
});

test('recharge de la jauge XP en cours d\'étape : XP encaissée, consommation repartie de maintenant', async () => {
  const { act, newState } = await import('../src/store.js');
  const { stepStatus } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.settings.xpFuel = 'extrait';
  s.enclos[0].xpGauge = 80000;
  s.enclos[0].lot = { band: 3, ids: [], step: 1, stepStart: t0, xp: 0, xp0: 0, startedAt: t0 };
  const t1 = t0 + 3600e3;                       // 1 h plus tard : 3 600 consommés (tier 1)
  s = act(s, 'setXpGauge', { n: 1, value: 80000 }, t1);
  const lot = s.enclos[0].lot;
  assert.ok(Math.abs(lot.xp - 3600) < 1);
  assert.equal(lot.xpFrom, t1);
  const st = stepStatus(s.enclos[0], t1, s.settings);
  assert.ok(Math.abs(st.xp.gaugeNow - 80000) < 1);
  assert.ok(Math.abs(st.xp.now) < 1);
});

test('jauges de l\'enclos : la jauge active se vide, l\'étape est prête quand les montures atteignent 20 000', async () => {
  const { act, newState } = await import('../src/store.js');
  const { stepStatus, gaugeNow } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 3, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 3, ids: [1] }, t0);   // bande positive : Amour 20 000
  const e = () => s.enclos[0];
  assert.equal(gaugeNow(e(), 'A', t0 + 1000e3), 19000);
  assert.equal(stepStatus(e(), t0, s.settings).readyAt, t0 + 20000e3);
  // jauge corrigée à 5 000 : les montures (1 000 d'Amour) plafonneront à 6 000, l'étape est bloquée
  s = act(s, 'setGauge', { n: 1, g: 'A', value: 5000 }, t0 + 1000e3);
  let st = stepStatus(e(), t0 + 1000e3, s.settings);
  assert.equal(st.readyAt, null);
  assert.match(st.blocked, /^jauge Amour insuffisante/);
  // rechargée à 19 000 : prête quand les montures atteignent 20 000
  s = act(s, 'setGauge', { n: 1, g: 'A', value: 19000 }, t0 + 1000e3);
  assert.equal(stepStatus(e(), t0 + 1000e3, s.settings).readyAt, t0 + 20000e3);
  assert.equal(gaugeNow(e(), 'E', t0 + 1000e3), 0);         // inactive : ne bouge pas
});

test('jauges : 2 actives au plus, une jauge désactivée ne bouge plus, l\'XP désactivée est encaissée', async () => {
  const { act, newState } = await import('../src/store.js');
  const { gaugeNow, activeSet } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.enclos[0].xpGauge = 80000;
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 3, loc: 0, xp: 0, level: 1 });
  s.mounts.push({ id: 2, type: 'muldo:Doré', sex: 'F', state: 'fertile', band: 3, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 3, ids: [1] }, t0);
  assert.deepEqual(activeSet(s.enclos[0]), ['A', 'XP']);
  s = act(s, 'toggleGauge', { n: 1, g: 'M' }, t0 + 100e3);       // refusé : déjà 2 actives
  assert.deepEqual(activeSet(s.enclos[0]), ['A', 'XP']);
  s = act(s, 'toggleGauge', { n: 1, g: 'XP' }, t0 + 100e3);      // XP coupée : 100 s encaissées
  assert.equal(s.enclos[0].lot.xp, 200);                  // jauge remplie à 140 000 (Philtres) : tier 2, 20 points / 10 s
  s = act(s, 'toggleGauge', { n: 1, g: 'A' }, t0 + 200e3);       // Amour coupée à 19 800
  assert.equal(gaugeNow(s.enclos[0], 'A', t0 + 900e3), 19800);
  s = act(s, 'lotAdd', { n: 1, type: 'muldo:Doré', sex: 'F', band: 3 }, t0);
  assert.deepEqual(s.enclos[0].lot.ids, [1, 2]);
  s = act(s, 'lotRemove', { n: 1, type: 'muldo:Doré', sex: 'M' }, t0);
  assert.deepEqual(s.enclos[0].lot.ids, [2]);
  assert.equal(s.mounts.find(m => m.id === 1).loc, 0);
});

test('gains réels : jauge hors de sa plage = aucun gain, Maturité gagnée en avance déduite de l\'étape 2', async () => {
  const { act, newState } = await import('../src/store.js');
  const { stepStatus, lotProgress, stepNeeds } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 2, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 2, ids: [1] }, t0);      // B3 (-2000 à -1) : Endurance + XP
  const e = () => s.enclos[0];
  // Cas 1 : Endurance coupée, Maturité activée à sa place (XP reste) → l'étape 1 est bloquée, pas « prête »
  s = act(s, 'toggleGauge', { n: 1, g: 'E' }, t0 + 1000e3);
  s = act(s, 'toggleGauge', { n: 1, g: 'M' }, t0 + 1000e3);
  let st = stepStatus(e(), t0 + 1000e3, s.settings);
  assert.equal(st.fertDone, false);
  assert.equal(st.blocked, 'Endurance désactivée');
  // Maturité versée (10 000) : les montures en gagnent, l'Endurance reste à 1 000
  s = act(s, 'setGauge', { n: 1, g: 'M', value: 10000 }, t0 + 1000e3);
  let pr = lotProgress(e(), t0 + 11000e3, s.settings);
  assert.equal(pr.val.E, 1000);
  assert.equal(pr.val.M, 10000);
  // On revient à l'Endurance : l'étape 2 ne demandera que la Maturité manquante (+ marge d'entrée)
  s = act(s, 'toggleGauge', { n: 1, g: 'M' }, t0 + 11000e3);
  s = act(s, 'toggleGauge', { n: 1, g: 'E' }, t0 + 11000e3);
  st = stepStatus(e(), t0 + 11000e3, s.settings);
  assert.equal(st.readyAt, t0 + 30000e3);                        // 19 000 restants dans la jauge d'Endurance
  const m = stepNeeds(e(), 2, 2, t0 + 30000e3).find(n => n.g === 'M');
  assert.equal(m.dose, 10000);                                    // 20 000 − 10 000 (B3 : pas de marge)
});

test('espèce de la stratégie, retrait en cours d\'étape, enclos sans monture', async () => {
  const { act, newState } = await import('../src/store.js');
  const { gaugeNow } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  const dd = TYPES_BY_SP.dragodinde[0].key;
  for (let i = 0; i < 4; i++) s.mounts.push({ id: 10 + i, type: dd, sex: i % 2 ? 'M' : 'F', state: 'fertile', band: 3, loc: 0, xp: 0, level: 1 });
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 3, loc: 0, xp: 0, level: 1 });
  s.nextId = 20;
  const lots = chooseLots(s, buildPlan(s), [1]);
  assert.ok(lots[0].ids.every(id => s.mounts.find(m => m.id === id).type.startsWith('muldo')));
  // B2 (-4000 à -2001) en étape 2 : Sérénité + déplace de 4 000 ; retirée à mi-chemin (+2 000), elle passe en B3
  s.mounts.push({ id: 2, type: 'muldo:Doré', sex: 'F', state: 'fertile', band: 1, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 2, band: 1, ids: [2] }, t0);
  s = act(s, 'setStep', { n: 2, step: 2, stepStart: t0 }, t0);
  s = act(s, 'lotRemove', { n: 2, type: 'muldo:Doré', sex: 'F' }, t0 + 2000e3);
  assert.equal(s.mounts.find(m => m.id === 2).band, 2);
  // plus aucune monture : les jauges ne bougent plus
  const m0 = gaugeNow(s.enclos[1], 'M', t0 + 2000e3);
  assert.equal(gaugeNow(s.enclos[1], 'M', t0 + 9000e3), m0);
});

test('sérénité réelle : le déplacement et la marge de Maturité partent de la plus basse du groupe', async () => {
  const { act, newState } = await import('../src/store.js');
  const { stepNeeds, lotProgress } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 0, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 0, ids: [1] }, t0);      // B1 : -5000 à -4001
  const need = () => Object.fromEntries(stepNeeds(s.enclos[0], 0, 2, t0).map(n => [n.g, n.dose]));
  assert.equal(need()['S+'], 5000);                              // -5000 → 0
  assert.equal(need().M, 23000);                                 // 20 000 + 3 000 avant d'entrer en Maturité
  s = act(s, 'setSer', { n: 1, which: 'lo', value: -4100 }, t0);
  assert.equal(need()['S+'], 4100);
  assert.equal(need().M, 22100);
  assert.equal(lotProgress(s.enclos[0], t0, s.settings).serStart[0], -4100);
});

test('bande des montures : la sérénité saisie compte pour savoir quand elles changent de bande', async () => {
  const { act, newState } = await import('../src/store.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 2, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 2, ids: [1] }, t0);       // B3 : -2000 à -1
  s = act(s, 'setSer', { n: 1, which: 'lo', value: -30 }, t0);     // en réalité toutes entre -30 et -1
  s = act(s, 'setStep', { n: 1, step: 2, stepStart: t0 }, t0);
  s = act(s, 'lotRemove', { n: 1, type: 'muldo:Doré', sex: 'M' }, t0 + 100e3);   // +100 de sérénité
  assert.equal(s.mounts[0].band, 3);                               // passée en B4 (≥ 0)
});

test('niveau d\'éleveur : enclos et filets disponibles ; pénibilité dans la règle de l\'Optimakina', async () => {
  const { enclosFromLevel } = await import('../src/data.js');
  const { bestNet, netsFor } = await import('../src/engine.js');
  assert.equal(enclosFromLevel(100), 3);
  assert.equal(enclosFromLevel(200), 6);
  const s = { breederLevel: 100, prices: {} };
  assert.deepEqual(netsFor(s, 'muldo').filter(n => n.ok).map(n => n.k), ['universel', 'multi']);
  assert.equal(bestNet({ ...s, net: { muldo: 'multi' } }, 'muldo').perMount, 6581 / 2);
  assert.equal(bestNet({ ...s, breederLevel: 200, net: { muldo: 'multiRenf' } }, 'muldo').mounts, 8);
  // sans pénibilité, l'Optimakina ne vaut pas le coup ; avec +100 %, oui
  const base = { gen: 2, L1: 96, L2: 96, parentsValue: 10000, fert: 0 };
  const no = optiChoice({ ...base, price: 5000 }), yes = optiChoice({ ...base, price: 5000, markup: 100 });
  assert.equal(no.use, false);
  assert.equal(yes.use, true);
});

test('sérénité saisie hors de la bande estimée : prise telle quelle, l\'autre bord suit', async () => {
  const { act, newState } = await import('../src/store.js');
  const { stepNeeds } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 4, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 4, ids: [1] }, t0);       // B5 estimée : 2000 à 3999
  s = act(s, 'setSer', { n: 1, which: 'hi', value: 1481 }, t0);   // en jeu, la plus haute est à 1 481
  assert.equal(s.enclos[0].sim.hi.s, 1481);
  assert.equal(s.enclos[0].sim.lo.s, 1481);
  assert.equal(stepNeeds(s.enclos[0], 4, 2, t0).find(n => n.g === 'S-').dose, 1482);
  assert.deepEqual(compose(1482).map(c => c.size), ['Minuscule']);
});

test('Fait : la jauge reçoit les carburants entiers versés (Minuscule = 2 000), pas le besoin exact', async () => {
  const { act, newState } = await import('../src/store.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 4, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 4, ids: [1] }, t0);
  s = act(s, 'setSer', { n: 1, which: 'hi', value: 1481 }, t0);
  s = act(s, 'advance', { n: 1, at: t0 + 20000e3 }, t0 + 20000e3);
  assert.equal(s.enclos[0].lot.step, 2);
  assert.equal(s.enclos[0].sim.g['S-'], 2000);
  assert.equal(s.enclos[0].sim.g.M, 20000);
});

test('plan en couples : sexes, confiance, stériles hors stock, clones à venir', async () => {
  const { newState } = await import('../src/store.js');
  const s = newState(); let id = 1;
  const { TYPES } = await import('../src/data.js');
  for (const k of Object.keys(TYPES)) if (TYPES[k].sp === 'muldo' && TYPES[k].gen <= 2) s.created[k] = 1;
  s.created['muldo:Amande'] = 1;     // seule cible : le Roux
  s.settings.horizon = 1;
  const add = (type, sex, state = 'feconde') => s.mounts.push({ id: id++, type: 'muldo:' + type, sex, state, loc: 0, level: 100, band: 3 });
  // comme chez Charles : Doré et Pourpre tous mâles, Doré et Indigo : 2 mâles et 1 femelle
  add('Doré|Pourpre', 'M'); add('Doré|Pourpre', 'M'); add('Doré|Pourpre', 'M');
  add('Doré|Indigo', 'M'); add('Doré|Indigo', 'M'); add('Doré|Indigo', 'F');
  s.nextId = id;
  const plan = buildPlan(s);
  assert.deepEqual(plan.recipeOf['muldo:Roux'], ['muldo:Doré|Pourpre', 'muldo:Doré|Indigo']);
  // 1 Roux à 80 % de confiance : le plus petit n tel que 1 − (1 − p)^n ≥ 0,8 (et non 1,7 parent « en moyenne »)
  const p = plan.pStd('muldo:Roux');
  let n = 1; while (1 - (1 - p) ** n < 0.8) n++;
  assert.equal(plan.attempts['muldo:Roux'], n);
  // un seul couple formable (DP ♂ × DI ♀) : l'autre DP ♂ attend une femelle Doré et Indigo
  assert.ok(plan.sexBirths['muldo:Doré|Indigo'].F >= 1);
  // il faut donc faire naître des Doré et Indigo : un accouplement Doré × Indigo est prévu
  assert.ok(plan.attempts['muldo:Doré|Indigo'] >= 1);
  // des stériles ne comptent pas comme stock
  s.mounts.push({ id: id++, type: 'muldo:Doré|Indigo', sex: 'F', state: 'sterile', loc: 0, level: 1 });
  assert.equal(buildPlan(s).attempts['muldo:Doré|Indigo'], plan.attempts['muldo:Doré|Indigo']);
});

test('une jauge ne baisse plus quand toutes les montures sont au maximum', async () => {
  const { act, newState } = await import('../src/store.js');
  const { gaugeNow } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 3, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 3, ids: [1] }, t0);         // Amour 20 000
  s = act(s, 'setGauge', { n: 1, g: 'A', value: 30000 }, t0);       // 10 000 de trop
  assert.equal(gaugeNow(s.enclos[0], 'A', t0 + 20000e3), 10000);
  assert.equal(gaugeNow(s.enclos[0], 'A', t0 + 40000e3), 10000);    // montures à 20 000 : la jauge ne bouge plus
});

test('étape 2 : un surplus de Sérénité ne bloque pas un bord estimé, mais bloque un bord relevé', async () => {
  const { act, newState } = await import('../src/store.js');
  const { stepStatus, lotProgress } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  const run = known => {
    let s = newState();
    s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 2, loc: 0, xp: 0, level: 1 });
    s = act(s, 'startLot', { n: 1, band: 2, ids: [1] }, t0);         // B3 : -2 000 à -1
    s = act(s, 'setStep', { n: 1, step: 2 }, t0);
    if (known) s = act(s, 'setSer', { n: 1, which: 'hi', value: -1 }, t0);
    s = act(s, 'setGauge', { n: 1, g: 'S+', value: 2010 }, t0);       // 10 points de trop
    s = act(s, 'setGauge', { n: 1, g: 'M', value: 40000 }, t0);
    return [s.enclos[0], s.settings];
  };
  let [e, set] = run(false);
  const at = t0 + 30000e3;
  assert.deepEqual(lotProgress(e, at, set).ser, [10, 2000]);
  assert.equal(stepStatus(e, at, set).blocked ?? null, null);
  assert.ok(stepStatus(e, at, set).fertDone);
  [e, set] = run(true);
  assert.deepEqual(lotProgress(e, at, set).ser, [10, 2009]);
  assert.match(stepStatus(e, at, set).blocked, /hors de sa plage/);
});

test('Fait avec carburants saisis : la jauge reçoit ce qui a vraiment été versé', async () => {
  const { act, newState } = await import('../src/store.js');
  const { checkpoint } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 1, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 2, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 2, ids: [1], poured: { E: 8000, XP: 0 } }, t0);
  assert.equal(checkpoint(s.enclos[0]).g.E, 8000);
  s.enclos[0].xpGauge = 45230;
  s = act(s, 'setStep', { n: 1, step: 2 }, t0);
  s = act(s, 'advance', { n: 1, at: t0 + 1000, poured: { A: 20000, XP: 30000 } }, t0 + 1000);
  assert.equal(s.enclos[0].lot.step, 3);
  assert.equal(checkpoint(s.enclos[0]).g.A, 20000);
  assert.equal(s.enclos[0].xpGauge, 75230);
});

test('lots : une gen 2 qui sert une autre recette de la cible passe avant les gen 1 utiles', async () => {
  const { newState } = await import('../src/store.js');
  const s = newState(); let id = 1;
  const add = (c, band, F, M, state = 'fertile') => { for (let i = 0; i < F + M; i++) s.mounts.push({ id: id++, type: 'muldo:' + c, sex: i < F ? 'F' : 'M', band, state, loc: 0, level: 1, xp: 0 }); s.created['muldo:' + c] = 1; };
  for (const c of ['Doré', 'Ebène', 'Indigo', 'Orchidée', 'Pourpre']) add(c, 3, 4, 3);
  add('Indigo|Pourpre', 4, 0, 1); add('Ebène|Orchidée', 2, 1, 0); add('Ebène|Pourpre', 4, 0, 1);
  add('Indigo|Orchidée', 3, 1, 0);                       // dans la 2e recette de l'Amande (avec Ebène et Pourpre ♂)
  s.nextId = id;
  // toutes les G2 déjà obtenues : la génération en cours est la G3 (l'Amande)
  for (const [k, t] of Object.entries((await import('../src/data.js')).TYPES)) if (t.sp === 'muldo' && t.gen === 2) s.created[k] = 1;
  const plan = buildPlan(s);
  // toutes les recettes sont permises : le couple Ebène et Pourpre ♂ × Indigo et Orchidée ♀ est retenu
  assert.equal(plan.fromEtable['muldo:Indigo|Orchidée'], 1);
  assert.ok(plan.recipesUsed['muldo:Amande']['muldo:Ebène|Pourpre+muldo:Indigo|Orchidée'] >= 1);
  // les G2 prévues pour l'Amande (génération en cours) passent avant les G1 : le premier lot n'en prend que d'elles
  const [lot] = chooseLots(s, plan, [1]);
  const parents = new Set(plan.couples['muldo:Amande'].flatMap(x => [x.a, x.b]).filter(Boolean));
  assert.ok(lot.ids.length && lot.ids.every(i => parents.has(i)));
  const lots = chooseLots(s, plan, [1, 2, 3]);
  assert.ok(lots.some(l => l.ids.some(i => s.mounts.find(m => m.id === i).type === 'muldo:Indigo|Orchidée')));
});

test('Animakina : sexe utile et choix d\'une seule makina', async () => {
  const { newState } = await import('../src/store.js');
  const { sexNeed, makinaChoice } = await import('../src/engine.js');
  const { TYPES } = await import('../src/data.js');
  const s = newState(); let id = 1;
  for (const k of Object.keys(TYPES)) if (TYPES[k].sp === 'muldo' && TYPES[k].gen <= 2) s.created[k] = 1;
  s.created['muldo:Amande'] = 1;                         // seule cible : le Roux
  s.settings.horizon = 1; s.settings.planConf = 0.5;     // un seul couple prévu
  s.mounts.push({ id: id++, type: 'muldo:Doré|Indigo', sex: 'M', state: 'feconde', level: 100, loc: 0, band: 3 });
  s.nextId = id;
  const plan = buildPlan(s);
  // le Roux se fait avec Doré et Indigo (un mâle) × un autre gen 2 : il faut une femelle de l'autre parent
  assert.ok(plan.recipeOf['muldo:Roux'].includes('muldo:Doré|Indigo'));
  const other = plan.recipeOf['muldo:Roux'].find(x => x !== 'muldo:Doré|Indigo');
  const need = sexNeed(s, plan, other);
  assert.equal(need.sex, 'F');
  // dès qu'une femelle de cet autre parent existe, plus rien n'est imposé
  s.mounts.push({ id: id++, type: other, sex: 'F', state: 'fertile', level: 1, loc: 0, band: 3 });
  assert.equal(sexNeed(s, buildPlan(s), other), null);
  // tant que les deux sexes manquent, aucun sexe imposé ; seulement quand l'un des deux est complet
  assert.equal(sexNeed(s, { missSex: { [other]: { F: 5, M: 4, any: 0 } } }, other), null);
  assert.equal(sexNeed(s, { missSex: { [other]: { F: 0, M: 3, any: 0 } } }, other).sex, 'M');
  // une seule makina : la plus rentable
  const oc = { use: true, saving: 3000, price: 2500, p0: 0.6, redo: 40000 };
  assert.equal(makinaChoice(oc, need, 4000, 0).pick, 'anima');      // gain 12 000 − 4 000 > 3 000 − 2 500
  assert.equal(makinaChoice(oc, null, 4000, 0).pick, 'opti');
  assert.equal(makinaChoice({ ...oc, use: false, redo: 5000 }, need, 4000, 0).pick, null);   // gain 1 500 < 4 000
});

test('une jauge ne baisse pas quand aucune monture n\'est dans sa plage', async () => {
  const { act, newState } = await import('../src/store.js');
  const { checkpoint, settle } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 5, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 0, loc: 0, xp: 0, level: 1 });   // B1 : -5 000 à -4 001
  s = act(s, 'startLot', { n: 1, band: 0, ids: [1] }, t0);
  s = act(s, 'setGauge', { n: 1, g: 'E', value: 0 }, t0);
  s = act(s, 'toggleGauge', { n: 1, g: 'E' }, t0);
  s = act(s, 'setGauge', { n: 1, g: 'M', value: 30000 }, t0);
  s = act(s, 'toggleGauge', { n: 1, g: 'M' }, t0);
  const e = s.enclos[0];
  settle(e, t0 + 6 * 3600e3);
  assert.equal(checkpoint(e).g.M, 30000);            // Maturité (-2 000 à 2 000) : personne dans la plage, rien ne coule
});

test('étape terminée en jeu plus tôt : la tâche « Fait » apparaît, les jauges ne bougent pas', async () => {
  const { act, newState } = await import('../src/store.js');
  const { stepStatus, checkpoint, simulate } = await import('../src/engine.js');
  const t0 = Date.UTC(2026, 11, 5, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 2, loc: 0, xp: 0, level: 1 });
  s = act(s, 'startLot', { n: 1, band: 2, ids: [1] }, t0);
  s = act(s, 'setStep', { n: 1, step: 2 }, t0);
  const at = t0 + 3600e3;
  assert.ok(!stepStatus(s.enclos[0], at, s.settings).fertDone);
  const g = { ...simulate(s.enclos[0], at).g };
  s = act(s, 'forceStep', { n: 1 }, at);
  const st = stepStatus(s.enclos[0], at + 1000, s.settings);
  assert.ok(st.fertDone); assert.equal(st.readyAt, at);
  assert.ok(checkpoint(s.enclos[0]).lo.s >= 0);       // sérénité arrivée (bande négative : monte jusqu'à 0)
  for (const k of ['S+', 'M']) assert.equal(Math.round(checkpoint(s.enclos[0]).g[k] || 0), Math.round(g[k] || 0));
});

test('mise en place d\'un lot : la jauge XP ne reçoit qu\'une fois ce qui est versé', async () => {
  const { act, newState } = await import('../src/store.js');
  const t0 = Date.UTC(2026, 11, 5, 8);
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'M', state: 'fertile', band: 2, loc: 0, xp: 0, level: 1 });
  s.enclos[0].xpGauge = 50000;
  const s1 = act(s, 'startLot', { n: 1, band: 2, ids: [1], poured: { XP: 30000 } }, t0);
  assert.equal(s1.enclos[0].xpGauge, 80000);
  const s2 = act(s, 'startLot', { n: 1, band: 2, ids: [1] }, t0);          // sans saisie : la recharge proposée
  assert.ok(s2.enclos[0].xpGauge > 50000);
});

test('recette : sans gen 2 en stock, le plan passe par les parents faisables avec les gen 1 qu\'on a', async () => {
  const { newState } = await import('../src/store.js');
  const { TYPES } = await import('../src/data.js');
  const s = newState(); let id = 1;
  for (const k of Object.keys(TYPES)) if (TYPES[k].sp === 'muldo' && TYPES[k].gen <= 2) s.created[k] = 1;
  s.created['muldo:Amande'] = 1; s.settings.horizon = 1;      // seule cible : le Roux
  // des Doré, Pourpre et Ebène, aucun Indigo, aucune gen 2
  for (const c of ['Doré', 'Pourpre', 'Ebène']) for (const sex of ['M', 'F', 'M', 'F']) s.mounts.push({ id: id++, type: 'muldo:' + c, sex, state: 'feconde', loc: 0, level: 100, band: 3 });
  s.nextId = id;
  const plan = buildPlan(s);
  assert.deepEqual([...plan.recipeOf['muldo:Roux']].sort(), ['muldo:Doré|Ebène', 'muldo:Doré|Pourpre']);
  assert.ok(!plan.capture['muldo:Indigo']);
});

test('Accouplements : la première génération incomplète passe avant la chaîne principale', () => {
  const s = newState();
  const fec = (type, sex, n) => { for (let i = 0; i < n; i++) s.mounts.push({ id: `${type}${sex}${i}`, type, sex, state: 'feconde', level: 90 }); };
  fec('muldo:Doré', 'M', 3); fec('muldo:Pourpre', 'F', 3); fec('muldo:Indigo', 'F', 1);
  s.created = { 'muldo:Doré': 1, 'muldo:Pourpre': 1, 'muldo:Indigo': 1, 'muldo:Doré|Pourpre': 1 };
  // Doré et Pourpre sert une génération lointaine (priorité 6), Doré et Indigo manque juste pour compléter la G2
  const plan = { sp: 'muldo', g0: 2, conf: 0.8, attempts: { 'muldo:Doré|Pourpre': 5, 'muldo:Doré|Indigo': 1 }, prio: { 'muldo:Doré|Pourpre': 6, 'muldo:Doré|Indigo': 2 }, pStd: () => 0.71, V: {} };
  const { couples } = pairings(s, plan);
  assert.equal(couples[0].target, 'muldo:Doré|Indigo');
  assert.equal(couples.filter(c => c.target === 'muldo:Doré|Pourpre').length, 2);
});

test('Lots : les partenaires des fécondes en attente passent en premier', () => {
  const s = newState();
  const add = (id, type, sex, state, band) => s.mounts.push({ id, type, sex, state, band, level: state === 'feconde' ? 80 : 1 });
  add(1, 'muldo:Doré|Indigo', 'M', 'feconde', 2); add(2, 'muldo:Doré|Indigo', 'M', 'feconde', 2);
  add(3, 'muldo:Doré|Pourpre', 'F', 'fertile', 1); add(4, 'muldo:Doré|Pourpre', 'F', 'fertile', 1);
  for (let i = 0; i < 10; i++) add(10 + i, 'muldo:Doré', i % 2 ? 'M' : 'F', 'fertile', 3);
  const plan = {
    sp: 'muldo', inv: {}, prio: { 'muldo:Doré': 3, 'muldo:Doré|Pourpre': 3 }, reserved: new Set(),
    fromEtable: { 'muldo:Doré': 10, 'muldo:Doré|Pourpre': 2 },
    couples: { 'muldo:Roux': [{ r: ['muldo:Doré|Pourpre', 'muldo:Doré|Indigo'], a: 3, b: 1 }, { r: ['muldo:Doré|Pourpre', 'muldo:Doré|Indigo'], a: 4, b: 2 }] },
  };
  const [lot] = chooseLots(s, plan, [1]);
  assert.equal(lot.band, 1);
  assert.ok(lot.ids.includes(3) && lot.ids.includes(4));
});

test('Accouplements : parents rares répartis selon les manquants, cohérent après une réussite', () => {
  const mk = nAmande => {
    const s = newState();
    const fec = (type, sex, n) => { for (let i = 0; i < n; i++) s.mounts.push({ id: `${type}${sex}${i}`, type, sex, state: 'feconde', level: 90 }); };
    fec('muldo:Amande', 'F', nAmande); fec('muldo:Doré', 'M', 6); fec('muldo:Ebène', 'M', 6);
    s.created = { 'muldo:Amande': 1, 'muldo:Doré': 1, 'muldo:Ebène': 1, 'muldo:Doré|Amande': 1, 'muldo:Ebène|Amande': 1 };
    return s;
  };
  const plan = (da, ea) => ({ sp: 'muldo', g0: 5, conf: 0.8, attempts: { 'muldo:Doré|Amande': 20, 'muldo:Ebène|Amande': 20 },
    prio: { 'muldo:Doré|Amande': 6, 'muldo:Ebène|Amande': 6 }, pStd: () => 0.71, V: {},
    missSex: { 'muldo:Doré|Amande': { F: 0, M: 0, any: da }, 'muldo:Ebène|Amande': { F: 0, M: 0, any: ea } } });
  const count = r => r.couples.reduce((o, c) => ({ ...o, [c.target]: (o[c.target] || 0) + 1 }), {});
  const r0 = pairings(mk(4), plan(14, 14));
  assert.deepEqual(count(r0), { 'muldo:Doré|Amande': 2, 'muldo:Ebène|Amande': 2 });
  const t0 = r0.couples.map(c => c.target);
  assert.deepEqual(t0, [t0[0], t0[0], t0[2], t0[2]]);                 // regroupé par cible
  // un Doré et Amande réussi : il en manque 13, il reste 3 Amandes
  const r1 = pairings(mk(3), plan(13, 14));
  assert.deepEqual(count(r1), { 'muldo:Doré|Amande': 1, 'muldo:Ebène|Amande': 2 });
});

test('Généalogie : bébés possibles d’après les parents (cas observé en jeu)', () => {
  // Indigo et Pourpre (Indigo × Pourpre) × Ebène et Orchidée née d'un Amande × Ebène raté, niveaux 71, Optimakina
  const a = { type: 'muldo:Indigo|Pourpre', level: 71, parents: ['muldo:Indigo', 'muldo:Pourpre'] };
  const b = { type: 'muldo:Ebène|Orchidée', level: 71, parents: ['muldo:Amande', 'muldo:Ebène'] };
  assert.ok(isAtypical(b) && !isAtypical(a));
  const o = outcomes(a, b, true);
  assert.equal(o.gen, 4);
  assert.deepEqual(o.list.map(x => x.k).sort(), ['muldo:Indigo|Amande', 'muldo:Pourpre|Amande']);
  for (const x of o.list) assert.ok(Math.abs(x.p - 0.3565) < 1e-9);
  // cas normal : un seul croisement atteint la génération suivante, avec toute la chance
  const n = outcomes({ type: 'muldo:Doré|Pourpre', level: 50, parents: ['muldo:Doré', 'muldo:Pourpre'] }, { type: 'muldo:Doré|Indigo', level: 50 });
  assert.deepEqual(n.list.map(x => x.k), ['muldo:Roux']);
  assert.equal(n.list[0].p, prob(50, 50, false));
});

test('Généalogie : une monture atypique n’est pas proposée pour sa recette normale', () => {
  const s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Indigo|Pourpre', sex: 'M', state: 'feconde', level: 71 });
  s.mounts.push({ id: 2, type: 'muldo:Ebène|Orchidée', sex: 'F', state: 'feconde', level: 71, parents: ['muldo:Amande', 'muldo:Ebène'] });
  s.created = { 'muldo:Indigo|Pourpre': 1, 'muldo:Ebène|Orchidée': 1 };
  const plan = { sp: 'muldo', g0: 3, conf: 0.8, attempts: { 'muldo:Amande': 4 }, prio: { 'muldo:Amande': 3 }, pStd: () => 0.5,
    V: { 'muldo:Pourpre|Amande': 120000, 'muldo:Indigo|Amande': 100000, 'muldo:Indigo|Pourpre': 10000, 'muldo:Amande': 40000 },
    missSex: { 'muldo:Amande': { F: 2, M: 2, any: 0 }, 'muldo:Pourpre|Amande': { F: 0, M: 0, any: 1 } } };
  const { couples } = pairings(s, plan);
  assert.equal(couples.length, 1);
  assert.equal(couples[0].target, 'muldo:Pourpre|Amande');            // pas d'Amande à 5 %, la G4 qui manque
});

test('Clonage : le clone garde la généalogie de la monture choisie', () => {
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Amande', sex: 'F', state: 'sterile', level: 80 });
  s.mounts.push({ id: 2, type: 'muldo:Amande', sex: 'F', state: 'sterile', level: 80, parents: ['muldo:Doré|Roux', 'muldo:Ebène'] });
  s.mounts[1].code = 'A7';
  s = act(s, 'clone', { aId: 1, bId: 2, keep: 'b', band: 2 }, 1e12);
  const c = s.mounts.find(m => m.origin === 'clone');
  assert.deepEqual(c.parents, ['muldo:Doré|Roux', 'muldo:Ebène']);
  assert.ok(isAtypical(c));
  assert.equal(c.code, 'A7');                                          // et son nom
  assert.deepEqual(s.lastAty, []);                                     // rien de nouveau à renommer en jeu
});

test('Génération en cours : ses types manquants réservent leurs parents avant la chaîne suivante', async () => {
  const { newState } = await import('../src/store.js');
  const s = newState(); let id = 1;
  const add = (type, sex, state, n = 1) => { for (let i = 0; i < n; i++) s.mounts.push({ id: id++, type, sex, state, band: 3, loc: 0, level: state === 'feconde' ? 80 : 1 }); };
  for (const [k] of Object.entries((await import('../src/data.js')).TYPES).filter(([k, t]) => t.sp === 'muldo' && t.gen <= 4)) s.created[k] = 1;
  delete s.created['muldo:Orchidée|Amande'];                // la seule G4 qui manque
  add('muldo:Amande', 'F', 'feconde'); add('muldo:Orchidée', 'M', 'fertile', 2);
  add('muldo:Doré', 'M', 'feconde', 3); add('muldo:Ebène', 'M', 'feconde', 3);
  s.nextId = id;
  const plan = buildPlan(s);
  const c = plan.couples['muldo:Orchidée|Amande'];
  assert.ok(c.some(x => x.a === 1 || x.b === 1));            // l'Amande féconde lui est réservée, pas à la chaîne G5/G6
  const [lot] = chooseLots(s, plan, [1]);
  assert.ok(lot.ids.some(i => s.mounts.find(m => m.id === i).type === 'muldo:Orchidée'));
});

test('Atypiques : un code à la naissance, gardé par le clone, retiré quand la monture redevient ordinaire', () => {
  let s = newState();
  s.mounts.push({ id: 1, type: 'muldo:Amande', sex: 'F', state: 'feconde', level: 80 });
  s.mounts.push({ id: 2, type: 'muldo:Ebène', sex: 'M', state: 'feconde', level: 80 });
  s.nextId = 3;
  s = act(s, 'mate', { aId: 1, bId: 2, target: 'muldo:Ebène|Amande', babies: [{ type: 'muldo:Ebène', sex: 'F', band: 2 }] }, 1e12);
  const b = s.mounts.find(m => m.origin === 'naissance');
  assert.equal(b.code, 'A1');                                          // Ebène née d'une Amande : atypique
  assert.deepEqual(s.lastAty, [b.id]);
  s = act(s, 'editMount', { id: b.id, patch: { parents: undefined } }, 1e12 + 1);
  assert.equal(s.mounts.find(m => m.id === b.id).code, undefined);
});

test('Atypiques : accouplées en premier, avec le partenaire au meilleur gain (une G6 depuis une G1)', () => {
  const s = newState();
  // Doré née d'un Turquoise × Doré : avec une Indigo, elle peut donner une Turquoise et Indigo (G6)
  s.mounts.push({ id: 1, type: 'muldo:Doré', sex: 'F', state: 'feconde', level: 80, parents: ['muldo:Turquoise', 'muldo:Doré'] });
  s.mounts.push({ id: 2, type: 'muldo:Indigo', sex: 'M', state: 'feconde', level: 80 });
  s.mounts.push({ id: 3, type: 'muldo:Pourpre', sex: 'M', state: 'feconde', level: 80 });
  s.created = { 'muldo:Doré': 1, 'muldo:Indigo': 1, 'muldo:Pourpre': 1 };
  const plan = { sp: 'muldo', g0: 2, conf: 0.8, attempts: { 'muldo:Doré|Indigo': 2 }, prio: { 'muldo:Doré|Indigo': 2 }, pStd: () => 0.7,
    V: { 'muldo:Indigo|Turquoise': 900000, 'muldo:Pourpre|Turquoise': 600000, 'muldo:Indigo': 5000, 'muldo:Pourpre': 5000, 'muldo:Doré|Indigo': 20000 } };
  const { couples } = pairings(s, plan);
  assert.equal(couples[0].target, 'muldo:Indigo|Turquoise');           // la plus précieuse, en tête de liste
  assert.ok(couples[0].atyGain > 0);
});

test('Atypiques : partenaire choisi par surplus, pas un accouplement qu\'une monture ordinaire ferait pareil', () => {
  const s = newState();
  // Roux (G3) née de Doré et Amande × Roux et Indigo (G4) : avec une Ivoire, même résultat qu'une Roux ordinaire ;
  // avec une Roux et Ébène, elle seule peut donner une Turquoise
  const roux = { id: 1, type: 'muldo:Roux', sex: 'M', state: 'feconde', level: 74, parents: ['muldo:Doré|Amande', 'muldo:Indigo|Roux'] };
  s.mounts.push(roux, { id: 2, type: 'muldo:Ivoire', sex: 'F', state: 'feconde', level: 74 }, { id: 3, type: 'muldo:Ebène|Roux', sex: 'F', state: 'feconde', level: 70 });
  s.created = { 'muldo:Turquoise': 1, 'muldo:Roux|Ivoire': 1 };
  const plan = { sp: 'muldo', g0: 5, conf: 0.8, attempts: {}, prio: {}, pStd: () => 0.7,
    V: { 'muldo:Roux|Ivoire': 180000, 'muldo:Turquoise': 130000, 'muldo:Ivoire': 20000, 'muldo:Ebène|Roux': 20000 } };
  assert.ok(atySpecial(roux));
  assert.equal(atyGain(s, plan, roux, s.mounts[1]).gain, 0);           // Ivoire : l'atypicité ne rapporte rien
  const { couples } = pairings(s, plan);
  assert.equal(couples[0].target, 'muldo:Turquoise');
  assert.equal(couples[0].b.id, 3);
  // une atypique qui ne change aucun bébé possible est traitée comme une monture ordinaire
  assert.equal(atySpecial({ type: 'muldo:Roux', parents: ['muldo:Doré|Pourpre', 'muldo:Doré|Indigo'] }), false);
});
