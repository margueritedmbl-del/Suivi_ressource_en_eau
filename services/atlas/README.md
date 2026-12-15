# Atlas privé de Koulikoro

La route /api/map/atlas vérifie le rôle avant toute lecture. Elle ne modifie pas Supabase. Le composant charge son document à la demande dans un iframe isolé. Le bouton d’actualisation recharge aussi la carte. Les chiffres spatiaux proviennent des fichiers de référence du 15 décembre 2026. Seules les lectures de station sont relues depuis PSORE. Les 30 dernières lectures sont ordonnées par date puis par libellé de période, sans arbitrer les écarts d’un même jour. Les barres représentent les amplitudes absolues, pas des intervalles réguliers.

Les fichiers JSON contiennent chacun une chaîne base64 représentant un JSON compressé en gzip. Pour inspecter une ressource depuis la racine du dépôt, utiliser par exemple

    node -e "process.stdout.write(require('node:zlib').gunzipSync(Buffer.from(require('./services/atlas/terrain.json'),'base64')))"

- terrain regroupe les GeoJSON simplifiés du projet et les couches dérivées OSM. Les données OSM (localites, services, hydro_osm, voirie et eau_surfaces) sont sous ODbL 1.0, © OpenStreetMap contributors, https://www.openstreetmap.org/copyright . Extrait Mali Geofabrik du 14 décembre 2026, https://download.geofabrik.de/africa/mali/ .
- admin regroupe les références statiques réservées dans l’interface aux administrateurs. Le code du dépôt est public. Ne jamais y intégrer des données confidentielles, personnelles, financières ou des secrets.
- fonds contient les aperçus WebP et les limites géographiques. dem est une grille de relief allégée, 576 lignes et 448 colonnes. L’atlas contient les mentions d’attribution des fonds, dont Sentinel-2, MODIS, WorldCover, Copernicus DEM et JRC. Les pluies CHIRPS v3 sont des moyennes de mailles pondérées par aire, de janvier 2025 à octobre 2026.
- leaflet contient les styles et scripts de Leaflet 1.9.4, licence BSD reproduite dans modele.html.

Avant mise à jour, vérifier les identifiants de station, les limites communales et les concordances de sous-bassin. Exécuter node scripts/test-atlas.cjs puis npm run build. En cas d’échec, redéployer la révision 368625b124eeb7291e28c54eef7768007cf89331 sur Render. Aucune restauration de la base n’est nécessaire pour retirer cette évolution.
