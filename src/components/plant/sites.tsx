import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  MapPin,
  Plus,
  Search,
  LocateFixed,
  RotateCcw,
  ScanLine,
  Pencil,
  Trash2,
} from "lucide-react";
import { PlantMap, type MapPoint } from "@/components/plant-map";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "@/components/dashboard-shell";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { plantsQuery, plantDay, type Plant } from "@/lib/data";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { CITIES_DATA } from "@/lib/solar-store";
import { supabase } from "@/integrations/supabase/client";
import {
  coordinatesFromRow,
  validatePlantSite,
  type PlantSiteDraft,
  type PlantSiteStatus,
} from "@/lib/plant-site";
import { cn } from "@/lib/utils";

const DEMO_PLANTS: MapPoint[] = [
  {
    id: "demo-jaipur",
    name: "Demo Plant, Jaipur",
    lat: 26.9124,
    lng: 75.7873,
    location: "Jaipur, Rajasthan",
    capacityKw: 264,
    demo: true,
    status: "healthy",
    ...siteMetrics(264),
  },
  {
    id: "demo-kolkata",
    name: "Demo Plant, Kolkata",
    lat: 22.5726,
    lng: 88.3639,
    location: "Kolkata, West Bengal",
    capacityKw: 180,
    demo: true,
    status: "healthy",
    ...siteMetrics(180),
  },
];
const EMPTY_DRAFT: PlantSiteDraft = {
  name: "",
  capacity_kw: 0,
  location: "",
  panel_spec: "",
  inverter_spec: "",
  commissioned_on: "",
  notes: "",
  latitude: null,
  longitude: null,
};
const STATUS: Record<PlantSiteStatus, { label: string; color: string }> = {
  healthy: {
    label: "Healthy",
    color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300",
  },
  underperforming: {
    label: "Underperforming",
    color: "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300",
  },
  fault: { label: "Fault", color: "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300" },
  offline: { label: "Offline", color: "bg-muted text-muted-foreground" },
};
const CITY_ENTRIES = Object.entries(CITIES_DATA);

function siteStatus(id: string): PlantSiteStatus {
  const hash = [...id].reduce((value, char) => value + char.charCodeAt(0), 0) % 20;
  return hash === 0 ? "offline" : hash < 3 ? "fault" : hash < 7 ? "underperforming" : "healthy";
}

function siteMetrics(capacityKw: number) {
  const series = plantDay(capacityKw);
  const current = series.find((point) => point.hour === "14:00") ?? series[series.length - 1]!;
  return {
    currentPowerKw: Number((current.actual * 1000).toFixed(1)),
    todayEnergyKwh: Math.round(series.reduce((sum, point) => sum + point.actual * 1000, 0)),
  };
}

function draftFromPlant(plant: Plant): PlantSiteDraft {
  return {
    name: plant.name,
    capacity_kw: plant.capacity_kw,
    location: plant.location ?? "",
    panel_spec: plant.panel_spec ?? "",
    inverter_spec: plant.inverter_spec ?? "",
    commissioned_on: plant.commissioned_on ?? "",
    notes: plant.notes ?? "",
    latitude: plant.latitude,
    longitude: plant.longitude,
  };
}

function statusFor(point: MapPoint): PlantSiteStatus {
  return point.demo ? "healthy" : (point.status ?? "offline");
}

