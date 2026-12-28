// Données d'élevage (refonte 3.5) : espèces, couleurs, recettes, bandes de sérénité.
// Sources : dofuspourlesnoobs.com (pages dragodindes, muldos, volkornes, guide de l'éleveur), captures de Charles.

export const SPECIES = {
  muldo: { label: 'Muldo', plural: 'Muldos' },
  dragodinde: { label: 'Dragodinde', plural: 'Dragodindes' },
  volkorne: { label: 'Volkorne', plural: 'Volkornes' },
};

// Couleurs « pures » (monocolores) par espèce, dans l'ordre d'affichage, avec leur génération.
// Les bicolores se déduisent : à chaque génération paire 2k, les couleurs pures de la génération 2k-1
// se croisent avec toutes les couleurs pures précédentes et entre elles ; « A et B » = A + B.
const PURES = {
  muldo: [
    ['Doré', 1], ['Ebène', 1], ['Indigo', 1], ['Orchidée', 1], ['Pourpre', 1],
    ['Roux', 3], ['Amande', 3],
    ['Ivoire', 5], ['Turquoise', 5],
    ['Prune', 7], ['Emeraude', 7],
    ['Ambre', 9], ['Corail', 9], ['Azur', 9], ['Aigue-marine', 9],
  ],
  dragodinde: [
    ['Amande', 1], ['Dorée', 1], ['Rousse', 1],
    ['Ebène', 3], ['Indigo', 3],
    ['Pourpre', 5], ['Orchidée', 5],
    ['Ivoire', 7], ['Turquoise', 7],
    ['Emeraude', 9], ['Prune', 9],
  ],
  volkorne: [
    ['Ebène', 1], ['Indigo', 1], ['Pourpre', 1], ['Orchidée', 1],
    ['Roux', 3], ['Amande', 3], ['Ivoire', 3], ['Turquoise', 3],
    ['Prune', 5], ['Emeraude', 5],
    ['Doré', 7],
    ['Jade', 9], ['Rubis', 9], ['Saphir', 9], ['Améthyste', 9],
  ],
};

