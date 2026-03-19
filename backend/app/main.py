import os
import time
import math
from datetime import UTC, datetime
from typing import Any

import httpx
import psycopg
from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="FreePark Navigator", version="0.1.0")

cors_origins_raw = os.getenv("CORS_ORIGINS", "")
cors_origins = [o.strip() for o in cors_origins_raw.split(",") if o.strip()]

if cors_origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

def _ensure_seed_data() -> None:
    try:
        with _get_db() as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT COUNT(*) FROM parking_zones;")
                (count,) = cur.fetchone()
                if not count or int(count) == 0:
                    cur.execute(
                        """
                        INSERT INTO parking_zones (source, layer, geom, geom_type, parking_type, fee, confidence, city, country)
                        VALUES
                          ('osm', 1, ST_SetSRID(ST_MakePoint(11.576124, 48.137154), 4326), 'point', 'official', FALSE, 90, 'München', 'DE'),
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.682127, 50.110924), 4326), 'point', 'official', FALSE, 88, 'Frankfurt am Main', 'DE'),
                          ('osm', 1, ST_SetSRID(ST_MakePoint(9.993682, 53.551086), 4326), 'point', 'official', FALSE, 85, 'Hamburg', 'DE');
                        """
                    )

                    cur.execute(
                        """
                        INSERT INTO parking_zones (source, layer, geom, geom_type, parking_type, fee, confidence, city, country)
                        VALUES (
                          'municipal',
                          4,
                          ST_SetSRID(
                            ST_GeomFromText(
                              'POLYGON((8.679 50.112, 8.688 50.112, 8.688 50.106, 8.679 50.106, 8.679 50.112))'
                            ),
                            4326
                          ),
                          'polygon',
                          'official',
                          FALSE,
                          92,
                          'Frankfurt am Main',
                          'DE'
                        )
                        RETURNING id;
                        """
                    )
                    (zone_id,) = cur.fetchone()

                    cur.execute(
                        """
                        INSERT INTO parking_rules (zone_id, day_of_week, time_from, time_to, rule_type, fee_per_hour, maxstay_min, notes)
                        VALUES (%(zone_id)s, 'Mo-Fr', '09:00'::time, '19:00'::time, 'paid', 2.00, 120, 'Exemple: payant en journée, gratuit hors horaires');
                        """,
                        {"zone_id": zone_id},
                    )

                cur.execute("SELECT 1 FROM parking_zones WHERE city = 'Bremerhaven' LIMIT 1;")
                already = cur.fetchone() is not None
                if not already:
                    cur.execute(
                        """
                        INSERT INTO parking_zones (source, layer, geom, geom_type, parking_type, fee, confidence, city, country)
                        VALUES
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.5766, 53.5433), 4326), 'point', 'official', FALSE, 86, 'Bremerhaven', 'DE'),
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.5781, 53.5439), 4326), 'point', 'official', FALSE, 84, 'Bremerhaven', 'DE'),
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.5752, 53.5428), 4326), 'point', 'official', FALSE, 82, 'Bremerhaven', 'DE'),
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.5794, 53.5427), 4326), 'point', 'official', FALSE, 80, 'Bremerhaven', 'DE'),
                          ('osm', 2, ST_SetSRID(ST_GeomFromText('LINESTRING(8.5756 53.5431, 8.5802 53.5431)'), 4326), 'line', 'street', FALSE, 72, 'Bremerhaven', 'DE'),
                          ('municipal', 4, ST_SetSRID(ST_GeomFromText('POLYGON((8.5749 53.5442, 8.5810 53.5442, 8.5810 53.5419, 8.5749 53.5419, 8.5749 53.5442))'), 4326), 'polygon', 'official', FALSE, 78, 'Bremerhaven', 'DE');
                        """
                    )

                cur.execute(
                    """
                    SELECT 1
                    FROM parking_zones
                    WHERE city = 'Bremerhaven'
                      AND ST_DWithin(
                        geom::geography,
                        ST_SetSRID(ST_MakePoint(8.5989198, 53.5349605), 4326)::geography,
                        250
                      )
                    LIMIT 1;
                    """
                )
                near_station = cur.fetchone() is not None
                if not near_station:
                    cur.execute(
                        """
                        INSERT INTO parking_zones (source, layer, geom, geom_type, parking_type, fee, confidence, city, country)
                        VALUES
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.5986, 53.5352), 4326), 'point', 'official', FALSE, 90, 'Bremerhaven', 'DE'),
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.6002, 53.5346), 4326), 'point', 'official', FALSE, 88, 'Bremerhaven', 'DE'),
                          ('osm', 1, ST_SetSRID(ST_MakePoint(8.5974, 53.5347), 4326), 'point', 'official', FALSE, 86, 'Bremerhaven', 'DE'),
                          ('osm', 2, ST_SetSRID(ST_GeomFromText('LINESTRING(8.5969 53.5349, 8.6011 53.5349)'), 4326), 'line', 'street', FALSE, 74, 'Bremerhaven', 'DE'),
                          ('municipal', 4, ST_SetSRID(ST_GeomFromText('POLYGON((8.5968 53.5358, 8.6016 53.5358, 8.6016 53.5338, 8.5968 53.5338, 8.5968 53.5358))'), 4326), 'polygon', 'official', FALSE, 82, 'Bremerhaven', 'DE');
                        """
                    )

                conn.commit()
    except Exception:
        return


