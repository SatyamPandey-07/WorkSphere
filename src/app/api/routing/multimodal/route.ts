/**
 * route.ts
 * API endpoint exposing the multi-modal routing matrix to the frontend map components.
 */

import { NextRequest, NextResponse } from "next/server";
import { MicroMobilityAggregator } from "@/core/routing/MicroMobilityAggregator";
import { TransitGraphBuilder } from "@/core/routing/TransitGraphBuilder";
import { MultiModalDijkstra } from "@/core/routing/MultiModalDijkstra";
import {
  calculateEcoRoute,
  areValidCoordinates,
  generateMultiModalRouteCards,
  findNearbyBikeParking,
  computeBikeCommuteWithLockup,
  generateDefaultVenueBikeStations,
  DEFAULT_BIKE_PARKING_RADIUS_METERS,
  type BikeParkingStationInput,
} from "@/lib/routing/ecoRoutingEngine";

export async function POST(request: NextRequest) {
  try {
    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }

    const {
      startLat,
      startLng,
      endLat,
      endLng,
      radiusMeters = 1000,
      bikeParkingRadiusMeters = DEFAULT_BIKE_PARKING_RADIUS_METERS,
      includeMicroMobilityInfrastructure = true,
      bikeStations,
      elevationProfile,
      elevationGainMeters,
      weightKg,
      unitPreference = "metric",
    } = body || {};

    if (
      typeof startLat !== "number" ||
      typeof startLng !== "number" ||
      typeof endLat !== "number" ||
      typeof endLng !== "number" ||
      !areValidCoordinates({ lat: startLat, lng: startLng }) ||
      !areValidCoordinates({ lat: endLat, lng: endLng })
    ) {
      return NextResponse.json(
        { error: "Missing coordinates" },
        { status: 400 },
      );
    }

    // 1. Fetch micro-mobility options (gracefully handle if aggregator fails)
    let vehicles: any[] = [];
    try {
      const aggregator = new MicroMobilityAggregator();
      vehicles = await aggregator.fetchVehiclesInRadius(
        startLat,
        startLng,
        radiusMeters,
      );
    } catch (aggError) {
      console.warn(
        "[multimodal/route] MicroMobilityAggregator error:",
        aggError,
      );
    }

    // 2. Build graph (with robust routing engine fallback)
    const graph = new TransitGraphBuilder();
    graph.addNode({
      id: "start",
      type: "road_intersection",
      latitude: startLat,
      longitude: startLng,
    });
    graph.addNode({
      id: "end",
      type: "venue",
      latitude: endLat,
      longitude: endLng,
    });

    if (vehicles && vehicles.length > 0) {
      graph.mergeMicroMobilityData(vehicles, "end");
    }

    // Calculate walking edge via eco routing engine (handles 503/504/timeout with Haversine fallback)
    const ecoRoute = await calculateEcoRoute(
      { lat: startLat, lng: startLng },
      { lat: endLat, lng: endLng },
      { profile: "walking" },
    );

    // Zero is a real result (start equals end), so no default replaces it.
    const walkingDistanceMeters = ecoRoute.distanceMeters;
    const walkingDurationSeconds = ecoRoute.durationSeconds;

    graph.addEdge({
      fromId: "start",
      toId: "end",
      mode: "walking",
      distanceMeters: walkingDistanceMeters,
      durationSeconds: walkingDurationSeconds,
      cost: 0,
    });

    // 3. Calculate route via Dijkstra
    const dijkstra = new MultiModalDijkstra(graph, 1.0, 0.5);
    const path = dijkstra.findOptimalRoute("start", "end");
    // A walking leg without the routing server is a straight-line estimate.
    const route =
      path && ecoRoute.isEstimated && path.modes.includes("walking")
        ? {
            ...path,
            isEstimated: true,
            fallbackReason: ecoRoute.fallbackReason,
          }
        : path;

    // 4. Generate eco-commute route recommendation cards with elevation badges & calorie chips
    const hasMicroMobility = vehicles && vehicles.length > 0;
    const routeCards = generateMultiModalRouteCards({
      walkingDistanceMeters,
      walkingDurationSeconds,
      hasMicroMobility,
      microMobilityVehicleCount: vehicles.length,
      microMobilityDistanceMeters: 1500,
      microMobilityDurationSeconds: 360,
      microMobilityCost: vehicles[0]?.pricePerMinute
        ? vehicles[0].pricePerMinute * 6
        : 2.5,
      elevationProfile,
      elevationGainMeters,
      weightKg,
      unitPreference,
    });

    // 5. Match secured bike racks and bike-share stations within 300m of venue
    const showMicroMobilityInfra = includeMicroMobilityInfrastructure !== false;
    const candidateBikeStations: BikeParkingStationInput[] = Array.isArray(
      bikeStations,
    )
      ? bikeStations
      : generateDefaultVenueBikeStations({ lat: endLat, lng: endLng });

    const bikeParkingMarkers = showMicroMobilityInfra
      ? findNearbyBikeParking(
          { lat: endLat, lng: endLng },
          candidateBikeStations,
          { maxRadiusMeters: bikeParkingRadiusMeters },
        )
      : [];

    const bikeCommute = showMicroMobilityInfra
      ? computeBikeCommuteWithLockup(
          { lat: startLat, lng: startLng },
          { lat: endLat, lng: endLng },
          candidateBikeStations,
          { maxRadiusMeters: bikeParkingRadiusMeters },
        )
      : null;

    return NextResponse.json(
      {
        success: true,
        route: route || {
          path: ["start", "end"],
          totalDurationSeconds: ecoRoute.durationSeconds,
          totalCost: 0,
          modes: ["walking"],
          isEstimated: true,
          fallbackReason: "NO_GRAPH_PATH",
        },
        // Also covers the walking card, which uses the same figures.
        isEstimated: ecoRoute.isEstimated || !route,
        availableVehicles: vehicles,
        routeCards,
        recommendationCards: routeCards,
        bikeParkingMarkers,
        bikeCommute,
        microMobilityInfrastructure: {
          visible: showMicroMobilityInfra,
          radiusMeters: bikeParkingRadiusMeters,
          markerCount: bikeParkingMarkers.length,
        },
      },
      { status: 200 },
    );
  } catch (error: any) {
    console.error("Multi-modal routing error:", error);
    return NextResponse.json(
      { error: error?.message || "Internal server error" },
      { status: 500 },
    );
  }
}