// Recettes des couleurs pures (gen impaires ≥ 3) : liste de couples de bicolores [[A, B], [C, D]].
// Un bicolore s'écrit 'A et B' (ordre libre).
const R = s => s.split(' + ').map(x => x.split(' et ').map(c => c.trim()));
const PURE_RECIPES = {
  muldo: {
    Roux: ['Doré et Pourpre + Doré et Indigo', 'Doré et Pourpre + Doré et Ebène', 'Doré et Pourpre + Doré et Orchidée',
      'Doré et Orchidée + Doré et Indigo', 'Doré et Orchidée + Doré et Ebène', 'Doré et Ebène + Doré et Indigo'],
    Amande: ['Indigo et Pourpre + Ebène et Orchidée', 'Ebène et Pourpre + Indigo et Orchidée', 'Orchidée et Pourpre + Ebène et Indigo'],
    Ivoire: ['Roux et Doré + Ebène et Amande', 'Roux et Doré + Indigo et Amande', 'Roux et Doré + Orchidée et Amande', 'Roux et Doré + Pourpre et Amande',
      'Roux et Amande + Ebène et Amande', 'Roux et Amande + Pourpre et Amande', 'Roux et Amande + Indigo et Amande', 'Roux et Amande + Orchidée et Amande'],
    Turquoise: ['Doré et Amande + Roux et Ebène', 'Doré et Amande + Roux et Orchidée', 'Doré et Amande + Roux et Pourpre', 'Doré et Amande + Roux et Indigo',
      'Roux et Amande + Roux et Ebène', 'Roux et Amande + Roux et Indigo', 'Roux et Amande + Roux et Orchidée', 'Roux et Amande + Roux et Pourpre'],
    Prune: ['Ebène et Ivoire + Turquoise et Pourpre', 'Indigo et Ivoire + Turquoise et Orchidée', 'Orchidée et Ivoire + Turquoise et Indigo', 'Pourpre et Ivoire + Turquoise et Ebène'],
    Emeraude: ['Turquoise et Ivoire + Turquoise et Doré', 'Turquoise et Ivoire + Turquoise et Roux', 'Turquoise et Ivoire + Amande et Ivoire',
      'Turquoise et Ivoire + Doré et Ivoire', 'Turquoise et Ivoire + Turquoise et Amande', 'Turquoise et Amande + Roux et Ivoire',
      'Turquoise et Amande + Doré et Ivoire', 'Doré et Ivoire + Turquoise et Roux'],
    Ambre: ['Pourpre et Emeraude + Roux et Emeraude', 'Orchidée et Emeraude + Amande et Emeraude', 'Indigo et Emeraude + Ivoire et Emeraude',
      'Ebène et Emeraude + Turquoise et Emeraude', 'Doré et Emeraude + Prune et Emeraude'],
    Corail: ['Prune et Pourpre + Prune et Roux', 'Prune et Orchidée + Prune et Amande', 'Prune et Indigo + Prune et Ivoire',
      'Prune et Ebène + Prune et Turquoise', 'Prune et Doré + Prune et Emeraude'],
    Azur: ['Pourpre et Emeraude + Prune et Roux', 'Orchidée et Emeraude + Prune et Amande', 'Indigo et Emeraude + Prune et Ivoire',
      'Ebène et Emeraude + Prune et Turquoise', 'Doré et Emeraude + Prune et Ivoire'],
    'Aigue-marine': ['Prune et Pourpre + Roux et Emeraude', 'Prune et Orchidée + Amande et Emeraude', 'Prune et Indigo + Ivoire et Emeraude',
      'Prune et Ebène + Turquoise et Emeraude', 'Prune et Doré + Turquoise et Emeraude'],
  },
  dragodinde: {
    Ebène: ['Amande et Dorée + Dorée et Rousse'],
    Indigo: ['Amande et Dorée + Amande et Rousse'],
    Pourpre: ['Ebène et Indigo + Amande et Rousse'],
    Orchidée: ['Ebène et Indigo + Dorée et Rousse'],
    Ivoire: ['Orchidée et Pourpre + Indigo et Pourpre'],
    Turquoise: ['Orchidée et Pourpre + Ebène et Orchidée'],
    Emeraude: ['Ivoire et Turquoise + Ivoire et Pourpre'],
    Prune: ['Ivoire et Turquoise + Turquoise et Orchidée'],
  },
  volkorne: {
    Roux: ['Pourpre et Orchidée + Pourpre et Indigo', 'Pourpre et Orchidée + Pourpre et Ebène', 'Pourpre et Ebène + Pourpre et Indigo'],
    Amande: ['Pourpre et Ebène + Orchidée et Ebène', 'Pourpre et Ebène + Indigo et Ebène', 'Indigo et Ebène + Orchidée et Ebène'],
    Ivoire: ['Pourpre et Indigo + Indigo et Ebène', 'Pourpre et Indigo + Orchidée et Indigo', 'Orchidée et Indigo + Indigo et Ebène'],
    Turquoise: ['Pourpre et Orchidée + Orchidée et Ebène', 'Pourpre et Orchidée + Orchidée et Indigo', 'Orchidée et Indigo + Orchidée et Ebène'],
    Prune: ['Amande et Pourpre', 'Amande et Orchidée', 'Amande et Indigo', 'Amande et Ebène', 'Amande et Turquoise', 'Amande et Ivoire',
      'Roux et Pourpre', 'Roux et Orchidée', 'Roux et Indigo', 'Roux et Ebène', 'Roux et Ivoire', 'Roux et Turquoise'].map(x => 'Amande et Roux + ' + x),
    Emeraude: ['Ivoire et Orchidée', 'Ivoire et Indigo', 'Ivoire et Ebène', 'Ivoire et Pourpre', 'Amande et Ivoire', 'Roux et Ivoire',
      'Roux et Turquoise', 'Turquoise et Orchidée', 'Turquoise et Pourpre', 'Turquoise et Indigo', 'Turquoise et Ebène', 'Amande et Turquoise'].map(x => 'Ivoire et Turquoise + ' + x),
    Doré: ['Prune et Pourpre + Emeraude et Roux', 'Prune et Orchidée + Emeraude et Turquoise', 'Prune et Indigo + Emeraude et Ivoire',
      'Prune et Ebène + Emeraude et Amande', 'Prune et Amande + Emeraude et Ebène', 'Prune et Turquoise + Emeraude et Orchidée',
      'Prune et Roux + Emeraude et Pourpre', 'Prune et Ivoire + Emeraude et Indigo'],
    Jade: ['Doré et Pourpre + Prune et Emeraude', 'Doré et Prune + Doré et Roux'],
    Rubis: ['Doré et Orchidée + Prune et Emeraude', 'Doré et Prune + Doré et Amande'],
    Saphir: ['Doré et Indigo + Prune et Emeraude', 'Doré et Emeraude + Doré et Turquoise'],
    Améthyste: ['Doré et Ebène + Prune et Emeraude', 'Doré et Emeraude + Doré et Ivoire'],
  },
};

