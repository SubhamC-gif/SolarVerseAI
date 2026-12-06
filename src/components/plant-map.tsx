import { useEffect, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import { isValidLatLng, roundCoordinate } from "@/lib/plant-site";
import type { PlantSiteStatus } from "@/lib/plant-site";

export type MapPoint = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  label?: string;
  location?: string | null;
  capacityKw?: number;
  currentPowerKw?: number;
  todayEnergyKwh?: number;
  status?: PlantSiteStatus;
  demo?: boolean;
};

type FocusPoint = { lat: number; lng: number; zoom: number; key: string; markerId?: string };

const INDIA_CENTER: [number, number] = [22.5, 79];
const INDIA_BOUNDS: [[number, number], [number, number]] = [
  [5, 65],
  [38, 100],
];
const STATUS_COLOR: Record<PlantSiteStatus, string> = {
  healthy: "#16834b",
  underperforming: "#d69e16",
  fault: "#d14343",
  offline: "#7b8490",
};

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char]!,
  );

/** Leaflet is initialized only in the browser. Existing props remain optional and compatible. */
export function PlantMap({
  points,
  onPick,
  picked,
  className = "h-72",
  selectedId,
  onSelect,
  onViewDetails,
  focusPoint,
  resetKey = 0,
  fitKey = 0,
  onTileError,
  fitPoints,
}: {
  points: MapPoint[];
  onPick?: (lat: number, lng: number) => void;
  picked?: { lat: number; lng: number } | null;
  className?: string;
  selectedId?: string | null;
  onSelect?: (id: string) => void;
  onViewDetails?: (id: string) => void;
  focusPoint?: FocusPoint | null;
  resetKey?: number;
  fitKey?: number;
  onTileError?: () => void;
  fitPoints?: MapPoint[];
}) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<import("leaflet").Map | null>(null);
  const layer = useRef<import("leaflet").LayerGroup | null>(null);
  const L = useRef<typeof import("leaflet") | null>(null);
  const markerRefs = useRef(new Map<string, import("leaflet").CircleMarker>());
  const drawRef = useRef<() => void>(() => {});
  const autoFitDone = useRef(false);
  const pickRef = useRef(onPick);
  const selectRef = useRef(onSelect);
  const detailsRef = useRef(onViewDetails);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  pickRef.current = onPick;
  selectRef.current = onSelect;
  detailsRef.current = onViewDetails;

  useEffect(() => {
    let cancelled = false;
    import("leaflet")
      .then((mod) => {
        if (cancelled || !el.current || map.current) return;
        const Lf = (mod.default ?? mod) as typeof import("leaflet");
        L.current = Lf;
        const small = window.matchMedia("(max-width: 639px)").matches;
        const m = Lf.map(el.current, {
          scrollWheelZoom: false,
          minZoom: 4,
          maxBounds: Lf.latLngBounds(INDIA_BOUNDS),
          maxBoundsViscosity: 0.65,
        }).setView(INDIA_CENTER, small ? 4 : 5);
        const tiles = Lf.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution:
            '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>',
          crossOrigin: "anonymous",
        }).addTo(m);
        tiles.on("tileerror", () => {
          if (!cancelled) {
            setFailed(true);
            onTileError?.();
          }
        });
        m.on("click", (event) => {
          const { lat, lng } = event.latlng;
          if (isValidLatLng(lat, lng))
            pickRef.current?.(roundCoordinate(lat), roundCoordinate(lng));
        });
        map.current = m;
        layer.current = Lf.layerGroup().addTo(m);
        setReady(true);
        drawRef.current();
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      layer.current = null;
      L.current = null;
    };
    // draw reads current props after Leaflet finishes its browser-only import.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const draw = () => {
    const Lf = L.current,
      group = layer.current,
      mapInstance = map.current;
    if (!Lf || !group || !mapInstance) return;
    group.clearLayers();
    markerRefs.current.clear();
    for (const point of points) {
      if (!isValidLatLng(point.lat, point.lng)) continue;
      const color = point.demo ? "#d69e16" : STATUS_COLOR[point.status ?? "offline"];
      const selected = point.id === selectedId;
      const marker = Lf.circleMarker([point.lat, point.lng], {
        radius: selected ? 9 : 5,
        color: selected ? "#d69e16" : color,
        weight: selected ? 4 : 2,
        fillColor: color,
        fillOpacity: 0.92,
      });
      const status = point.demo ? "Demo data" : (point.status ?? "offline");
      const popup = `<div class="plant-map-popup"><strong>${escapeHtml(point.name)}</strong><br/>Capacity: ${point.capacityKw ?? "—"} kWp<br/>Location: ${escapeHtml(point.location || point.label || "Not provided")}<br/>Current power: ${point.currentPowerKw ?? "—"} kW<br/>Today's energy: ${point.todayEnergyKwh ?? "—"} kWh<br/>Status: ${escapeHtml(status)}<br/><small>Demo data — generated estimates, not live telemetry.</small><br/><button type="button" data-view-plant="${escapeHtml(point.id)}">View details</button></div>`;
      marker.bindPopup(popup).on("click", () => selectRef.current?.(point.id));
      marker.on("popupopen", (event) => {
        event.popup
          .getElement()
          ?.querySelector<HTMLButtonElement>("[data-view-plant]")
          ?.addEventListener("click", () => detailsRef.current?.(point.id), { once: true });
      });
      marker.addTo(group);
      markerRefs.current.set(point.id, marker);
    }
    if (picked && isValidLatLng(picked.lat, picked.lng)) {
      Lf.marker([picked.lat, picked.lng], {
        draggable: true,
        title: "Picked plant location",
        icon: Lf.divIcon({
          className: "plant-picked-icon",
          html: '<span style="display:block;width:18px;height:18px;border:4px solid #fff8e1;border-radius:50%;background:#f5c84c;box-shadow:0 0 0 3px #b7791f,0 2px 8px #0006"></span>',
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        }),
      })
        .bindPopup("New plant location")
        .on("dragend", (event) => {
          const point = event.target.getLatLng();
          if (isValidLatLng(point.lat, point.lng))
            pickRef.current?.(roundCoordinate(point.lat), roundCoordinate(point.lng));
        })
        .addTo(group);
    }
  };

  drawRef.current = draw;
  useEffect(() => {
    drawRef.current();
  }, [points, picked]);
  useEffect(() => {
    for (const point of points) {
      const marker = markerRefs.current.get(point.id);
      if (!marker) continue;
      const color = point.demo ? "#d69e16" : STATUS_COLOR[point.status ?? "offline"];
      const selected = point.id === selectedId;
      marker.setRadius(selected ? 9 : 5);
      marker.setStyle({ color: selected ? "#d69e16" : color, weight: selected ? 4 : 2 });
    }
  }, [points, selectedId]);
  useEffect(() => {
    if (!ready || autoFitDone.current || !fitPoints?.length || !map.current) return;
    autoFitDone.current = true;
    map.current.flyToBounds(
      fitPoints.map((point) => [point.lat, point.lng] as [number, number]),
      {
        padding: [32, 32],
        maxZoom: 9,
        animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      },
    );
  }, [fitPoints, ready]);
  useEffect(() => {
    if (!resetKey || !map.current) return;
    const mapInstance = map.current;
    mapInstance.setView(INDIA_CENTER, window.matchMedia("(max-width: 639px)").matches ? 4 : 5, {
      animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
  }, [resetKey]);
  useEffect(() => {
    const fitTargets = fitPoints ?? points;
    if (!fitKey || !map.current || !fitTargets.length) return;
    const bounds = fitTargets
      .map((point) => [point.lat, point.lng] as [number, number])
      .filter(([lat, lng]) => isValidLatLng(lat, lng));
    if (!bounds.length) return;
    map.current.fitBounds(bounds, {
      padding: [32, 32],
      maxZoom: 9,
      animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
  }, [fitKey, points, fitPoints]);
  useEffect(() => {
    if (!focusPoint || !map.current) return;
    map.current.flyTo([focusPoint.lat, focusPoint.lng], focusPoint.zoom, {
      animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
    if (focusPoint.markerId) markerRefs.current.get(focusPoint.markerId)?.openPopup();
  }, [focusPoint]);

  return (
    <div className={`relative z-0 w-full overflow-hidden rounded-xl border bg-muted ${className}`}>
      <div ref={el} className="absolute inset-0" />
      {!ready && !failed && (
        <div
          className="absolute inset-0 z-[500] animate-pulse bg-muted"
          aria-label="Loading India map"
        />
      )}
      {failed && (
        <div className="absolute left-3 top-3 z-[600] rounded-md bg-background/95 px-3 py-2 text-xs text-muted-foreground shadow">
          Map tiles could not be loaded. Check your connection and try again.
        </div>
      )}
    </div>
  );
}