@app.on_event("startup")
def _startup() -> None:
    _ensure_seed_data()


_cache: dict[str, tuple[float, Any]] = {}


def _cache_get(key: str, ttl_s: int) -> Any | None:
    entry = _cache.get(key)
    if not entry:
        return None
    created_at, value = entry
    if time.time() - created_at > ttl_s:
        _cache.pop(key, None)
        return None
    return value


def _cache_set(key: str, value: Any) -> None:
    _cache[key] = (time.time(), value)


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _overpass_parkings(lat: float, lon: float, radius_m: int, limit: int) -> list[dict[str, Any]]:
    overpass_base_url = os.getenv("OVERPASS_BASE_URL", "https://overpass-api.de/api/interpreter").rstrip("/")
    cache_key = f"overpass:parking:{lat:.6f}:{lon:.6f}:{radius_m}:{limit}"
    cached = _cache_get(cache_key, ttl_s=300)
    if cached:
        return cached

    query = f"""
      [out:json][timeout:20];
      (
        node["amenity"="parking"](around:{radius_m},{lat},{lon});
        way["amenity"="parking"](around:{radius_m},{lat},{lon});
        relation["amenity"="parking"](around:{radius_m},{lat},{lon});
      );
      out center tags;
    """

    with httpx.Client(timeout=25.0) as client:
        r = client.post(overpass_base_url, data={"data": query})
        r.raise_for_status()
        data = r.json()

    items: list[dict[str, Any]] = []
    for el in data.get("elements", []):
        el_type = el.get("type")
        tags = el.get("tags") or {}
        if el_type == "node":
            el_lat = el.get("lat")
            el_lon = el.get("lon")
        else:
            center = el.get("center") or {}
            el_lat = center.get("lat")
            el_lon = center.get("lon")
        if el_lat is None or el_lon is None:
            continue

        dist = _haversine_m(lat, lon, float(el_lat), float(el_lon))
        items.append({"el": el, "lat": float(el_lat), "lon": float(el_lon), "dist": dist, "tags": tags})

    items.sort(key=lambda x: x["dist"])
    items = items[: max(0, limit)]

    features: list[dict[str, Any]] = []
    for it in items:
        el = it["el"]
        tags = it["tags"]
        fee_raw = str(tags.get("fee") or "").strip().lower()
        fee = fee_raw in {"yes", "true", "1"}
        city = tags.get("addr:city") or tags.get("city")
        parking_type = tags.get("parking") or "official"
        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [it["lon"], it["lat"]]},
                "properties": {
                    "id": int(el.get("id", 0)) + 1_000_000_000,
                    "source": "overpass",
                    "layer": 1,
                    "geom_type": "point",
                    "parking_type": parking_type,
                    "side": None,
                    "fee": fee,
                    "access": tags.get("access") or "yes",
                    "capacity": int(tags["capacity"]) if str(tags.get("capacity", "")).isdigit() else None,
                    "maxstay_min": None,
                    "is_residents": False,
                    "is_disabled": False,
                    "confidence": 90,
                    "city": str(city) if city is not None else None,
                    "country": "DE",
                    "centroid_lat": it["lat"],
                    "centroid_lon": it["lon"],
                    "distance_m": it["dist"],
                },
            }
        )

    _cache_set(cache_key, features)
    return features


