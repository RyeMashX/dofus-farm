# Backlog

Sujets repoussés à plus tard. Le plus récent en haut de chaque section.

## Données à fiabiliser

- **Table d'XP exacte des montures, niveau par niveau.** Aujourd'hui, la courbe est reconstruite : XP par niveau = a·L^k, calée sur les deux totaux exacts (172 668 XP au niveau 100, 867 582 au niveau 200) et comparée à l'œil au graphique de DPLN (page muldos). Écart connu : 9 XP calculés pour passer du niveau 1 au 2, contre 19 affichés en jeu. Les valeurs exactes apparaissent au survol du graphique de DPLN. Idée : les relever, ou lire les données du graphique depuis le navigateur.
- **Recettes des dragodindes et des volkornes à revérifier sur DPLN.** Elles viennent d'un résumé de page, pas de captures. Pour les muldos, les gen 3, 5, 7 et 9 ont été relevées sur captures, et Charles a confirmé la règle des bicolores (« A et B » = A + B).
- **Probabilité quand un couple peut donner plusieurs cibles.** D'après le guide, les 30 % de base sont alors partagés entre les cibles. Non modélisé : aucun couple de muldo n'est concerné à ce jour.
- **Clonage : ce qui est conservé.** Le niveau du clone et sa sérénité sont à vérifier en jeu. Aujourd'hui, l'outil garde le niveau de la monture choisie et demande la bande de sérénité.

## Scan

- **À vérifier dès les premières fécondes et stériles** : les libellés exacts de la section Fertilité (« Féconde », « Stérile ») et si cocher « Fertile » + « Non féconde » combine les deux (ET) ou les cumule (OU). Le contrôle de chaque capture signale le problème s'il se présente.
- **Sérénité des bébés.** Elle demande un survol par naissance ; un scan de la réserve juste après les naissances la remplace.
- **Niveau des fécondes ajoutées par un scan** : inconnu, l'outil met le niveau standard d'un lot. Piste : filtre Niveaux.

## Stratégie et fonctionnalités

- **Voie « Enclos XP »** pour monter au niveau 200 les parents de la lignée principale (gen 5 et plus). La stratégie est définie (un ou deux enclos dédiés selon le nombre d'enclos), mais elle n'est pas encore dans l'outil, qui ne fait que des lots standard.
- **Équilibre mâles et femelles dans le plan.** Les besoins sont calculés par type, puis les sexes sont équilibrés au moment de former les lots et dans l'onglet Capture. Un plan qui raisonne directement par couple éviterait des fécondes sans partenaire.
- **Capacités et Animakina** (Reproducteur, Sage, Précoce, Amoureuse, Endurante, choix du sexe). Seul le 2e bébé du Reproducteur se saisit aujourd'hui.
- **Calendrier Almanax** : jours où une jauge est doublée (Amour le 10 décembre, etc.), à intégrer aux doses et aux tâches.
- **Calibrer la probabilité réelle** à partir des accouplements enregistrés (taux de réussite par génération et par niveau des parents).
- **Dragodindes et volkornes** : passer d'une espèce travaillée à plusieurs en parallèle quand les muldos seront avancés.
- **Synchronisation entre navigateurs.** Les données restent dans le navigateur, avec export et import JSON manuels.
- **Jauge active hors de la plage de sérénité** (constaté le 02/12 : une jauge ne baisse plus quand toutes les montures sont au maximum, ce qui suggère qu'elle ne baisse que si une monture en profite) : en jeu, la jauge continue-t-elle de se vider quand aucune monture n'est dans sa plage ? Pour l'instant l'outil la vide quand même (et affiche une alerte). Charles testera ; si elle ne se vide pas, la figer tant que les montures sont hors zone et ne pas la compter pour l'heure « prête ».
- **Recyclage dans le plan** : modèle en moyenne (chaque monture neuve = 2 utilisations, un stérile = un demi-clone). Ne tient pas compte du hasard sur la couleur et le sexe du clone, ni des stériles sans partenaire de même génération. Les clones doivent être refécondés (carburant compté dans la valeur, pas dans les lots).
- **Carburant choisi par jauge (réglages, étape 1)** : il sert au coût, au temps et au niveau standard. Les Tâches dosent encore les jauges de fécondité en Extraits (plafond 80 000) ; à aligner si Charles monte une jauge aux Philtres.