// ---- Construction du catalogue des types -------------------------------------------------
// Un type = une espèce + 1 ou 2 couleurs. Clé : 'muldo:Doré' ou 'muldo:Doré|Pourpre' (couleurs dans l'ordre de PURES).

export const TYPES = {};            // key -> { key, sp, colors, gen, name, recipes: [[keyA, keyB], ...] }
export const TYPES_BY_SP = {};      // sp -> [key] triés par génération puis ordre des couleurs

const colorIndex = {};
for (const sp of Object.keys(PURES)) colorIndex[sp] = Object.fromEntries(PURES[sp].map(([c], i) => [c, i]));

export function typeKey(sp, colors) {
  const idx = colorIndex[sp];
  for (const c of colors) if (!(c in idx)) throw new Error(`Couleur inconnue pour ${sp} : ${c}`);
  const cs = [...new Set(colors)].sort((a, b) => idx[a] - idx[b]);
  return sp + ':' + cs.join('|');
}

for (const sp of Object.keys(PURES)) {
  const pures = PURES[sp];
  const add = (colors, gen, recipes) => {
    const key = typeKey(sp, colors);
    if (TYPES[key]) throw new Error('Type en double : ' + key);
    const idx = colorIndex[sp];
    const sorted = [...colors].sort((a, b) => idx[a] - idx[b]);
    TYPES[key] = { key, sp, colors: sorted, gen, name: sorted.join(' et '), recipes };
  };
  for (const [c, g] of pures) {
    if (g === 1) { add([c], 1, []); continue; }
    const recipes = (PURE_RECIPES[sp][c] || []).map(s => R(s).map(cols => typeKey(sp, cols)));
    if (!recipes.length) throw new Error(`Recette manquante : ${sp} ${c}`);
    add([c], g, recipes);
  }
  for (let g = 2; g <= 10; g += 2) {
    const fresh = pures.filter(([, pg]) => pg === g - 1).map(([c]) => c);
    const older = pures.filter(([, pg]) => pg < g - 1).map(([c]) => c);
    for (const a of fresh) for (const b of older) add([a, b], g, [[typeKey(sp, [a]), typeKey(sp, [b])]]);
    for (let i = 0; i < fresh.length; i++) for (let j = i + 1; j < fresh.length; j++)
      add([fresh[i], fresh[j]], g, [[typeKey(sp, [fresh[i]]), typeKey(sp, [fresh[j]])]]);
  }
  TYPES_BY_SP[sp] = Object.values(TYPES).filter(t => t.sp === sp)
    .sort((a, b) => a.gen - b.gen || a.colors.length - b.colors.length || colorIndex[sp][a.colors[0]] - colorIndex[sp][b.colors[0]]
      || (colorIndex[sp][a.colors[1]] ?? 0) - (colorIndex[sp][b.colors[1]] ?? 0));
}
// Noms exacts du jeu (DofusDB, décembre 2026) : l'ordre des couleurs et les accents ne suivent pas une règle
// simple (« Roux et Indigo », « Indigo et Amande », « Ébène »), on les reprend tels quels.
const GAME_NAMES = {
  "muldo:Doré": "Doré",
  "muldo:Ebène": "Ébène",
  "muldo:Indigo": "Indigo",
  "muldo:Orchidée": "Orchidée",
  "muldo:Pourpre": "Pourpre",
  "muldo:Roux": "Roux",
  "muldo:Amande": "Amande",
  "muldo:Ivoire": "Ivoire",
  "muldo:Turquoise": "Turquoise",
  "muldo:Prune": "Prune",
  "muldo:Emeraude": "Émeraude",
  "muldo:Ambre": "Ambre",
  "muldo:Corail": "Corail",
  "muldo:Azur": "Azur",
  "muldo:Aigue-marine": "Aigue-marine",
  "muldo:Doré|Ebène": "Doré et Ébène",
  "muldo:Doré|Indigo": "Doré et Indigo",
  "muldo:Doré|Orchidée": "Doré et Orchidée",
  "muldo:Doré|Pourpre": "Doré et Pourpre",
  "muldo:Ebène|Indigo": "Ébène et Indigo",
  "muldo:Ebène|Orchidée": "Ébène et Orchidée",
  "muldo:Ebène|Pourpre": "Ébène et Pourpre",
  "muldo:Indigo|Orchidée": "Indigo et Orchidée",
  "muldo:Indigo|Pourpre": "Indigo et Pourpre",
  "muldo:Orchidée|Pourpre": "Orchidée et Pourpre",
  "muldo:Doré|Roux": "Roux et Doré",
  "muldo:Ebène|Roux": "Roux et Ébène",
  "muldo:Indigo|Roux": "Roux et Indigo",
  "muldo:Orchidée|Roux": "Roux et Orchidée",
  "muldo:Pourpre|Roux": "Roux et Pourpre",
  "muldo:Doré|Amande": "Doré et Amande",
  "muldo:Ebène|Amande": "Ébène et Amande",
  "muldo:Indigo|Amande": "Indigo et Amande",
  "muldo:Orchidée|Amande": "Orchidée et Amande",
  "muldo:Pourpre|Amande": "Pourpre et Amande",
  "muldo:Roux|Amande": "Roux et Amande",
  "muldo:Doré|Ivoire": "Doré et Ivoire",
  "muldo:Ebène|Ivoire": "Ébène et Ivoire",
  "muldo:Indigo|Ivoire": "Indigo et Ivoire",
  "muldo:Orchidée|Ivoire": "Orchidée et Ivoire",
  "muldo:Pourpre|Ivoire": "Pourpre et Ivoire",
  "muldo:Roux|Ivoire": "Roux et Ivoire",
  "muldo:Amande|Ivoire": "Amande et Ivoire",
  "muldo:Doré|Turquoise": "Turquoise et Doré",
  "muldo:Ebène|Turquoise": "Turquoise et Ébène",
  "muldo:Indigo|Turquoise": "Turquoise et Indigo",
  "muldo:Orchidée|Turquoise": "Turquoise et Orchidée",
  "muldo:Pourpre|Turquoise": "Turquoise et Pourpre",
  "muldo:Roux|Turquoise": "Turquoise et Roux",
  "muldo:Amande|Turquoise": "Turquoise et Amande",
  "muldo:Ivoire|Turquoise": "Turquoise et Ivoire",
  "muldo:Doré|Prune": "Prune et Doré",
  "muldo:Ebène|Prune": "Prune et Ébène",
  "muldo:Indigo|Prune": "Prune et Indigo",
  "muldo:Orchidée|Prune": "Prune et Orchidée",
  "muldo:Pourpre|Prune": "Prune et Pourpre",
  "muldo:Roux|Prune": "Prune et Roux",
  "muldo:Amande|Prune": "Prune et Amande",
  "muldo:Ivoire|Prune": "Prune et Ivoire",
  "muldo:Turquoise|Prune": "Prune et Turquoise",
  "muldo:Doré|Emeraude": "Doré et Émeraude",
  "muldo:Ebène|Emeraude": "Ébène et Émeraude",
  "muldo:Indigo|Emeraude": "Indigo et Émeraude",
  "muldo:Orchidée|Emeraude": "Orchidée et Émeraude",
  "muldo:Pourpre|Emeraude": "Pourpre et Émeraude",
  "muldo:Roux|Emeraude": "Roux et Émeraude",
  "muldo:Amande|Emeraude": "Amande et Émeraude",
  "muldo:Ivoire|Emeraude": "Ivoire et Émeraude",
  "muldo:Turquoise|Emeraude": "Turquoise et Émeraude",
  "muldo:Prune|Emeraude": "Prune et Émeraude",
  "muldo:Doré|Ambre": "Ambre et Doré",
  "muldo:Ebène|Ambre": "Ambre et Ébène",
  "muldo:Indigo|Ambre": "Ambre et Indigo",
  "muldo:Orchidée|Ambre": "Ambre et Orchidée",
  "muldo:Pourpre|Ambre": "Ambre et Pourpre",
  "muldo:Roux|Ambre": "Ambre et Roux",
  "muldo:Amande|Ambre": "Ambre et Amande",
  "muldo:Ivoire|Ambre": "Ambre et Ivoire",
  "muldo:Turquoise|Ambre": "Ambre et Turquoise",
  "muldo:Prune|Ambre": "Ambre et Prune",
  "muldo:Emeraude|Ambre": "Ambre et Émeraude",
  "muldo:Doré|Corail": "Corail et Doré",
  "muldo:Ebène|Corail": "Corail et Ébène",
  "muldo:Indigo|Corail": "Corail et Indigo",
  "muldo:Orchidée|Corail": "Corail et Orchidée",
  "muldo:Pourpre|Corail": "Corail et Pourpre",
  "muldo:Roux|Corail": "Corail et Roux",
  "muldo:Amande|Corail": "Corail et Amande",
  "muldo:Ivoire|Corail": "Corail et Ivoire",
  "muldo:Turquoise|Corail": "Corail et Turquoise",
  "muldo:Prune|Corail": "Corail et Prune",
  "muldo:Emeraude|Corail": "Corail et Émeraude",
  "muldo:Doré|Azur": "Azur et Doré",
  "muldo:Ebène|Azur": "Azur et Ébène",
  "muldo:Indigo|Azur": "Azur et Indigo",
  "muldo:Orchidée|Azur": "Azur et Orchidée",
  "muldo:Pourpre|Azur": "Azur et Pourpre",
  "muldo:Roux|Azur": "Azur et Roux",
  "muldo:Amande|Azur": "Azur et Amande",
  "muldo:Ivoire|Azur": "Azur et Ivoire",
  "muldo:Turquoise|Azur": "Azur et Turquoise",
  "muldo:Prune|Azur": "Azur et Prune",
  "muldo:Emeraude|Azur": "Azur et Émeraude",
  "muldo:Doré|Aigue-marine": "Aigue-marine et Doré",
  "muldo:Ebène|Aigue-marine": "Aigue-marine et Ébène",
  "muldo:Indigo|Aigue-marine": "Aigue-marine et Indigo",
  "muldo:Orchidée|Aigue-marine": "Aigue-marine et Orchidée",
  "muldo:Pourpre|Aigue-marine": "Aigue-marine et Pourpre",
  "muldo:Roux|Aigue-marine": "Aigue-marine et Roux",
  "muldo:Amande|Aigue-marine": "Aigue-marine et Amande",
  "muldo:Ivoire|Aigue-marine": "Aigue-marine et Ivoire",
  "muldo:Turquoise|Aigue-marine": "Aigue-marine et Turquoise",
  "muldo:Prune|Aigue-marine": "Aigue-marine et Prune",
  "muldo:Emeraude|Aigue-marine": "Aigue-marine et Émeraude",
  "muldo:Ambre|Corail": "Ambre et Corail",
  "muldo:Ambre|Azur": "Ambre et Azur",
  "muldo:Ambre|Aigue-marine": "Ambre et Aigue-marine",
  "muldo:Corail|Azur": "Corail et Azur",
  "muldo:Corail|Aigue-marine": "Corail et Aigue-marine",
  "muldo:Azur|Aigue-marine": "Azur et Aigue-marine",
};
for (const [k, n] of Object.entries(GAME_NAMES)) if (TYPES[k]) TYPES[k].name = n;
// Vérifie que toutes les recettes pointent vers des types connus et d'une génération inférieure.
for (const t of Object.values(TYPES)) for (const [a, b] of t.recipes) {
  if (!TYPES[a] || !TYPES[b]) throw new Error(`Recette invalide pour ${t.key} : ${a} + ${b}`);
  if (TYPES[a].gen >= t.gen || TYPES[b].gen >= t.gen) throw new Error(`Génération incohérente : ${t.key}`);
}