def _get_db() -> psycopg.Connection:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        raise HTTPException(status_code=500, detail="DATABASE_URL not configured")
    return psycopg.connect(database_url)


def _parse_datetime(value: str) -> datetime:
    if value == "now":
        return datetime.now(tz=UTC)
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC)
    except ValueError as e:
        raise HTTPException(status_code=400, detail="Invalid datetime") from e


def _day_matches(rule: str | None, dt: datetime) -> bool:
    if not rule:
        return True
    weekday = dt.weekday()
    if rule == "Mo-Fr":
        return 0 <= weekday <= 4
    if rule == "Sa":
        return weekday == 5
    if rule == "Su":
        return weekday == 6
    return False


@app.get("/api/v1/health")
def health() -> dict[str, Any]:
    database_url = os.getenv("DATABASE_URL")
    db_status: str = "skipped"
    if database_url:
        try:
            with psycopg.connect(database_url, connect_timeout=2) as conn:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1;")
                    cur.fetchone()
            db_status = "ok"
        except Exception:
            db_status = "down"
    return {"status": "ok", "db": db_status}


@app.get("/api/v1/search")
async def search(q: str = Query(min_length=3, max_length=200)) -> list[dict[str, Any]]:
    base_url = os.getenv("NOMINATIM_BASE_URL", "https://nominatim.openstreetmap.org").rstrip("/")
    cache_key = f"nominatim:search:{q}"
    cached = _cache_get(cache_key, ttl_s=60)
    if cached is not None:
        return cached

    url = f"{base_url}/search"
    params = {
        "q": q,
        "format": "jsonv2",
        "addressdetails": 1,
        "limit": 8,
        "countrycodes": "de",
    }

    async with httpx.AsyncClient(timeout=5.0, headers={"User-Agent": "FreePark-Navigator/0.1"}) as client:
        resp = await client.get(url, params=params)
        if resp.status_code != 200:
            raise HTTPException(status_code=502, detail="Nominatim unavailable")
        data = resp.json()

    if not isinstance(data, list):
        raise HTTPException(status_code=502, detail="Invalid Nominatim response")

    results = []
    for item in data:
        if not isinstance(item, dict):
            continue
        results.append(
            {
                "display_name": item.get("display_name"),
                "lat": item.get("lat"),
                "lon": item.get("lon"),
                "type": item.get("type"),
                "class": item.get("class"),
                "address": item.get("address"),
            }
        )

    _cache_set(cache_key, results)
    return results


@app.get("/api/v1/reverse")
async def reverse_geocode(lat: float, lon: float) -> dict[str, Any]:
    cache_key = f"reverse:{round(lat, 6)}:{round(lon, 6)}"
    cached = _cache_get(cache_key, ttl_s=120)
    if cached is not None:
        return cached

    base_url = os.getenv("NOMINATIM_BASE_URL", "https://nominatim.openstreetmap.org").rstrip("/")
    url = f"{base_url}/reverse"
    params = {
        "format": "jsonv2",
        "lat": str(lat),
        "lon": str(lon),
        "zoom": "18",
        "addressdetails": "1",
    }
    headers = {"User-Agent": "FreeParkNavigator/1.0", "Accept-Language": "de"}

    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(url, params=params, headers=headers)
        except httpx.RequestError as e:
            raise HTTPException(status_code=502, detail="Nominatim unreachable") from e
    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail="Nominatim unavailable")

    data = resp.json()
    address = data.get("address") or {}
    in_germany = str(address.get("country_code") or "").lower() == "de"

    result = {
        "display_name": data.get("display_name"),
        "lat": data.get("lat"),
        "lon": data.get("lon"),
        "address": address,
        "in_germany": in_germany,
    }
    _cache_set(cache_key, result)
    return result


