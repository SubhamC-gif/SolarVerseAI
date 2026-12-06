export type PlantSiteStatus = "healthy" | "underperforming" | "fault" | "offline";

export type PlantSiteDraft = {
  name: string;
  capacity_kw: number;
  location: string;
  panel_spec: string;
  inverter_spec: string;
  commissioned_on: string;
  notes: string;
  latitude: number | null;
  longitude: number | null;
};

export function validatePlantSite(
  draft: PlantSiteDraft,
): Partial<Record<keyof PlantSiteDraft, string>> {
  const errors: Partial<Record<keyof PlantSiteDraft, string>> = {};
  const name = draft.name.trim();
  if (!name) errors.name = "Plant name is required.";
  else if (name.length > 100) errors.name = "Plant name must be 100 characters or fewer.";
  if (!Number.isFinite(draft.capacity_kw) || draft.capacity_kw < 1 || draft.capacity_kw > 100000) {
    errors.capacity_kw = "Capacity must be between 1 and 100,000 kWp.";
  }
  if (draft.latitude === null || draft.longitude === null) {
    errors.latitude = "Choose a location on the map.";
  } else if (!isValidLatLng(draft.latitude, draft.longitude)) {
    errors.latitude = "The selected coordinates are invalid.";
  }
  return errors;
}

export function isValidLatLng(latitude: number, longitude: number): boolean {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

export function roundCoordinate(value: number): number {
  return Number(value.toFixed(5));
}

export function coordinatesFromRow(latitude: number | null, longitude: number | null) {
  if (latitude === null || longitude === null || !isValidLatLng(latitude, longitude)) return null;
  return { lat: latitude, lng: longitude };
}
