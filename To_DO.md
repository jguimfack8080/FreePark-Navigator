# FreePark Navigator — To-Do (alignement cahier des charges)

Ce document compare l’état actuel du dépôt avec le cahier des charges [Spezi.md](file:///home/jordan/FreePark_Navigator/Spezi.md) et liste les priorités restantes pour atteindre une implémentation complète et robuste.

## 1) État actuel (déjà implémenté)

### Infrastructure / Exécution
- Docker Compose : PostgreSQL + PostGIS, backend FastAPI, frontend React (build Vite servi via Nginx)
- Base de données : extension PostGIS + tables `parking_zones`, `parking_rules`, `data_sources` + seed minimal Allemagne (démo)
- Ports hôte : frontend `13000`, backend `18000` (DB non exposée pour éviter les conflits)

### Backend (FastAPI)
- Santé : `GET /api/v1/health`
- Recherche : `GET /api/v1/search?q=...` (Nominatim, cache, filtrage Allemagne `countrycodes=de`)
- Reverse geocoding (adresse à partir de coordonnées) : `GET /api/v1/reverse?lat&lon` (Nominatim, cache)
- Routing : `GET /api/v1/route?...` (OSRM public par défaut)
- Zones parking : `GET /api/v1/parking/zones?lat&lon&radius_m&min_confidence&layers[]&limit` (PostGIS + fallback Overpass OSM pour L1 si DB vide)
- Vérification “Puis-je me garer ici ?” : `GET /api/v1/parking/check?lat&lon&datetime=now|ISO&radius_m=...` (fallback Overpass si DB vide dans le rayon)
- Tuiles vectorielles : `GET /api/v1/parking/tiles/{z}/{x}/{y}.mvt` (MVT, PostGIS)

### Frontend (React + MapLibre)
- Fond de carte lisible :
  - mode Vector (OpenFreeMap) + mode Raster (OSM) via toggle
  - carte centrée sur l’Allemagne au chargement (fit bounds)
- Géolocalisation temps réel :
  - marqueur position utilisateur visible (rouge) + cercle de précision (accuracy)
  - indicateur de direction (flèche) basé sur GPS (heading) et/ou compas (DeviceOrientation), rotation fluide
  - bouton “Recentrer”
  - affichage de l’adresse au clic/tap sur le marqueur (texte copiable)
- Recherche destination :
  - autocomplétion UI
  - marqueur destination visible
  - ajustement auto du zoom pour inclure utilisateur + destination
- Couches stationnement L1–L4 :
  - toggles par layer
  - slider score de confiance
  - légende + popups détaillés + panneau “Détails”
- Liste “Parkings (plus proches)” (tri distance à pied) + interaction carte (sélection) + bouton “Voir plus” pour afficher davantage de résultats
- Filtre Gratuit / Payant (par défaut Gratuit)
- “Vérifier maintenant” (Parking check) : si aucune destination n’est sélectionnée, charge automatiquement les parkings autour de la position actuelle
- Navigation :
  - tracé du trajet + étapes turn-by-turn
  - recalcul simple si déviation détectée (seuil distance)
  - calcul d’itinéraire au clic sur un parking sur la carte (si géolocalisation activée)
  - en navigation + mode suivi, orientation automatique de la carte dans la direction de déplacement (bearing)
- Adresse parking :
  - reverse geocoding sur la zone sélectionnée + bouton “Copier” dans le panneau “Détails”
- Mode 2D/3D :
  - switch 2D/3D
  - extrusion bâtiments (vector uniquement) selon l’exemple officiel MapLibre
  - worker MapLibre configuré explicitement (bundle “CSP worker”) + panneau Carte affiche la stack complète en cas d’erreur

## 2) Éléments encore manquants / à renforcer

### Données (ETL) — priorité haute
- Import OSM Allemagne (PBF) pour produire des couches réalistes (au-delà du seed démo)
- Consolider la couverture nationale : conserver le fallback Overpass, mais viser une ingestion locale PostGIS complète (limites de débit/fiabilité Overpass)
- L2 : parsing complet des tags `parking:lane:*` + conditions temporelles
- L3 : zones résidentielles / zone30 (relations/ways) + règles
- L4 : intégration Open Data municipale pour une ville pilote en Allemagne + mapping règles/horaires
- Fusion multi-sources + score de confiance “réel” + suivi des mises à jour

### Performance carto — priorité haute
- Utiliser les MVT côté frontend (au lieu de GeoJSON) pour garder une carte fluide à grande échelle
- Filtrage côté serveur (bbox/zoom) + index PostGIS + cache
- Cache backend Overpass (déjà présent) : ajuster TTL/stratégie si besoin + gestion des erreurs (rate-limit, timeouts)

### Bugs UX / Carte — priorité haute
- Stabiliser définitivement les erreurs runtime MapLibre “St is not defined” (un fix est en place via worker CSP + meilleure remontée d’erreur, à valider sur plusieurs navigateurs)

### Qualité / sécurité / conformité — priorité moyenne
- Tests (API + règles + UI) + stratégie de non-régression
- Politique de rate limiting, logs anonymisés, CORS durci, cache plus robuste

### Navigation — priorité moyenne
- Recalcul plus intelligent (détection de trajet, snap-to-road, hysteresis)
- Choix du mode (driving/walking) selon le cas d’usage
- Stabiliser la direction sur mobile : gestion permissions iOS (compas), filtrage du bruit du compas, fallback cohérent quand heading indisponible

### “Puis-je me garer ici ?” — priorité moyenne
- Améliorer l’évaluation “gratuit vs payant” (au-delà de `fee`) : parsing de `parking_rules` (paid/free/horaires) + meilleure explicabilité UI
- Réduire les `unknown` (si aucune donnée locale) : fallback Overpass déjà en place, à durcir (timeouts/rate-limit/retry)

## 3) Priorités recommandées (ordre)

1. Remplacer le seed “démo” par une ingestion OSM Allemagne (au moins L1 + L2 partiel)
2. Brancher le frontend sur les tuiles MVT (L1–L4) + limiter les features visibles
3. Étendre `parking/check` (règles temporelles, exceptions, zones) + meilleure explicabilité UI
4. Ajouter tests + garde-fous performance (FPS, temps réponse API)