@app.get("/api/v1/route")
async def route(
    start_lat: float,
    start_lon: float,
    end_lat: float,
    end_lon: float,
) -> dict[str, Any]:
    osrm_base_url = os.getenv("OSRM_BASE_URL", "").rstrip("/")
    if not osrm_base_url:
        raise HTTPException(status_code=503, detail="OSRM not configured")

    url = f"{osrm_base_url}/route/v1/driving/{start_lon},{start_lat};{end_lon},{end_lat}"
    params = {"overview": "full", "geometries": "geojson", "steps": "true"}

    async with httpx.AsyncClient(timeout=10.0) as client:
        try:
            resp = await client.get(url, params=params)
        except httpx.RequestError as e:
            raise HTTPException(status_code=502, detail="OSRM unreachable") from e
        if resp.status_code != 200:
            raise HTTPException(status_code=502, detail="OSRM unavailable")
        return resp.json()


@app.get("/api/v1/parking/zones")
def parking_zones(
    lat: float,
    lon: float,
    radius_m: int = Query(default=500, ge=50, le=5000),
    min_confidence: int = Query(default=50, ge=0, le=100),
    layers: list[int] | None = Query(default=None),
    limit: int = Query(default=200, ge=1, le=2000),
) -> dict[str, Any]:
    layers_filter = layers if layers else [1, 2, 3, 4]

    sql = """
      WITH params AS (
        SELECT
          ST_SetSRID(ST_MakePoint(%(lon)s, %(lat)s), 4326) AS p
      )
      SELECT
        z.id,
        z.source,
        z.layer,
        z.geom_type,
        z.parking_type,
        z.side,
        z.fee,
        z.access,
        z.capacity,
        z.maxstay_min,
        z.is_residents,
        z.is_disabled,
        z.confidence,
        z.city,
        z.country,
        ST_AsGeoJSON(z.geom)::json AS geometry,
        ST_Y(ST_Centroid(z.geom)) AS centroid_lat,
        ST_X(ST_Centroid(z.geom)) AS centroid_lon,
        ST_DistanceSphere(ST_Centroid(z.geom), (SELECT p FROM params)) AS distance_m
      FROM parking_zones z
      WHERE
        z.country = 'DE'
        AND z.layer = ANY(%(layers)s)
        AND z.confidence >= %(min_confidence)s
        AND ST_DWithin(z.geom::geography, (SELECT p FROM params)::geography, %(radius_m)s)
      ORDER BY distance_m ASC
      LIMIT %(limit)s;
    """

    with _get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(
                sql,
                {
                    "lat": lat,
                    "lon": lon,
                    "radius_m": radius_m,
                    "min_confidence": min_confidence,
                    "layers": layers_filter,
                    "limit": limit,
                },
            )
            rows = cur.fetchall()

    if not rows and 1 in layers_filter:
        try:
            features = _overpass_parkings(lat=lat, lon=lon, radius_m=radius_m, limit=limit)
        except Exception:
            features = []
        return {
            "type": "FeatureCollection",
            "features": features,
            "meta": {
                "center": {"lat": lat, "lon": lon},
                "radius_m": radius_m,
                "min_confidence": min_confidence,
                "layers": layers_filter,
            },
        }

    features = []
    for (
        zone_id,
        source,
        layer,
        geom_type,
        parking_type,
        side,
        fee,
        access,
        capacity,
        maxstay_min,
        is_residents,
        is_disabled,
        confidence,
        city,
        country,
        geometry,
        centroid_lat,
        centroid_lon,
        distance_m,
    ) in rows:
        properties = {
            "id": zone_id,
            "source": source,
            "layer": layer,
            "geom_type": geom_type,
            "parking_type": parking_type,
            "side": side,
            "fee": bool(fee),
            "access": access,
            "capacity": capacity,
            "maxstay_min": maxstay_min,
            "is_residents": bool(is_residents),
            "is_disabled": bool(is_disabled),
            "confidence": int(confidence) if confidence is not None else None,
            "city": city,
            "country": country,
            "centroid_lat": float(centroid_lat) if centroid_lat is not None else None,
            "centroid_lon": float(centroid_lon) if centroid_lon is not None else None,
            "distance_m": float(distance_m) if distance_m is not None else None,
        }
        features.append({"type": "Feature", "geometry": geometry, "properties": properties})

    return {
        "type": "FeatureCollection",
        "features": features,
        "meta": {
            "center": {"lat": lat, "lon": lon},
            "radius_m": radius_m,
            "min_confidence": min_confidence,
            "layers": layers_filter,
        },
    }