export const BASE_COLORS = sp => PURES[sp].filter(([, g]) => g === 1).map(([c]) => c);
export const typeName = key => TYPES[key] ? TYPES[key].name : key;
export const typeLabel = key => TYPES[key] ? `${SPECIES[TYPES[key].sp].label} ${TYPES[key].name}` : key;

// Couples qui donnent chaque type (pour retrouver la cible d'un accouplement)
export const CHILDREN_OF = {}; // 'keyA+keyB' (trié) -> [key enfant]
export const pairId = (a, b) => (a < b ? a + '+' + b : b + '+' + a);
for (const t of Object.values(TYPES)) for (const [a, b] of t.recipes) (CHILDREN_OF[pairId(a, b)] ||= []).push(t.key);

// ---- Bandes de sérénité et plan de lot standard --------------------------------------------
// Bornes inclusives, écrites comme dans le filtre du jeu. sign : côté de 0. Le lot tient en 3 étapes.
export const BANDS = [
  { id: 0, lo: -5000, hi: -4001, sign: -1, shift: 6000, bleue: 24000 },
  { id: 1, lo: -4000, hi: -2001, sign: -1, shift: 4000, bleue: 22000 },
  { id: 2, lo: -2000, hi: -1, sign: -1, shift: 2000, bleue: 20000 },
  { id: 3, lo: 0, hi: 1999, sign: 1, shift: 2000, bleue: 20000 },
  { id: 4, lo: 2000, hi: 3999, sign: 1, shift: 4000, bleue: 22000 },
  { id: 5, lo: 4000, hi: 5000, sign: 1, shift: 6000, bleue: 24000 },
];
export const bandOf = s => BANDS.find(b => s >= b.lo && s <= b.hi)?.id ?? null;
export const bandLabel = id => { const b = BANDS[id]; return b ? `${fmtInt(b.lo)} à ${fmtInt(b.hi)}` : 'inconnue'; };
export function fmtInt(n) { return Math.round(n).toLocaleString('fr-FR').replace(/ | /g, ' '); }

