# FreePark Navigator — Cahier des Charges Complet
### Application web de navigation intelligente vers les parkings gratuits
> **Version** 1.0 — MVP | **Date** Mars 2026 | **Statut** En cours de développement  
> **Licence données** OpenStreetMap (ODbL) + Open Data municipale  
> **Stack** React.js · FastAPI · PostgreSQL/PostGIS · MapLibre GL JS · Docker

---

## 0. État d’avancement (prototype actuel)

Le dépôt contient un prototype fonctionnel qui couvre le flux principal (destination → zones → décision → navigation) avec un focus exclusif sur l’Allemagne.

### Implémenté
- Carte centrée sur l’Allemagne au chargement, fond Vector (OpenFreeMap) ou Raster (OpenStreetMap)
- Géolocalisation temps réel : position utilisateur visible + bouton “recentrer” + cercle de précision
- Recherche destination (autocomplétion) filtrée Allemagne + marqueur destination + zoom auto (utilisateur + destination)
- Affichage des couches de stationnement L1 à L4 + filtres UI (toggles, score confiance, légende)
- Popups et panneau de détails + liste “Top 5” triée par distance
- Navigation : tracé + instructions turn-by-turn + recalcul simple
- Mode 2D/3D : extrusion des bâtiments (vector uniquement) selon l’exemple MapLibre

### Limites actuelles
- Données : couches encore majoritairement “seed” (démo) tant que l’ETL OSM/Open Data Allemagne n’est pas branché
- Performance : le frontend charge les zones en GeoJSON ; les tuiles MVT existent côté backend mais ne sont pas encore utilisées par défaut

## Table des matières