@app.get("/api/v1/parking/check")
def parking_check(
    lat: float,
    lon: float,
    datetime_: str = Query(default="now", alias="datetime"),
    radius_m: int = Query(default=60, ge=5, le=500),
    zone_id: int | None = Query(default=None),
) -> dict[str, Any]:
    dt = _parse_datetime(datetime_)
    time_of_day = dt.time()

    sql = """
      WITH params AS (
        SELECT
          ST_SetSRID(ST_MakePoint(%(lon)s, %(lat)s), 4326) AS p,
          %(zone_id)s::bigint AS target_id,
          %(radius_m)s::int AS radius_m
      ),
      candidates AS (
        SELECT
          z.id,
          z.layer,
          z.source,
          z.confidence,
          z.fee,
          ST_DistanceSphere(ST_Centroid(z.geom), (SELECT p FROM params)) AS distance_m
        FROM parking_zones z
        WHERE
          z.country = 'DE'
          AND (
            ((SELECT target_id FROM params) IS NOT NULL AND z.id = (SELECT target_id FROM params))
            OR
            ((SELECT target_id FROM params) IS NULL AND ST_DWithin(z.geom::geography, (SELECT p FROM params)::geography, (SELECT radius_m FROM params)))
          )
        ORDER BY z.layer DESC, z.confidence DESC, distance_m ASC
        LIMIT 1
      )
      SELECT
        c.id AS zone_id,
        c.layer,
        c.source,
        c.confidence,
        c.fee,
        c.distance_m,
        r.day_of_week,
        r.time_from,
        r.time_to,
        r.rule_type,
        r.fee_per_hour,
        r.maxstay_min,
        r.notes
      FROM candidates c
      LEFT JOIN parking_rules r ON r.zone_id = c.id;
    """

    with _get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, {"lat": lat, "lon": lon, "radius_m": radius_m, "zone_id": zone_id})
            rows = cur.fetchall()

    if not rows:
        if zone_id is None:
            try:
                features = _overpass_parkings(lat=lat, lon=lon, radius_m=min(400, int(radius_m) * 2), limit=10)
            except Exception:
                features = []
            if features:
                p = features[0].get("properties") or {}
                fee = bool(p.get("fee"))
                status = "paid_now" if fee else "free"
                allowed = False if fee else True
                return {
                    "status": status,
                    "allowed": allowed,
                    "reason": "Basé sur OpenStreetMap (Overpass) : amenity=parking",
                    "checked_at": dt.isoformat(),
                    "zone": {
                        "id": p.get("id"),
                        "layer": p.get("layer"),
                        "source": p.get("source"),
                        "confidence": p.get("confidence"),
                        "distance_m": p.get("distance_m"),
                    },
                    "active_rules": [],
                }

        return {
            "status": "unknown",
            "allowed": None,
            "reason": "Zone inconnue (ou aucune zone dans le rayon)",
            "checked_at": dt.isoformat(),
        }

    zone_id, layer, source, confidence, fee, distance_m, *_ = rows[0]

    active_rules = []
    has_any_rule = False
    for (
        _zone_id,
        _layer,
        _source,
        _confidence,
        _distance_m,
        day_of_week,
        time_from,
        time_to,
        rule_type,
        fee_per_hour,
        maxstay_min,
        notes,
    ) in rows:
        if rule_type is None:
            continue
        has_any_rule = True
        if not _day_matches(day_of_week, dt):
            continue
        if time_from and time_to:
            if not (time_from <= time_of_day <= time_to):
                continue
        active_rules.append(
            {
                "rule_type": rule_type,
                "day_of_week": day_of_week,
                "time_from": time_from.isoformat() if time_from else None,
                "time_to": time_to.isoformat() if time_to else None,
                "fee_per_hour": float(fee_per_hour) if fee_per_hour is not None else None,
                "maxstay_min": maxstay_min,
                "notes": notes,
            }
        )

    if not has_any_rule:
        fee_bool = bool(fee)
        return {
            "status": "paid_now" if fee_bool else "free",
            "allowed": False if fee_bool else True,
            "reason": "Aucune règle disponible pour cette zone (fallback sur l'attribut fee)",
            "checked_at": dt.isoformat(),
            "zone": {
                "id": zone_id,
                "layer": layer,
                "source": source,
                "confidence": int(confidence) if confidence is not None else None,
                "distance_m": float(distance_m) if distance_m is not None else None,
            },
            "active_rules": [],
        }

    for rule in active_rules:
        if rule["rule_type"] in {"no_parking", "residents_only"}:
            return {
                "status": "forbidden",
                "allowed": False,
                "checked_at": dt.isoformat(),
                "zone": {
                    "id": zone_id,
                    "layer": layer,
                    "source": source,
                    "confidence": int(confidence) if confidence is not None else None,
                    "distance_m": float(distance_m) if distance_m is not None else None,
                },
                "active_rules": active_rules,
            }

    for rule in active_rules:
        if rule["rule_type"] == "paid":
            return {
                "status": "paid_now",
                "allowed": False,
                "checked_at": dt.isoformat(),
                "zone": {
                    "id": zone_id,
                    "layer": layer,
                    "source": source,
                    "confidence": int(confidence) if confidence is not None else None,
                    "distance_m": float(distance_m) if distance_m is not None else None,
                },
                "active_rules": active_rules,
            }

    return {
        "status": "free",
        "allowed": True,
        "checked_at": dt.isoformat(),
        "zone": {
            "id": zone_id,
            "layer": layer,
            "source": source,
            "confidence": int(confidence) if confidence is not None else None,
            "distance_m": float(distance_m) if distance_m is not None else None,
        },
        "active_rules": active_rules,
    }


