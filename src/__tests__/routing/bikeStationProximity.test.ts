import { NextRequest } from "next/server";
import { POST } from "@/app/api/routing/multimodal/route";
import { MicroMobilityAggregator } from "@/core/routing/MicroMobilityAggregator";
import {
  findNearbyBikeParking,
  computeBikeCommuteWithLockup,
  DEFAULT_BIKE_LOCKUP_SECONDS,
  type BikeParkingStationInput,
} from "@/lib/routing/ecoRoutingEngine";

jest.mock("@/core/routing/MicroMobilityAggregator");

const mockFetchVehiclesInRadius = jest.fn();
(MicroMobilityAggregator as jest.Mock).mockImplementation(() => ({
  fetchVehiclesInRadius: mockFetchVehiclesInRadius,
}));

const VENUE = { lat: 37.7833, lng: -122.4167 };
const ORIGIN = { lat: 37.7749, lng: -122.4194 };

const SAMPLE_STATIONS: BikeParkingStationInput[] = [
  {
    id: "far-station",
    name: "Far Transit Dock",
    kind: "bike_share",
    lat: 37.788, // ~520m away (> 300m)
    lng: -122.4167,
    capacity: 24,
    availableDocks: 10,
    availableBikes: 14,
  },
  {
    id: "mid-rack",
    name: "Corner Plaza Rack",
    kind: "bike_rack",
    lat: 37.785, // ~189m away
    lng: -122.4167,
    capacity: 12,
    availableDocks: 6,
  },
  {
    id: "closest-rack",
    name: "Venue Entrance Rack",
    kind: "bike_rack",
    lat: 37.7839, // ~67m away
    lng: -122.4167,
    capacity: 10,
    availableDocks: 7,
    isCovered: true,
    isSecured: true,
  },
];

describe("Bike station proximity matching & lockup commute (#9725)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchVehiclesInRadius.mockResolvedValue([]);
  });

  it("matches only bike parking spots within 300m sorted by closest distance", () => {
    const spots = findNearbyBikeParking(VENUE, SAMPLE_STATIONS);

    expect(spots).toHaveLength(2);
    expect(spots[0].id).toBe("closest-rack");
    expect(spots[0].distanceToVenueMeters).toBeLessThan(100);
    expect(spots[0].walkingTransferSeconds).toBeGreaterThan(0);
    expect(spots[0].capacity).toBe(10);
    expect(spots[0].availableDocks).toBe(7);
    expect(spots[1].id).toBe("mid-rack");
    expect(spots.some((s) => s.id === "far-station")).toBe(false);
  });

  it("returns empty array for invalid venue coordinates or null stations", () => {
    expect(findNearbyBikeParking(null, SAMPLE_STATIONS)).toEqual([]);
    expect(
      findNearbyBikeParking({ lat: 999, lng: -122.4 }, SAMPLE_STATIONS),
    ).toEqual([]);
    expect(findNearbyBikeParking(VENUE, null)).toEqual([]);
  });

  it("computes total commute time including cycling, bike lockup, and walking transfer", () => {
    const summary = computeBikeCommuteWithLockup(
      ORIGIN,
      VENUE,
      SAMPLE_STATIONS,
    );

    expect(summary).not.toBeNull();
    expect(summary!.station?.id).toBe("closest-rack");
    expect(summary!.lockupSeconds).toBe(DEFAULT_BIKE_LOCKUP_SECONDS);
    expect(summary!.walkingTransferSeconds).toBe(
      summary!.station!.walkingTransferSeconds,
    );
    expect(summary!.totalCommuteSeconds).toBe(
      summary!.cyclingDurationSeconds +
        summary!.lockupSeconds +
        summary!.walkingTransferSeconds,
    );
  });

  it("falls back cleanly when no bike station exists within 300m", () => {
    const summary = computeBikeCommuteWithLockup(ORIGIN, VENUE, [
      SAMPLE_STATIONS[0],
    ]);

    expect(summary).not.toBeNull();
    expect(summary!.station).toBeNull();
    expect(summary!.walkingTransferSeconds).toBe(0);
    expect(summary!.totalCommuteSeconds).toBe(
      summary!.cyclingDurationSeconds + DEFAULT_BIKE_LOCKUP_SECONDS,
    );
  });

  it("returns bikeParkingMarkers and bikeCommute from POST /api/routing/multimodal and respects toggle filter", async () => {
    const enabledReq = new NextRequest(
      "http://localhost:3000/api/routing/multimodal",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startLat: ORIGIN.lat,
          startLng: ORIGIN.lng,
          endLat: VENUE.lat,
          endLng: VENUE.lng,
          bikeStations: SAMPLE_STATIONS,
          includeMicroMobilityInfrastructure: true,
        }),
      },
    );

    const enabledRes = await POST(enabledReq);
    expect(enabledRes.status).toBe(200);
    const enabledJson = await enabledRes.json();

    expect(enabledJson.microMobilityInfrastructure).toEqual({
      visible: true,
      radiusMeters: 300,
      markerCount: 2,
    });
    expect(enabledJson.bikeParkingMarkers).toHaveLength(2);
    expect(enabledJson.bikeParkingMarkers[0].id).toBe("closest-rack");
    expect(enabledJson.bikeCommute.totalCommuteSeconds).toBeGreaterThan(
      enabledJson.bikeCommute.cyclingDurationSeconds,
    );

    const hiddenReq = new NextRequest(
      "http://localhost:3000/api/routing/multimodal",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startLat: ORIGIN.lat,
          startLng: ORIGIN.lng,
          endLat: VENUE.lat,
          endLng: VENUE.lng,
          bikeStations: SAMPLE_STATIONS,
          includeMicroMobilityInfrastructure: false,
        }),
      },
    );

    const hiddenRes = await POST(hiddenReq);
    expect(hiddenRes.status).toBe(200);
    const hiddenJson = await hiddenRes.json();

    expect(hiddenJson.microMobilityInfrastructure).toEqual({
      visible: false,
      radiusMeters: 300,
      markerCount: 0,
    });
    expect(hiddenJson.bikeParkingMarkers).toEqual([]);
    expect(hiddenJson.bikeCommute).toBeNull();
  });
});
