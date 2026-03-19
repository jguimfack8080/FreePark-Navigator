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

function formatDistanceKm(meters: number | null) {
  if (meters === null || !Number.isFinite(meters)) return "—";
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds: number | null) {
  if (seconds === null || !Number.isFinite(seconds)) return "—";
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h <= 0) return `${m} min`;
  return `${h} h ${m} min`;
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
  const userHeadingRotateElRef = useRef<HTMLDivElement | null>(null);
  const userHeadingArrowElRef = useRef<HTMLDivElement | null>(null);
  const userHeadingVisualDegRef = useRef<number>(0);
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
  const [userHeadingDeg, setUserHeadingDeg] = useState<number | null>(null);
  const userHeadingDegRef = useRef<number | null>(null);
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
  const [showFree, setShowFree] = useState(true);
  const [showPaid, setShowPaid] = useState(false);
  const [topLimit, setTopLimit] = useState(5);
  const [selectedZone, setSelectedZone] = useState<ZoneProperties | null>(null);
  const [selectedZoneAddress, setSelectedZoneAddress] = useState<string | null>(null);
  const [selectedZoneAddressLoading, setSelectedZoneAddressLoading] = useState(false);
  const [checkResult, setCheckResult] = useState<any | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);

  const [routeGeoJson, setRouteGeoJson] = useState<any | null>(null);
  const [routeSteps, setRouteSteps] = useState<RouteStep[] | null>(null);
  const [routeTotalM, setRouteTotalM] = useState<number | null>(null);
  const [routeTotalS, setRouteTotalS] = useState<number | null>(null);
  const [routeRemainingM, setRouteRemainingM] = useState<number | null>(null);
  const [routeRemainingS, setRouteRemainingS] = useState<number | null>(null);
  const [routeEtaMs, setRouteEtaMs] = useState<number | null>(null);
  const routeCoordsRef = useRef<LonLat[] | null>(null);
  const routeCumDistRef = useRef<number[] | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [mode3d, setMode3d] = useState(false);
  const [panelOpen, setPanelOpen] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.innerWidth >= 860;
  });

  function normalize360(deg: number) {
    const v = deg % 360;
    return v < 0 ? v + 360 : v;
  }

  function nextVisualAngle(fromDeg: number, toDeg: number) {
    const from = normalize360(fromDeg);
    const to = normalize360(toDeg);
    const delta = ((to - from + 540) % 360) - 180;
    return fromDeg + delta;
  }

  useEffect(() => {
    if (!showFree && !showPaid) {
      setShowFree(true);
    }
  }, [showFree, showPaid]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => {
      if (window.innerWidth >= 860) {
        setPanelOpen(true);
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    userPosRef.current = userPos;
  }, [userPos]);

  useEffect(() => {
    userHeadingDegRef.current = userHeadingDeg;
  }, [userHeadingDeg]);

  useEffect(() => {
    if (!routeGeoJson || !userPos) {
      setRouteRemainingM(null);
      setRouteRemainingS(null);
      setRouteEtaMs(null);
      return;
    }
    const coords = routeCoordsRef.current;
    const cum = routeCumDistRef.current;
    if (!coords || !cum || coords.length < 2 || cum.length !== coords.length) return;
    const totalM = routeTotalM ?? cum[cum.length - 1];
    const totalS =
      routeTotalS ??
      (routeSteps?.reduce((acc, s) => (Number.isFinite(s.duration) ? acc + s.duration : acc), 0) ?? null);

    const R = 6378137;
    const lat0 = (userPos.lat * Math.PI) / 180;
    const cosLat0 = Math.cos(lat0);
    const lon0 = userPos.lon;
    const lat0Deg = userPos.lat;

    function xy(p: LonLat) {
      const dLon = ((p.lon - lon0) * Math.PI) / 180;
      const dLat = ((p.lat - lat0Deg) * Math.PI) / 180;
      return { x: dLon * cosLat0 * R, y: dLat * R };
    }

    let bestAlong = 0;
    let bestD2 = Number.POSITIVE_INFINITY;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = xy(coords[i]);
      const b = xy(coords[i + 1]);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const denom = dx * dx + dy * dy;
      if (denom <= 1e-9) continue;
      const t = Math.max(0, Math.min(1, (-a.x * dx - a.y * dy) / denom));
      const px = a.x + t * dx;
      const py = a.y + t * dy;
      const d2 = px * px + py * py;
      if (d2 < bestD2) {
        bestD2 = d2;
        const segLen = cum[i + 1] - cum[i];
        bestAlong = cum[i] + Math.max(0, Math.min(1, t)) * segLen;
      }
    }

    const remainingM = Math.max(0, Math.min(totalM, totalM - bestAlong));
    const remainingS = totalM > 0 && totalS !== null ? Math.max(0, Math.round(totalS * (remainingM / totalM))) : null;
    setRouteRemainingM(remainingM);
    setRouteRemainingS(remainingS);
    setRouteEtaMs(remainingS === null ? null : Date.now() + remainingS * 1000);
  }, [routeGeoJson, routeTotalM, routeTotalS, routeSteps, userPos]);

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

          const gpsHeading = pos.coords.heading;
          const speed = pos.coords.speed;
          const gpsOk = Number.isFinite(gpsHeading) && (Number.isFinite(speed) ? Number(speed) : 0) > 0.5;
          const headingNow = gpsOk ? normalize360(Number(gpsHeading)) : null;
          if (headingNow !== null) {
            setUserHeadingDeg(headingNow);
          }

          const map = mapRef.current;
          if (map) {
            const src = map.getSource("user") as maplibregl.GeoJSONSource | undefined;
            src?.setData({
              type: "FeatureCollection",
              features: [{ type: "Feature", geometry: { type: "Point", coordinates: [next.lon, next.lat] }, properties: {} }],
            });

            if (followUser) {
              const navActive = Boolean(routeGeoJson && routeSteps?.length);
              const bearing = navActive ? (headingNow ?? userHeadingDegRef.current) : null;
              if (bearing !== null && Number.isFinite(bearing)) {
                map.easeTo({ center: [next.lon, next.lat], zoom: Math.max(map.getZoom(), 14), bearing, duration: 350 });
              } else {
                map.easeTo({ center: [next.lon, next.lat], zoom: Math.max(map.getZoom(), 14), duration: 400 });
              }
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
          setUserHeadingDeg(null);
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
    if (!geolocEnabled) return;
    let active = true;

    function setFromDeviceHeading(deg: number) {
      if (!active) return;
      if (!Number.isFinite(deg)) return;
      setUserHeadingDeg(normalize360(deg));
    }

    const handler = (ev: DeviceOrientationEvent) => {
      const anyEv = ev as any;
      const iosHeading = typeof anyEv.webkitCompassHeading === "number" ? Number(anyEv.webkitCompassHeading) : null;
      if (iosHeading !== null && Number.isFinite(iosHeading)) {
        setFromDeviceHeading(iosHeading);
        return;
      }
      if (typeof ev.alpha === "number" && Number.isFinite(ev.alpha)) {
        setFromDeviceHeading(360 - Number(ev.alpha));
      }
    };

    window.addEventListener("deviceorientationabsolute", handler as any, true);
    window.addEventListener("deviceorientation", handler as any, true);

    return () => {
      active = false;
      window.removeEventListener("deviceorientationabsolute", handler as any, true);
      window.removeEventListener("deviceorientation", handler as any, true);
    };
  }, [geolocEnabled]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!userPos) {
      userMarkerRef.current?.remove();
      userMarkerRef.current = null;
      userHeadingRotateElRef.current = null;
      userHeadingArrowElRef.current = null;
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
      el.style.width = "28px";
      el.style.height = "28px";
      el.style.position = "relative";
      el.style.cursor = "pointer";

      const rot = document.createElement("div");
      rot.style.width = "28px";
      rot.style.height = "28px";
      rot.style.position = "absolute";
      rot.style.left = "0";
      rot.style.top = "0";
      rot.style.transformOrigin = "50% 50%";
      rot.style.transition = "transform 120ms linear";

      const dot = document.createElement("div");
      dot.style.width = "14px";
      dot.style.height = "14px";
      dot.style.borderRadius = "50%";
      dot.style.background = "#d32f2f";
      dot.style.border = "2px solid #ffffff";
      dot.style.boxShadow = "0 0 0 2px rgba(211,47,47,0.35)";
      dot.style.position = "absolute";
      dot.style.left = "50%";
      dot.style.top = "50%";
      dot.style.transform = "translate(-50%, -50%)";

      const arrow = document.createElement("div");
      arrow.style.position = "absolute";
      arrow.style.left = "50%";
      arrow.style.top = "2px";
      arrow.style.transform = "translateX(-50%)";
      arrow.style.width = "0";
      arrow.style.height = "0";
      arrow.style.borderLeft = "6px solid transparent";
      arrow.style.borderRight = "6px solid transparent";
      arrow.style.borderBottom = "12px solid rgba(13,71,161,0.95)";
      arrow.style.filter = "drop-shadow(0 1px 1px rgba(0,0,0,0.25))";
      arrow.style.opacity = "0";

      rot.appendChild(arrow);
      rot.appendChild(dot);
      el.appendChild(rot);

      userHeadingRotateElRef.current = rot;
      userHeadingArrowElRef.current = arrow;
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
    const rot = userHeadingRotateElRef.current;
    const arrow = userHeadingArrowElRef.current;
    if (!rot || !arrow) return;
    if (userHeadingDeg === null || !Number.isFinite(userHeadingDeg)) {
      arrow.style.opacity = "0";
      return;
    }
    arrow.style.opacity = "1";
    const next = nextVisualAngle(userHeadingVisualDegRef.current, userHeadingDeg);
    userHeadingVisualDegRef.current = next;
    rot.style.transform = `rotate(${next}deg)`;
  }, [userHeadingDeg, styleEpoch]);

  useEffect(() => {
    if (!followUser) return;
    if (!routeGeoJson || !routeSteps?.length) return;
    if (!userPos) return;
    if (userHeadingDeg === null || !Number.isFinite(userHeadingDeg)) return;
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ center: [userPos.lon, userPos.lat], bearing: userHeadingDeg, duration: 250 });
  }, [followUser, routeGeoJson, routeSteps, userPos, userHeadingDeg]);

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

  const filteredZones = useMemo(() => {
    if (!zones) return null;
    if (showFree && showPaid) return zones;
    const features = (zones.features ?? []).filter((f) => {
      const fee = Boolean((f as any)?.properties?.fee);
      return (fee && showPaid) || (!fee && showFree);
    });
    return { ...zones, features };
  }, [zones, showFree, showPaid]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("parking-zones") as maplibregl.GeoJSONSource | undefined;
    if (!src) return;
    src.setData(filteredZones ?? { type: "FeatureCollection", features: [] });
  }, [filteredZones, styleEpoch]);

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

  useEffect(() => {
    setTopLimit(5);
  }, [dest]);

  useEffect(() => {
    if (!selectedZone || !filteredZones) return;
    const stillVisible = (filteredZones.features ?? []).some((f) => f.properties?.id === (selectedZone as any).id);
    if (stillVisible) return;
    setSelectedZone(null);
    setRouteGeoJson(null);
    setRouteSteps(null);
    setRouteError(null);
  }, [filteredZones, selectedZone]);

  useEffect(() => {
    setCheckResult(null);
    setCheckError(null);
  }, [userPos]);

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
      setRouteTotalM(null);
      setRouteTotalS(null);
      setRouteRemainingM(null);
      setRouteRemainingS(null);
      setRouteEtaMs(null);
      routeCoordsRef.current = null;
      routeCumDistRef.current = null;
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
      setRouteTotalM(null);
      setRouteTotalS(null);
      setRouteRemainingM(null);
      setRouteRemainingS(null);
      setRouteEtaMs(null);
      routeCoordsRef.current = null;
      routeCumDistRef.current = null;
      setRouteError("Route: réponse invalide");
      return;
    }
    lastRouteStartRef.current = start;
    setRouteGeoJson({ type: "FeatureCollection", features: [{ type: "Feature", geometry: geom, properties: {} }] });
    setRouteSteps(steps);

    const stepsDist = steps.reduce((acc, s) => (Number.isFinite(s.distance) ? acc + s.distance : acc), 0);
    const stepsDur = steps.reduce((acc, s) => (Number.isFinite(s.duration) ? acc + s.duration : acc), 0);
    const baseTotalM =
      typeof route?.distance === "number" && Number.isFinite(route.distance) ? Number(route.distance) : stepsDist > 0 ? stepsDist : null;
    const baseTotalS =
      typeof route?.duration === "number" && Number.isFinite(route.duration) ? Number(route.duration) : stepsDur > 0 ? stepsDur : null;
    setRouteTotalM(baseTotalM);
    setRouteTotalS(baseTotalS);
    setRouteRemainingM(baseTotalM);
    setRouteRemainingS(baseTotalS);
    setRouteEtaMs(baseTotalS === null ? null : Date.now() + baseTotalS * 1000);
    routeCoordsRef.current = null;
    routeCumDistRef.current = null;

    const coordsRaw = Array.isArray(geom?.coordinates) ? geom.coordinates : null;
    if (coordsRaw && coordsRaw.length >= 2) {
      const coords = coordsRaw
        .map((c: any) => (Array.isArray(c) && c.length >= 2 ? ({ lon: Number(c[0]), lat: Number(c[1]) } as LonLat) : null))
        .filter((p: LonLat | null): p is LonLat => Boolean(p && Number.isFinite(p.lat) && Number.isFinite(p.lon)));
      if (coords.length >= 2) {
        const cum: number[] = new Array(coords.length);
        cum[0] = 0;
        for (let i = 1; i < coords.length; i++) {
          cum[i] = cum[i - 1] + haversineMeters(coords[i - 1], coords[i]);
        }
        routeCoordsRef.current = coords;
        routeCumDistRef.current = cum;
        const totalM =
          baseTotalM !== null ? baseTotalM : cum[cum.length - 1];
        const totalS =
          baseTotalS !== null ? baseTotalS : null;
        setRouteTotalM(totalM);
        setRouteTotalS(totalS);
        const remainingM = totalM;
        const remainingS = totalS;
        setRouteRemainingM(remainingM);
        setRouteRemainingS(remainingS);
        setRouteEtaMs(remainingS === null ? null : Date.now() + remainingS * 1000);
      }
    }
  }

  async function checkParkingNow(pos: LonLat) {
    setCheckError(null);
    const params = new URLSearchParams();
    params.set("lat", String(pos.lat));
    params.set("lon", String(pos.lon));
    params.set("datetime", "now");
    params.set("radius_m", "250");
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
          <div className="titleLeft">
            <button
              className="hamburgerBtn"
              onClick={() => setPanelOpen((v) => !v)}
              aria-label={panelOpen ? "Fermer le menu" : "Ouvrir le menu"}
              aria-expanded={panelOpen}
              type="button"
            >
              <span className="hamburgerBar" />
              <span className="hamburgerBar" />
              <span className="hamburgerBar" />
            </button>
            <div className="title">FreePark Navigator</div>
          </div>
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
                try {
                  const D = (window as any).DeviceOrientationEvent;
                  const needsPermission = typeof D?.requestPermission === "function";
                  if (needsPermission) {
                    void D.requestPermission().catch(() => {});
                  }
                } catch {}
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

          {routeGeoJson ? (
            <div className="navHud" role="status" aria-live="polite">
              <div className="navHudRow">
                <div className="navHudItem">
                  <div className="navHudK">Restant</div>
                  <div className="navHudV">{formatDistanceKm(routeRemainingM ?? routeTotalM)}</div>
                </div>
                <div className="navHudItem">
                  <div className="navHudK">Durée</div>
                  <div className="navHudV">{formatDuration(routeRemainingS ?? routeTotalS)}</div>
                </div>
                <div className="navHudItem">
                  <div className="navHudK">Arrivée</div>
                  <div className="navHudV">
                    {routeEtaMs
                      ? new Date(routeEtaMs).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
                      : "—"}
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {panelOpen ? (
            <button className="sidePanelBackdrop" onClick={() => setPanelOpen(false)} aria-label="Fermer le panneau" type="button" />
          ) : null}

          <aside className={`sidePanel ${panelOpen ? "sidePanelOpen" : ""}`}>
            <div className="sidePanelHeader">
              <div className="sidePanelHeaderTitle">Menu</div>
              <button className="btn" style={{ padding: "6px 8px", fontSize: 12 }} onClick={() => setPanelOpen(false)} type="button">
                Fermer
              </button>
            </div>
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
              <div className="panelTitle">Parkings (plus proches)</div>
              {dest ? (
                <div className="smallMuted">Autour de: {dest.label}</div>
              ) : (
                <div className="smallMuted">Sélectionne une destination (ou utilise “Vérifier maintenant” pour charger autour de toi).</div>
              )}
              {dest ? (
                <div className="layerGrid" style={{ marginTop: 8, marginBottom: 8 }}>
                  <label className="layerToggle">
                    <input
                      type="checkbox"
                      checked={showFree}
                      onChange={(e) => {
                        setShowFree(e.target.checked);
                      }}
                    />
                    <span>Gratuit</span>
                  </label>
                  <label className="layerToggle">
                    <input
                      type="checkbox"
                      checked={showPaid}
                      onChange={(e) => {
                        setShowPaid(e.target.checked);
                      }}
                    />
                    <span>Payant</span>
                  </label>
                </div>
              ) : null}
              {dest ? (
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 8 }}>
                  <div className="smallMuted" style={{ marginBottom: 0 }}>
                    Affichés: {Math.min(topLimit, filteredZones?.features?.length ?? 0)} / {filteredZones?.features?.length ?? 0}
                  </div>
                  {filteredZones?.features?.length && filteredZones.features.length > 5 ? (
                    <>
                      <button
                        className="btn"
                        style={{ padding: "4px 8px", fontSize: 12 }}
                        onClick={() => setTopLimit((v) => Math.min(v + 5, filteredZones.features.length))}
                        disabled={topLimit >= filteredZones.features.length}
                      >
                        Voir plus
                      </button>
                      <button
                        className="btn"
                        style={{ padding: "4px 8px", fontSize: 12 }}
                        onClick={() => setTopLimit(5)}
                        disabled={topLimit <= 5}
                      >
                        Réduire
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
              <div className="list">
                {(filteredZones?.features ?? []).slice(0, topLimit).map((f) => (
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
                  if (!dest) {
                    setDest({ label: "Ma position actuelle", pos: userPos });
                    setFollowUser(true);
                    void loadZones(userPos);
                  }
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
                  {checkResult.reason ? (
                    <div>
                      <span className="k">Raison</span> <span className="v">{String(checkResult.reason)}</span>
                    </div>
                  ) : null}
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
              {routeGeoJson ? (
                <div className="navSummary">
                  <div className="navSummaryRow">
                    <div className="navSummaryItem">
                      <div className="navSummaryK">Restant</div>
                      <div className="navSummaryV">{formatDistanceKm(routeRemainingM ?? routeTotalM)}</div>
                    </div>
                    <div className="navSummaryItem">
                      <div className="navSummaryK">Durée</div>
                      <div className="navSummaryV">{formatDuration(routeRemainingS ?? routeTotalS)}</div>
                    </div>
                    <div className="navSummaryItem">
                      <div className="navSummaryK">Arrivée</div>
                      <div className="navSummaryV">
                        {routeEtaMs
                          ? new Date(routeEtaMs).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })
                          : "—"}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}
              {routeSteps?.length ? (
                <div className="steps">
                  {routeSteps.slice(0, 25).map((s, idx) => (
                    <div key={idx} className="step">
                      <div className="stepTitle">
                        {s.maneuver.type}
                        {s.maneuver.modifier ? ` (${s.maneuver.modifier})` : ""} · {Math.round(s.distance)} m
                      </div>
                      <div className="stepSub">
                        {s.name || "—"} · {formatDuration(s.duration)}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="smallMuted">Sélectionne un parking dans “Parkings (plus proches)” pour afficher un trajet.</div>
              )}
            </div>

            <div className="panelSection">
              <div className="panelTitle">FAQ / Aide</div>
              <div className="smallMuted">Tout ce qu’il faut pour utiliser FreePark Navigator sans blocage.</div>

              <details className="faqItem">
                <summary>Comment démarrer rapidement ?</summary>
                <div className="faqBody">
                  <div>1) Clique “Activer la géolocalisation”.</div>
                  <div>2) Clique “Vérifier maintenant” pour charger des parkings autour de toi.</div>
                  <div>3) Choisis un parking dans “Parkings (plus proches)” pour voir ses détails et lancer la navigation.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Comment rechercher une destination ?</summary>
                <div className="faqBody">
                  <div>Utilise le champ “Rechercher une destination (Allemagne)…”.</div>
                  <div>Choisis une suggestion : la carte se centre et charge les parkings autour de la destination.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Comment filtrer Gratuit / Payant ?</summary>
                <div className="faqBody">
                  <div>Dans “Parkings (plus proches)”, utilise les options “Gratuit” et “Payant”.</div>
                  <div>Par défaut, seul “Gratuit” est activé (objectif FreePark Navigator).</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>À quoi servent “Confiance” et “Rayon” ?</summary>
                <div className="faqBody">
                  <div>Confiance : filtre la qualité estimée des données (plus haut = plus strict).</div>
                  <div>Rayon : distance autour de la destination (ou de ta position si tu utilises “Vérifier maintenant”).</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Que signifient L1, L2, L3, L4 (les couches) ?</summary>
                <div className="faqBody">
                  <div>Les couches sont des “familles” de données affichées sur la carte. Tu peux les activer/désactiver dans “Couches”.</div>
                  <div>L1 · Parkings officiels : parkings identifiés (ex: parkings publics/privés ouverts, parkings dédiés).</div>
                  <div>L2 · Voirie : possibilités de stationnement le long des rues (stationnement sur chaussée / bordure), selon les infos disponibles.</div>
                  <div>L3 · Zones résidentielles/30 : zones de circulation apaisée (résidentiel, 30 km/h) où les règles peuvent être différentes selon la commune.</div>
                  <div>L4 · Règles municipales : règles plus “locales” (données municipales / réglementations) quand elles sont disponibles.</div>
                  <div>Une zone peut apparaître dans plusieurs couches ou se superposer à une autre : utilise “Détails” (Layer, Source, Ville, Confiance, Payant) pour comprendre l’origine.</div>
                  <div>Conseil : si tu veux maximiser les chances de trouver une place, active plusieurs couches et baisse un peu “Confiance”.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Pourquoi je ne vois aucun parking ?</summary>
                <div className="faqBody">
                  <div>Vérifie d’abord :</div>
                  <div>- tu as sélectionné une destination, ou tu as cliqué “Vérifier maintenant”</div>
                  <div>- le Rayon n’est pas trop faible</div>
                  <div>- la Confiance n’est pas trop élevée</div>
                  <div>- au moins une couche (Layer 1–4) est activée</div>
                  <div>Si la base locale ne contient rien, l’app peut utiliser un fallback OpenStreetMap (Overpass) selon la zone.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Que signifie “Puis-je me garer ici ?” ?</summary>
                <div className="faqBody">
                  <div>Ce bouton évalue ta position actuelle et retourne un statut :</div>
                  <div>- free : autorisé</div>
                  <div>- paid_now : payant maintenant</div>
                  <div>- forbidden : interdit</div>
                  <div>- unknown : info insuffisante</div>
                  <div>Quand c’est “unknown”, la raison est affichée pour comprendre le blocage.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Comment lancer la navigation ?</summary>
                <div className="faqBody">
                  <div>1) Active la géolocalisation.</div>
                  <div>2) Clique un parking dans la liste.</div>
                  <div>3) Le trajet et les étapes apparaissent dans “Navigation”.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Pourquoi la direction (flèche) ne tourne pas ?</summary>
                <div className="faqBody">
                  <div>La direction peut venir du GPS (en mouvement) et/ou du compas.</div>
                  <div>Sur iPhone, le compas peut demander une permission : réessaie “Activer la géolocalisation”.</div>
                  <div>Si tu es immobile, le GPS peut ne pas fournir de direction : oriente le téléphone ou commence à bouger.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>Comment copier une adresse ?</summary>
                <div className="faqBody">
                  <div>Dans “Détails”, l’adresse est affichée et le bouton “Copier” la met dans le presse‑papiers.</div>
                </div>
              </details>

              <details className="faqItem">
                <summary>2D / 3D : comment ça marche ?</summary>
                <div className="faqBody">
                  <div>Le bouton 2D/3D fonctionne uniquement avec le fond Vector.</div>
                  <div>Le fond Raster est utile si le vector pose problème sur certains appareils.</div>
                </div>
              </details>
            </div>
          </aside>
        </div>
      </main>
    </div>
  );
}