// Jauges d'enclos (icônes du jeu)
export const GAUGES = {
  E: { label: 'Endurance', icon: '⚡', color: '#e8c33a', fuel: "d'Endurance" },
  M: { label: 'Maturité', icon: '💧', color: '#4aaee8', fuel: 'de Maturité' },
  A: { label: 'Amour', icon: '❤', color: '#e8556b', fuel: "d'Amour" },
  'S+': { label: 'Sérénité +', icon: '+', color: '#c25be8', fuel: 'de sérénité (+)' },
  'S-': { label: 'Sérénité −', icon: '−', color: '#c25be8', fuel: 'de sérénité (−)' },
  XP: { label: 'XP', icon: 'XP', color: '#f0b884', fuel: "d'expérience" },
};

// Mécanique (guide de l'éleveur DPLN, 3.7 : jauges d'enclos de 200 000)
export const FERT_MAX = 20000;                 // endurance / maturité / amour pour être féconde
export const XP_TIERS = [                       // [plancher, débit par seconde]
  [180000, 4], [140000, 3], [80000, 2], [0, 1],
];
export const FUELS = {                          // plafond de remplissage de chaque carburant
  extrait: { label: 'Extrait', cap: 80000 },
  philtre: { label: 'Philtre', cap: 140000 },
  potion: { label: 'Potion', cap: 180000 },
  elixir: { label: 'Élixir', cap: 200000 },
};
export const SIZES = [                          // durabilité = points versés dans la jauge
  ['Gigantesque', 10000], ['Grand', 8000], ['Normal', 6000], ['Petit', 4000], ['Minuscule', 2000],
];
export const XP_LEVEL_100 = 172668, XP_LEVEL_200 = 867582, XP_LEVEL_2 = 19;

