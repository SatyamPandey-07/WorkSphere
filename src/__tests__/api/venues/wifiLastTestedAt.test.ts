jest.mock("svix", () => ({
  Webhook: jest.fn(),
}));

import { NextRequest } from "next/server";
import { GET as getVenues } from "@/app/api/venues/route";
import { prisma } from "@/lib/prisma";

jest.mock("@clerk/nextjs/server", () => ({
  auth: jest.fn().mockResolvedValue({ userId: null }),
}));

jest.mock("@/lib/prisma", () => ({
  prisma: {
    venue: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([]),
    },
    $queryRaw: jest.fn().mockResolvedValue([]),
    $executeRaw: jest.fn().mockResolvedValue(1),
  },
}));

jest.mock("@/lib/rateLimit", () => ({
  rateLimit: jest.fn().mockResolvedValue(true),
  getRateLimitInfo: jest
    .fn()
    .mockResolvedValue({ resetTime: Date.now() + 60000 }),
  resetRateLimit: jest.fn(),
}));

jest.mock("@/lib/cache/venueCache", () => ({
  getLatestVenueTimestamp: jest.fn().mockResolvedValue(1700000000000),
  generateETag: jest.fn().mockReturnValue('"1700000000000"'),
}));

jest.mock("@/lib/search/spatialVenueSearch", () => ({
  DEFAULT_SEARCH_RADIUS_METERS: 5000,
  MAX_SEARCH_RADIUS_METERS: 100000,
  MAX_SPATIAL_RESULT_LIMIT: 50,
  searchVenuesNearby: jest.fn().mockResolvedValue([]),
}));

describe("GET /api/venues wifiLastTestedAt telemetry mapping (#11503)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("includes only the latest WifiTelemetry timestamp and maps it to wifiLastTestedAt", async () => {
    const testedAt = new Date("2026-11-15T14:30:00.000Z");

    (prisma.venue.findMany as jest.Mock).mockResolvedValue([
      {
        id: "v-with-telemetry",
        name: "Fiber Hub",
        wifiSpeed: 220,
        wifiTelemetry: [{ timestamp: testedAt }],
      },
      {
        id: "v-without-telemetry",
        name: "Quiet Library",
        wifiSpeed: 80,
        wifiTelemetry: [],
      },
    ]);
    (prisma.venue.count as jest.Mock).mockResolvedValue(2);

    const request = new NextRequest("http://localhost:3000/api/venues");
    const response = await getVenues(request);
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(prisma.venue.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          wifiTelemetry: {
            select: { timestamp: true },
            orderBy: { timestamp: "desc" },
            take: 1,
          },
        }),
      }),
    );

    expect(json.venues[0].wifiLastTestedAt).toBe(testedAt.toISOString());
    expect(json.venues[0].wifiTelemetry).toBeUndefined();

    expect(json.venues[1].wifiLastTestedAt).toBeNull();
    expect(json.venues[1].wifiTelemetry).toBeUndefined();
  });

  it("returns null wifiLastTestedAt when telemetry is missing in filtered queries", async () => {
    (prisma.venue.findMany as jest.Mock).mockResolvedValue([
      {
        id: "v-no-field",
        name: "Legacy Cafe",
        wifiSpeed: 100,
      },
    ]);
    (prisma.venue.count as jest.Mock).mockResolvedValue(1);

    const request = new NextRequest(
      "http://localhost:3000/api/venues?minWifiSpeed=100",
    );
    const response = await getVenues(request);
    const json = await response.json();

    expect(response.status).toBe(200);
    expect(json.venues[0].wifiLastTestedAt).toBeNull();
  });
});