export function PlantSites({
  initialSelectedId = "demo-jaipur",
  onSelectPlant,
}: {
  initialSelectedId?: string;
  onSelectPlant?: (plant: Plant | null) => void;
}) {
  const queryClient = useQueryClient();
  const { data: plants = [], isLoading, isError, error } = useQuery(plantsQuery);
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const [search, setSearch] = useState("");
  const [focusPoint, setFocusPoint] = useState<{
    lat: number;
    lng: number;
    zoom: number;
    key: string;
    markerId?: string;
  } | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [fitKey, setFitKey] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Plant | null>(null);
  const [draft, setDraft] = useState<PlantSiteDraft>(EMPTY_DRAFT);
  const [errors, setErrors] = useState<Partial<Record<keyof PlantSiteDraft, string>>>({});
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [deleteTarget, setDeleteTarget] = useState<Plant | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pickOnMap, setPickOnMap] = useState(false);
  const [awaitingMapPick, setAwaitingMapPick] = useState(false);
  const [placeSearch, setPlaceSearch] = useState("");
  const [places, setPlaces] = useState<Array<{ display_name: string; lat: string; lon: string }>>(
    [],
  );
  const [placeState, setPlaceState] = useState<"idle" | "loading" | "empty" | "error">("idle");
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSearchAt = useRef(0);
  const searchAbort = useRef<AbortController | null>(null);
  const searchSequence = useRef(0);
  const duplicate = useMemo(
    () =>
      plants.some(
        (plant) =>
          plant.id !== editing?.id &&
          plant.name.trim().toLowerCase() === draft.name.trim().toLowerCase(),
      ),
    [draft.name, editing?.id, plants],
  );

  useEffect(() => {
    if (isError)
      toast.error(
        `Could not load plants: ${error instanceof Error ? error.message : "Please try again."}`,
      );
  }, [error, isError]);
  useEffect(() => {
    const selected = plants.find((plant) => plant.id === selectedId) ?? null;
    onSelectPlant?.(selected);
  }, [onSelectPlant, plants, selectedId]);
  useEffect(
    () => () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
      searchAbort.current?.abort();
    },
    [],
  );

  const points = useMemo<MapPoint[]>(
    () => [
      ...DEMO_PLANTS,
      ...plants.flatMap((plant) => {
        const coordinates = coordinatesFromRow(plant.latitude, plant.longitude);
        if (!coordinates) return [];
        return [
          {
            id: plant.id,
            name: plant.name,
            lat: coordinates.lat,
            lng: coordinates.lng,
            location: plant.location,
            capacityKw: plant.capacity_kw,
            status: siteStatus(plant.id),
            ...siteMetrics(plant.capacity_kw),
          },
        ];
      }),
    ],
    [plants],
  );
  const filteredPoints = useMemo(
    () =>
      points.filter((point) =>
        `${point.name} ${point.location ?? ""}`.toLowerCase().includes(search.toLowerCase().trim()),
      ),
    [points, search],
  );
  const savedPoints = useMemo(() => points.filter((point) => !point.demo), [points]);
  const selectedPlant = plants.find((plant) => plant.id === selectedId) ?? null;
  const picked =
    draft.latitude !== null && draft.longitude !== null
      ? { lat: draft.latitude, lng: draft.longitude }
      : null;

  function focus(point: MapPoint, open = true) {
    setSelectedId(point.id);
    setFocusPoint({
      lat: point.lat,
      lng: point.lng,
      zoom: 11,
      key: `${point.id}-${Date.now()}-${open}`,
      ...(open ? { markerId: point.id } : {}),
    });
  }

  function openNew() {
    setEditing(null);
    setDraft(EMPTY_DRAFT);
    setErrors({});
    setPickOnMap(false);
    setAwaitingMapPick(false);
    setPlaceSearch("");
    setPlaces([]);
    setDialogOpen(true);
  }

  function openEdit(plant: Plant) {
    setEditing(plant);
    setDraft(draftFromPlant(plant));
    setErrors({});
    setPickOnMap(false);
    setAwaitingMapPick(false);
    setPlaceSearch("");
    setPlaces([]);
    setDialogOpen(true);
    if (coordinatesFromRow(plant.latitude, plant.longitude)) {
      focus({ id: plant.id, name: plant.name, lat: plant.latitude!, lng: plant.longitude! });
    }
  }

  function pickLocation(latitude: number, longitude: number) {
    setDraft((current) => ({ ...current, latitude, longitude }));
    setErrors((current) => {
      const next = { ...current };
      delete next.latitude;
      return next;
    });
    if (awaitingMapPick) {
      setAwaitingMapPick(false);
      setDialogOpen(true);
    }
  }
  function startMapPick() {
    setPickOnMap(true);
    setAwaitingMapPick(true);
    setDialogOpen(false);
    toast.message("Click the map to choose this plant's location.");
  }

  function handleMapPick(latitude: number, longitude: number) {
    if (pickOnMap) {
      pickLocation(latitude, longitude);
      return;
    }
    openNew();
    setPickOnMap(true);
    setDraft({ ...EMPTY_DRAFT, latitude, longitude });
  }

  function searchPlace(value: string) {
    const requestId = ++searchSequence.current;
    setPlaceSearch(value);
    setPlaces([]);
    setPlaceState("idle");
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchAbort.current?.abort();
    if (value.trim().length < 3) return;
    setPlaceState("loading");
    searchTimer.current = setTimeout(async () => {
      const wait = Math.max(0, 1100 - (Date.now() - lastSearchAt.current));
      if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
      if (requestId !== searchSequence.current) return;
      const controller = new AbortController();
      searchAbort.current = controller;
      lastSearchAt.current = Date.now();
      try {
        const params = new URLSearchParams({
          q: value.trim(),
          format: "jsonv2",
          countrycodes: "in",
          limit: "5",
        });
        const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        if (!response.ok) throw new Error("Place search is temporarily unavailable.");
        const result = (await response.json()) as Array<{
          display_name: string;
          lat: string;
          lon: string;
        }>;
        if (requestId !== searchSequence.current) return;
        setPlaces(result);
        setPlaceState(result.length ? "idle" : "empty");
      } catch (searchError) {
        if (!controller.signal.aborted && requestId === searchSequence.current)
          setPlaceState("error");
      }
    }, 1100);
  }

  async function useMyLocation() {
    if (!navigator.geolocation) {
      toast.error("Location is not available in this browser.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setPickOnMap(true);
        pickLocation(Number(coords.latitude.toFixed(5)), Number(coords.longitude.toFixed(5)));
        setFocusPoint({
          lat: coords.latitude,
          lng: coords.longitude,
          zoom: 11,
          key: `geo-${Date.now()}`,
        });
      },
      (geoError) =>
        toast.error(
          geoError.code === geoError.PERMISSION_DENIED
            ? "Location permission was denied. Choose a point on the map instead."
            : "Could not get your location. Choose a point on the map instead.",
        ),
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 },
    );
  }

  async function savePlant(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current) return;
    const nextErrors = validatePlantSite(draft);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    if (duplicate) toast.warning("Another plant has this name. Duplicate names are allowed.");
    const values = {
      name: draft.name.trim(),
      capacity_kw: Number(draft.capacity_kw),
      location: draft.location.trim() || null,
      panel_spec: draft.panel_spec.trim() || null,
      inverter_spec: draft.inverter_spec.trim() || null,
      commissioned_on: draft.commissioned_on || null,
      notes: draft.notes.trim() || null,
      latitude: draft.latitude!,
      longitude: draft.longitude!,
    };
    savingRef.current = true;
    setSaving(true);
    try {
      let saved: Plant;
      if (editing) {
        const changed: TablesUpdate<"plants"> = {};
        for (const [key, value] of Object.entries(values)) {
          if (value !== editing[key as keyof Plant]) Object.assign(changed, { [key]: value });
        }
        if (Object.keys(changed).length) {
          const { data, error: updateError } = await supabase
            .from("plants")
            .update(changed)
            .eq("id", editing.id)
            .select()
            .single();
          if (updateError) throw updateError;
          saved = data;
        } else saved = editing;
      } else {
        const { data, error: insertError } = await supabase
          .from("plants")
          .insert(values)
          .select()
          .single();
        if (insertError) throw insertError;
        saved = data;
      }
      await queryClient.invalidateQueries({ queryKey: plantsQuery.queryKey });
      setSelectedId(saved.id);
      setFocusPoint({
        lat: saved.latitude!,
        lng: saved.longitude!,
        zoom: 11,
        key: `${saved.id}-${Date.now()}`,
      });
      setDialogOpen(false);
      toast.success(editing ? "Plant updated." : "Plant added.");
    } catch (saveError) {
      toast.error(
        `Could not save plant: ${saveError instanceof Error ? saveError.message : "Please try again."}`,
      );
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function deletePlant() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const { error: deleteError } = await supabase
        .from("plants")
        .delete()
        .eq("id", deleteTarget.id);
      if (deleteError) throw deleteError;
      await queryClient.invalidateQueries({ queryKey: plantsQuery.queryKey });
      if (selectedId === deleteTarget.id) setSelectedId("demo-jaipur");
      toast.success("Plant deleted.");
      setDeleteTarget(null);
    } catch (deleteError) {
      toast.error(
        `Could not delete plant: ${deleteError instanceof Error ? deleteError.message : "Please try again."}`,
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Plant Sites</h2>
          <p className="text-sm text-muted-foreground">
            Saved plants and clearly labelled demo sites across India.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" />
          Add plant
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm font-medium" htmlFor="go-city">
          Go to city
        </label>
        <select
          id="go-city"
          className="h-9 rounded-md border bg-background px-3 text-sm"
          defaultValue=""
          onChange={(event) => {
            const city = CITIES_DATA[event.target.value];
            if (city)
              setFocusPoint({
                lat: city.coordinates[0],
                lng: city.coordinates[1],
                zoom: 11,
                key: `city-${event.target.value}-${Date.now()}`,
              });
          }}
        >
          <option value="" disabled>
            Select a city
          </option>
          {CITY_ENTRIES.map(([key, city]) => (
            <option value={key} key={key}>
              {city.name}
            </option>
          ))}
        </select>
        <Button variant="outline" size="sm" onClick={() => setResetKey((key) => key + 1)}>
          <RotateCcw className="mr-2 h-4 w-4" />
          Reset to India
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={!points.some((point) => !point.demo)}
          onClick={() => setFitKey((key) => key + 1)}
        >
          <ScanLine className="mr-2 h-4 w-4" />
          Fit to my plants
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.65fr)_minmax(280px,0.85fr)]">
        <div className="space-y-3">
          <PlantMap
            points={points}
            className="h-[380px] md:h-[480px]"
            picked={pickOnMap ? picked : null}
            {...(pickOnMap || plants.length === 0 ? { onPick: handleMapPick } : {})}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onViewDetails={(id) => {
              const plant = plants.find((item) => item.id === id);
              if (plant) onSelectPlant?.(plant);
              setSelectedId(id);
            }}
            focusPoint={focusPoint}
            resetKey={resetKey}
            fitKey={fitKey}
            fitPoints={savedPoints}
          />
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground"
            aria-label="Map status legend"
          >
            {Object.entries(STATUS).map(([status, item]) => (
              <span key={status} className="inline-flex items-center gap-1.5">
                <span className={cn("h-2.5 w-2.5 rounded-full", item.color.split(" ")[0])} />
                {item.label}
              </span>
            ))}
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
              Demo data
            </span>
            <span>Map tiles © OpenStreetMap contributors</span>
          </div>
        </div>

        <Panel title="Plant list">
          <div className="space-y-3">
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                aria-label="Search plants by name or location"
                placeholder="Search name or location"
                className="pl-9"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="max-h-[420px] space-y-2 overflow-y-auto pr-1">
              {DEMO_PLANTS.filter((point) =>
                `${point.name} ${point.location}`
                  .toLowerCase()
                  .includes(search.toLowerCase().trim()),
              ).map((point) => (
                <PlantRow
                  key={point.id}
                  point={point}
                  selected={selectedId === point.id}
                  onClick={() => focus(point)}
                />
              ))}
              {plants
                .filter((plant) =>
                  `${plant.name} ${plant.location ?? ""}`
                    .toLowerCase()
                    .includes(search.toLowerCase().trim()),
                )
                .map((plant) => {
                  const coords = coordinatesFromRow(plant.latitude, plant.longitude);
                  const point: MapPoint = {
                    id: plant.id,
                    name: plant.name,
                    lat: coords?.lat ?? 0,
                    lng: coords?.lng ?? 0,
                    location: plant.location,
                    capacityKw: plant.capacity_kw,
                    status: siteStatus(plant.id),
                  };
                  return (
                    <PlantRow
                      key={plant.id}
                      point={point}
                      selected={selectedId === plant.id}
                      noLocation={!coords}
                      onClick={() => (coords ? focus(point) : openEdit(plant))}
                      onEdit={() => openEdit(plant)}
                      onDelete={() => setDeleteTarget(plant)}
                    />
                  );
                })}
              {!isLoading && filteredPoints.length === 0 && (
                <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                  No plants match this search.
                </p>
              )}
              {!isLoading && plants.length === 0 && (
                <p className="rounded-md border border-dashed p-3 text-sm text-muted-foreground">
                  Click the map to add your first plant, or select Add plant.
                </p>
              )}
              {isLoading && (
                <p className="p-4 text-sm text-muted-foreground">Loading saved plants…</p>
              )}
            </div>
          </div>
        </Panel>
      </div>

      {selectedPlant && (
        <PlantSummary plant={selectedPlant} onEdit={() => openEdit(selectedPlant)} />
      )}

      <Dialog
        open={dialogOpen}
        onOpenChange={(open) => {
          setDialogOpen(open);
          if (!open) {
            setPickOnMap(false);
            setAwaitingMapPick(false);
          }
        }}
      >
        <DialogContent className="top-auto bottom-0 max-h-[92dvh] w-full max-w-2xl translate-y-0 overflow-y-auto rounded-t-2xl sm:top-[50%] sm:bottom-auto sm:translate-y-[-50%] sm:rounded-lg">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit plant" : "Add plant"}</DialogTitle>
            <DialogDescription>
              Choose a location in India, then add site details. Telemetry shown elsewhere is demo
              data.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={savePlant} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Plant name *" error={errors.name}>
                <Input
                  value={draft.name}
                  maxLength={120}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </Field>
              <Field label="Capacity (kWp) *" error={errors.capacity_kw}>
                <Input
                  type="number"
                  min="1"
                  max="100000"
                  step="any"
                  value={draft.capacity_kw || ""}
                  onChange={(event) =>
                    setDraft({ ...draft, capacity_kw: Number(event.target.value) })
                  }
                />
              </Field>
              <Field label="Location text">
                <Input
                  value={draft.location}
                  onChange={(event) => setDraft({ ...draft, location: event.target.value })}
                  placeholder="City, state"
                />
              </Field>
              <Field label="Commissioned on">
                <Input
                  type="date"
                  value={draft.commissioned_on}
                  onChange={(event) => setDraft({ ...draft, commissioned_on: event.target.value })}
                />
              </Field>
              <Field label="Panel spec">
                <Input
                  value={draft.panel_spec}
                  onChange={(event) => setDraft({ ...draft, panel_spec: event.target.value })}
                />
              </Field>
              <Field label="Inverter spec">
                <Input
                  value={draft.inverter_spec}
                  onChange={(event) => setDraft({ ...draft, inverter_spec: event.target.value })}
                />
              </Field>
            </div>
            <Field label="Notes">
              <textarea
                className="min-h-20 w-full rounded-md border bg-background px-3 py-2 text-sm"
                value={draft.notes}
                onChange={(event) => setDraft({ ...draft, notes: event.target.value })}
              />
            </Field>
            <div className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={pickOnMap ? "default" : "outline"}
                  onClick={startMapPick}
                >
                  <MapPin className="mr-2 h-4 w-4" />
                  Pick on map
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={useMyLocation}>
                  <LocateFixed className="mr-2 h-4 w-4" />
                  Use my location
                </Button>
              </div>
              <label className="block text-sm font-medium" htmlFor="place-search">
                Search place in India
              </label>
              <Input
                id="place-search"
                value={placeSearch}
                onChange={(event) => searchPlace(event.target.value)}
                placeholder="Search with OpenStreetMap Nominatim"
              />
              <p className="text-xs text-muted-foreground">
                Search provided by{" "}
                <a
                  href="https://nominatim.openstreetmap.org/"
                  target="_blank"
                  rel="noreferrer"
                  className="underline"
                >
                  OpenStreetMap Nominatim
                </a>
                . Requests are limited to one per second.
              </p>
              {placeState === "loading" && (
                <p className="text-sm text-muted-foreground">Searching places…</p>
              )}
              {placeState === "empty" && (
                <p className="text-sm text-muted-foreground">
                  No places found in India. Try another search or pick on the map.
                </p>
              )}
              {placeState === "error" && (
                <p className="text-sm text-destructive">
                  Place search failed. Check your connection or pick on the map.
                </p>
              )}
              {!!places.length && (
                <div className="max-h-36 space-y-1 overflow-y-auto">
                  {places.map((place) => (
                    <button
                      type="button"
                      key={`${place.lat}-${place.lon}`}
                      className="block w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted"
                      onClick={() => {
                        const lat = Number(place.lat),
                          lng = Number(place.lon);
                        setPickOnMap(true);
                        pickLocation(lat, lng);
                        setDraft((current) => ({
                          ...current,
                          latitude: lat,
                          longitude: lng,
                          location:
                            current.location || place.display_name.split(",").slice(0, 2).join(","),
                        }));
                        setFocusPoint({ lat, lng, zoom: 11, key: `place-${Date.now()}` });
                        setPlaces([]);
                        setPlaceSearch(place.display_name);
                      }}
                    >
                      {place.display_name}
                    </button>
                  ))}
                </div>
              )}
              <p
                className={cn(
                  "text-sm",
                  errors.latitude ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {picked
                  ? `Picked coordinates: ${picked.lat.toFixed(5)}, ${picked.lng.toFixed(5)} — drag the amber marker to adjust.`
                  : "Click the map to choose coordinates."}
              </p>
              {errors.latitude && <p className="text-xs text-destructive">{errors.latitude}</p>}
              {duplicate && (
                <p className="text-xs text-amber-700 dark:text-amber-300">
                  A plant with this name already exists; duplicates are allowed.
                </p>
              )}
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : editing ? "Save changes" : "Save plant"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {deleteTarget?.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the saved plant and its map marker. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                void deletePlant();
              }}
            >
              {deleting ? "Deleting…" : "Delete plant"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function PlantRow({
  point,
  selected,
  onClick,
  onEdit,
  onDelete,
  noLocation = false,
}: {
  point: MapPoint;
  selected: boolean;
  onClick: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  noLocation?: boolean;
}) {
  const status = statusFor(point);
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-lg border p-2",
        selected && "border-amber-500 ring-1 ring-amber-500/40",
      )}
    >
      <button
        type="button"
        onClick={onClick}
        className="min-w-0 flex-1 text-left"
        aria-pressed={selected}
      >
        <span className="block truncate text-sm font-medium">{point.name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {point.capacityKw} kWp · {point.location || "Location not set"}
        </span>
        <span
          className={cn(
            "mt-1 inline-flex rounded-full px-2 py-0.5 text-[11px]",
            STATUS[status].color,
          )}
        >
          {point.demo ? "Demo data" : `Demo data · ${STATUS[status].label}`}
          {noLocation ? " · Add location" : ""}
        </span>
      </button>
      {onEdit && (
        <Button type="button" variant="ghost" size="icon" aria-label="Edit plant" onClick={onEdit}>
          <Pencil className="h-4 w-4" />
        </Button>
      )}
      {onDelete && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label="Delete plant"
          onClick={onDelete}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      )}
    </div>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5 text-sm font-medium">
      {label}
      {children}
      {error && <span className="block text-xs text-destructive">{error}</span>}
    </label>
  );
}

function PlantSummary({ plant, onEdit }: { plant: Plant; onEdit: () => void }) {
  return (
    <Panel title={plant.name}>
      <div className="mb-3 flex justify-end">
        <Button variant="outline" size="sm" onClick={onEdit}>
          <Pencil className="mr-2 h-4 w-4" />
          Edit details
        </Button>
      </div>
      <div className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        <p>
          <span className="text-muted-foreground">Capacity:</span> {plant.capacity_kw} kWp
        </p>
        <p>
          <span className="text-muted-foreground">Location:</span>{" "}
          {plant.location || "Not provided"}
        </p>
        <p>
          <span className="text-muted-foreground">Panel spec:</span>{" "}
          {plant.panel_spec || "Not provided"}
        </p>
        <p>
          <span className="text-muted-foreground">Inverter spec:</span>{" "}
          {plant.inverter_spec || "Not provided"}
        </p>
        <p>
          <span className="text-muted-foreground">Commissioned:</span>{" "}
          {plant.commissioned_on || "Not provided"}
        </p>
        <p className="sm:col-span-2 lg:col-span-3">
          <span className="text-muted-foreground">Notes:</span> {plant.notes || "None"}
        </p>
      </div>
    </Panel>
  );
}
