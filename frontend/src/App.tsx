import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import cspWorkerUrl from "maplibre-gl/dist/maplibre-gl-csp-worker.js?url";

(maplibregl as any).setWorkerUrl?.(cspWorkerUrl);

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://localhost:8000";

const VECTOR_STYLE_URL = "https://tiles.openfreemap.org/styles/bright";

const OSM_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://a.tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#f2f2f2" } },
    { id: "osm", type: "raster", source: "osm" },
  ],
};

type LonLat = { lon: number; lat: number };

type SearchResult = {
  display_name?: string;
  lat?: string;
  lon?: string;
  type?: string;
  class?: string | null;
  address?: Record<string, unknown>;
};

type ZoneProperties = {
  id: number;
  source: string;
  layer: number;
  geom_type: string | null;
  parking_type: string | null;
  side: string | null;
  fee: boolean;
  access: string | null;
  capacity: number | null;
  maxstay_min: number | null;
  is_residents: boolean;
  is_disabled: boolean;
  confidence: number | null;
  city: string | null;
  country: string | null;
  centroid_lat: number | null;
  centroid_lon: number | null;
  distance_m: number | null;
};

type Geometry = any;

type FeatureCollection = {
  type: "FeatureCollection";
  features: Array<{
    type: "Feature";
    geometry: Geometry;
    properties: ZoneProperties;
  }>;
};

type RouteStep = {
  distance: number;
  duration: number;
  name: string;
  maneuver: { type: string; modifier?: string };
};

function toFixed1(value: number | null | undefined) {
  if (value === null || value === undefined) return "—";
  return value.toFixed(1);
}

function haversineMeters(a: LonLat, b: LonLat) {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const x =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function accuracyCirclePolygon(center: LonLat, radiusM: number, steps = 64): Geometry {
  const R = 6378137;
  const latRad = (center.lat * Math.PI) / 180;
  const coords: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const dx = radiusM * Math.cos(t);
    const dy = radiusM * Math.sin(t);
    const dLat = (dy / R) * (180 / Math.PI);
    const dLon = (dx / (R * Math.cos(latRad))) * (180 / Math.PI);
    coords.push([center.lon + dLon, center.lat + dLat]);
  }
  return { type: "Polygon", coordinates: [coords] };
}

