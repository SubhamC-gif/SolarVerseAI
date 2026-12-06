import { describe, expect, it } from "vitest";
import {
  coordinatesFromRow,
  isValidLatLng,
  roundCoordinate,
  validatePlantSite,
} from "@/lib/plant-site";

const validDraft = {
  name: "Rooftop plant",
  capacity_kw: 12,
  location: "Kolkata",
  panel_spec: "",
  inverter_spec: "",
  commissioned_on: "",
  notes: "",
  latitude: 22.5726,
  longitude: 88.3639,
};

describe("plant site validation", () => {
  it("accepts a complete valid site", () => {
    expect(validatePlantSite(validDraft)).toEqual({});
  });

  it("requires a name, valid capacity, and picked coordinates", () => {
    expect(
      validatePlantSite({
        ...validDraft,
        name: " ",
        capacity_kw: 0,
        latitude: null,
        longitude: null,
      }),
    ).toMatchObject({
      name: "Plant name is required.",
      capacity_kw: "Capacity must be between 1 and 100,000 kWp.",
      latitude: "Choose a location on the map.",
    });
  });

  it("rejects names over 100 characters and out-of-range coordinates", () => {
    expect(validatePlantSite({ ...validDraft, name: "x".repeat(101), latitude: 91 })).toMatchObject(
      {
        name: "Plant name must be 100 characters or fewer.",
        latitude: "The selected coordinates are invalid.",
      },
    );
  });
});

describe("coordinate helpers", () => {
  it("checks bounds and finite values", () => {
    expect(isValidLatLng(90, 180)).toBe(true);
    expect(isValidLatLng(-90, -180)).toBe(true);
    expect(isValidLatLng(90.01, 0)).toBe(false);
    expect(isValidLatLng(Number.NaN, 0)).toBe(false);
  });

  it("rounds coordinates to five decimals", () => {
    expect(roundCoordinate(22.5726123)).toBe(22.57261);
  });

  it("returns null for incomplete coordinates", () => {
    expect(coordinatesFromRow(null, 88)).toBeNull();
    expect(coordinatesFromRow(22, 181)).toBeNull();
    expect(coordinatesFromRow(22.5, 79)).toEqual({ lat: 22.5, lng: 79 });
  });
});
