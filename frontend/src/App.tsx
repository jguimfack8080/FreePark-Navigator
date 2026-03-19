import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import cspWorkerUrl from "maplibre-gl/dist/maplibre-gl-csp-worker.js?url";

(maplibregl as any).setWorkerUrl?.(cspWorkerUrl);

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? "http://localhost:8000";
const VECTOR_STYLE_URL = "https://tiles.openfreemap.org/styles/bright";
const OSM_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: { osm: { type: "raster", tiles: ["https://a.tile.openstreetmap.org/{z}/{x}/{y}.png"], tileSize: 256, attribution: "© OpenStreetMap contributors" } },
  layers: [
    { id: "background", type: "background", paint: { "background-color": "#f2f2f2" } },
    { id: "osm", type: "raster", source: "osm" },
  ],
};

// ── Types ────────────────────────────────────────────────────────
type LonLat = { lon: number; lat: number };
type SearchResult = { display_name?: string; lat?: string; lon?: string; type?: string; class?: string | null; address?: Record<string, unknown> };
type ZoneProperties = {
  id: number; source: string; layer: number; geom_type: string | null; parking_type: string | null; side: string | null;
  fee: boolean; access: string | null; capacity: number | null; maxstay_min: number | null;
  is_residents: boolean; is_disabled: boolean; confidence: number | null;
  city: string | null; country: string | null; centroid_lat: number | null; centroid_lon: number | null; distance_m: number | null;
};
type Geometry = any;
type FeatureCollection = { type: "FeatureCollection"; features: Array<{ type: "Feature"; geometry: Geometry; properties: ZoneProperties }> };
type RouteStep = { distance: number; duration: number; name: string; maneuver: { type: string; modifier?: string } };

// ── SVG Icons ────────────────────────────────────────────────────
const Ic = {
  Search:    () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>,
  Pin:       () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>,
  Target:    () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/></svg>,
  Copy:      () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg>,
  Map:       () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" x2="9" y1="3" y2="18"/><line x1="15" x2="15" y1="6" y2="21"/></svg>,
  Menu:      () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="18" y2="18"/></svg>,
  X:         () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>,
  Check:     () => <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>,
  Warn:      () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>,
  Layers:    () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>,
  /** Small parking icon for panel titles */
  Parking:   () => <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 17V7h4a3 3 0 0 1 0 6H9"/></svg>,
  ParkingLg: ({ size = 22 }: { size?: number }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M10 17V7h4.2a3.2 3.2 0 0 1 0 6.4H10" />
    </svg>
  ),
  Route:     () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>,
  Help:      () => <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/></svg>,
  ThreeD:    () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>,
  Germany:   () => <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>,
};

// ── Helpers ──────────────────────────────────────────────────────
function toFixed1(v: number | null | undefined) { return v === null || v === undefined ? "—" : v.toFixed(1); }
function formatDistanceKm(m: number | null) {
  if (m === null || !Number.isFinite(m)) return "—";
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
}
function formatDuration(s: number | null) {
  if (s === null || !Number.isFinite(s)) return "—";
  const sec = Math.max(0, Math.round(s)), h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
  return h <= 0 ? `${m} min` : `${h} h ${m} min`;
}
function haversineMeters(a: LonLat, b: LonLat) {
  const R = 6371000, dLat = ((b.lat - a.lat) * Math.PI) / 180, dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180, lat2 = (b.lat * Math.PI) / 180;
  return 2 * R * Math.atan2(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2), Math.sqrt(1 - (Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2)));
}
function accuracyCirclePolygon(center: LonLat, radiusM: number, steps = 64): Geometry {
  const R = 6378137, latRad = (center.lat * Math.PI) / 180, coords: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    coords.push([center.lon + (radiusM * Math.cos(t) / (R * Math.cos(latRad))) * (180 / Math.PI), center.lat + (radiusM * Math.sin(t) / R) * (180 / Math.PI)]);
  }
  return { type: "Polygon", coordinates: [coords] };
}
function parseLonLat(r: SearchResult): LonLat | null {
  const lat = Number(r.lat), lon = Number(r.lon);
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
}

// ── Constants ────────────────────────────────────────────────────
const LAYER_COLORS: Record<number, string>  = { 1: "#15803d", 2: "#1d4ed8", 3: "#7c3aed", 4: "#c2410c" };
const MAP_COLORS:   Record<number, string>  = { 1: "#16a34a", 2: "#2563eb", 3: "#8b5cf6", 4: "#ea580c" };
const LAYER_LABELS: Record<number, string>  = { 1: "Parkings officiels", 2: "Voirie", 3: "Zones résidentielles", 4: "Règles municipales" };