function parseLonLat(result: SearchResult): LonLat | null {
  const lat = Number(result.lat);
  const lon = Number(result.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}

export function App() {
  const [health, setHealth] = useState<{ status: string; db: string } | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const mapContainerId = useMemo(() => "map", []);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const userPopupRef = useRef<maplibregl.Popup | null>(null);
  const userMarkerRef = useRef<maplibregl.Marker | null>(null);
  const destMarkerRef = useRef<maplibregl.Marker | null>(null);
  const geolocWatchIdRef = useRef<number | null>(null);
  const lastRouteStartRef = useRef<LonLat | null>(null);
  const lastFitUserDestKeyRef = useRef<string | null>(null);
  const userPosRef = useRef<LonLat | null>(null);
  const [baseMap, setBaseMap] = useState<"vector" | "raster">("vector");
  const [styleEpoch, setStyleEpoch] = useState(0);
  const [mapErrors, setMapErrors] = useState<string[]>([]);

  const [geolocEnabled, setGeolocEnabled] = useState(false);
  const [followUser, setFollowUser] = useState(true);
  const [userPos, setUserPos] = useState<LonLat | null>(null);
  const [userAccuracyM, setUserAccuracyM] = useState<number | null>(null);
  const [geolocError, setGeolocError] = useState<string | null>(null);
  const [userAddress, setUserAddress] = useState<string | null>(null);
  const [userAddressLoading, setUserAddressLoading] = useState(false);
  const [userAddressOpen, setUserAddressOpen] = useState(false);
  const [dest, setDest] = useState<{ label: string; pos: LonLat } | null>(null);

  const [query, setQuery] = useState("");
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [zones, setZones] = useState<FeatureCollection | null>(null);
  const [zonesError, setZonesError] = useState<string | null>(null);
  const [minConfidence, setMinConfidence] = useState(50);
  const [radiusM, setRadiusM] = useState(500);
  const [layersEnabled, setLayersEnabled] = useState<Record<number, boolean>>({
    1: true,
    2: true,
    3: true,
    4: true,
  });
  const [selectedZone, setSelectedZone] = useState<ZoneProperties | null>(null);
  const [selectedZoneAddress, setSelectedZoneAddress] = useState<string | null>(null);
  const [selectedZoneAddressLoading, setSelectedZoneAddressLoading] = useState(false);
  const [checkResult, setCheckResult] = useState<any | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  const [routeGeoJson, setRouteGeoJson] = useState<any | null>(null);
  const [routeSteps, setRouteSteps] = useState<RouteStep[] | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [mode3d, setMode3d] = useState(false);

  useEffect(() => {
    userPosRef.current = userPos;
  }, [userPos]);

  useEffect(() => {
    const map = new maplibregl.Map({
      container: mapContainerId,
      style: baseMap === "vector" ? VECTOR_STYLE_URL : OSM_RASTER_STYLE,
      center: [10.4515, 51.1657],
      zoom: 4.8,
      canvasContextAttributes: { antialias: true },
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");

    map.on("error", (e) => {
      const err = e.error as any;
      const msg = err?.stack ? String(err.stack) : err?.message ? String(err.message) : err ? String(err) : "Erreur carte";
      setMapErrors((prev) => [msg, ...prev].slice(0, 6));
    });

    mapRef.current = map;

    function ensureOverlayLayers() {
      if (!map.getSource("user-accuracy")) {
        map.addSource("user-accuracy", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      }
      if (!map.getLayer("user-accuracy-fill")) {
        const before = map.getLayer("user-dot") ? "user-dot" : undefined;
        map.addLayer(
          {
            id: "user-accuracy-fill",
            type: "fill",
            source: "user-accuracy",
            paint: { "fill-color": "#1565c0", "fill-opacity": 0.12 },
          },
          before,
        );
      }
      if (!map.getLayer("user-accuracy-line")) {
        const before = map.getLayer("user-dot") ? "user-dot" : undefined;
        map.addLayer(
          {
            id: "user-accuracy-line",
            type: "line",
            source: "user-accuracy",
            paint: { "line-color": "#1565c0", "line-width": 2, "line-opacity": 0.35 },
          },
          before,
        );
      }

      if (!map.getSource("user")) {
        map.addSource("user", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      }
      if (!map.getLayer("user-dot")) {
        map.addLayer({
          id: "user-dot",
          type: "circle",
          source: "user",
          paint: {
            "circle-radius": 7,
            "circle-color": "#d32f2f",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#ffffff",
          },
        });
      }

      if (!map.getSource("destination")) {
        map.addSource("destination", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      }
      if (!map.getLayer("destination-dot")) {
        map.addLayer({
          id: "destination-dot",
          type: "circle",
          source: "destination",
          paint: {
            "circle-radius": 7,
            "circle-color": "#d32f2f",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#ffffff",
          },
        });
      }

      if (!map.getSource("parking-zones")) {
        map.addSource("parking-zones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      }

      const layerColors: Record<number, string> = {
        1: "#2e7d32",
        2: "#1565c0",
        3: "#6a1b9a",
        4: "#ef6c00",
      };

      for (const layer of [1, 2, 3, 4]) {
        const fillId = `pz-${layer}-fill`;
        const lineId = `pz-${layer}-line`;
        const pointId = `pz-${layer}-point`;

        if (!map.getLayer(fillId)) {
          map.addLayer({
            id: fillId,
            type: "fill",
            source: "parking-zones",
            filter: ["all", ["==", ["get", "layer"], layer], ["==", ["geometry-type"], "Polygon"]],
            paint: { "fill-color": layerColors[layer], "fill-opacity": 0.22 },
          });
        }
        if (!map.getLayer(lineId)) {
          map.addLayer({
            id: lineId,
            type: "line",
            source: "parking-zones",
            filter: ["all", ["==", ["get", "layer"], layer], ["==", ["geometry-type"], "LineString"]],
            paint: { "line-color": layerColors[layer], "line-width": 4, "line-opacity": 0.65 },
          });
        }
        if (!map.getLayer(pointId)) {
          map.addLayer({
            id: pointId,
            type: "circle",
            source: "parking-zones",
            filter: ["all", ["==", ["get", "layer"], layer], ["==", ["geometry-type"], "Point"]],
            paint: {
              "circle-radius": 6,
              "circle-color": layerColors[layer],
              "circle-stroke-width": 1,
              "circle-stroke-color": "#ffffff",
            },
          });
        }
      }

      if (!map.getSource("route")) {
        map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      }
      if (!map.getLayer("route-line")) {
        map.addLayer({
          id: "route-line",
          type: "line",
          source: "route",
          layout: { "line-join": "round", "line-cap": "round" },
          paint: { "line-color": "#0d47a1", "line-width": 5, "line-opacity": 0.85 },
        });
      }
    }

    map.on("style.load", () => {
      ensureOverlayLayers();
      setStyleEpoch((v) => v + 1);
    });

    map.on("load", () => {

      map.fitBounds(
        [
          [5.866, 47.27],
          [15.041, 55.058],
        ],
        { padding: 40, duration: 0 },
      );

      map.on("dragstart", () => setFollowUser(false));
      map.on("zoomstart", () => setFollowUser(false));

      const clickableLayers = [
        "pz-1-fill",
        "pz-2-fill",
        "pz-3-fill",
        "pz-4-fill",
        "pz-1-line",
        "pz-2-line",
        "pz-3-line",
        "pz-4-line",
        "pz-1-point",
        "pz-2-point",
        "pz-3-point",
        "pz-4-point",
      ];

      map.on("click", (e) => {
        const features = map.queryRenderedFeatures(e.point, { layers: clickableLayers });
        const first = features[0];
        if (!first || !first.properties) {
          setSelectedZone(null);
          popupRef.current?.remove();
          return;
        }
        const p = first.properties as unknown as ZoneProperties;
        setSelectedZone(p);

        const cLatRaw = (p as any).centroid_lat as unknown;
        const cLonRaw = (p as any).centroid_lon as unknown;
        const cLat = cLatRaw === null || cLatRaw === undefined ? null : Number(cLatRaw);
        const cLon = cLonRaw === null || cLonRaw === undefined ? null : Number(cLonRaw);
        if (cLat !== null && cLon !== null && Number.isFinite(cLat) && Number.isFinite(cLon)) {
          map.easeTo({ center: [cLon, cLat], zoom: Math.max(map.getZoom(), 16), duration: 300 });
          const up = userPosRef.current;
          if (up) {
            void buildRoute(up, { lat: cLat, lon: cLon });
          } else {
            setRouteError("Active la géolocalisation pour calculer un trajet.");
          }
        }

        const html = `
          <div style="font-family: system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; font-size: 13px;">
            <div style="font-weight: 700; margin-bottom: 6px;">Zone L${p.layer} · ${p.city ?? "Allemagne"}</div>
            <div>Source: ${p.source}</div>
            <div>Confiance: ${p.confidence ?? "—"}</div>
            <div>Payant: ${p.fee ? "oui" : "non"}</div>
            <div>Durée max: ${p.maxstay_min ?? "—"} min</div>
            <div>Distance: ${toFixed1(p.distance_m)} m</div>
          </div>
        `;

        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "280px" })
          .setLngLat(e.lngLat)
          .setHTML(html)
          .addTo(map);
      });
    });

    return () => {
      geolocWatchIdRef.current = null;
      mapRef.current = null;
      popupRef.current?.remove();
      popupRef.current = null;
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      destMarkerRef.current?.remove();
      destMarkerRef.current = null;
      map.remove();
    };
  }, [mapContainerId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    setMapErrors([]);
    const style = baseMap === "vector" ? VECTOR_STYLE_URL : OSM_RASTER_STYLE;
    map.setStyle(style as any);
    if (baseMap === "raster") {
      setMode3d(false);
    }
  }, [baseMap]);

  useEffect(() => {
    const controller = new AbortController();

    fetch(`${API_BASE_URL}/api/v1/health`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) {
          throw new Error(`HTTP ${r.status}`);
        }
        return r.json();
      })
      .then((data) => {
        setHealth(data);
        setHealthError(null);
      })
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") {
          return;
        }
        setHealth(null);
        setHealthError(e instanceof Error ? e.message : "Erreur inconnue");
      });

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    for (const layer of [1, 2, 3, 4]) {
      const visibility = layersEnabled[layer] ? "visible" : "none";
      for (const suffix of ["fill", "line", "point"]) {
        const id = `pz-${layer}-${suffix}`;
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, "visibility", visibility);
        }
      }
    }
  }, [layersEnabled, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const source = map.getSource("route") as maplibregl.GeoJSONSource | undefined;
    if (!source) return;
    source.setData(routeGeoJson ?? { type: "FeatureCollection", features: [] });
  }, [routeGeoJson, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const should3d = mode3d && baseMap === "vector";
    map.easeTo({ pitch: should3d ? 45 : 0, duration: 300 });

    if (!should3d) {
      if (map.getLayer("3d-buildings")) {
        map.setLayoutProperty("3d-buildings", "visibility", "none");
      }
      return;
    }

    if (!map.isStyleLoaded()) return;

    const style = map.getStyle();
    const layers = style.layers ?? [];
    let labelLayerId: string | undefined;
    for (const l of layers) {
      const hasTextField = (l.type === "symbol" && (l.layout as any)?.["text-field"]) as boolean;
      if (hasTextField) {
        labelLayerId = l.id;
        break;
      }
    }

    const sourceId = map.getSource("openmaptiles")
      ? "openmaptiles"
      : map.getSource("composite")
        ? "composite"
        : null;
    if (!sourceId) return;

    try {
      if (!map.getLayer("3d-buildings")) {
        map.addLayer(
          {
            id: "3d-buildings",
            source: sourceId,
            "source-layer": "building",
            type: "fill-extrusion",
            minzoom: 15,
            filter: ["!=", ["get", "hide_3d"], true],
            paint: {
              "fill-extrusion-color": [
                "interpolate",
                ["linear"],
                ["get", "render_height"],
                0,
                "lightgray",
                200,
                "royalblue",
                400,
                "lightblue",
              ],
              "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 15, 0, 16, ["coalesce", ["get", "render_height"], 0]],
              "fill-extrusion-base": ["step", ["zoom"], 0, 16, ["coalesce", ["get", "render_min_height"], 0]],
              "fill-extrusion-opacity": 0.75,
            },
          } as any,
          labelLayerId,
        );
      } else {
        map.setLayoutProperty("3d-buildings", "visibility", "visible");
      }
    } catch {
      return;
    }
  }, [mode3d, baseMap, styleEpoch]);

  useEffect(() => {
    if (!selectedZone) {
      setSelectedZoneAddress(null);
      setSelectedZoneAddressLoading(false);
      return;
    }
    const latRaw = (selectedZone as any).centroid_lat as unknown;
    const lonRaw = (selectedZone as any).centroid_lon as unknown;
    const lat = latRaw === null || latRaw === undefined ? null : Number(latRaw);
    const lon = lonRaw === null || lonRaw === undefined ? null : Number(lonRaw);
    if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) {
      setSelectedZoneAddress(null);
      setSelectedZoneAddressLoading(false);
      return;
    }
    const controller = new AbortController();
    setSelectedZoneAddress(null);
    setSelectedZoneAddressLoading(true);
    fetch(`${API_BASE_URL}/api/v1/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`, { signal: controller.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((data: { display_name?: string }) => {
        setSelectedZoneAddress(data.display_name ?? "Adresse indisponible.");
      })
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === "AbortError") return;
        setSelectedZoneAddress("Adresse indisponible.");
      })
      .finally(() => {
        setSelectedZoneAddressLoading(false);
      });
    return () => controller.abort();
  }, [selectedZone]);

  useEffect(() => {
    if (!geolocEnabled) return;
    if (!("geolocation" in navigator)) {
      setGeolocError("Géolocalisation indisponible dans cet environnement.");
      setGeolocEnabled(false);
      return;
    }
    if (geolocWatchIdRef.current !== null) return;

    let geo: Geolocation | undefined;
    try {
      geo = (navigator as any).geolocation as Geolocation | undefined;
      if (!geo || typeof geo.watchPosition !== "function") {
        setGeolocError("Géolocalisation indisponible dans cet environnement.");
        setGeolocEnabled(false);
        return;
      }

      setGeolocError(null);
      geolocWatchIdRef.current = geo.watchPosition(
        (pos) => {
          const next = { lat: pos.coords.latitude, lon: pos.coords.longitude };
          setUserPos(next);
          setUserAccuracyM(Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null);

          const map = mapRef.current;
          if (map) {
            const src = map.getSource("user") as maplibregl.GeoJSONSource | undefined;
            src?.setData({
              type: "FeatureCollection",
              features: [{ type: "Feature", geometry: { type: "Point", coordinates: [next.lon, next.lat] }, properties: {} }],
            });

            if (followUser) {
              map.easeTo({ center: [next.lon, next.lat], zoom: Math.max(map.getZoom(), 14), duration: 400 });
            }
          }

          if (routeGeoJson && routeSteps && lastRouteStartRef.current) {
            const moved = haversineMeters(lastRouteStartRef.current, next);
            if (moved > 50 && selectedZone?.centroid_lat && selectedZone.centroid_lon) {
              void buildRoute(next, { lat: selectedZone.centroid_lat, lon: selectedZone.centroid_lon });
            }
          }
        },
        (err) => {
          const code = typeof (err as any)?.code === "number" ? Number((err as any).code) : -1;
          const msg =
            code === 1
              ? "Permission de géolocalisation refusée."
              : code === 2
                ? "Position indisponible."
                : code === 3
                  ? "Délai de géolocalisation dépassé."
                  : "Erreur de géolocalisation.";
          setGeolocError(msg);
          setUserPos(null);
          setUserAccuracyM(null);
          if (geolocWatchIdRef.current !== null) {
            try {
              geo?.clearWatch(geolocWatchIdRef.current);
            } catch {}
            geolocWatchIdRef.current = null;
          }
          setGeolocEnabled(false);
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 8000 },
      );
    } catch (e: unknown) {
      setGeolocError(e instanceof Error ? e.message : "Erreur de géolocalisation.");
      setGeolocEnabled(false);
      return;
    }

    return () => {
      if (geolocWatchIdRef.current !== null) {
        try {
          geo?.clearWatch(geolocWatchIdRef.current);
        } catch {
          try {
            (navigator as any).geolocation?.clearWatch?.(geolocWatchIdRef.current);
          } catch {}
        }
        geolocWatchIdRef.current = null;
      }
    };
  }, [followUser, geolocEnabled, routeGeoJson, routeSteps, selectedZone]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!userPos) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      return;
    }
    const src = map.getSource("user") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData({
      type: "FeatureCollection",
      features: [{ type: "Feature", geometry: { type: "Point", coordinates: [userPos.lon, userPos.lat] }, properties: {} }],
    });

    if (!userMarkerRef.current) {
      const el = document.createElement("div");
      el.style.width = "14px";
      el.style.height = "14px";
      el.style.borderRadius = "50%";
      el.style.background = "#d32f2f";
      el.style.border = "2px solid #ffffff";
      el.style.boxShadow = "0 0 0 2px rgba(211,47,47,0.35)";
      el.style.cursor = "pointer";
      userMarkerRef.current = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([userPos.lon, userPos.lat])
        .addTo(map);
      el.addEventListener("click", async () => {
        const marker = userMarkerRef.current;
        if (!marker) return;
        const ll = marker.getLngLat();
        try {
          setUserAddressOpen(true);
          setUserAddressLoading(true);
          const r = await fetch(
            `${API_BASE_URL}/api/v1/reverse?lat=${encodeURIComponent(ll.lat)}&lon=${encodeURIComponent(ll.lng)}`,
          );
          if (!r.ok) {
            setUserAddress("Adresse indisponible.");
            return;
          }
          const data = (await r.json()) as { display_name?: string };
          setUserAddress(data.display_name ?? "Adresse indisponible.");
        } catch {
          setUserAddress("Adresse indisponible.");
        } finally {
          setUserAddressLoading(false);
        }
      });
      return;
    }
    userMarkerRef.current.setLngLat([userPos.lon, userPos.lat]);
    if (!(userMarkerRef.current as any)._map) {
      userMarkerRef.current.addTo(map);
    }
  }, [userPos, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!userPos) {
      userPopupRef.current?.remove();
      userPopupRef.current = null;
      return;
    }
    if (!userAddressOpen) return;
    if (!userAddress && !userAddressLoading) return;
    if (!userPopupRef.current) {
      userPopupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: "320px" });
      userPopupRef.current.on("close", () => {
        setUserAddress(null);
        setUserAddressOpen(false);
      });
    }
    const content = document.createElement("div");
    content.style.userSelect = "text";
    content.style.webkitUserSelect = "text";
    content.style.fontSize = "13px";
    content.style.lineHeight = "1.35";
    content.textContent = userAddressLoading ? "Chargement de l’adresse…" : userAddress ?? "";
    userPopupRef.current.setDOMContent(content);
    userPopupRef.current.setLngLat([userPos.lon, userPos.lat]).addTo(map);
  }, [userPos, userAddress, userAddressLoading, userAddressOpen]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("user-accuracy") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    if (!userPos || !userAccuracyM) {
      src.setData({ type: "FeatureCollection", features: [] });
      return;
    }
    const poly = accuracyCirclePolygon(userPos, Math.min(userAccuracyM, 250));
    src.setData({ type: "FeatureCollection", features: [{ type: "Feature", geometry: poly, properties: { accuracy_m: userAccuracyM } }] });
  }, [userPos, userAccuracyM, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("destination") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData(
      dest
        ? {
            type: "FeatureCollection",
            features: [{ type: "Feature", geometry: { type: "Point", coordinates: [dest.pos.lon, dest.pos.lat] }, properties: {} }],
          }
        : { type: "FeatureCollection", features: [] },
    );

    if (!dest) {
      destMarkerRef.current?.remove();
      destMarkerRef.current = null;
      return;
    }
    if (!destMarkerRef.current) {
      const el = document.createElement("div");
      el.style.width = "14px";
      el.style.height = "14px";
      el.style.borderRadius = "50%";
      el.style.background = "#1565c0";
      el.style.border = "2px solid #ffffff";
      el.style.boxShadow = "0 0 0 2px rgba(21,101,192,0.35)";
      destMarkerRef.current = new maplibregl.Marker({ element: el, anchor: "center" })
        .setLngLat([dest.pos.lon, dest.pos.lat])
        .addTo(map);
      return;
    }
    destMarkerRef.current.setLngLat([dest.pos.lon, dest.pos.lat]);
    if (!(destMarkerRef.current as any)._map) {
      destMarkerRef.current.addTo(map);
    }
  }, [dest, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!userPos || !dest) return;
    const key = `${dest.pos.lat.toFixed(6)},${dest.pos.lon.toFixed(6)}|${styleEpoch}`;
    if (lastFitUserDestKeyRef.current === key) return;
    lastFitUserDestKeyRef.current = key;

    map.fitBounds(
      [
        [Math.min(userPos.lon, dest.pos.lon), Math.min(userPos.lat, dest.pos.lat)],
        [Math.max(userPos.lon, dest.pos.lon), Math.max(userPos.lat, dest.pos.lat)],
      ],
      { padding: 80, duration: 450, maxZoom: 15 },
    );
  }, [userPos, dest, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("parking-zones") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData(zones ?? { type: "FeatureCollection", features: [] });
  }, [zones, styleEpoch]);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setSuggestions([]);
      setSearchError(null);
      return;
    }

    const controller = new AbortController();
    const t = window.setTimeout(() => {
      fetch(`${API_BASE_URL}/api/v1/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
        .then(async (r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.json();
        })
        .then((data) => {
          setSuggestions(Array.isArray(data) ? data : []);
          setSearchError(null);
        })
        .catch((e: unknown) => {
          if (e instanceof DOMException && e.name === "AbortError") return;
          setSuggestions([]);
          setSearchError(e instanceof Error ? e.message : "Erreur recherche");
        });
    }, 250);

    return () => {
      window.clearTimeout(t);
      controller.abort();
    };
  }, [query]);

  useEffect(() => {
    if (!dest) return;
    const t = window.setTimeout(() => {
      void loadZones(dest.pos);
    }, 200);
    return () => {
      window.clearTimeout(t);
    };
  }, [dest, layersEnabled, minConfidence, radiusM]);

  async function loadZones(center: LonLat) {
    const enabledLayers = Object.entries(layersEnabled)
      .filter(([, enabled]) => enabled)
      .map(([layer]) => Number(layer));

    const params = new URLSearchParams();
    params.set("lat", String(center.lat));
    params.set("lon", String(center.lon));
    params.set("radius_m", String(radiusM));
    params.set("min_confidence", String(minConfidence));
    for (const l of enabledLayers) params.append("layers", String(l));

    setZonesError(null);
    const r = await fetch(`${API_BASE_URL}/api/v1/parking/zones?${params.toString()}`);
    if (!r.ok) {
      setZones(null);
      setZonesError(`Zones: HTTP ${r.status}`);
      return;
    }
    const data = (await r.json()) as FeatureCollection;
    setZones(data);
  }

  async function buildRoute(start: LonLat, end: LonLat) {
    setRouteError(null);
    const params = new URLSearchParams();
    params.set("start_lat", String(start.lat));
    params.set("start_lon", String(start.lon));
    params.set("end_lat", String(end.lat));
    params.set("end_lon", String(end.lon));

    const r = await fetch(`${API_BASE_URL}/api/v1/route?${params.toString()}`);
    if (!r.ok) {
      setRouteGeoJson(null);
      setRouteSteps(null);
      setRouteError(`Route: HTTP ${r.status}`);
      return;
    }
    const data = (await r.json()) as any;
    const route = data?.routes?.[0];
    const geom = route?.geometry;
    const steps = (route?.legs?.[0]?.steps ?? []) as RouteStep[];
    if (!geom) {
      setRouteGeoJson(null);
      setRouteSteps(null);
      setRouteError("Route: réponse invalide");
      return;
    }
    lastRouteStartRef.current = start;
    setRouteGeoJson({ type: "FeatureCollection", features: [{ type: "Feature", geometry: geom, properties: {} }] });
    setRouteSteps(steps);
  }

  async function checkParkingNow(pos: LonLat) {
    setCheckError(null);
    const params = new URLSearchParams();
    params.set("lat", String(pos.lat));
    params.set("lon", String(pos.lon));
    params.set("datetime", "now");
    const r = await fetch(`${API_BASE_URL}/api/v1/parking/check?${params.toString()}`);
    if (!r.ok) {
      setCheckResult(null);
      setCheckError(`Check: HTTP ${r.status}`);
      return;
    }
    setCheckResult(await r.json());
  }

  return (
    <div className="layout">
      <header className="header">
        <div className="headerRow">
          <div className="title">FreePark Navigator</div>
          <div className="meta">
            <span>API: {API_BASE_URL}</span>
            <span className="dot">•</span>
            {health ? <span>Santé: {health.status} (db: {health.db})</span> : null}
            {healthError ? <span className="error">Santé: {healthError}</span> : null}
          </div>
        </div>

        <div className="controlsRow">
          <div className="search">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher une destination (Allemagne)…"
              className="searchInput"
            />
            {searchError ? <div className="errorSmall">{searchError}</div> : null}
            {suggestions.length ? (
              <div className="suggestions">
                {suggestions.map((s, idx) => (
                  <button
                    key={`${s.display_name ?? "s"}-${idx}`}
                    className="suggestion"
                    onClick={() => {
                      const pos = parseLonLat(s);
                      if (!pos) return;
                      const label = s.display_name ?? `${pos.lat}, ${pos.lon}`;
                      setDest({ label, pos });
                      setFollowUser(false);
                      setSelectedZone(null);
                      setRouteGeoJson(null);
                      setRouteSteps(null);
                      setRouteError(null);

                      const map = mapRef.current;
                      if (map) {
                        if (userPos) {
                          map.fitBounds(
                            [
                              [Math.min(userPos.lon, pos.lon), Math.min(userPos.lat, pos.lat)],
                              [Math.max(userPos.lon, pos.lon), Math.max(userPos.lat, pos.lat)],
                            ],
                            { padding: 80, duration: 450, maxZoom: 15 },
                          );
                        } else {
                          map.easeTo({ center: [pos.lon, pos.lat], zoom: 14, duration: 450 });
                        }
                      }
                      void loadZones(pos);
                      setSuggestions([]);
                      setQuery(label);
                    }}
                  >
                    {s.display_name ?? "Résultat"}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="buttons">
            <button
              className="btn"
              onClick={() => {
                const geo = (navigator as any).geolocation as Geolocation | undefined;
                if (!geo || typeof geo.watchPosition !== "function") {
                  setGeolocError("Géolocalisation indisponible dans cet environnement.");
                  return;
                }
                setGeolocEnabled(true);
                setFollowUser(true);
              }}
              disabled={geolocEnabled && userPos !== null}
            >
              {geolocEnabled ? "Géolocalisation active" : "Activer la géolocalisation"}
            </button>
            {geolocError ? <div className="errorSmall">{geolocError}</div> : null}

            <button
              className="btn"
              onClick={() => {
                if (!userPos) return;
                setFollowUser(true);
                mapRef.current?.easeTo({ center: [userPos.lon, userPos.lat], zoom: 15, duration: 350 });
              }}
              disabled={!userPos}
            >
              Recentrer
            </button>

            <button
              className="btn"
              onClick={() => {
                if (baseMap !== "vector") {
                  setBaseMap("vector");
                  setMode3d(true);
                  return;
                }
                setMode3d((v) => !v);
              }}
            >
              {mode3d ? "2D" : "3D"}
            </button>

            <button
              className="btn"
              onClick={() => {
                const map = mapRef.current;
                if (!map) return;
                map.fitBounds(
                  [
                    [5.866, 47.27],
                    [15.041, 55.058],
                  ],
                  { padding: 40, duration: 350 },
                );
                setFollowUser(false);
              }}
            >
              Allemagne
            </button>
          </div>
        </div>
      </header>
      <main className="main">
        <div className="mapWrap">
          <div id={mapContainerId} className="map" />

          <aside className="sidePanel">
            <div className="panelSection">
              <div className="panelTitle">Carte</div>
              {mapErrors.length ? (
                <div className="details">
                  {mapErrors.map((m, idx) => (
                    <div key={idx} className="errorSmall">
                      {m}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="smallMuted">Fond: {baseMap === "vector" ? "OpenFreeMap (vector)" : "OpenStreetMap (raster)"}</div>
              )}
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 10 }}>
                <button className="btn" onClick={() => setBaseMap("vector")} disabled={baseMap === "vector"}>
                  Vector
                </button>
                <button className="btn" onClick={() => setBaseMap("raster")} disabled={baseMap === "raster"}>
                  Raster
                </button>
              </div>
              <div className="smallMuted" style={{ marginTop: 8 }}>
                Le mode 3D nécessite le fond vectoriel.
              </div>
            </div>

            <div className="panelSection">
              <div className="panelTitle">Couches</div>
              <div className="layerGrid">
                {[1, 2, 3, 4].map((l) => (
                  <label key={l} className="layerToggle">
                    <input
                      type="checkbox"
                      checked={layersEnabled[l]}
                      onChange={(e) => {
                        setLayersEnabled((prev) => ({ ...prev, [l]: e.target.checked }));
                      }}
                    />
                    <span>Layer {l}</span>
                  </label>
                ))}
              </div>

              <div className="sliderRow">
                <span>Confiance ≥ {minConfidence}</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={minConfidence}
                  onChange={(e) => setMinConfidence(Number(e.target.value))}
                  onMouseUp={() => {
                    if (dest) void loadZones(dest.pos);
                  }}
                  onTouchEnd={() => {
                    if (dest) void loadZones(dest.pos);
                  }}
                />
              </div>

              <div className="sliderRow">
                <span>Rayon {radiusM} m</span>
                <input
                  type="range"
                  min={300}
                  max={1500}
                  step={50}
                  value={radiusM}
                  onChange={(e) => setRadiusM(Number(e.target.value))}
                  onMouseUp={() => {
                    if (dest) void loadZones(dest.pos);
                  }}
                  onTouchEnd={() => {
                    if (dest) void loadZones(dest.pos);
                  }}
                />
              </div>

              <div className="legend">
                <div className="legendRow">
                  <span className="swatch" style={{ background: "#2e7d32" }} /> L1 Parkings officiels
                </div>
                <div className="legendRow">
                  <span className="swatch" style={{ background: "#1565c0" }} /> L2 Voirie
                </div>
                <div className="legendRow">
                  <span className="swatch" style={{ background: "#6a1b9a" }} /> L3 Zones résidentielles/30
                </div>
                <div className="legendRow">
                  <span className="swatch" style={{ background: "#ef6c00" }} /> L4 Règles municipales
                </div>
              </div>

              {zonesError ? <div className="errorSmall">{zonesError}</div> : null}
            </div>

            <div className="panelSection">
              <div className="panelTitle">Top 5 (plus proches)</div>
              {dest ? <div className="smallMuted">Autour de: {dest.label}</div> : <div className="smallMuted">Sélectionne une destination.</div>}
              <div className="list">
                {(zones?.features ?? []).slice(0, 5).map((f) => (
                  <button
                    key={f.properties.id}
                    className="listItem"
                    onClick={() => {
                      setSelectedZone(f.properties);
                      const cLat = f.properties.centroid_lat;
                      const cLon = f.properties.centroid_lon;
                      if (cLat === null || cLon === null) return;
                      mapRef.current?.easeTo({ center: [cLon, cLat], zoom: 16, duration: 400 });
                      if (!userPos) {
                        setRouteError("Active la géolocalisation pour calculer un trajet.");
                        return;
                      }
                      void buildRoute(userPos, { lat: cLat, lon: cLon });
                    }}
                  >
                    <div className="listMain">
                      <div className="listTitle">
                        L{f.properties.layer} · {f.properties.city ?? "Allemagne"}
                      </div>
                      <div className="listSub">
                        distance {toFixed1(f.properties.distance_m)} m · confiance {f.properties.confidence ?? "—"}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="panelSection">
              <div className="panelTitle">Détails</div>
              {selectedZone ? (
                <div className="details">
                  <div>
                    <span className="k">Adresse</span>{" "}
                    <span className="v" style={{ userSelect: "text", WebkitUserSelect: "text" }}>
                      {selectedZoneAddressLoading ? "Chargement…" : selectedZoneAddress ?? "—"}
                    </span>{" "}
                    <button
                      className="btn"
                      style={{ padding: "4px 8px", fontSize: 12 }}
                      onClick={() => {
                        if (!selectedZoneAddress) return;
                        void navigator.clipboard?.writeText?.(selectedZoneAddress);
                      }}
                      disabled={!selectedZoneAddress}
                    >
                      Copier
                    </button>
                  </div>
                  <div>
                    <span className="k">Layer</span> <span className="v">{selectedZone.layer}</span>
                  </div>
                  <div>
                    <span className="k">Source</span> <span className="v">{selectedZone.source}</span>
                  </div>
                  <div>
                    <span className="k">Ville</span> <span className="v">{selectedZone.city ?? "—"}</span>
                  </div>
                  <div>
                    <span className="k">Confiance</span> <span className="v">{selectedZone.confidence ?? "—"}</span>
                  </div>
                  <div>
                    <span className="k">Payant</span> <span className="v">{selectedZone.fee ? "oui" : "non"}</span>
                  </div>
                  <div>
                    <span className="k">Durée max</span> <span className="v">{selectedZone.maxstay_min ?? "—"} min</span>
                  </div>
                  <div>
                    <span className="k">Distance</span> <span className="v">{toFixed1(selectedZone.distance_m)} m</span>
                  </div>
                </div>
              ) : (
                <div className="smallMuted">Clique une zone sur la carte ou dans la liste.</div>
              )}
            </div>

            <div className="panelSection">
              <div className="panelTitle">Puis-je me garer ici ?</div>
              <div className="smallMuted">Basé sur ta position actuelle et les règles connues.</div>
              <button
                className="btn"
                onClick={() => {
                  if (!userPos) return;
                  void checkParkingNow(userPos);
                }}
                disabled={!userPos}
              >
                Vérifier maintenant
              </button>
              {checkError ? <div className="errorSmall">{checkError}</div> : null}
              {checkResult ? (
                <div className="details" style={{ marginTop: 10 }}>
                  <div>
                    <span className="k">Statut</span> <span className="v">{String(checkResult.status)}</span>
                  </div>
                  <div>
                    <span className="k">Autorisé</span>{" "}
                    <span className="v">{checkResult.allowed === null ? "inconnu" : checkResult.allowed ? "oui" : "non"}</span>
                  </div>
                  {checkResult.zone ? (
                    <div>
                      <span className="k">Zone</span>{" "}
                      <span className="v">
                        L{checkResult.zone.layer} · {checkResult.zone.source} · confiance {checkResult.zone.confidence ?? "—"}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="panelSection">
              <div className="panelTitle">Navigation</div>
              {routeError ? <div className="errorSmall">{routeError}</div> : null}
              {routeSteps?.length ? (
                <div className="steps">
                  {routeSteps.slice(0, 25).map((s, idx) => (
                    <div key={idx} className="step">
                      <div className="stepTitle">
                        {s.maneuver.type}
                        {s.maneuver.modifier ? ` (${s.maneuver.modifier})` : ""} · {Math.round(s.distance)} m
                      </div>
                      <div className="stepSub">{s.name || "—"}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="smallMuted">Sélectionne un parking dans “Top 5” pour afficher un trajet.</div>
              )}
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