@app.get("/api/v1/parking/tiles/{z}/{x}/{y}.mvt")
def parking_tiles(
    z: int,
    x: int,
    y: int,
    min_confidence: int = Query(default=50, ge=0, le=100),
    layers: list[int] | None = Query(default=None),
) -> Any:
    layers_filter = layers if layers else [1, 2, 3, 4]

    sql = """
      WITH
        bounds AS (
          SELECT ST_TileEnvelope(%(z)s, %(x)s, %(y)s) AS b3857
        ),
        bounds4326 AS (
          SELECT ST_Transform(b3857, 4326) AS b4326, b3857 FROM bounds
        ),
        mvtgeom AS (
          SELECT
            z.id,
            z.layer,
            z.source,
            z.confidence,
            ST_AsMVTGeom(
              ST_Transform(z.geom, 3857),
              (SELECT b3857 FROM bounds),
              4096,
              64,
              true
            ) AS geom
          FROM parking_zones z
          WHERE
            z.country = 'DE'
            AND z.layer = ANY(%(layers)s)
            AND z.confidence >= %(min_confidence)s
            AND ST_Intersects(z.geom, (SELECT b4326 FROM bounds4326))
        )
      SELECT ST_AsMVT(mvtgeom, 'parking', 4096, 'geom') FROM mvtgeom;
    """

    with _get_db() as conn:
        with conn.cursor() as cur:
            cur.execute(sql, {"z": z, "x": x, "y": y, "layers": layers_filter, "min_confidence": min_confidence})
            (tile,) = cur.fetchone()

    if tile is None:
        return Response(content=b"", media_type="application/vnd.mapbox-vector-tile")

    return Response(content=tile, media_type="application/vnd.mapbox-vector-tile")