export function App() {
  // ── State ──────────────────────────────────────────────────────
  const [health, setHealth]           = useState<{ status: string; db: string } | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  const mapContainerId = useMemo(() => "map", []);
  const mapRef                  = useRef<maplibregl.Map | null>(null);
  const popupRef                = useRef<maplibregl.Popup | null>(null);
  const userPopupRef            = useRef<maplibregl.Popup | null>(null);
  const userMarkerRef           = useRef<maplibregl.Marker | null>(null);
  const userHeadingRotateElRef  = useRef<HTMLDivElement | null>(null);
  const userHeadingArrowElRef   = useRef<HTMLDivElement | null>(null);
  const userHeadingVisualDegRef = useRef<number>(0);
  const destMarkerRef           = useRef<maplibregl.Marker | null>(null);
  const geolocWatchIdRef        = useRef<number | null>(null);
  const lastRouteStartRef       = useRef<LonLat | null>(null);
  const lastFitUserDestKeyRef   = useRef<string | null>(null);
  const userPosRef              = useRef<LonLat | null>(null);

  const [baseMap, setBaseMap]       = useState<"vector" | "raster">("vector");
  const [styleEpoch, setStyleEpoch] = useState(0);
  const [mapErrors, setMapErrors]   = useState<string[]>([]);

  const [geolocEnabled, setGeolocEnabled] = useState(false);
  const [followUser, setFollowUser]       = useState(true);
  const [userPos, setUserPos]             = useState<LonLat | null>(null);
  const [userAccuracyM, setUserAccuracyM] = useState<number | null>(null);
  const [userHeadingDeg, setUserHeadingDeg]   = useState<number | null>(null);
  const userHeadingDegRef = useRef<number | null>(null);
  const [geolocError, setGeolocError] = useState<string | null>(null);

  // map-popup address (on marker click)
  const [userAddress, setUserAddress]           = useState<string | null>(null);
  const [userAddressLoading, setUserAddressLoading] = useState(false);
  const [userAddressOpen, setUserAddressOpen]   = useState(false);

  // panel address (auto-fetched)
  const [myAddress, setMyAddress]             = useState<string | null>(null);
  const [myAddressLoading, setMyAddressLoading] = useState(false);

  const [dest, setDest] = useState<{ label: string; pos: LonLat } | null>(null);
  const [query, setQuery]           = useState("");
  const [suggestions, setSuggestions] = useState<SearchResult[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);

  const [zones, setZones]           = useState<FeatureCollection | null>(null);
  const [zonesError, setZonesError] = useState<string | null>(null);
  const [minConfidence, setMinConfidence] = useState(50);
  const [radiusM, setRadiusM]             = useState(500);
  const [layersEnabled, setLayersEnabled] = useState<Record<number, boolean>>({ 1: true, 2: true, 3: true, 4: true });
  const [showFree, setShowFree] = useState(true);
  const [showPaid, setShowPaid] = useState(false);
  const [topLimit, setTopLimit] = useState(5);

  const [selectedZone, setSelectedZone]                     = useState<ZoneProperties | null>(null);
  const [selectedZoneAddress, setSelectedZoneAddress]       = useState<string | null>(null);
  const [selectedZoneAddressLoading, setSelectedZoneAddressLoading] = useState(false);
  const [checkResult, setCheckResult] = useState<any | null>(null);
  const [checkError, setCheckError]   = useState<string | null>(null);

  const [routeGeoJson, setRouteGeoJson] = useState<any | null>(null);
  const [routeSteps, setRouteSteps]     = useState<RouteStep[] | null>(null);
  const [routeTotalM, setRouteTotalM]   = useState<number | null>(null);
  const [routeTotalS, setRouteTotalS]   = useState<number | null>(null);
  const [routeRemainingM, setRouteRemainingM] = useState<number | null>(null);
  const [routeRemainingS, setRouteRemainingS] = useState<number | null>(null);
  const [routeEtaMs, setRouteEtaMs]           = useState<number | null>(null);
  const routeCoordsRef  = useRef<LonLat[] | null>(null);
  const routeCumDistRef = useRef<number[] | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [mode3d, setMode3d]         = useState(false);

  const [panelOpen, setPanelOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 860 : true
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // ── Utils ──────────────────────────────────────────────────────
  function normalize360(d: number) { const v = d % 360; return v < 0 ? v + 360 : v; }
  function nextVisualAngle(from: number, to: number) {
    const a = normalize360(from), b = normalize360(to), delta = ((b - a + 540) % 360) - 180;
    return from + delta;
  }
  async function copyText(text: string, key: string) {
    try { await navigator.clipboard?.writeText(text); setCopiedKey(key); setTimeout(() => setCopiedKey(null), 2200); } catch { /* ignore */ }
  }

  // ── Guards ─────────────────────────────────────────────────────
  useEffect(() => { if (!showFree && !showPaid) setShowFree(true); }, [showFree, showPaid]);

  useEffect(() => {
    const onResize = () => { if (window.innerWidth >= 860) setPanelOpen(true); };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => { userPosRef.current = userPos; }, [userPos]);
  useEffect(() => { userHeadingDegRef.current = userHeadingDeg; }, [userHeadingDeg]);

  // ── Auto-fetch address for panel display (debounced 2s) ────────
  useEffect(() => {
    if (!userPos) { setMyAddress(null); setMyAddressLoading(false); return; }
    const ctrl = new AbortController();
    setMyAddressLoading(true);
    const t = window.setTimeout(async () => {
      try {
        const r = await fetch(`${API_BASE_URL}/api/v1/reverse?lat=${encodeURIComponent(userPos.lat)}&lon=${encodeURIComponent(userPos.lon)}`, { signal: ctrl.signal });
        if (!r.ok) { setMyAddress(null); return; }
        const d = await r.json() as { display_name?: string };
        setMyAddress(d.display_name ?? null);
      } catch (e: unknown) {
        if (!(e instanceof DOMException && e.name === "AbortError")) setMyAddress(null);
      } finally { setMyAddressLoading(false); }
    }, 2000);
    return () => { window.clearTimeout(t); ctrl.abort(); };
  }, [userPos]);

  // ── Remaining route distance ───────────────────────────────────
  useEffect(() => {
    if (!routeGeoJson || !userPos) { setRouteRemainingM(null); setRouteRemainingS(null); setRouteEtaMs(null); return; }
    const coords = routeCoordsRef.current, cum = routeCumDistRef.current;
    if (!coords || !cum || coords.length < 2 || cum.length !== coords.length) return;
    const totalM = routeTotalM ?? cum[cum.length - 1];
    const totalS = routeTotalS ?? (routeSteps?.reduce((a, s) => Number.isFinite(s.duration) ? a + s.duration : a, 0) ?? null);
    const R = 6378137, lat0 = (userPos.lat * Math.PI) / 180, cosLat0 = Math.cos(lat0), lon0 = userPos.lon, lat0Deg = userPos.lat;
    const xy = (p: LonLat) => ({ x: ((p.lon - lon0) * Math.PI / 180) * cosLat0 * R, y: ((p.lat - lat0Deg) * Math.PI / 180) * R });
    let bestAlong = 0, bestD2 = Infinity;
    for (let i = 0; i < coords.length - 1; i++) {
      const a = xy(coords[i]), b = xy(coords[i + 1]), dx = b.x - a.x, dy = b.y - a.y, denom = dx * dx + dy * dy;
      if (denom <= 1e-9) continue;
      const t = Math.max(0, Math.min(1, (-a.x * dx - a.y * dy) / denom)), px = a.x + t * dx, py = a.y + t * dy, d2 = px * px + py * py;
      if (d2 < bestD2) { bestD2 = d2; bestAlong = cum[i] + Math.max(0, Math.min(1, t)) * (cum[i + 1] - cum[i]); }
    }
    const remM = Math.max(0, Math.min(totalM, totalM - bestAlong));
    const remS = totalM > 0 && totalS !== null ? Math.max(0, Math.round(totalS * (remM / totalM))) : null;
    setRouteRemainingM(remM); setRouteRemainingS(remS);
    setRouteEtaMs(remS === null ? null : Date.now() + remS * 1000);
  }, [routeGeoJson, routeTotalM, routeTotalS, routeSteps, userPos]);

  // ── Map initialisation ─────────────────────────────────────────
  useEffect(() => {
    const map = new maplibregl.Map({
      container: mapContainerId,
      style: baseMap === "vector" ? VECTOR_STYLE_URL : OSM_RASTER_STYLE,
      center: [10.4515, 51.1657], zoom: 4.8,
      canvasContextAttributes: { antialias: true },
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    map.on("error", (e) => {
      const err = e.error as any;
      setMapErrors(prev => [String(err?.message ?? err ?? "Erreur carte"), ...prev].slice(0, 6));
    });
    mapRef.current = map;

    function ensureOverlayLayers() {
      if (!map.getSource("user-accuracy")) map.addSource("user-accuracy", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      if (!map.getLayer("user-accuracy-fill")) map.addLayer({ id: "user-accuracy-fill", type: "fill", source: "user-accuracy", paint: { "fill-color": "#2563eb", "fill-opacity": 0.10 } }, map.getLayer("user-dot") ? "user-dot" : undefined);
      if (!map.getLayer("user-accuracy-line")) map.addLayer({ id: "user-accuracy-line", type: "line", source: "user-accuracy", paint: { "line-color": "#2563eb", "line-width": 1.5, "line-opacity": 0.3 } }, map.getLayer("user-dot") ? "user-dot" : undefined);
      if (!map.getSource("user")) map.addSource("user", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      if (!map.getLayer("user-dot")) map.addLayer({ id: "user-dot", type: "circle", source: "user", paint: { "circle-radius": 7, "circle-color": "#16a34a", "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
      if (!map.getSource("destination")) map.addSource("destination", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      if (!map.getLayer("destination-dot")) map.addLayer({ id: "destination-dot", type: "circle", source: "destination", paint: { "circle-radius": 7, "circle-color": "#dc2626", "circle-stroke-width": 2, "circle-stroke-color": "#ffffff" } });
      if (!map.getSource("parking-zones")) map.addSource("parking-zones", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      for (const l of [1, 2, 3, 4]) {
        const c = MAP_COLORS[l];
        if (!map.getLayer(`pz-${l}-fill`))  map.addLayer({ id: `pz-${l}-fill`,  type: "fill",   source: "parking-zones", filter: ["all", ["==", ["get", "layer"], l], ["==", ["geometry-type"], "Polygon"]],    paint: { "fill-color": c, "fill-opacity": 0.20 } });
        if (!map.getLayer(`pz-${l}-line`))  map.addLayer({ id: `pz-${l}-line`,  type: "line",   source: "parking-zones", filter: ["all", ["==", ["get", "layer"], l], ["==", ["geometry-type"], "LineString"]], paint: { "line-color": c, "line-width": 4, "line-opacity": 0.70 } });
        if (!map.getLayer(`pz-${l}-point`)) map.addLayer({ id: `pz-${l}-point`, type: "circle", source: "parking-zones", filter: ["all", ["==", ["get", "layer"], l], ["==", ["geometry-type"], "Point"]],      paint: { "circle-radius": 6, "circle-color": c, "circle-stroke-width": 1.5, "circle-stroke-color": "#ffffff" } });
      }
      if (!map.getSource("route")) map.addSource("route", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      if (!map.getLayer("route-line")) map.addLayer({ id: "route-line", type: "line", source: "route", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#2563eb", "line-width": 5, "line-opacity": 0.85 } });
    }

    map.on("style.load", () => { ensureOverlayLayers(); setStyleEpoch(v => v + 1); });
    map.on("load", () => {
      map.fitBounds([[5.866, 47.27], [15.041, 55.058]], { padding: 40, duration: 0 });
      map.on("dragstart", () => setFollowUser(false));
      map.on("zoomstart", () => setFollowUser(false));
      const clickLayers = [1, 2, 3, 4].flatMap(l => [`pz-${l}-fill`, `pz-${l}-line`, `pz-${l}-point`]);
      map.on("click", (e) => {
        const feat = map.queryRenderedFeatures(e.point, { layers: clickLayers })[0];
        if (!feat?.properties) { setSelectedZone(null); popupRef.current?.remove(); return; }
        const p = feat.properties as unknown as ZoneProperties;
        setSelectedZone(p);
        const cLat = p.centroid_lat === null ? null : Number(p.centroid_lat);
        const cLon = p.centroid_lon === null ? null : Number(p.centroid_lon);
        if (cLat !== null && cLon !== null && Number.isFinite(cLat) && Number.isFinite(cLon)) {
          map.easeTo({ center: [cLon, cLat], zoom: Math.max(map.getZoom(), 16), duration: 300 });
          const up = userPosRef.current;
          if (up) void buildRoute(up, { lat: cLat, lon: cLon });
          else setRouteError("Activez la géolocalisation pour calculer un itinéraire.");
        }
        const html = `<div style="font-family:'DM Sans',system-ui,sans-serif;font-size:13px;color:#111827;min-width:190px">
          <div style="font-weight:700;font-size:14px;margin-bottom:8px">Zone L${p.layer} · ${p.city ?? "Allemagne"}</div>
          <div style="margin-bottom:4px;color:#6b7280">Source : <span style="color:#111827">${p.source}</span></div>
          <div style="margin-bottom:4px;color:#6b7280">Confiance : <span style="color:#111827">${p.confidence ?? "—"}</span></div>
          <div style="margin-bottom:4px;color:#6b7280">Statut : <span style="font-weight:600;color:${p.fee ? "#b45309" : "#15803d"}">${p.fee ? "Payant" : "Gratuit"}</span></div>
          <div style="margin-bottom:4px;color:#6b7280">Durée max : <span style="color:#111827">${p.maxstay_min ?? "—"} min</span></div>
          <div style="color:#6b7280">Distance : <span style="color:#111827">${toFixed1(p.distance_m)} m</span></div>
        </div>`;
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "280px" }).setLngLat(e.lngLat).setHTML(html).addTo(map);
      });
    });
    return () => {
      geolocWatchIdRef.current = null; mapRef.current = null;
      popupRef.current?.remove(); popupRef.current = null;
      userMarkerRef.current?.remove(); userMarkerRef.current = null;
      destMarkerRef.current?.remove(); destMarkerRef.current = null;
      map.remove();
    };
  }, [mapContainerId]);

  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    setMapErrors([]);
    map.setStyle(baseMap === "vector" ? VECTOR_STYLE_URL : OSM_RASTER_STYLE as any);
    if (baseMap === "raster") setMode3d(false);
  }, [baseMap]);

  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`${API_BASE_URL}/api/v1/health`, { signal: ctrl.signal })
      .then(async r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
      .then(d => { setHealth(d); setHealthError(null); })
      .catch((e: unknown) => { if (!(e instanceof DOMException && e.name === "AbortError")) { setHealth(null); setHealthError(e instanceof Error ? e.message : "Erreur"); } });
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    for (const l of [1, 2, 3, 4]) {
      const vis = layersEnabled[l] ? "visible" : "none";
      for (const s of ["fill", "line", "point"]) { if (map.getLayer(`pz-${l}-${s}`)) map.setLayoutProperty(`pz-${l}-${s}`, "visibility", vis); }
    }
  }, [layersEnabled, styleEpoch]);

  useEffect(() => {
    (mapRef.current?.getSource("route") as maplibregl.GeoJSONSource | undefined)?.setData(routeGeoJson ?? { type: "FeatureCollection", features: [] });
  }, [routeGeoJson, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    const should3d = mode3d && baseMap === "vector";
    map.easeTo({ pitch: should3d ? 45 : 0, duration: 300 });
    if (!should3d) { if (map.getLayer("3d-buildings")) map.setLayoutProperty("3d-buildings", "visibility", "none"); return; }
    if (!map.isStyleLoaded()) return;
    const layers = map.getStyle().layers ?? [];
    let labelId: string | undefined;
    for (const l of layers) { if (l.type === "symbol" && (l.layout as any)?.["text-field"]) { labelId = l.id; break; } }
    const srcId = map.getSource("openmaptiles") ? "openmaptiles" : map.getSource("composite") ? "composite" : null;
    if (!srcId) return;
    try {
      if (!map.getLayer("3d-buildings")) {
        map.addLayer({ id: "3d-buildings", source: srcId, "source-layer": "building", type: "fill-extrusion", minzoom: 15, filter: ["!=", ["get", "hide_3d"], true], paint: { "fill-extrusion-color": ["interpolate", ["linear"], ["get", "render_height"], 0, "lightgray", 200, "royalblue", 400, "lightblue"], "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 15, 0, 16, ["coalesce", ["get", "render_height"], 0]], "fill-extrusion-base": ["step", ["zoom"], 0, 16, ["coalesce", ["get", "render_min_height"], 0]], "fill-extrusion-opacity": 0.75 } } as any, labelId);
      } else { map.setLayoutProperty("3d-buildings", "visibility", "visible"); }
    } catch { /* ignore */ }
  }, [mode3d, baseMap, styleEpoch]);

  useEffect(() => {
    if (!selectedZone) { setSelectedZoneAddress(null); setSelectedZoneAddressLoading(false); return; }
    const lat = selectedZone.centroid_lat === null ? null : Number(selectedZone.centroid_lat);
    const lon = selectedZone.centroid_lon === null ? null : Number(selectedZone.centroid_lon);
    if (!lat || !lon || !Number.isFinite(lat) || !Number.isFinite(lon)) { setSelectedZoneAddress(null); setSelectedZoneAddressLoading(false); return; }
    const ctrl = new AbortController();
    setSelectedZoneAddress(null); setSelectedZoneAddressLoading(true);
    fetch(`${API_BASE_URL}/api/v1/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`, { signal: ctrl.signal })
      .then(async r => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d: { display_name?: string }) => setSelectedZoneAddress(d.display_name ?? "Adresse indisponible."))
      .catch((e: unknown) => { if (!(e instanceof DOMException && e.name === "AbortError")) setSelectedZoneAddress("Adresse indisponible."); })
      .finally(() => setSelectedZoneAddressLoading(false));
    return () => ctrl.abort();
  }, [selectedZone]);

  useEffect(() => {
    if (!geolocEnabled) return;
    if (!("geolocation" in navigator)) { setGeolocError("Géolocalisation indisponible."); setGeolocEnabled(false); return; }
    if (geolocWatchIdRef.current !== null) return;
    const geo = (navigator as any).geolocation as Geolocation | undefined;
    if (!geo?.watchPosition) { setGeolocError("Géolocalisation indisponible."); setGeolocEnabled(false); return; }
    setGeolocError(null);
    geolocWatchIdRef.current = geo.watchPosition(
      (pos) => {
        const next = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        setUserPos(next);
        setUserAccuracyM(Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null);
        const gpsOk = Number.isFinite(pos.coords.heading) && (Number.isFinite(pos.coords.speed) ? Number(pos.coords.speed) : 0) > 0.5;
        const headingNow = gpsOk ? normalize360(Number(pos.coords.heading)) : null;
        if (headingNow !== null) setUserHeadingDeg(headingNow);
        const map = mapRef.current;
        if (map) {
          (map.getSource("user") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [next.lon, next.lat] }, properties: {} }] });
          if (followUser) {
            const bearing = (routeGeoJson && routeSteps?.length) ? (headingNow ?? userHeadingDegRef.current) : null;
            if (bearing !== null && Number.isFinite(bearing)) map.easeTo({ center: [next.lon, next.lat], zoom: Math.max(map.getZoom(), 14), bearing, duration: 350 });
            else map.easeTo({ center: [next.lon, next.lat], zoom: Math.max(map.getZoom(), 14), duration: 400 });
          }
        }
        if (routeGeoJson && routeSteps && lastRouteStartRef.current && haversineMeters(lastRouteStartRef.current, next) > 50 && selectedZone?.centroid_lat && selectedZone.centroid_lon) {
          void buildRoute(next, { lat: selectedZone.centroid_lat, lon: selectedZone.centroid_lon });
        }
      },
      (err) => {
        const code = typeof (err as any)?.code === "number" ? Number((err as any).code) : -1;
        setGeolocError(code === 1 ? "Permission refusée." : code === 2 ? "Position indisponible." : code === 3 ? "Délai dépassé." : "Erreur GPS.");
        setUserPos(null); setUserAccuracyM(null); setUserHeadingDeg(null);
        if (geolocWatchIdRef.current !== null) { try { geo?.clearWatch(geolocWatchIdRef.current); } catch {} geolocWatchIdRef.current = null; }
        setGeolocEnabled(false);
      },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 8000 },
    );
    return () => { if (geolocWatchIdRef.current !== null) { try { geo?.clearWatch(geolocWatchIdRef.current); } catch {} geolocWatchIdRef.current = null; } };
  }, [followUser, geolocEnabled, routeGeoJson, routeSteps, selectedZone]);

  useEffect(() => {
    if (!geolocEnabled) return;
    let active = true;
    const handler = (ev: DeviceOrientationEvent) => {
      if (!active) return;
      const a = ev as any;
      const ios = typeof a.webkitCompassHeading === "number" ? Number(a.webkitCompassHeading) : null;
      const deg = ios !== null && Number.isFinite(ios) ? ios : (typeof ev.alpha === "number" && Number.isFinite(ev.alpha) ? 360 - Number(ev.alpha) : null);
      if (deg !== null) setUserHeadingDeg(normalize360(deg));
    };
    window.addEventListener("deviceorientationabsolute", handler as any, true);
    window.addEventListener("deviceorientation", handler as any, true);
    return () => { active = false; window.removeEventListener("deviceorientationabsolute", handler as any, true); window.removeEventListener("deviceorientation", handler as any, true); };
  }, [geolocEnabled]);

  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    if (!userPos) { userMarkerRef.current?.remove(); userMarkerRef.current = null; userHeadingRotateElRef.current = null; userHeadingArrowElRef.current = null; return; }
    (map.getSource("user") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [userPos.lon, userPos.lat] }, properties: {} }] });
    if (!userMarkerRef.current) {
      const el = document.createElement("div");
      el.style.cssText = "width:28px;height:28px;position:relative;cursor:pointer;";
      const rot = document.createElement("div");
      rot.style.cssText = "width:28px;height:28px;position:absolute;left:0;top:0;transform-origin:50% 50%;transition:transform 120ms linear;";
      const dot = document.createElement("div");
      dot.style.cssText = "width:14px;height:14px;border-radius:50%;background:#16a34a;border:2.5px solid #fff;box-shadow:0 0 0 2px rgba(22,163,74,.35),0 2px 6px rgba(0,0,0,.2);position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);";
      const arrow = document.createElement("div");
      arrow.style.cssText = "position:absolute;left:50%;top:1px;transform:translateX(-50%);width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:11px solid #1d4ed8;filter:drop-shadow(0 1px 2px rgba(0,0,0,.2));opacity:0;";
      rot.appendChild(arrow); rot.appendChild(dot); el.appendChild(rot);
      userHeadingRotateElRef.current = rot; userHeadingArrowElRef.current = arrow;
      userMarkerRef.current = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([userPos.lon, userPos.lat]).addTo(map);
      el.addEventListener("click", async () => {
        const ll = userMarkerRef.current?.getLngLat(); if (!ll) return;
        setUserAddressOpen(true); setUserAddressLoading(true);
        try {
          const r = await fetch(`${API_BASE_URL}/api/v1/reverse?lat=${encodeURIComponent(ll.lat)}&lon=${encodeURIComponent(ll.lng)}`);
          const d = r.ok ? await r.json() as { display_name?: string } : null;
          setUserAddress(d?.display_name ?? "Adresse indisponible.");
        } catch { setUserAddress("Adresse indisponible."); } finally { setUserAddressLoading(false); }
      });
      return;
    }
    userMarkerRef.current.setLngLat([userPos.lon, userPos.lat]);
    if (!(userMarkerRef.current as any)._map) userMarkerRef.current.addTo(map);
  }, [userPos, styleEpoch]);

  useEffect(() => {
    const rot = userHeadingRotateElRef.current, arrow = userHeadingArrowElRef.current;
    if (!rot || !arrow) return;
    if (userHeadingDeg === null || !Number.isFinite(userHeadingDeg)) { arrow.style.opacity = "0"; return; }
    arrow.style.opacity = "1";
    const next = nextVisualAngle(userHeadingVisualDegRef.current, userHeadingDeg);
    userHeadingVisualDegRef.current = next;
    rot.style.transform = `rotate(${next}deg)`;
  }, [userHeadingDeg, styleEpoch]);

  useEffect(() => {
    if (!followUser || !routeGeoJson || !routeSteps?.length || !userPos) return;
    if (userHeadingDeg === null || !Number.isFinite(userHeadingDeg)) return;
    mapRef.current?.easeTo({ center: [userPos.lon, userPos.lat], bearing: userHeadingDeg, duration: 250 });
  }, [followUser, routeGeoJson, routeSteps, userPos, userHeadingDeg]);

  useEffect(() => {
    const map = mapRef.current; if (!map || !userPos) { userPopupRef.current?.remove(); userPopupRef.current = null; return; }
    if (!userAddressOpen || (!userAddress && !userAddressLoading)) return;
    if (!userPopupRef.current) {
      userPopupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: false, maxWidth: "320px" });
      userPopupRef.current.on("close", () => { setUserAddress(null); setUserAddressOpen(false); });
    }
    const content = document.createElement("div");
    content.style.cssText = "user-select:text;-webkit-user-select:text;font-size:13px;line-height:1.45;color:#111827;font-family:'DM Sans',system-ui,sans-serif;";
    content.textContent = userAddressLoading ? "Chargement…" : userAddress ?? "";
    userPopupRef.current.setDOMContent(content).setLngLat([userPos.lon, userPos.lat]).addTo(map);
  }, [userPos, userAddress, userAddressLoading, userAddressOpen]);

  useEffect(() => {
    const src = mapRef.current?.getSource("user-accuracy") as maplibregl.GeoJSONSource | undefined; if (!src) return;
    if (!userPos || !userAccuracyM) { src.setData({ type: "FeatureCollection", features: [] }); return; }
    src.setData({ type: "FeatureCollection", features: [{ type: "Feature", geometry: accuracyCirclePolygon(userPos, Math.min(userAccuracyM, 250)), properties: {} }] });
  }, [userPos, userAccuracyM, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current; if (!map) return;
    (map.getSource("destination") as maplibregl.GeoJSONSource | undefined)?.setData(dest ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [dest.pos.lon, dest.pos.lat] }, properties: {} }] } : { type: "FeatureCollection", features: [] });
    if (!dest) { destMarkerRef.current?.remove(); destMarkerRef.current = null; return; }
    if (!destMarkerRef.current) {
      const el = document.createElement("div");
      el.style.cssText = "width:13px;height:13px;border-radius:50%;background:#dc2626;border:2.5px solid #fff;box-shadow:0 0 0 2px rgba(220,38,38,.25);";
      destMarkerRef.current = new maplibregl.Marker({ element: el, anchor: "center" }).setLngLat([dest.pos.lon, dest.pos.lat]).addTo(map);
      return;
    }
    destMarkerRef.current.setLngLat([dest.pos.lon, dest.pos.lat]);
    if (!(destMarkerRef.current as any)._map) destMarkerRef.current.addTo(map);
  }, [dest, styleEpoch]);

  useEffect(() => {
    const map = mapRef.current; if (!map || !userPos || !dest) return;
    const key = `${dest.pos.lat.toFixed(6)},${dest.pos.lon.toFixed(6)}|${styleEpoch}`;
    if (lastFitUserDestKeyRef.current === key) return;
    lastFitUserDestKeyRef.current = key;
    map.fitBounds([[Math.min(userPos.lon, dest.pos.lon), Math.min(userPos.lat, dest.pos.lat)], [Math.max(userPos.lon, dest.pos.lon), Math.max(userPos.lat, dest.pos.lat)]], { padding: 80, duration: 450, maxZoom: 15 });
  }, [userPos, dest, styleEpoch]);

  const filteredZones = useMemo(() => {
    if (!zones) return null;
    if (showFree && showPaid) return zones;
    const features = (zones.features ?? []).filter(f => { const fee = Boolean(f?.properties?.fee); return (fee && showPaid) || (!fee && showFree); });
    return { ...zones, features };
  }, [zones, showFree, showPaid]);

  useEffect(() => {
    (mapRef.current?.getSource("parking-zones") as maplibregl.GeoJSONSource | undefined)?.setData(filteredZones ?? { type: "FeatureCollection", features: [] });
  }, [filteredZones, styleEpoch]);

  useEffect(() => {
    const q = query.trim(); if (q.length < 3) { setSuggestions([]); setSearchError(null); return; }
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      fetch(`${API_BASE_URL}/api/v1/search?q=${encodeURIComponent(q)}`, { signal: ctrl.signal })
        .then(async r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
        .then(d => { setSuggestions(Array.isArray(d) ? d : []); setSearchError(null); })
        .catch((e: unknown) => { if (!(e instanceof DOMException && e.name === "AbortError")) { setSuggestions([]); setSearchError(e instanceof Error ? e.message : "Erreur recherche"); } });
    }, 250);
    return () => { window.clearTimeout(t); ctrl.abort(); };
  }, [query]);

  useEffect(() => {
    if (!dest) return;
    const t = window.setTimeout(() => void loadZones(dest.pos), 200);
    return () => window.clearTimeout(t);
  }, [dest, layersEnabled, minConfidence, radiusM]);

  useEffect(() => { setTopLimit(5); }, [dest]);
  useEffect(() => { setCheckResult(null); setCheckError(null); }, [userPos]);

  // ── API ────────────────────────────────────────────────────────
  async function loadZones(center: LonLat) {
    const params = new URLSearchParams({ lat: String(center.lat), lon: String(center.lon), radius_m: String(radiusM), min_confidence: String(minConfidence) });
    Object.entries(layersEnabled).filter(([, v]) => v).forEach(([l]) => params.append("layers", l));
    setZonesError(null);
    try {
      const r = await fetch(`${API_BASE_URL}/api/v1/parking/zones?${params}`);
      if (!r.ok) { setZones(null); setZonesError(`Zones: HTTP ${r.status}`); return; }
      setZones(await r.json() as FeatureCollection);
    } catch { setZonesError("Erreur chargement des zones."); }
  }

  function clearRoute() {
    setRouteGeoJson(null); setRouteSteps(null);
    setRouteTotalM(null); setRouteTotalS(null);
    setRouteRemainingM(null); setRouteRemainingS(null); setRouteEtaMs(null);
    routeCoordsRef.current = null; routeCumDistRef.current = null;
  }

  async function buildRoute(start: LonLat, end: LonLat) {
    setRouteError(null);
    const params = new URLSearchParams({ start_lat: String(start.lat), start_lon: String(start.lon), end_lat: String(end.lat), end_lon: String(end.lon) });
    try {
      const r = await fetch(`${API_BASE_URL}/api/v1/route?${params}`);
      if (!r.ok) { clearRoute(); setRouteError(`Itinéraire: HTTP ${r.status}`); return; }
      const data = await r.json() as any;
      const route = data?.routes?.[0], geom = route?.geometry;
      const steps = (route?.legs?.[0]?.steps ?? []) as RouteStep[];
      if (!geom) { clearRoute(); setRouteError("Itinéraire: réponse invalide"); return; }
      lastRouteStartRef.current = start;
      setRouteGeoJson({ type: "FeatureCollection", features: [{ type: "Feature", geometry: geom, properties: {} }] });
      setRouteSteps(steps);
      const sd = steps.reduce((a, s) => Number.isFinite(s.distance) ? a + s.distance : a, 0);
      const su = steps.reduce((a, s) => Number.isFinite(s.duration) ? a + s.duration : a, 0);
      const tM = (typeof route?.distance === "number" && Number.isFinite(route.distance)) ? route.distance : sd > 0 ? sd : null;
      const tS = (typeof route?.duration === "number" && Number.isFinite(route.duration)) ? route.duration : su > 0 ? su : null;
      setRouteTotalM(tM); setRouteTotalS(tS); setRouteRemainingM(tM); setRouteRemainingS(tS);
      setRouteEtaMs(tS === null ? null : Date.now() + tS * 1000);
      routeCoordsRef.current = null; routeCumDistRef.current = null;
      const raw = Array.isArray(geom?.coordinates) ? geom.coordinates : null;
      if (raw?.length >= 2) {
        const coords = (raw as any[]).map(c => Array.isArray(c) && c.length >= 2 ? ({ lon: Number(c[0]), lat: Number(c[1]) } as LonLat) : null).filter((p): p is LonLat => Boolean(p && Number.isFinite(p.lat) && Number.isFinite(p.lon)));
        if (coords.length >= 2) {
          const cum = new Array<number>(coords.length); cum[0] = 0;
          for (let i = 1; i < coords.length; i++) cum[i] = cum[i - 1] + haversineMeters(coords[i - 1], coords[i]);
          routeCoordsRef.current = coords; routeCumDistRef.current = cum;
          const finalM = tM ?? cum[cum.length - 1];
          setRouteTotalM(finalM); setRouteRemainingM(finalM);
          setRouteEtaMs(tS === null ? null : Date.now() + tS * 1000);
        }
      }
    } catch { clearRoute(); setRouteError("Erreur calcul de l'itinéraire."); }
  }

  async function checkParkingNow(pos: LonLat) {
    setCheckError(null);
    const params = new URLSearchParams({ lat: String(pos.lat), lon: String(pos.lon), datetime: "now", radius_m: "250" });
    try {
      const r = await fetch(`${API_BASE_URL}/api/v1/parking/check?${params}`);
      if (!r.ok) { setCheckResult(null); setCheckError(`Vérification: HTTP ${r.status}`); return; }
      setCheckResult(await r.json());
    } catch { setCheckError("Erreur lors de la vérification."); }
  }

  // ── Derived helpers ────────────────────────────────────────────
  function getCheckClass() {
    if (!checkResult) return "checkCard";
    return checkResult.status === "free" ? "checkCard allowed" : checkResult.status === "forbidden" ? "checkCard denied" : "checkCard unknown";
  }
  function getCheckColor() {
    if (!checkResult) return "var(--text)";
    return checkResult.status === "free" ? "var(--green)" : checkResult.status === "forbidden" ? "var(--red)" : "var(--amber)";
  }
  function getCheckLabel() {
    if (!checkResult) return "";
    return checkResult.status === "free" ? "Stationnement autorisé" : checkResult.status === "forbidden" ? "Stationnement interdit" : checkResult.status === "paid_now" ? "Zone payante" : "Statut inconnu";
  }

  // Short address for chip (first part before first comma)
  const posChipAddress = myAddressLoading
    ? "Localisation…"
    : myAddress
      ? myAddress.split(",")[0].trim()
      : userPos
        ? `${userPos.lat.toFixed(4)}, ${userPos.lon.toFixed(4)}`
        : null;

  // ── JSX ────────────────────────────────────────────────────────
  return (
    <div className="layout">

      {/* ══════════════════════ HEADER ═══════════════════════════════
          Desktop: brand row + controls row
          Mobile:  single compact row (hamburger | search | locate)
          ──────────────────────────────────────────────────────────── */}
      <header className="header">
        {/* ── Mobile brand strip (shown on mobile only via CSS) ── */}
        <div className="mobileBrandRow">
          <div className="mobileBrand">
            <div className="mobileBrandLogo">
              <Ic.ParkingLg size={16} />
            </div>
            <div>
              <div className="mobileBrandName">Free<span>Park</span> Navigator</div>
              <div className="mobileBrandTagline">– Trouvez un parking gratuit en Allemagne</div>
            </div>
          </div>
          {health ? (
            <div className="statusPill"><span className="statusDot" />{health.status}</div>
          ) : healthError ? (
            <div className="statusPill"><span className="statusDot statusDotError" />API</div>
          ) : null}
        </div>

        {/* ── Desktop brand row (hidden on mobile via CSS) ──── */}
        <div className="headerRow">
          <div className="titleLeft">
            <div className="brand">
              <div className="brandLogo">
                <Ic.ParkingLg size={26} />
              </div>
              <div>
                <div className="title">
                  Free<span className="titleAccent">Park</span> Navigator
                </div>
                <div className="titleSub">
                  – Trouvez un parking gratuit en Allemagne
                </div>
              </div>
            </div>
          </div>
          <div className="meta">
            {health ? (
              <div className="statusPill"><span className="statusDot" />API {health.status} · DB {health.db}</div>
            ) : healthError ? (
              <div className="statusPill"><span className="statusDot statusDotError" />API indisponible</div>
            ) : null}
          </div>
        </div>

        {/* Controls row — on mobile this is the only visible header row */}
        <div className="controlsRow">
          {/* Hamburger — visible on mobile only (CSS: .hamburgerBtn { display:none } desktop) */}
          <button
            className="hamburgerBtn"
            onClick={() => setPanelOpen(v => !v)}
            aria-label={panelOpen ? "Fermer le menu" : "Ouvrir le menu"}
            aria-expanded={panelOpen}
            type="button"
          >
            {panelOpen ? <Ic.X /> : <Ic.Menu />}
          </button>

          {/* Search */}
          <div className="search">
            <div className="searchInputWrap">
              <span className="searchIcon"><Ic.Search /></span>
              <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                onFocus={() => { /* ensure dropdown visible */ }}
                placeholder="Rechercher une destination…"
                className="searchInput"
                autoComplete="off"
                spellCheck={false}
                type="search"
              />
            </div>
            {searchError ? <div className="errorSmall"><Ic.Warn /> {searchError}</div> : null}
            {suggestions.length > 0 && (
              <div className="suggestions" role="listbox">
                {suggestions.map((s, i) => (
                  <button
                    key={`${s.display_name ?? "s"}-${i}`}
                    className="suggestion"
                    role="option"
                    onClick={() => {
                      const pos = parseLonLat(s); if (!pos) return;
                      const label = s.display_name ?? `${pos.lat}, ${pos.lon}`;
                      setDest({ label, pos });
                      setFollowUser(false);
                      setSelectedZone(null);
                      clearRoute(); setRouteError(null);
                      const map = mapRef.current;
                      if (map) {
                        if (userPos) map.fitBounds([[Math.min(userPos.lon, pos.lon), Math.min(userPos.lat, pos.lat)], [Math.max(userPos.lon, pos.lon), Math.max(userPos.lat, pos.lat)]], { padding: 80, duration: 450, maxZoom: 15 });
                        else map.easeTo({ center: [pos.lon, pos.lat], zoom: 14, duration: 450 });
                      }
                      void loadZones(pos);
                      setSuggestions([]); setQuery(label);
                    }}
                  >
                    <span className="suggestionIcon"><Ic.Pin /></span>
                    {s.display_name ?? "Résultat"}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Locate — always visible (desktop + mobile) */}
          <button
            className={`btn${geolocEnabled && userPos ? " active" : ""}`}
            onClick={() => {
              const geo = (navigator as any).geolocation as Geolocation | undefined;
              if (!geo?.watchPosition) { setGeolocError("Géolocalisation indisponible."); return; }
              try { const D = (window as any).DeviceOrientationEvent; if (typeof D?.requestPermission === "function") void D.requestPermission().catch(() => {}); } catch {}
              setGeolocEnabled(true); setFollowUser(true);
            }}
            disabled={geolocEnabled && userPos !== null}
            title={geolocEnabled && userPos ? "Localisé" : "Me localiser"}
          >
            <Ic.Pin />
            <span>{geolocEnabled && userPos ? "Localisé" : "Me localiser"}</span>
          </button>
          {geolocError ? <div className="errorSmall"><Ic.Warn /> {geolocError}</div> : null}

          {/* Desktop-only extra buttons (hidden on mobile via CSS class) */}
          <button className="btn btn-recenter" onClick={() => { if (!userPos) return; setFollowUser(true); mapRef.current?.easeTo({ center: [userPos.lon, userPos.lat], zoom: 15, duration: 350 }); }} disabled={!userPos} title="Recentrer">
            <Ic.Target />
          </button>
          <button className="btn btn-3d" onClick={() => { if (baseMap !== "vector") { setBaseMap("vector"); setMode3d(true); return; } setMode3d(v => !v); }} title={mode3d ? "2D" : "3D"}>
            {mode3d ? "2D" : "3D"}
          </button>
          <button className="btn btn-de" onClick={() => { mapRef.current?.fitBounds([[5.866, 47.27], [15.041, 55.058]], { padding: 40, duration: 350 }); setFollowUser(false); }} title="Voir l'Allemagne">
            <Ic.Map />
          </button>
        </div>
      </header>

      {/* ══════════════════════ MAIN ══════════════════════════════ */}
      <main className="main">
        <div className="mapWrap">
          {/* Map canvas */}
          <div id={mapContainerId} className="map" />

          {/* Nav HUD */}
          {routeGeoJson && (
            <div className="navHud" role="status" aria-live="polite">
              <div className="navHudRow">
                <div className="navHudItem"><span className="navHudK">Restant</span><span className="navHudV">{formatDistanceKm(routeRemainingM ?? routeTotalM)}</span></div>
                <div className="navHudItem"><span className="navHudK">Durée</span><span className="navHudV">{formatDuration(routeRemainingS ?? routeTotalS)}</span></div>
                <div className="navHudItem"><span className="navHudK">Arrivée</span><span className="navHudV">{routeEtaMs ? new Date(routeEtaMs).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "—"}</span></div>
              </div>
            </div>
          )}

          {/* ── Floating position chip (always visible on map) ──── */}
          {userPos && posChipAddress && (
            <div
              className="posChip"
              onClick={() => setPanelOpen(true)}
              title="Ouvrir le panneau pour voir les détails"
              role="button"
              tabIndex={0}
              onKeyDown={e => e.key === "Enter" && setPanelOpen(true)}
            >
              <span className="posChipDot" />
              <span className="posChipText">{posChipAddress}</span>
              <span className="posChipLabel">Ma position</span>
            </div>
          )}

          {/* ── Floating map control pill (right side, always visible) ── */}
          <div className="mapActions">
            {/* 2D / 3D toggle */}
            <button
              className={`mapActionBtn${mode3d ? " active" : ""}`}
              onClick={() => { if (baseMap !== "vector") { setBaseMap("vector"); setMode3d(true); return; } setMode3d(v => !v); }}
              title={mode3d ? "Passer en 2D" : "Passer en 3D"}
            >
              <Ic.ThreeD />
            </button>

            {/* Recentrer sur ma position */}
            {userPos && (
              <button
                className={`mapActionBtn${followUser ? " active" : ""}`}
                onClick={() => { setFollowUser(true); mapRef.current?.easeTo({ center: [userPos.lon, userPos.lat], zoom: 15, duration: 350 }); }}
                title="Recentrer sur ma position"
              >
                <Ic.Target />
              </button>
            )}

            {/* Vue Allemagne */}
            <button
              className="mapActionBtn"
              onClick={() => { mapRef.current?.fitBounds([[5.866, 47.27], [15.041, 55.058]], { padding: 40, duration: 350 }); setFollowUser(false); }}
              title="Vue d'ensemble Allemagne"
            >
              <Ic.Germany />
            </button>
          </div>

          {/* ══════════════════ SIDE PANEL / BOTTOM SHEET ════════════
              Desktop: fixed right column
              Mobile:  bottom sheet that slides up (map visible above)
              NO BACKDROP — map never gets dimmed
              ──────────────────────────────────────────────────────── */}
          <aside className={`sidePanel${panelOpen ? " sidePanelOpen" : ""}`} aria-label="Panneau de navigation">

            {/* Mobile drag handle */}
            <div className="sheetHandle" aria-hidden="true" />

            {/* Panel close header (mobile) */}
            <div className="sidePanelHeader">
              <span className="sidePanelHeaderTitle">FreePark Navigator</span>
              <button className="btn sm" onClick={() => setPanelOpen(false)} type="button"><Ic.X /> Fermer</button>
            </div>

            <div className="sidePanelInner">

              {/* ── Ma position ──────────────────────────────────── */}
              {geolocEnabled && (
                <div className="panelSection">
                  <div className="panelTitle"><span className="panelTitleDot" /><span className="panelTitleIcon"><Ic.Pin /></span>Ma position</div>
                  {userPos ? (
                    <div className="myPosCard">
                      {myAddressLoading
                        ? <div className="myPosLoading">Chargement de l'adresse…</div>
                        : myAddress
                          ? <div className="myPosAddress">{myAddress}</div>
                          : <div className="myPosLoading">Adresse non disponible</div>
                      }
                      <div className="myPosCoords">
                        {userPos.lat.toFixed(6)}, {userPos.lon.toFixed(6)}
                        {userAccuracyM !== null ? ` · ±${Math.round(userAccuracyM)} m` : ""}
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        {myAddress && (
                          <button className="btn sm" onClick={() => void copyText(myAddress, "my")}>
                            <Ic.Copy />{copiedKey === "my" ? "Copié !" : "Copier"}
                          </button>
                        )}
                        <button className="btn sm" onClick={() => { setFollowUser(true); mapRef.current?.easeTo({ center: [userPos.lon, userPos.lat], zoom: 16, duration: 350 }); }}>
                          <Ic.Target />Recentrer
                        </button>
                        {!dest && (
                          <button className="btn sm primary" onClick={() => { setDest({ label: "Ma position", pos: userPos }); void loadZones(userPos); }}>
                            Parkings autour de moi
                          </button>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="smallMuted">En attente du signal GPS…</div>
                  )}
                </div>
              )}

              {/* ── Fond de carte ─────────────────────────────────── */}
              <div className="panelSection">
                <div className="panelTitle"><span className="panelTitleDot" /><span className="panelTitleIcon"><Ic.Map /></span>Fond de carte</div>
                {mapErrors.length > 0 && mapErrors.map((m, i) => <div key={i} className="errorSmall"><Ic.Warn /> {m}</div>)}
                <div style={{ display: "flex", gap: 8 }}>
                  <button className={`btn sm${baseMap === "vector" ? " active" : ""}`} onClick={() => setBaseMap("vector")}>Vectoriel</button>
                  <button className={`btn sm${baseMap === "raster" ? " active" : ""}`} onClick={() => setBaseMap("raster")}>Raster</button>
                </div>
                <div className="smallMuted" style={{ marginTop: 8, marginBottom: 0 }}>Le mode 3D requiert le fond vectoriel.</div>
              </div>

              {/* ── Couches ───────────────────────────────────────── */}
              <div className="panelSection">
                <div className="panelTitle"><span className="panelTitleDot" /><span className="panelTitleIcon"><Ic.Layers /></span>Couches de données</div>
                <div className="layerGrid">
                  {[1, 2, 3, 4].map(l => (
                    <label key={l} className="layerToggle">
                      <input type="checkbox" checked={layersEnabled[l]} onChange={e => setLayersEnabled(prev => ({ ...prev, [l]: e.target.checked }))} />
                      <span className="layerDot" style={{ background: LAYER_COLORS[l] }} />L{l}
                    </label>
                  ))}
                </div>
                <div className="sliderRow">
                  <div className="sliderLabel"><span>Confiance minimale</span><span className="sliderValue">{minConfidence}</span></div>
                  <input type="range" min={0} max={100} value={minConfidence} onChange={e => setMinConfidence(Number(e.target.value))} onMouseUp={() => { if (dest) void loadZones(dest.pos); }} onTouchEnd={() => { if (dest) void loadZones(dest.pos); }} />
                </div>
                <div className="sliderRow">
                  <div className="sliderLabel"><span>Rayon de recherche</span><span className="sliderValue">{radiusM} m</span></div>
                  <input type="range" min={300} max={1500} step={50} value={radiusM} onChange={e => setRadiusM(Number(e.target.value))} onMouseUp={() => { if (dest) void loadZones(dest.pos); }} onTouchEnd={() => { if (dest) void loadZones(dest.pos); }} />
                </div>
                <div className="legend">
                  {[1, 2, 3, 4].map(l => (
                    <div key={l} className="legendRow"><span className="swatch" style={{ background: LAYER_COLORS[l] }} />L{l} · {LAYER_LABELS[l]}</div>
                  ))}
                </div>
                {zonesError ? <div className="errorSmall" style={{ marginTop: 8 }}><Ic.Warn /> {zonesError}</div> : null}
              </div>

              {/* ── Parkings ──────────────────────────────────────── */}
              <div className="panelSection">
                <div className="panelTitle"><span className="panelTitleDot" /><span className="panelTitleIcon"><Ic.Parking /></span>Parkings à proximité</div>
                {dest
                  ? <div className="smallMuted" style={{ display: "flex", alignItems: "center", gap: 5 }}><Ic.Pin /> {dest.label}</div>
                  : <div className="smallMuted">Sélectionnez une destination ou activez « Vérifier maintenant ».</div>
                }
                {dest && (
                  <div className="filterChips">
                    <button className={`chip${showFree ? " active" : ""}`} onClick={() => setShowFree(v => !v)}>
                      {showFree && <Ic.Check />}Gratuit
                    </button>
                    <button className={`chip${showPaid ? " activePaid" : ""}`} onClick={() => setShowPaid(v => !v)}>
                      {showPaid && <Ic.Check />}Payant
                    </button>
                  </div>
                )}
                {dest && filteredZones && (
                  <div className="listPagination">
                    <span className="listCount">{Math.min(topLimit, filteredZones.features.length)} / {filteredZones.features.length} zones</span>
                    <div style={{ display: "flex", gap: 6 }}>
                      {topLimit < filteredZones.features.length && <button className="btn sm" onClick={() => setTopLimit(v => Math.min(v + 5, filteredZones.features.length))}>Voir plus</button>}
                      {topLimit > 5 && <button className="btn sm" onClick={() => setTopLimit(5)}>Réduire</button>}
                    </div>
                  </div>
                )}
                <div className="list">
                  {(filteredZones?.features ?? []).slice(0, topLimit).map(f => (
                    <button
                      key={f.properties.id}
                      className={`listItem${selectedZone?.id === f.properties.id ? " selected" : ""}`}
                      onClick={() => {
                        setSelectedZone(f.properties);
                        const cLat = f.properties.centroid_lat, cLon = f.properties.centroid_lon;
                        if (cLat === null || cLon === null) return;
                        mapRef.current?.easeTo({ center: [cLon, cLat], zoom: 16, duration: 400 });
                        if (!userPos) { setRouteError("Activez la géolocalisation pour calculer un itinéraire."); return; }
                        void buildRoute(userPos, { lat: cLat, lon: cLon });
                      }}
                    >
                      <div className="listMain">
                        <div className="listTitle">
                          <span style={{ width: 8, height: 8, borderRadius: "50%", background: LAYER_COLORS[f.properties.layer], flexShrink: 0, display: "inline-block" }} />
                          L{f.properties.layer} · {f.properties.city ?? "Allemagne"}
                        </div>
                        <span className={`listBadge ${f.properties.fee ? "paid" : "free"}`}>{f.properties.fee ? "Payant" : "Gratuit"}</span>
                      </div>
                      <div className="listSub">
                        <span>{toFixed1(f.properties.distance_m)} m</span>
                        <span>conf. {f.properties.confidence ?? "—"}</span>
                        {f.properties.maxstay_min ? <span>max {f.properties.maxstay_min} min</span> : null}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* ── Détails zone ──────────────────────────────────── */}
              <div className="panelSection">
                <div className="panelTitle"><span className="panelTitleDot" />Détails de la zone</div>
                {selectedZone ? (
                  <div className="details">
                    <div className="detailRow">
                      <span className="k">Adresse</span>
                      <span className="v" style={{ userSelect: "text", WebkitUserSelect: "text" }}>
                        {selectedZoneAddressLoading ? "Chargement…" : (selectedZoneAddress ?? "—")}
                      </span>
                    </div>
                    {selectedZoneAddress && !selectedZoneAddressLoading && (
                      <button className="btn sm" onClick={() => void copyText(selectedZoneAddress, "zone")}>
                        <Ic.Copy />{copiedKey === "zone" ? "Copié !" : "Copier l'adresse"}
                      </button>
                    )}
                    <div className="detailRow"><span className="k">Couche</span><span className="v">L{selectedZone.layer} · {LAYER_LABELS[selectedZone.layer]}</span></div>
                    <div className="detailRow"><span className="k">Source</span><span className="v">{selectedZone.source}</span></div>
                    <div className="detailRow"><span className="k">Ville</span><span className="v">{selectedZone.city ?? "—"}</span></div>
                    <div className="detailRow"><span className="k">Confiance</span><span className="v">{selectedZone.confidence ?? "—"} / 100</span></div>
                    <div className="detailRow"><span className="k">Statut</span><span className="v" style={{ color: selectedZone.fee ? "var(--amber)" : "var(--green)", fontWeight: 600 }}>{selectedZone.fee ? "Payant" : "Gratuit"}</span></div>
                    <div className="detailRow"><span className="k">Durée max</span><span className="v">{selectedZone.maxstay_min ?? "—"} min</span></div>
                    <div className="detailRow"><span className="k">Distance</span><span className="v">{toFixed1(selectedZone.distance_m)} m</span></div>
                  </div>
                ) : (
                  <div className="smallMuted">Cliquez sur une zone de la carte ou de la liste.</div>
                )}
              </div>

              {/* ── Vérification ──────────────────────────────────── */}
              <div className="panelSection">
                <div className="panelTitle"><span className="panelTitleDot" />Puis-je me garer ici ?</div>
                <div className="smallMuted">Vérifie les règles à ta position actuelle.</div>
                <button className="btn primary" style={{ width: "100%", justifyContent: "center" }}
                  onClick={() => { if (!userPos) return; if (!dest) { setDest({ label: "Ma position", pos: userPos }); setFollowUser(true); void loadZones(userPos); } void checkParkingNow(userPos); }}
                  disabled={!userPos}>
                  {!userPos ? "Géolocalisation requise" : "Vérifier maintenant"}
                </button>
                {checkError ? <div className="errorSmall" style={{ marginTop: 8 }}><Ic.Warn /> {checkError}</div> : null}
                {checkResult && (
                  <div className={getCheckClass()}>
                    <div className="checkStatus" style={{ color: getCheckColor() }}>
                      {checkResult.status === "free" ? <Ic.Check /> : <Ic.Warn />}{getCheckLabel()}
                    </div>
                    {checkResult.reason && <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>{checkResult.reason}</div>}
                    {checkResult.zone && <div style={{ fontSize: 11, fontFamily: "'DM Mono',monospace", color: "var(--text-muted)" }}>L{checkResult.zone.layer} · {checkResult.zone.source} · conf. {checkResult.zone.confidence ?? "—"}</div>}
                  </div>
                )}
              </div>

              {/* ── Navigation ────────────────────────────────────── */}
              <div className="panelSection">
                <div className="panelTitle"><span className="panelTitleDot" /><span className="panelTitleIcon"><Ic.Route /></span>Navigation</div>
                {routeError ? <div className="errorSmall" style={{ marginBottom: 8 }}><Ic.Warn /> {routeError}</div> : null}
                {routeGeoJson && (
                  <div className="navSummary">
                    <div className="navSummaryRow">
                      <div className="navSummaryItem"><span className="navSummaryK">Restant</span><span className="navSummaryV">{formatDistanceKm(routeRemainingM ?? routeTotalM)}</span></div>
                      <div className="navSummaryItem"><span className="navSummaryK">Durée</span><span className="navSummaryV">{formatDuration(routeRemainingS ?? routeTotalS)}</span></div>
                      <div className="navSummaryItem"><span className="navSummaryK">Arrivée</span><span className="navSummaryV">{routeEtaMs ? new Date(routeEtaMs).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "—"}</span></div>
                    </div>
                  </div>
                )}
                {routeSteps?.length ? (
                  <div className="steps">
                    {routeSteps.slice(0, 25).map((s, i) => (
                      <div key={i} className="step">
                        <div className="stepDot" />
                        <div className="stepTitle">{s.maneuver.type}{s.maneuver.modifier ? ` (${s.maneuver.modifier})` : ""} · {Math.round(s.distance)} m</div>
                        <div className="stepSub">{s.name || "—"} · {formatDuration(s.duration)}</div>
                      </div>
                    ))}
                  </div>
                ) : !routeGeoJson ? (
                  <div className="smallMuted">Sélectionnez un parking pour calculer l'itinéraire.</div>
                ) : null}
              </div>

              {/* ── FAQ ───────────────────────────────────────────── */}
              <div className="panelSection">
                <div className="panelTitle"><span className="panelTitleDot" /><span className="panelTitleIcon"><Ic.Help /></span>Aide & FAQ</div>

                <details className="faqItem"><summary>Démarrage rapide</summary>
                  <div className="faqBody">
                    <div>1. Cliquez « Me localiser » pour activer le GPS.</div>
                    <div>2. Cliquez « Parkings autour de moi » ou cherchez une destination.</div>
                    <div>3. Sélectionnez un parking pour lancer l'itinéraire.</div>
                  </div>
                </details>

                <details className="faqItem"><summary>À quoi servent Confiance et Rayon ?</summary>
                  <div className="faqBody">
                    <div>Confiance : qualité estimée des données (plus haut = plus strict).</div>
                    <div>Rayon : distance de recherche autour de la destination.</div>
                  </div>
                </details>

                <details className="faqItem"><summary>Signification des couches L1–L4</summary>
                  <div className="faqBody">
                    <div>L1 · Parkings officiels (publics/dédiés)</div>
                    <div>L2 · Voirie (stationnement bordure de rue)</div>
                    <div>L3 · Zones résidentielles/30 km/h</div>
                    <div>L4 · Règles municipales locales</div>
                  </div>
                </details>

                <details className="faqItem"><summary>Mode 3D et fond de carte</summary>
                  <div className="faqBody">
                    <div>Le mode 3D nécessite le fond Vectoriel.</div>
                    <div>Utilisez le fond Raster si le vectoriel pose problème.</div>
                  </div>
                </details>

                <details className="faqItem"><summary>La flèche de direction ne tourne pas</summary>
                  <div className="faqBody">
                    <div>Sur iPhone, réessayez « Me localiser » pour activer le compas.</div>
                    <div>Si vous êtes immobile, le GPS ne fournit pas de cap — bougez légèrement.</div>
                  </div>
                </details>
              </div>

            </div>{/* /sidePanelInner */}
          </aside>
        </div>{/* /mapWrap */}
      </main>
    </div>
  );
}