// Optimakina : +20 % sur la génération cible (confirmé en jeu). Prix HDV relevés le 29/11/2026 (muldos).
export const OPTI_BONUS = 0.20;
// Animakina : choisit le sexe du bébé (une seule makina par accouplement : Optimakina OU Animakina)
export const ANIMA_PRICES_DEFAULT = { 2: 4071, 3: 2575, 4: 4756, 5: 8965, 6: 39999, 7: 4437, 8: 5000, 9: 7865, 10: 10996 };  // muldos
export const OPTI_PRICES_DEFAULT = { 2: 6077, 3: 8498, 4: 8581, 5: 13373, 6: 19175, 7: 15928, 8: 24544, 9: 39919, 10: 44644 };  // muldos
// Filets de capture : niveau d'éleveur requis et montures obtenues en moyenne par filet (d'après Charles)
export const NETS = [
  { k: 'universel', label: 'Filet de capture universel', level: 1, mounts: 1, shared: true },
  { k: 'multi', label: 'Filet multiplicateur', level: 100, mounts: 2 },
  { k: 'renf', label: 'Filet renforcé', level: 150, mounts: 4 },
  { k: 'multiRenf', label: 'Filet multiplicateur renforcé', level: 200, mounts: 8 },
];
// Prix HDV relevés par Charles le 02/12/2026
export const NET_PRICES_DEFAULT = {
  universel: 2460,
  multi: { muldo: 6581, dragodinde: 10886, volkorne: 4508 },
  renf: { muldo: 23982, dragodinde: 20740, volkorne: 19723 },
  multiRenf: { muldo: 49176, dragodinde: 72870, volkorne: 44481 },
};
// Pénibilité par défaut de refaire une monture de génération g (%) : faible en bas, forte en haut de lignée
export const MARKUP_DEFAULT = { 2: 10, 3: 20, 4: 30, 5: 50, 6: 70, 7: 100, 8: 130, 9: 160, 10: 200 };
// Enclos débloqués aux niveaux d'éleveur 1, 40, 80, 120, 160 et 200
export const ENCLOS_LEVELS = [1, 40, 80, 120, 160, 200];
export const enclosFromLevel = L => ENCLOS_LEVELS.filter(x => L >= x).length || 1;
export const OPTI_CRAFT_LEVEL = { 2: 33, 3: 53, 4: 73, 5: 93, 6: 113, 7: 133, 8: 153, 9: 171, 10: 189 };

// Ordre alphabétique du jeu (filtre de l'étable) : les lettres accentuées viennent après le z
// (« Doré et Pourpre » avant « Doré et Ébène »). Le jeu écrit « Ébène » ; nos noms gardent « Ebène ».
const gameKey = name => name.toLowerCase().replace(/\bebène/g, 'ébène');
export const gameNameCmp = (a, b) => { const x = gameKey(a), y = gameKey(b); return x < y ? -1 : x > y ? 1 : 0; };

// Type que vise un couple de parents (la recette qui les contient), ou null
export const childOf = (a, b) => Object.values(TYPES).find(t => t.recipes?.some(([x, y]) => (x === a && y === b) || (x === b && y === a)))?.key ?? null;
