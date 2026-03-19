# FreePark Navigator

Application web open-source de navigation vers des zones de stationnement gratuites (ou potentiellement gratuites selon horaires) avec cartographie interactive.

Ce dépôt vise une implémentation conforme au cahier des charges [Spezi.md](file:///home/jordan/FreePark_Navigator/Spezi.md), avec un focus exclusif sur **l’Allemagne** (filtrage des recherches et données ciblées DE).

## Objectif

- Répondre rapidement à la question : “Puis-je me garer ici maintenant ?”
- Afficher les zones de stationnement pertinentes autour d’une destination avec un score de confiance.
- Guider l’utilisateur vers l’option sélectionnée (routing OSRM).

## Stack

- Frontend : React + Vite + MapLibre GL JS (SPA)
- Backend : FastAPI (Python)
- Base de données : PostgreSQL 15 + PostGIS 3.3
- Routing : OSRM (optionnel, auto-hébergeable)
- Infrastructure locale : Docker Compose

## Architecture (actuelle)

Le dépôt fournit aujourd’hui une application utilisable de bout en bout (frontend + backend + DB) avec des fonctionnalités “parking” de base (zones, check, navigation). Pour garantir une couverture nationale (toutes les villes d’Allemagne), l’API peut aussi récupérer des parkings depuis OpenStreetMap via Overpass en fallback lorsque la base locale ne contient pas (encore) de données pour une zone donnée.

Services Docker :
- `frontend` : build statique React servi par Nginx
- `backend` : API FastAPI
- `db` : PostgreSQL + PostGIS (schéma initial)
- `osrm` : OSRM backend (désactivé par défaut via profil)

## Fonctionnalités (état actuel)

- Carte MapLibre lisible dès le chargement (centrée sur l’Allemagne) avec choix du fond :
  - Vector (OpenFreeMap) / Raster (OpenStreetMap)
- Géolocalisation temps réel :
  - marqueur utilisateur (rouge) + cercle de précision
  - indicateur de direction (flèche) basé sur GPS (heading) et/ou compas (DeviceOrientation)
  - bouton “Recentrer”
  - clic/tap sur le marqueur → affiche l’adresse (sélectionnable et copiable)
- Recherche destination (Nominatim filtré Allemagne) :
  - autocomplétion UI
  - marqueur destination + centrage/zoom auto (utilisateur + destination)
- Couches stationnement L1–L4 :
  - toggles, slider score de confiance, légende
  - popups et panneau détails
  - liste “Parkings (plus proches)” triée par distance à pied + bouton “Voir plus” pour afficher davantage de résultats
- Parkings (couverture Allemagne) :
  - récupération des parkings depuis la base PostGIS si disponible
  - fallback automatique via Overpass (OpenStreetMap) pour assurer des résultats dans toutes les villes d’Allemagne, y compris petites et moyennes villes (ex: Bremen)
  - marqueurs positionnés précisément (géométrie point) + affichage d’une adresse (reverse geocoding) copiable dans le panneau “Détails”
- Filtre Gratuit / Payant :
  - par défaut : Gratuit uniquement (FreePark Navigator)
  - option Payant activable pour afficher aussi les parkings payants (selon `fee`)
- Navigation :
  - tracé + instructions turn-by-turn
  - recalcul simple si déviation
  - calcul d’itinéraire au clic sur un parking sur la carte (si géolocalisation activée)
  - en navigation, orientation automatique de la carte selon la direction de déplacement (si disponible)
 - “Puis-je me garer ici ?” :
  - vérifie la zone sélectionnée (si une zone est sélectionnée), sinon la position utilisateur
  - renvoie une raison lisible quand le statut est inconnu (ex: règles manquantes)
- Mode 2D/3D :
  - extrusion de bâtiments (vector uniquement) selon l’exemple officiel MapLibre
  - worker MapLibre configuré explicitement (bundle “CSP worker”) pour éviter des erreurs runtime minifiées selon environnements/navigateurs

Endpoints principaux :
- Santé : `GET /api/v1/health`
- Recherche : `GET /api/v1/search?q=...`
- Reverse geocoding : `GET /api/v1/reverse?lat=...&lon=...`
- Zones : `GET /api/v1/parking/zones?...`
- Check : `GET /api/v1/parking/check?...`
- Tuiles : `GET /api/v1/parking/tiles/{z}/{x}/{y}.mvt`
- Route : `GET /api/v1/route?...`

Pour le détail des écarts vs cahier des charges et la roadmap, voir [To_DO.md](file:///home/jordan/FreePark_Navigator/To_DO.md).

## Prérequis

- Docker + Docker Compose (plugin)
- Ports disponibles sur l’hôte :
  - `13000` (frontend)
  - `18000` (backend)

Le conteneur Postgres n’expose pas de port sur l’hôte (pour éviter les conflits), mais reste accessible aux services via le réseau Docker.

## Démarrage rapide (Docker Compose)

Depuis la racine du projet :

```bash
docker compose up --build -d
```

Accès :
- Frontend : http://localhost:13000
- Backend (health) : http://localhost:18000/api/v1/health

Arrêt :

```bash
docker compose down
```

Logs :

```bash
docker compose logs -f frontend backend
```

## Configuration

Variables d’environnement principales (définies dans `docker-compose.yml`) :
- `DATABASE_URL` : connexion Postgres (interne Docker)
- `CORS_ORIGINS` : origines autorisées (frontend)
- `NOMINATIM_BASE_URL` : URL Nominatim (par défaut OSM)
- `OSRM_BASE_URL` : URL OSRM (par défaut : OSRM public)
- `OVERPASS_BASE_URL` : endpoint Overpass (par défaut : https://overpass-api.de/api/interpreter) utilisé en fallback pour récupérer des parkings OSM

Côté frontend :
- `VITE_API_BASE_URL` : base URL de l’API (injectée au build via Docker). Par défaut dans ce dépôt : `http://localhost:18000`.

## Base de données

Le schéma initial est appliqué au démarrage via :
- [01_extensions.sql](file:///home/jordan/FreePark_Navigator/db/init/01_extensions.sql) (PostGIS)
- [02_schema.sql](file:///home/jordan/FreePark_Navigator/db/init/02_schema.sql) (tables)

Tables :
- `parking_zones` : géométries (Point/LineString/Polygon) et métadonnées (layer, source, confiance, etc.)
- `parking_rules` : règles temporelles associées à une zone
- `data_sources` : suivi des sources de données (open data / OSM)

## OSRM (optionnel)

Le service OSRM est désactivé par défaut (profil Compose) et attend un dataset préprocessé dans le volume `/data` (fichier `map.osrm`). Par défaut, l’application utilise un OSRM public.

Activation :

```bash
docker compose --profile osrm up -d
```

Note : la préparation d’un graphe OSRM (extract/partition/customize) n’est pas automatisée dans ce dépôt à ce stade.

## Sécurité & conformité (cibles)

- Données cartographiques : OpenStreetMap (ODbL) + open data municipal selon licences.
- Pas de collecte de données personnelles prévue dans le produit cible (MVP).

## Contribution

Le projet est en phase MVP. Les contributions utiles en priorité :
- endpoints `parking/zones`, `parking/check`, `parking/tiles`
- import OSM (Allemagne) + ingestion open data ville pilote
- UI : search, layers, score de confiance, navigation
