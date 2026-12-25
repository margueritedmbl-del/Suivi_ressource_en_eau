# Recette des rapports hydrologiques V5

## Reproduire les contrôles hors production

Utiliser Node 22 et npm 10 avec le fichier de verrouillage versionné. Exécuter `npm ci`, `npm run verify:project`, `npm run verify:render`, `npm run typecheck`, `npm run lint`, `npm run test:reports` et `npm run build`. Pour les autres contrôles, exécuter chaque fichier `scripts/test-*.cjs` avec Node. Les données hydrologiques des tests sont fictives. Les géométries et le référentiel des stations proviennent du dépôt.

Le prébuild contrôle les fichiers et exécute le test des rapports. Les anciens scripts de réécriture V5 ne doivent plus modifier les sources à la compilation. Le code commun se trouve dans `lib/report-hydro.ts`, `lib/report-basin.ts` et `lib/report-map.ts`.

## Interpréter les résultats

- Une baisse de profondeur de 10 à 8 m indique une remontée de 2 m, soit 20 %. Une seule observation ne permet aucune comparaison. Si la profondeur initiale est nulle, seule la variation en mètres est calculable.
- Dans chaque commune, pondérer chaque station par le nombre de relevés utilisables. La moyenne des taux communaux donne le même poids à chaque commune admissible. Le taux global pondère directement les stations. Pour chaque indicateur, exclure du dénominateur les valeurs non calculables.
- Le contrôle automatique conserve un exemplaire des répétitions strictement identiques. Des mesures contradictoires au même instant sont à vérifier. Deux hauteurs relevées le même jour à des heures différentes sont distinctes. Les mesures sans heure ne peuvent être différenciées avec certitude.
- Les dates impossibles ou futures, les lectures incomplètes et les anomalies détectées sont exclues des indicateurs. Les exports sources indiquent les motifs et conservent les valeurs originales des observations chargées. Les stations non rattachées sont à rapprocher dans la surveillance administrative. Le statut calculé ne remplace pas une décision de validation administrative.
- Pour la piézométrie, contrôler la profondeur totale connue et appliquer les bornes interquartiles par station à partir de quatre observations, avec un écart interquartile strictement positif. Vérifier les observations signalées avant toute interprétation. Une position GPS absente limite la carte et le rattachement au bassin, sans annuler une mesure techniquement exploitable hors analyse spatiale.
- La pluie territoriale correspond à la moyenne des cumuls des stations actives sur la période. Le résumé communal utilise leur médiane. Un jour pluvieux est une date avec au moins une mesure exploitable de 0,1 mm ou plus. Comparer aussi les jours observés par poste.
- Pour la restauration, multiplier la surface déclarée de chaque site par la proportion située dans le bassin. La somme représente les interventions et peut compter les chevauchements entre parcelles. Le taux utilise la surface du bassin entier. La période concerne les relevés hydrologiques. La couche de restauration est un inventaire distinct.
- Le contrôle indépendant sur les couches de cette version utilise une intersection géométrique et un calcul de proportion en UTM 29N. Les valeurs de référence sont de 6,70348 ha pour SB-98 (1 site) et 3 013,07345 ha pour SB-102 (351 sites), avec une tolérance de 0,01 ha. Recalculer ces références en cas de mise à jour des couches.

## Recette sur données réelles avant fusion

1. Identifier le projet Supabase effectivement relié à chaque service Render, sans copier de clé dans les journaux. Vérifier la sauvegarde, sa date et le résultat d’une restauration sur une instance isolée.
2. Pour les quatre modules, rapprocher les identifiants Epicollect5, les enregistrements Supabase et les volumes PSORE sur un périmètre identique. Distinguer l’historique, le seuil opérationnel, les dates futures, les rattachements et les exclusions. Un journal de synchronisation incrémentale ne donne pas le total de la source.
3. Comparer le tableau de bord et les rapports à périmètre identique pour Doumba, Koula, Méguétan et Sirakorola. Tester les codes courts et complets, les 20 implantations, les périodes prédéfinies et les dates personnalisées. Vérifier les mois où une station n’a qu’une lecture. Contrôler aussi les relevés du matin et du soir.
4. Pour les trois modules et les deux bassins, ouvrir les quatre formats. Comparer les indicateurs avant arrondi et contrôler les unités, les graphiques et les cartes OSM et satellite. Vérifier le PDF court et l’inventaire des points d’eau sans filtre temporel.
5. Tester les refus anonymes et les rôles désactivés. Les rapports hydrologiques sont accessibles à DNH/DRHK et aux administrateurs. Les rapports intégrés restent réservés aux administrateurs PTCS et aux super administrateurs.

## Mise en service

Les deux services Render suivent la branche principale. Vérifier leurs réglages avant fusion et relever chaque commit actif. Le fichier `render.yaml` désigne `psore-v3-stable`. Après fusion, contrôler le commit dans Render, les journaux, `/api/health`, `/api/version` et les exports authentifiés. Le numéro applicatif seul ne prouve pas quel commit est actif. En cas de régression, redéployer sur chaque service concerné son dernier commit sain et contrôler de nouveau les rapports. Aucun changement de schéma n’est requis.
