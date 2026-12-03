# Élevage Dofus

Outil d'aide à l'élevage (refonte 3.5) : quoi mettre dans quel enclos, quelles jauges activer et avec quelles doses, quels accouplements faire, et quoi capturer, pour créer toutes les montures des générations 1 à 10.

Page : `index.html` (modules ES, aucun build). Hébergée sur GitHub Pages. Données dans le navigateur (localStorage), export et import JSON dans ⚙.

## Onglets

- **Tâches** : ce qui est faisable maintenant, d'après l'état connu des enclos (pas l'heure) : étapes prêtes avec les jauges à couper et à activer et les doses exactes, lots à sortir, accouplements, lots à former. Puis les prochaines échéances.
- **Enclos** : le double du jeu : lot, bande, étape, heure de fin, XP gagnée, jauge d'XP ; l'étable par type, bande de sérénité et état. Corrections possibles.
- **Lignées** : cibles en cours (types pas encore créés dans l'horizon) et, pour chacune, l'arbre des croisements jusqu'aux montures disponibles.
- **Scan** : lit le panneau de filtres du jeu (partage de la fenêtre Dofus ou capture collée) avec un plan guidé : réserve de l'étable (12 captures : Fertile + Non féconde, sexe, bande), complet (+ fécondes, stériles, chaque enclos), ou un enclos. Contrôle les filtres lus (sérénité, sexe, totaux), compare avec l'outil puis aligne l'outil sur le jeu. Lecture du texte par Tesseract.js, embarqué dans `vendor/` (rien n'est envoyé hors du navigateur).
- **Capture** : gen 1 à capturer par couleur et par sexe ; saisie manuelle de secours par bande de sérénité.
- **Accouplement** : accouplements à faire, probabilité, Optimakina ou non ; saisie du bébé obtenu.
- **Clonage** : clonages utiles, stériles en trop à extraire, compteurs.
- **Collection** : types créés par génération (succès).

## Stratégie codée

- **Lot standard** (3 étapes, environ 36 h) : 10 montures d'une même bande de sérénité. Étape 1 : Endurance (sérénité négative) ou Amour (positive) 20 000 + XP. Étape 2 : sérénité décalée de 2 000, 4 000 ou 6 000 pour passer de l'autre côté de 0, et Maturité 20 000 à 24 000. Étape 3 : la dernière jauge 20 000 + XP. Les jauges de fécondité sont dosées en Extraits dans une jauge vide (tier 1, 1 point/s) : elles s'arrêtent seules.
- **XP** : jauge remplie au plafond du carburant choisi (Philtre par défaut, 140 000) au début des étapes 1 et 3. Si une étape est prête avant 12 h, la tâche montre le niveau final si on avance tout de suite et si on attend.
- **Plan** : depuis les cibles (types pas créés des `horizon` générations suivantes), l'outil remonte les recettes jusqu'à l'inventaire en comptant les échecs (probabilité 30 % + 0,15 % par niveau des deux parents + 20 % Optimakina, plafonnée à 100 %). Il en sort les naissances à faire, les montures de l'étable à rendre fécondes et les gen 1 à capturer.
- **Lots** : pour chaque enclos vide, la bande qui couvre le plus de besoins prioritaires (génération de la cible servie), sexes équilibrés, places restantes complétées.
- **Optimakina** : utilisée si son prix est inférieur au gain de probabilité (+20 %, moins si la probabilité est déjà haute) × le coût de refaire une monture du type visé en cas d'échec. Ce coût se calcule de proche en proche à partir des prix saisis dans ⚙ (filet, Extraits, Philtres…), des échecs prévus et des Optimakina des générations précédentes.

## Sources et limites

- Recettes : dofuspourlesnoobs.com (dragodindes, volkornes ; muldos gen 3, 5, 7 et 9 relevés sur captures). Bicolores déduits : « A et B » = A + B.
- Images des montures : DofusDB (items de type monture, `src/icons.js`, 306 types sur 306).
- Mécanique : guide de l'éleveur de dofuspourlesnoobs.com (jauges de 200 000 depuis la 3.7, tiers, seuils, Optimakina +20 % confirmé en jeu).
- Courbe d'XP des montures : XP par niveau = a·L^k, calée sur les valeurs exactes des niveaux 100 (172 668) et 200 (867 582) ; elle suit le graphique « XP par niveau » de DPLN à quelques % près. Saisir le niveau affiché en jeu à la sortie d'un lot remplace l'estimation.
- Le résultat d'un échec (quel bébé naît) n'est pas modélisé : on saisit le bébé obtenu.

## Backlog

Les sujets repoussés à plus tard sont dans [BACKLOG.md](BACKLOG.md).

## Tests

`npm test` : catalogue, doses, jauge d'XP, niveaux, probabilité, plan de lot (chaque monture reste dans la plage de la jauge qu'elle remplit), scénario capture → lot → accouplement.