1. [Présentation Générale](#1-présentation-générale)
2. [Utilisateurs Cibles & Personas](#2-utilisateurs-cibles--personas)
3. [Taxonomie des Zones de Stationnement](#3-taxonomie-des-zones-de-stationnement)
4. [Fonctionnalités Détaillées](#4-fonctionnalités-détaillées)
5. [Architecture Technique](#5-architecture-technique)
6. [Modèle de Données PostGIS](#6-modèle-de-données-postgis)
7. [Cartographie des Tags OSM](#7-cartographie-des-tags-osm)
8. [Sources Open Data Municipale](#8-sources-open-data-municipale)
9. [Pipeline ETL Enrichi](#9-pipeline-etl-enrichi)
10. [Algorithme de Décision Légale](#10-algorithme-de-décision-légale)
11. [API Backend — Spécification Complète](#11-api-backend--spécification-complète)
12. [Visualisation Frontend — Couches MapLibre](#12-visualisation-frontend--couches-maplibre)
13. [Interface Utilisateur (UX/UI)](#13-interface-utilisateur-uxui)
14. [Sécurité & Conformité](#14-sécurité--conformité)
15. [Performance & Qualité](#15-performance--qualité)
16. [Tests & Validation](#16-tests--validation)
17. [Déploiement & Infrastructure](#17-déploiement--infrastructure)
18. [Planning & Jalons MVP](#18-planning--jalons-mvp)
19. [Risques & Mitigations](#19-risques--mitigations)
20. [Budget & Coûts](#20-budget--coûts)
21. [Évolutions Futures](#21-évolutions-futures)

---

## 1. Présentation Générale

### 1.1 Contexte & Problématique

Le stationnement en milieu urbain constitue un défi quotidien pour des millions de conducteurs. En Europe, un véhicule cherche en moyenne **8 à 12 minutes** une place de stationnement, générant stress, pollution et retards.

| Problème identifié | Impact pour l'usager |
|---|---|
| Absence de cartographie des zones gratuites | Perte de temps + surcoût |
| Manque de transparence sur la réglementation | Amendes et confusion |
| Outils existants (Google Maps, Waze) non dédiés | Expérience dégradée |
| Données de disponibilité non accessibles | Déplacements inutiles |

### 1.2 Vision & Objectif

**FreePark Navigator** est une application web open-source permettant à tout conducteur de :
- trouver instantanément **toutes les zones de stationnement gratuit** autour de sa destination (parkings officiels, voirie, zones résidentielles, règles municipales),
- obtenir une réponse en temps réel à la question **« Puis-je me garer ici maintenant ? »**,
- être guidé jusqu'à la place choisie,
- profiter d'une expérience cartographique 3D immersive.

> 🎯 **Objectif principal** : réduire à moins de 2 minutes le temps de décision « où garer ma voiture ? »  
> 🌍 **Données** : 100 % open-source (OpenStreetMap + Open Data municipale)  
> 💶 **Coût utilisateur** : gratuit, sans publicité, sans collecte de données personnelles

### 1.3 Périmètre MVP vs Phases Futures

| Fonctionnalité | MVP (Phase 1–5) | Phase 6+ |
|---|---|---|
| Carte interactive 2D / 3D | ✅ | — |
| Géolocalisation temps réel | ✅ | — |
| Recherche de destination | ✅ | — |
| Parkings officiels gratuits (L1) | ✅ | — |
| Street parking voirie (L2) + règles temporelles | ✅ | — |
| Zones résidentielles / Zone 30 (L3) | ✅ | — |
| Open Data municipale (L4) — ville pilote | ✅ | — |
| Navigation turn-by-turn (OSRM) | ✅ | — |
| Tuiles vectorielles MVT | ✅ | — |
| Moteur de décision légale + score de confiance | ✅ | — |
| Prédiction disponibilité (ML) | ❌ | ✅ |
| Crowdsourcing utilisateurs | ❌ | ✅ |
| Application mobile native | ❌ | ✅ |
| Intégration voitures connectées | ❌ | ✅ |

---

## 2. Utilisateurs Cibles & Personas

### 2.1 Profils utilisateurs

| Persona | Profil | Besoin principal |
|---|---|---|
| 🚗 Conducteur urbain | 25–55 ans, ville de taille moyenne | Éviter les frais, gagner du temps |
| 🎓 Étudiant | 18–25 ans, budget serré | Stationnement gratuit près du campus |
| 💼 Travailleur pendulaire | 30–50 ans, déplacement quotidien | Routine fiable et rapide chaque matin |
| 🚐 Livreur / Artisan | Tout âge, mobilité professionnelle | Stationnement immédiat sans surcoût |

### 2.2 Parcours utilisateur type

1. Ouverture de l'application depuis le navigateur mobile ou desktop.
2. Acceptation de la géolocalisation — la carte se centre sur la position actuelle.
3. Saisie de la destination dans la barre de recherche (autocomplétion Nominatim).
4. Affichage instantané de **toutes les zones gratuites** dans un rayon configurable, colorées par layer et niveau de confiance.
5. Consultation du popup d'une zone : type, règles horaires actives, durée max, score de confiance.
6. Sélection d'une zone et lancement de la navigation via OSRM.
7. Arrivée guidée — possibilité de signaler un problème (Phase 6).

---

## 3. Taxonomie des Zones de Stationnement

Le système couvre **5 layers** de données, classés par nature et source.

### Layer 1 — Parkings Officiels Gratuits 🟢

- **Géométrie** : polygone ou point (`amenity=parking`)
- **Condition** : `fee=no` ou `fee=none` ou absence de tag `fee`
- **Types** : surface, multi-storey, underground, rooftop, street_side
- **Fiabilité** : très haute — donnée explicite dans OSM

### Layer 2 — Stationnement sur Voirie (Street Parking) 🔵

- **Géométrie** : linestring sur `highway=residential/tertiary/secondary`
- **Tags OSM** : `parking:lane:right/left = parallel | diagonal | perpendicular`
- **Conditions** : `parking:lane:*:condition = free | disc | ticket | no_parking`
- **Fiabilité** : moyenne — couverture OSM partielle selon la ville

### Layer 3 — Zones 30 & Résidentielles 🟣

- **Géométrie** : polygone de zone (relation OSM ou way fermée)
- **Tags** : `zone:traffic=living_street | residential | zone30`
- **Règle** : stationnement souvent libre sauf signalisation contraire
- **Fiabilité** : variable — dépend de la couverture OSM de la ville

### Layer 4 — Règles Municipales (Open Data) 🟠

- **Géométrie** : polygone ou linestring fourni par la ville
- **Contenu** : zones payantes, horaires, durée max, zones bleues/disques
- **Formats** : GeoJSON, Shapefile, WFS, CSV + coordonnées
- **Fiabilité** : très haute pour les villes publiant leurs données

### Layer 5 — Zones Spéciales & Exceptions ⚫

- Zones de livraison (`no_parking` certains créneaux) — à exclure ou signaler
- Emplacements PMR, taxis, bus — à exclure
- Zones événementielles (stades, marchés) — données dynamiques (Phase 6)

---

## 4. Fonctionnalités Détaillées

### 4.1 Carte Interactive (2D / 3D)

| Attribut | Détail |
|---|---|
| Technologie | MapLibre GL JS (open-source, WebGL) |
| Modes d'affichage | 2D standard + 3D avec extrusion des bâtiments |
| Interactions | Zoom, pan, rotation, inclinaison (pitch) |
| Tuiles | OpenFreeMap ou Protomaps (auto-hébergées) |
| Performance cible | Chargement < 2 s · FPS fluide ≥ 30 |

**Critères d'acceptation :**
- La carte s'affiche en moins de 2 secondes sur une connexion 4G standard.
- Le passage 2D ↔ 3D est instantané (< 300 ms).
- Les bâtiments sont extrudés en 3D avec des hauteurs cohérentes depuis OSM (`building:levels`).

### 4.2 Géolocalisation en Temps Réel

- Utilisation de l'API Geolocation du navigateur (W3C standard).
- Suivi de position live avec mise à jour toutes les 5 secondes.
- Bouton « Me recentrer » pour revenir sur la position courante.
- Gestion gracieuse des refus de permission : message explicatif + saisie manuelle.

### 4.3 Recherche de Destination

| Attribut | Détail |
|---|---|
| API de géocodage | Nominatim (OpenStreetMap) — gratuit, open-source |
| Autocomplétion | Suggestions dynamiques dès 3 caractères saisis |
| Résultat | Marqueur destination + recentrage carte + déclenchement recherche parkings |
| Fallback | Saisie manuelle des coordonnées GPS si Nominatim indisponible |

### 4.4 Affichage Multi-Layers des Zones Gratuites

- Couches L1–L4 affichées simultanément avec couleurs distinctes par layer.
- Slider de filtre sur le score de confiance minimum (défaut : 50).
- Toggle indépendant pour chaque layer (L1 / L2 / L3 / L4).
- Popup au clic : type, règles actives, maxstay, score de confiance, source.
- Clustering automatique au-delà de 50 marqueurs visibles (L1 uniquement).

### 4.5 Vérification Légale en Temps Réel

- Bouton « Puis-je me garer ici ? » utilisant la position GPS courante.
- Appel à `/api/v1/parking/check?lat=...&lon=...&datetime=now`.
- Réponse immédiate : ✅ Gratuit / ⚠️ Gratuit hors horaires (libre à 19h00) / 🚫 Interdit.
- Affichage de la prochaine fenêtre de gratuité si zone payante actuellement.

### 4.6 Suggestion & Tri des Parkings

| Paramètre | Valeur |
|---|---|
| Rayon de recherche (défaut) | 500 m autour de la destination |
| Rayon configurable | 300 m – 1 500 m (slider UX) |
| Critère de tri primaire | Distance à pied (Haversine) |
| Résultats affichés | Top 5 dans panneau latéral + numérotation carte |
| Recalcul | Automatique si la destination change |

### 4.7 Navigation Turn-by-Turn

- Calcul d'itinéraire via OSRM (Open Source Routing Machine) auto-hébergé.
- Tracé sur la carte avec couleur distincte (bleu).
- Panneau d'instructions étape par étape (texte + distance).
- Recalcul automatique en cas de déviation (tolérance : 50 m).
- Mode voiture (défaut). Vélo/piéton en Phase 6.

### 4.8 Mode 3D & Immersion

- Toggle bouton « 3D » dans l'interface principale.
- Pitch automatique à 45° en mode navigation, 0° en mode exploration.
- Extrusion des bâtiments basée sur `building:levels` OSM.
- Ambient occlusion et ombres dynamiques (MapLibre GL JS v3+).

---

## 5. Architecture Technique

### 5.1 Vue d'Ensemble

```
┌─────────────────────────────────────────────────────────────┐
│                      NAVIGATEUR                              │
│  React.js + MapLibre GL JS  (SPA)                            │
│  Geolocation API  |  Search UI  |  Navigation UI             │
│  Layer Controls   |  Confidence Filter  |  Check Button      │
└──────────────────────────┬──────────────────────────────────┘
                           │ HTTP/REST (JSON + MVT)
┌──────────────────────────▼──────────────────────────────────┐
│                 BACKEND  FastAPI (Python)                     │
│  /parking/zones  |  /parking/check  |  /parking/street       │
│  /search         |  /route          |  /parking/tiles/{z}/{x}/{y}.mvt │
└──────────┬────────────────────────────────┬─────────────────┘
           │ SQL / PostGIS                  │ HTTP
┌──────────▼─────────────┐    ┌────────────▼────────────────┐
│  PostgreSQL + PostGIS   │    │  Services externes           │
│  parking_zones          │    │  Nominatim  (géocodage)      │
│  parking_rules          │    │  OSRM       (routing)        │
│  data_sources           │    │  Geofabrik  (OSM PBF)        │
└─────────────────────────┘    │  Portails open data villes   │
                               └─────────────────────────────┘
```

### 5.2 Frontend — Modules React

| Composant | Responsabilité |
|---|---|
| `MapComponent` | Rendu MapLibre, couches L1–L5, navigation 3D |
| `SearchBar` | Saisie, autocomplétion Nominatim, dispatch destination |
| `ParkingLayerManager` | Affichage L1–L5, clustering, popup détail |
| `ConfidenceFilter` | Slider 0–100, toggle layers indépendants |
| `CheckWidget` | Bouton « Puis-je me garer ? » → /parking/check |
| `NavigationPanel` | Calcul route OSRM, instructions étape par étape |
| `SidePanel` | Liste top 5 parkings, tri, sélection |
| `LegendWidget` | Légende dynamique layers + heure + prochain changement |

### 5.3 Backend — Modules FastAPI

| Module | Responsabilité |
|---|---|
| `routers/search.py` | Proxy géocodage Nominatim + cache 60 s |
| `routers/parking.py` | Requêtes PostGIS multi-layers, filtrage, tri |
| `routers/check.py` | Moteur de décision légale temps réel |
| `routers/route.py` | Proxy OSRM, simplification polyline |
| `routers/tiles.py` | Génération tuiles MVT via ST_AsMVT |
| `services/geo.py` | Calculs Haversine, conversions coordonnées |
| `services/rules.py` | Évaluation parking_rules selon datetime |
| `etl/osm_importer.py` | Pipeline extraction + transformation OSM |
| `etl/municipal_importer.py` | Ingestion GeoJSON/WFS/Shapefile municipal |
| `middleware/` | CORS, rate limiting, logging anonymisé |

---

## 6. Modèle de Données PostGIS

### 6.1 Table principale : `parking_zones`

```sql
CREATE TABLE parking_zones (
    id              SERIAL PRIMARY KEY,
    osm_id          BIGINT,                        -- NULL si source municipale
    source          VARCHAR(20) NOT NULL,          -- 'osm' | 'municipal' | 'computed'
    layer           SMALLINT NOT NULL,             -- 1..5 (taxonomie §3)
    geom            GEOMETRY NOT NULL,             -- Point, LineString OU Polygon
    geom_type       VARCHAR(20),                   -- 'point' | 'line' | 'polygon'
    parking_type    VARCHAR(30),                   -- 'official' | 'lane' | 'residential' | 'zone30'
    side            VARCHAR(10),                   -- 'right' | 'left' | 'both' | NULL
    fee             BOOLEAN DEFAULT FALSE,
    access          VARCHAR(20) DEFAULT 'yes',
    capacity        INT,
    maxstay_min     INT,                           -- Durée max en minutes, NULL = illimitée
    is_residents    BOOLEAN DEFAULT FALSE,
    is_disabled     BOOLEAN DEFAULT FALSE,
    confidence      SMALLINT DEFAULT 80,           -- Score 0-100 (fiabilité légale)
    city            VARCHAR(100),
    country         VARCHAR(2) DEFAULT 'DE',
    updated_at      TIMESTAMP DEFAULT NOW()
);

-- Index obligatoires
CREATE INDEX idx_pz_geom    ON parking_zones USING GIST(geom);
CREATE INDEX idx_pz_layer   ON parking_zones(layer);
CREATE INDEX idx_pz_fee     ON parking_zones(fee);
CREATE INDEX idx_pz_city    ON parking_zones(city);
CREATE INDEX idx_pz_source  ON parking_zones(source);
```

### 6.2 Table des règles temporelles : `parking_rules`

```sql
CREATE TABLE parking_rules (
    id              SERIAL PRIMARY KEY,
    zone_id         INT REFERENCES parking_zones(id) ON DELETE CASCADE,
    day_of_week     VARCHAR(20),    -- 'Mo-Fr' | 'Sa' | 'Su' | 'PH' (jours fériés)
    time_from       TIME,           -- 09:00
    time_to         TIME,           -- 19:00
    rule_type       VARCHAR(20),    -- 'paid' | 'disc' | 'no_parking' | 'residents_only'
    fee_per_hour    DECIMAL(5,2),   -- NULL si gratuit
    maxstay_min     INT,            -- Durée max pendant cette plage
    notes           TEXT            -- ex: 'Zone bleue — disque obligatoire'
);

-- Interprétation : en DEHORS des plages définies → stationnement libre
CREATE INDEX idx_pr_zone ON parking_rules(zone_id);
```

### 6.3 Table des sources : `data_sources`

```sql
CREATE TABLE data_sources (
    id          SERIAL PRIMARY KEY,
    city        VARCHAR(100) NOT NULL,
    country     VARCHAR(2) DEFAULT 'DE',
    name        VARCHAR(200),
    url         TEXT,
    format      VARCHAR(20),     -- 'geojson' | 'shp' | 'wfs' | 'csv'
    layer       SMALLINT,        -- Layer correspondant
    last_fetch  TIMESTAMP,
    status      VARCHAR(20) DEFAULT 'active'  -- 'active' | 'stale' | 'error'
);
```

---

## 7. Cartographie des Tags OSM

### 7.1 Parkings Officiels — `amenity=parking`

| Tag OSM | Valeurs pertinentes | Interprétation |
|---|---|---|
| `amenity` | `parking` | Parking officiel — inclure si fee=no |
| `fee` | `no` / `none` / (absent) | Gratuit — inclure. `yes` → exclure |
| `parking` | `surface` / `multi-storey` / `underground` / `street_side` | Type de parking |
| `access` | `yes` / `permissive` / `public` | Accès autorisé |
| `capacity` | nombre entier | Nombre de places |
| `opening_hours` | ex: `Mo-Fr 08:00-20:00` | Horaires d'accès |
| `maxstay` | ex: `2h` / `1 day` | Durée max |
| `supervised` | `yes` / `no` | Parking surveillé |
| `lit` | `yes` / `no` | Éclairé la nuit |

### 7.2 Stationnement sur Voirie — `parking:lane`

| Tag OSM | Valeurs | Signification |
|---|---|---|
| `parking:lane:right` | `parallel` / `diagonal` / `perpendicular` / `no_parking` | Type côté droit |
| `parking:lane:left` | idem | Type côté gauche |
| `parking:lane:both` | idem | Les deux côtés |
| `parking:lane:right:condition` | `free` / `ticket` / `disc` / `residents` / `no_parking` | Condition tarifaire |
| `parking:lane:left:condition` | idem | |
| `parking:lane:right:fee` | `yes` / `no` | Alternatif à `:condition` |
| `parking:lane:right:maxstay` | ex: `1h30` / `2h` | Durée max |
| `parking:lane:right:time_interval` | ex: `Mo-Fr 09:00-19:00` | Plage horaire de la restriction |
| `parking:lane:right:residents` | `permit:zone_name` | Réservé riverains |

> **Règle d'or** : si `parking:lane:*:condition = free` → stationnement gratuit sans restriction.  
> Si valeur `disc` ou `ticket` + `time_interval` défini → gratuit **en dehors** des heures indiquées.  
> Si `residents` → exclure (Phase 6 : authentification riverains).

### 7.3 Zones de Circulation & Résidentielles

| Tag OSM | Valeurs | Interprétation parking |
|---|---|---|
| `highway` | `living_street` | Zone de rencontre — libre sauf panneau |
| `highway` | `residential` | Rue résidentielle — vérifier `parking:lane` |
| `zone:traffic` | `living_street` / `residential` / `zone30` | Zone réglementée |
| `zone:maxspeed` | `30` / `20` | Zone 30/20 — généralement libre |
| `traffic_calming` | `zone30` / `zone20` | Zone libre probable |
| `maxspeed` | `30` / `20` / `walk` | Proxy pour type de zone |

### 7.4 Tags d'Exclusion Absolue

| Tag OSM | Valeur | Action |
|---|---|---|
| `amenity` | `loading_zone` | ❌ Exclure — zone de livraison |
| `amenity` | `taxi` | ❌ Exclure — emplacement taxi |
| `access` | `private` / `no` / `permit` | ❌ Exclure |
| `parking:lane:*` | `no_parking` / `no_stopping` | ❌ Exclure ce côté |
| `restriction` | `no_parking` | ❌ Exclure la relation |
| `disabled` | `yes` / `designated` | ⚠️ Signaler — PMR uniquement |
| `fee` | `yes` / `interval` / `per_hour` | ❌ Exclure — payant |

---

## 8. Sources Open Data Municipale

### 8.1 Portails par Pays

| Pays / Ville | Portail | Données disponibles |
|---|---|---|
| France (national) | data.gouv.fr | Zones bleues, stationnement payant, horodateurs |
| Paris | opendata.paris.fr | Stationnement payant, secteurs, tarifs/horaires |
| Lyon | data.grandlyon.com | Voirie, règles par secteur |
| Allemagne (national) | govdata.de | Verkehrszeichen, Parkverbote |
| Berlin | daten.berlin.de | Parkraumbewirtschaftung |
| Munich | opendata.muenchen.de | Parkzonen, Bewohnerparkgebiete |
| Europe (général) | data.europa.eu | NeTEx, DATEX II |

### 8.2 Formats & Outils d'Ingestion

| Format | Usage | Outil |
|---|---|---|
| GeoJSON | Le plus courant — zones polygonales | `geopandas.read_file()` |
| Shapefile (.shp) | Export SIG classique | `geopandas.read_file()` + fiona |
| WFS (OGC) | Service web temps réel | `owslib.wfs` |
| CSV + colonnes géo | Tabulaire avec lat/lon | `pandas` + `geopandas.points_from_xy()` |
| REST JSON | Portails modernes | `requests` + pagination |

> **Stratégie** :  
> 1. Vérifier si la ville pilote publie ses données parking.  
> 2. Si oui : ingérer via adaptateur ETL dédié.  
> 3. Si non : fallback OSM seul + mention dans l'UI (fiabilité réduite).  
> 4. Cache données municipales TTL 24h.

---

## 9. Pipeline ETL Enrichi

### 9.1 Flux Global

```
┌──────────────────────────────────────────────────────────────────┐
│  SOURCES                                                          │
│  OSM PBF (Geofabrik)          Open Data Municipale (GeoJSON/WFS) │
└──────────┬────────────────────────────────┬──────────────────────┘
           │                                │
┌──────────▼────────────────────────────────▼──────────────────────┐
│  EXTRACTION                                                        │
│  pyrosm + osmium-tool              requests / owslib               │
│  → parking nodes/ways              → polygones réglementaires      │
└───────────────────────────────────┬──────────────────────────────┘
                                    │
┌───────────────────────────────────▼──────────────────────────────┐
│  NORMALISATION  (geopandas + shapely)                             │
│  → Projection EPSG:4326   → ST_IsValid   → Mapping champs         │
└───────────────────────────────────┬──────────────────────────────┘
                                    │
┌───────────────────────────────────▼──────────────────────────────┐
│  ENRICHISSEMENT                                                    │
│  → Calcul layer (L1..L5)     → Score confidence                   │
│  → Extraction règles          → Génération parking_rules          │
│  → Détection conflits inter-sources                               │
└───────────────────────────────────┬──────────────────────────────┘
                                    │
┌───────────────────────────────────▼──────────────────────────────┐
│  FUSION & DÉDUPLICATION  (PostGIS ST_DWithin + priorité)          │
│  Municipal > OSM explicite > OSM implicite > Inférence            │
└───────────────────────────────────┬──────────────────────────────┘
                                    │
┌───────────────────────────────────▼──────────────────────────────┐
│  CHARGEMENT  (SQLAlchemy bulk insert — 5 000 lignes/batch)        │
│  → parking_zones   → parking_rules   → VACUUM ANALYZE            │
└──────────────────────────────────────────────────────────────────┘
```

### 9.2 Détail des Étapes

| Étape | Outil | Détail |
|---|---|---|
| Extraction OSM | pyrosm + osmium-tool | Filtrer `amenity=parking` + `highway=*` + `zone:traffic=*` |
| Extraction municipale | requests + geopandas | Téléchargement GeoJSON/Shapefile + reprojection 4326 |
| Parsing tags OSM | pandas + regex | Parser `parking:lane:*:condition`, `time_interval` |
| Normalisation | shapely + geopandas | ST_MakeValid, simplification > 10m (Douglas-Peucker) |
| Calcul du layer | fonction Python | Mapper type OSM/municipal → L1..L5 |
| Score de confiance | règles métier Python | Matrice §10.1 |
| Génération `parking_rules` | parser `time_interval` | `Mo-Fr 09:00-19:00` → 1 ligne `parking_rules` |
| Fusion inter-sources | PostGIS `ST_DWithin(5m)` | Si doublon : priorité municipal > OSM |
| Chargement | SQLAlchemy + psycopg2 | Bulk insert, upsert sur `osm_id` |

### 9.3 Fréquence de Mise à Jour

| Zone | Fréquence |
|---|---|
| MVP (ville pilote) | Import initial + mise à jour mensuelle manuelle |
| Phase 6 (national) | Pipeline Airflow — diff hebdomadaire OSM |
| Open Data municipale | Cache TTL 24h, rechargement via cron quotidien |

---

## 10. Algorithme de Décision Légale

### 10.1 Score de Confiance (0–100)

| Situation | Score | Signification |
|---|---|---|
| Données municipales confirmées | 90–100 | Source officielle vérifiée |
| OSM complet (fee + access + horaires) | 75–89 | Tags riches et cohérents |
| OSM partiel (fee=no sans horaires) | 55–74 | Probable gratuit |
| Inférence par type de zone (zone30…) | 35–54 | Déduction — pas de tag explicite |
| Aucune donnée — zone blanche | 0–34 | Incertitude forte — signaler |

### 10.2 Matrice de Décision par Layer

| Situation | Layer | Décision | Confiance |
|---|---|---|---|
| `amenity=parking` + `fee=no` | L1 | ✅ GRATUIT | 85 |
| `parking:lane:right:condition=free` | L2 | ✅ GRATUIT | 80 |
| `condition=ticket` + hors horaires | L2 | ✅ GRATUIT (hors plage) | 70 |
| `zone:traffic=living_street` + aucun `no_parking` | L3 | ⚠️ PROBABLE GRATUIT | 55 |
| Données municipales `zone=free` | L4 | ✅ GRATUIT (officiel) | 95 |
| Données municipales `zone=paid` + hors horaires | L4 | ✅ GRATUIT (hors plage) | 90 |
| Rue résidentielle sans tag parking | L2/L3 | ❓ INCONNU | 30 |
| `parking:lane:*=no_parking` | L2 | 🚫 INTERDIT | — |
| `access=private` ou `residents` | L1/L2 | 🚫 INTERDIT | — |

### 10.3 Moteur de Règles — Pseudo-code

```python
def is_free_parking(zone, datetime) -> dict:
    """
    Retourne { allowed: bool, confidence: int, reason: str,
               free_from: time | None, maxstay_min: int | None }
    """
    # 1. Exclusions absolues
    if zone.access in ['private', 'no'] or zone.is_disabled:
        return {"allowed": False, "reason": "Accès non public"}
    if zone.fee and not has_time_rules(zone):
        return {"allowed": False, "reason": "Parking payant"}

    # 2. Chercher les règles temporelles actives
    active_rules = db.query(ParkingRule).filter(
        ParkingRule.zone_id == zone.id,
        matches_day(ParkingRule.day_of_week, datetime.weekday()),
        ParkingRule.time_from <= datetime.time() <= ParkingRule.time_to
    ).all()

    # 3. Si une règle est active
    if active_rules:
        rule = active_rules[0]
        if rule.rule_type == 'paid':
            next_free = compute_next_free_slot(zone, datetime)
            return {"allowed": False, "reason": f"Zone payante {rule.time_from}-{rule.time_to}",
                    "free_from": next_free}
        if rule.rule_type == 'no_parking':
            return {"allowed": False, "reason": "Stationnement interdit actuellement"}
        if rule.rule_type == 'disc':
            return {"allowed": True, "reason": "Zone disque — disque obligatoire",
                    "maxstay_min": rule.maxstay_min, "confidence": zone.confidence}

    # 4. Aucune règle active = libre
    return {
        "allowed": True,
        "confidence": zone.confidence,
        "maxstay_min": zone.maxstay_min,
        "reason": "Aucune restriction active"
    }
```

---

## 11. API Backend — Spécification Complète

### 11.1 Conventions Générales

- **Format** : JSON (`Content-Type: application/json`)
- **Versioning** : préfixe `/api/v1/` sur toutes les routes
- **Codes HTTP** : 200 OK · 400 Bad Request · 422 Unprocessable · 429 Too Many Requests · 503 Unavailable
- **Rate limiting** : 100 req/min par IP
- **Authentification MVP** : aucune (accès public)

### 11.2 Endpoints

---

#### `GET /api/v1/search`

Géocode une adresse via Nominatim.

```
GET /api/v1/search?query=Berlin&limit=5
```

**Réponse :**
```json
[
  {
    "place_id": 123,
    "display_name": "Berlin, Deutschland",
    "lat": 52.52,
    "lon": 13.40
  }
]
```

---

#### `GET /api/v1/parking/zones`

Retourne toutes les zones de stationnement gratuit dans un rayon, tous layers confondus.

```
GET /api/v1/parking/zones?lat=52.52&lon=13.40&radius=500&layers=1,2,3,4&min_confidence=50
```

**Paramètres :**

| Paramètre | Type | Défaut | Description |
|---|---|---|---|
| `lat`, `lon` | float | requis | Coordonnées du centre de recherche |
| `radius` | int | 500 | Rayon en mètres (max 2000) |
| `layers` | string | `1,2,3,4` | Layers à inclure |
| `min_confidence` | int | 50 | Score de confiance minimum |

**Réponse :**
```json
{
  "count": 18,
  "results": [
    {
      "id": 42,
      "layer": 2,
      "parking_type": "lane",
      "side": "right",
      "fee": false,
      "confidence": 78,
      "maxstay_min": null,
      "distance_m": 85,
      "geom_type": "line",
      "rules": [
        { "day_of_week": "Mo-Fr", "time_from": "09:00", "time_to": "19:00", "rule_type": "paid" }
      ]
    }
  ]
}
```

---

#### `GET /api/v1/parking/check`

Répond à : « Puis-je me garer ici en ce moment ? »

```
GET /api/v1/parking/check?lat=52.52&lon=13.40&datetime=2026-03-15T10:30:00
```

**Réponse :**
```json
{
  "coordinates": { "lat": 52.52, "lon": 13.40 },
  "datetime_checked": "2026-03-15T10:30:00",
  "nearest_zone": {
    "id": 42,
    "layer": 2,
    "parking_type": "lane",
    "distance_m": 18
  },
  "decision": {
    "allowed": false,
    "reason": "Zone payante Mo-Fr 09:00-19:00",
    "free_from": "19:00",
    "confidence": 88
  }
}
```

---

#### `GET /api/v1/parking/street`

Segments de voirie avec stationnement gratuit.

```
GET /api/v1/parking/street?lat=52.52&lon=13.40&radius=300&condition=free
```

---

#### `GET /api/v1/parking/tiles/{z}/{x}/{y}.mvt`

Tuiles vectorielles MVT pour MapLibre (performances à grande échelle).

```sql
SELECT ST_AsMVT(q, 'parking', 4096, 'geom') FROM (
  SELECT id, layer, parking_type, fee, confidence,
         ST_AsMVTGeom(geom, ST_TileEnvelope(z, x, y)) AS geom
  FROM parking_zones
  WHERE ST_Intersects(geom, ST_TileEnvelope(z, x, y))
    AND fee = FALSE
) AS q
```

> Cache Nginx TTL 300s sur les tuiles.

---

#### `GET /api/v1/parking/status`

Fraîcheur des données par ville.

```
GET /api/v1/parking/status?city=Berlin
```

**Réponse :**
```json
{
  "city": "Berlin",
  "sources": [
    { "name": "OSM PBF", "last_fetch": "2026-03-10T02:00:00", "status": "active", "count": 12450 },
    { "name": "daten.berlin.de", "last_fetch": "2026-03-14T08:00:00", "status": "active", "count": 3200 }
  ]
}
```

---

#### `GET /api/v1/route`

Calcule l'itinéraire voiture via OSRM.

```
GET /api/v1/route?from_lat=52.52&from_lon=13.40&to_lat=52.53&to_lon=13.42
```

**Réponse :**
```json
{
  "distance_m": 1240,
  "duration_s": 180,
  "steps": [...],
  "geometry": "encodedPolyline"
}
```

---

#### `GET /api/v1/health`

État des composants.

```json
{
  "status": "ok",
  "db": "ok",
  "osrm": "ok",
  "nominatim": "ok"
}
```

---

### 11.3 Codes d'Erreur

| Code HTTP | Cas | Message |
|---|---|---|
| 400 | Paramètre manquant | `{ "detail": "lat/lon requis" }` |
| 422 | Type incorrect | `{ "detail": "radius doit être un entier" }` |
| 429 | Trop de requêtes | `{ "detail": "Rate limit exceeded" }` |
| 503 | Service externe indisponible | `{ "detail": "OSRM unavailable" }` |

---

## 12. Visualisation Frontend — Couches MapLibre

### 12.1 Architecture des Couches (ordre de rendu)

```javascript
// Bas → Haut
'parking-zones-fill'      // Polygones L3/L4 — zones colorées semi-transparentes
'parking-lanes-line'      // LineStrings L2 — segments de voirie colorés
'parking-official-fill'   // Polygones L1 — parkings officiels
'parking-confidence'      // Opacité proportionnelle au score de confiance
'parking-markers'         // Points — icônes par type de parking
'parking-labels'          // Textes — distance, maxstay
'parking-selected'        // Surbrillance zone sélectionnée
```

### 12.2 Palette de Couleurs par Layer

| Layer | Couleur (jour) | Signification |
|---|---|---|
| L1 — Parking officiel | `#27AE60` (vert) | Certifié gratuit |
| L2 — Voirie libre | `#2E8FD5` (bleu) | Street parking free |
| L2 — Voirie hors plage | `#7BC3F0` (bleu clair) | Gratuit hors horaires |
| L3 — Zone résidentielle | `#8E44AD` (violet) | Zone 30 / résidentielle |
| L4 — Municipal gratuit | `#F39C12` (orange) | Officiel municipal |
| L5 — Incertain | `#95A5A6` (gris) | Données insuffisantes |
| Interdit / Payant | `#E74C3C` (rouge) | Ne pas stationner |

### 12.3 Interactions & Popups

| Action utilisateur | Comportement |
|---|---|
| Clic sur une zone | Popup : type, layer, confiance, horaires, règles actives |
| Clic sur segment de voirie | Popup côté droit/gauche avec règles temporelles |
| Bouton filtre layers | Toggle L1..L5 + slider confiance minimale |
| Bouton « Vérifier maintenant » | → `/parking/check` → résultat immédiat |
| Légende dynamique | Layers visibles + heure + prochain changement de règle |

---

## 13. Interface Utilisateur (UX/UI)

### 13.1 Principes de Design

- Carte plein écran comme élément central — interface minimale et non intrusive.
- **Mobile-first** : conçu pour une utilisation à une main sur smartphone.
- Palette sobre : fond sombre (nuit) et fond clair (jour) — bascule automatique.
- Accessibilité : contraste WCAG AA, taille de texte ≥ 14 px, zones tactiles ≥ 44 px.

### 13.2 Composants UI

| Composant | Description |
|---|---|
| Barre de recherche | En haut, fond blanc, icône loupe, suggestions déroulantes |
| Bouton « Me localiser » | Icône GPS, coin bas-droit, rond |
| Toggle « 2D / 3D » | Bouton bascule, coin haut-droit de la carte |
| Filtre layers | Panneau latéral — toggle L1..L5 + slider confiance |
| Bouton « Ici maintenant ? » | Flottant, appel `/parking/check` sur position GPS |
| Panneau résultats | Glissant depuis le bas (mobile) / latéral (desktop) |
| Carte parking (popup) | Nom, type, distance, règles actives, bouton « Naviguer » |
| Barre navigation | Instructions étape + distance + ETA en bandeau bas |
| Légende | Couleurs layers + score confiance + heure actuelle |

### 13.3 Responsive & Compatibilité

- **Desktop** : panneau latéral gauche 360 px + carte pleine largeur restante.
- **Mobile (< 768 px)** : panneau en bottom sheet glissant.
- **Navigateurs cibles** : Chrome 110+, Firefox 110+, Safari 16+, Edge 110+.
- **WebGL requis** (MapLibre GL JS) — dégradation gracieuse en 2D raster si non disponible.

---

## 14. Sécurité & Conformité

| Exigence | Implémentation |
|---|---|
| HTTPS obligatoire | Certificat Let's Encrypt, HSTS activé |
| Rate limiting | 100 req/min/IP via nginx ou `slowapi` (FastAPI) |
| CORS strict | Origines autorisées explicitement (no wildcard en prod) |
| Pas de données personnelles | Aucun cookie de suivi, aucun compte utilisateur en MVP |
| Validation des entrées | Pydantic v2 sur tous les query params (type, range, longueur) |
| Injection SQL | ORM SQLAlchemy + requêtes paramétrées uniquement |
| RGPD | Aucune donnée personnelle stockée — conformité by-design |
| Logs | Logs applicatifs sans IP complète (anonymisation derniers octets) |

---

## 15. Performance & Qualité

### 15.1 Objectifs de Performance

| Métrique | Cible MVP | Outil de mesure |
|---|---|---|
| Temps réponse `/parking/zones` | < 300 ms (p95) | k6 / Locust |
| Temps chargement page (LCP) | < 2 s (4G) | Lighthouse |
| FPS carte 3D | ≥ 30 fps | Chrome DevTools |
| Débit concurrentiel | ≥ 100 utilisateurs simultanés | k6 load test |
| Disponibilité (SLA MVP) | ≥ 99 % / mois | UptimeRobot |

### 15.2 Optimisations Techniques

- **Index GIST PostGIS** sur `geometry` pour les requêtes `ST_DWithin`.
- **Cache applicatif** TTL 60 s sur les résultats `/parking/zones` pour requêtes identiques.
- **Tuiles MVT** PostGIS + cache Nginx TTL 300 s (évite les gros transferts JSON).
- Compression **Brotli** sur les assets statiques frontend.
- **Clustering côté client** pour les grandes densités (supercluster).
- `VACUUM ANALYZE` après chaque import ETL.

---

## 16. Tests & Validation

### 16.1 Pyramide de Tests

| Niveau | Outils | Couverture cible |
|---|---|---|
| Tests unitaires backend | pytest + pytest-cov | ≥ 80 % lignes |
| Tests moteur de règles | pytest + fixtures datetime | Tous les cas §10.2 |
| Tests d'intégration API | httpx + TestClient FastAPI | Tous les endpoints |
| Tests géospatiaux | pytest-postgresql + PostGIS | ST_DWithin, ST_AsMVT |
| Tests UI (frontend) | Playwright ou Cypress | Parcours utilisateur principal |
| Tests de charge | k6 ou Locust | 100 VU · 5 min |
| Tests ETL | pytest + données OSM sample | Import L1..L4 + déduplication |

### 16.2 Critères d'Acceptation Fonctionnels

- La recherche d'une adresse retourne un résultat en moins de 1 seconde.
- Les zones gratuites s'affichent dans le rayon correct avec ±5 % de tolérance.
- Le moteur `/parking/check` retourne la bonne décision pour tous les cas du tableau §10.2.
- La navigation recalcule l'itinéraire en cas de déviation > 50 m.
- Le passage 2D ↔ 3D ne provoque aucune perte d'état (position, résultats, filtres).
- L'application reste fonctionnelle si Nominatim est indisponible (fallback GPS direct).
- Une zone n'est jamais affichée « gratuite » sans afficher les restrictions horaires associées.

---

## 17. Déploiement & Infrastructure

### 17.1 Architecture Docker

```yaml
# docker-compose.yml
services:
  frontend:   # nginx + build React (statique)
  backend:    # uvicorn + FastAPI (Python 3.11)
  db:         # PostgreSQL 15 + PostGIS 3.3
  osrm:       # OSRM backend HTTP (routing)

volumes:
  db_data:    # Données PostgreSQL persistantes
  osrm_data:  # Graphe routier OSRM

networks:
  freepark_net: # Bridge interne
```

### 17.2 CI/CD

- **GitHub Actions** : lint → test → build → push image Docker Hub.
- Déploiement automatique sur push `main` → VPS (SSH + `docker compose pull`).
- Health-check post-déploiement sur `/api/v1/health` avec rollback automatique si échec.

### 17.3 Environnements

| Environnement | Description |
|---|---|
| `dev` | Docker Compose local, données OSM d'une seule ville |
| `staging` | VPS 2 vCPU / 4 Go RAM — données régionales |
| `production` | VPS 4 vCPU / 8 Go RAM + CDN pour assets statiques |

---

## 18. Planning & Jalons MVP

| Sprint | Contenu | Durée | Livrable |
|---|---|---|---|
| Sprint 0 — Setup | Infra Docker, BDD PostGIS, CI/CD, import OSM L1 initial | 1 sem. | Environnement opérationnel |
| Sprint 1 — Backend L1+L2 | API `/zones`, `/check`, parsing `parking:lane`, `parking_rules` | 2 sem. | Moteur de règles fonctionnel |
| Sprint 2 — Frontend carte | MapLibre, géolocalisation, search bar, layers L1+L2 colorés | 1,5 sem. | Carte multi-layers interactive |
| Sprint 3 — L3+L4 | Zones résidentielles, ingestion Open Data ville pilote, fusion | 2 sem. | Couverture complète ville pilote |
| Sprint 4 — Navigation + MVT | OSRM, panneau instructions, mode 3D, tuiles MVT + cache | 1 sem. | Navigation + perf production |
| Sprint 5 — Qualité | Tests charge, UX mobile, a11y, documentation, monitoring | 1 sem. | MVP prêt à déployer |

> 📅 **Durée totale estimée** : 8,5 semaines (équipe 1–2 développeurs)  
> 🎯 **Jalon intermédiaire** (fin Sprint 2) : démo interne — carte fonctionnelle avec vrais parkings + street parking  
> 🚀 **Livraison MVP** (fin Sprint 5) : déploiement public bêta

---

## 19. Risques & Mitigations

| Risque | Probabilité / Impact | Mitigation |
|---|---|---|
| Couverture OSM `parking:lane` insuffisante | Fort / Fort | Score confiance + signalement UI + invitation à contribuer OSM |
| Open Data municipale absente pour la ville pilote | Moyen / Moyen | Choisir Berlin ou Karlsruhe (très bien couverts) |
| Nominatim hors service | Faible / Moyen | Fallback vers géolocalisation GPS directe |
| OSRM indisponible | Faible / Fort | Lien de secours vers OpenRouteService |
| WebGL non supporté (vieux navigateurs) | Moyen / Moyen | Dégradation gracieuse → carte 2D raster (Leaflet) |
| Montée en charge imprévue | Faible / Fort | Rate limiting + auto-scaling VPS (Phase 6) |
| Règles temporelles erronées dans OSM | Moyen / Fort | Score confiance réduit + signalement utilisateur |

---

## 20. Budget & Coûts

| Poste | Coût estimé |
|---|---|
| Hébergement VPS (4 vCPU / 8 Go — Hetzner CX32) | ~14 € / mois |
| Nom de domaine | ~10 € / an |
| Certificat SSL | 0 € (Let's Encrypt) |
| Données OSM (Geofabrik) | 0 € (open data) |
| Nominatim (auto-hébergé) | 0 € |
| OSRM (auto-hébergé) | 0 € |
| MapLibre GL JS | 0 € (open-source) |
| CI/CD GitHub Actions (plan gratuit) | 0 € (< 2 000 min/mois) |
| **TOTAL MVP** | **~15 € / mois** |

> 💡 L'intégralité de la stack est open-source. Aucune dépendance API payante, aucun vendor lock-in.

---

## 21. Évolutions Futures

### Phase 6 — Intelligence & Communauté
- Crowdsourcing : signalement de places occupées/libres par les utilisateurs.
- Notation des parkings (qualité, éclairage, sécurité).
- Pipeline Airflow pour mises à jour OSM hebdomadaires automatisées.
- Authentification riverains pour les zones `residents`.

### Phase 7 — IA & Prédiction
- Modèle ML (LSTM ou XGBoost) de prédiction de disponibilité par créneau horaire.
- Intégration données de mobilité urbaine (open data villes).
- Recommandation personnalisée basée sur l'historique (opt-in).

### Phase 8 — Écosystème
- Application mobile native (React Native ou Flutter).
- API publique pour intégration tierce (mobilités douces, covoiturage).
- Intégration voitures connectées (CarPlay, Android Auto).
- Modèle freemium : fonctionnalités premium sans publicité.

---

## Conclusion

> **Version initiale** : 1 table · 1 layer · parkings officiels OSM uniquement  
> **Cette version** : 3 tables · 5 layers · OSM + Open Data · règles temporelles · moteur de décision légale · score de confiance · tuiles MVT

**Ce que voit l'utilisateur** : au lieu de 20 parkings officiels, il voit *toutes* les zones où il peut légalement se garer, colorées par fiabilité, avec une réponse instantanée à « Puis-je me garer ici maintenant ? »

| Critère | Statut |
|---|---|
| Techniquement faisable | ✅ Stack 100 % open-source |
| Données exhaustives | ✅ OSM + Open Data municipale |
| Architecture évolutive | ✅ Du MVP monoserveur au SaaS multi-régions |
| Coût maîtrisé | ✅ ~15 € / mois |
| Potentiel produit réel | ✅ Problème quotidien · marché de masse · différenciation claire |

---

*FreePark Navigator — Cahier des Charges v1.0 — Mars 2026*  
*Données : OpenStreetMap (ODbL) + Open Data municipale (licences respectives)*
