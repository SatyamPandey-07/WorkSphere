import { NextRequest } from "next/server";
import { GET } from "@/app/api/venues/[venueId]/wifi-prediction/route";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    venue: {
      findUnique: jest.fn(),
    },
  },
}));

describe("GET /api/venues/[venueId]/wifi-prediction", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("returns 404 when venue does not exist", async () => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue(null);

    const req = new NextRequest(
      "http://localhost/api/venues/nonexistent/wifi-prediction",
    );
    const res = await GET(req, {
      params: Promise.resolve({ venueId: "nonexistent" }),
    });

    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.code).toBe("VENUE_NOT_FOUND");
  });

  it("returns empty predictions and insufficientData metadata when no historical telemetry exists", async () => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_no_telemetry",
      name: "Empty Venue",
      wifiSpeed: 100,
      wifiTelemetry: [],
    });

    const req = new NextRequest(
      "http://localhost/api/venues/venue_no_telemetry/wifi-prediction",
    );
    const res = await GET(req, {
      params: Promise.resolve({ venueId: "venue_no_telemetry" }),
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.predictions).toEqual([]);
    expect(data.metadata).toEqual({
      hasTelemetry: false,
      insufficientData: true,
      totalSamples: 0,
      source: "profile_estimate",
      venueBaseSpeed: 100,
    });
  });

  it("aggregates actual recorded download, upload, and latency measurements without synthetic noise", async () => {
    // Two records at 10:15 and 10:45 (hour 10)
    const telemetry = [
      {
        download: 120,
        upload: 40,
        latency: 15,
        crowdLevel: "moderate",
        timestamp: new Date("2026-11-20T10:15:00Z"),
      },
      {
        download: 80,
        upload: 20,
        latency: 25,
        crowdLevel: "moderate",
        timestamp: new Date("2026-11-20T10:45:00Z"),
      },
      // One record at 14:00 (hour 14)
      {
        download: 60,
        upload: 15,
        latency: 30,
        crowdLevel: "busy",
        timestamp: new Date("2026-11-20T14:00:00Z"),
      },
    ];

    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_with_data",
      name: "Active Venue",
      wifiSpeed: 75,
      wifiTelemetry: telemetry,
    });

    const req = new NextRequest(
      "http://localhost/api/venues/venue_with_data/wifi-prediction",
    );
    const res = await GET(req, {
      params: Promise.resolve({ venueId: "venue_with_data" }),
    });

    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.metadata.hasTelemetry).toBe(true);
    expect(data.metadata.insufficientData).toBe(false);
    expect(data.metadata.totalSamples).toBe(3);
    expect(data.metadata.source).toBe("telemetry");

    // Only hours with real telemetry should be in predictions (hours with no records must NOT be fabricated)
    expect(data.predictions).toHaveLength(2);

    // Hour 10 check: download = (120 + 80)/2 = 100, upload = (40 + 20)/2 = 30, latency = (15 + 25)/2 = 20
    const hour10 = data.predictions.find((p: any) => p.time.includes("10"));
    expect(hour10).toBeDefined();
    expect(hour10.download).toBe(100);
    expect(hour10.upload).toBe(30);
    expect(hour10.latency).toBe(20);
    expect(hour10.crowd).toBe("moderate");
    expect(hour10.sampleCount).toBe(2);
    expect(hour10.isEstimate).toBe(false);

    // Hour 14 check: download = 60, upload = 15, latency = 30
    const hour14 = data.predictions.find((p: any) => p.time.includes("2 PM"));
    expect(hour14).toBeDefined();
    expect(hour14.download).toBe(60);
    expect(hour14.upload).toBe(15);
    expect(hour14.latency).toBe(30);
    expect(hour14.crowd).toBe("busy");
    expect(hour14.sampleCount).toBe(1);
    expect(hour14.isEstimate).toBe(false);
  });

  it("produces deterministic, stable results across repeated calls for identical telemetry", async () => {
    const telemetry = [
      {
        download: 50,
        upload: 25,
        latency: 10,
        crowdLevel: "quiet",
        timestamp: new Date("2026-11-20T09:00:00Z"),
      },
    ];

    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_stable",
      name: "Stable Venue",
      wifiSpeed: 50,
      wifiTelemetry: telemetry,
    });

    const req1 = new NextRequest(
      "http://localhost/api/venues/venue_stable/wifi-prediction",
    );
    const res1 = await GET(req1, {
      params: Promise.resolve({ venueId: "venue_stable" }),
    });
    const data1 = await res1.json();

    const req2 = new NextRequest(
      "http://localhost/api/venues/venue_stable/wifi-prediction",
    );
    const res2 = await GET(req2, {
      params: Promise.resolve({ venueId: "venue_stable" }),
    });
    const data2 = await res2.json();

    expect(data1).toEqual(data2);
  });

  it("computes rssiSummary from telemetry samples and handles missing RSSI safely", async () => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_rssi",
      name: "RSSI Venue",
      wifiSpeed: 100,
      wifiTelemetry: [
        {
          download: 120,
          upload: 40,
          latency: 15,
          rssiDbm: -48,
          crowdLevel: "moderate",
          timestamp: new Date("2026-11-20T10:15:00Z"),
        },
        {
          download: 90,
          upload: 30,
          latency: 20,
          rssiDbm: -52,
          crowdLevel: "moderate",
          timestamp: new Date("2026-11-20T10:45:00Z"),
        },
      ],
    });

    const req = new NextRequest(
      "http://localhost/api/venues/venue_rssi/wifi-prediction",
    );
    const res = await GET(req, {
      params: Promise.resolve({ venueId: "venue_rssi" }),
    });

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.rssiSummary).toEqual({
      avgRssiDbm: -50,
      tier: "Excellent",
      sampleCount: 2,
      videoCallReady: true,
      codeSyncReady: true,
    });
  });

  it.each([
    ["negative upload", -10],
    ["zero upload", 0],
    ["upload below the minimum", 0.05],
  ])("clamps %s to 0.1 Mbps and marks it degraded", async (_label, upload) => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_clamped_upload",
      name: "Clamped Upload Venue",
      wifiSpeed: 100,
      wifiTelemetry: [
        {
          download: 50,
          upload,
          latency: 10,
          crowdLevel: "quiet",
          timestamp: new Date("2026-11-20T09:00:00Z"),
        },
      ],
    });

    const res = await GET(
      new NextRequest("http://localhost/api/venues/venue_clamped_upload/wifi-prediction"),
      { params: Promise.resolve({ venueId: "venue_clamped_upload" }) },
    );
    const data = await res.json();

    expect(data.predictions[0].upload).toBe(0.1);
    expect(data.predictions[0].quality).toBe("degraded");
  });

  it.each([
    ["exactly the minimum", 0.1, "good"],
    ["a fractional upload", 0.3, "good"],
  ])("preserves %s upload precision and quality", async (_label, upload, quality) => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_precise_upload",
      name: "Precise Upload Venue",
      wifiSpeed: 100,
      wifiTelemetry: [
        {
          download: 50,
          upload,
          latency: 10,
          crowdLevel: "quiet",
          timestamp: new Date("2026-11-20T09:00:00Z"),
        },
      ],
    });

    const res = await GET(
      new NextRequest("http://localhost/api/venues/venue_precise_upload/wifi-prediction"),
      { params: Promise.resolve({ venueId: "venue_precise_upload" }) },
    );
    const data = await res.json();

    expect(data.predictions[0].upload).toBe(upload);
    expect(data.predictions[0].quality).toBe(quality);
  });

  it("keeps normal positive upload predictions and quality unchanged", async () => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_normal_upload",
      name: "Normal Upload Venue",
      wifiSpeed: 100,
      wifiTelemetry: [
        {
          download: 50,
          upload: 25,
          latency: 10,
          crowdLevel: "quiet",
          timestamp: new Date("2026-11-20T09:00:00Z"),
        },
      ],
    });

    const res = await GET(
      new NextRequest("http://localhost/api/venues/venue_normal_upload/wifi-prediction"),
      { params: Promise.resolve({ venueId: "venue_normal_upload" }) },
    );
    const data = await res.json();

    expect(data.predictions[0].upload).toBe(25);
    expect(data.predictions[0].quality).toBe("good");
  });

  it("handles extreme poor signal and packet loss without non-finite values", async () => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_extreme_signal",
      name: "Extreme Signal Venue",
      wifiSpeed: 100,
      wifiTelemetry: [
        {
          download: 50,
          upload: 0,
          latency: 10,
          rssiDbm: -95,
          packetLoss: 50,
          interference: Number.POSITIVE_INFINITY,
          distance: Number.NaN,
          crowdLevel: "busy",
          timestamp: new Date("2026-11-20T09:00:00Z"),
        },
      ],
    });

    const res = await GET(
      new NextRequest("http://localhost/api/venues/venue_extreme_signal/wifi-prediction"),
      { params: Promise.resolve({ venueId: "venue_extreme_signal" }) },
    );
    const data = await res.json();

    expect(data.rssiSummary.avgRssiDbm).toBe(-95);
    expect(data.predictions[0].upload).toBe(0.1);
    Object.values(data.predictions[0]).forEach((value) => {
      if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
    });
  });

  it.each([
    ["download", Number.NaN, 40, 15, 0],
    ["download", Number.POSITIVE_INFINITY, 40, 15, 0],
    ["download", Number.NEGATIVE_INFINITY, 40, 15, 0],
    ["upload", 50, Number.NaN, 15, 0.1],
    ["upload", 50, Number.POSITIVE_INFINITY, 15, 0.1],
    ["upload", 50, Number.NEGATIVE_INFINITY, 15, 0.1],
    ["latency", 50, 40, Number.NaN, 0],
    ["latency", 50, 40, Number.POSITIVE_INFINITY, 0],
    ["latency", 50, 40, Number.NEGATIVE_INFINITY, 0],
  ])("uses finite fallback values for non-finite %s metrics", async (_metric, download, upload, latency, expected) => {
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "venue_non_finite_metrics",
      name: "Non-finite Metrics Venue",
      wifiSpeed: 100,
      wifiTelemetry: [
        {
          download,
          upload,
          latency,
          crowdLevel: "quiet",
          timestamp: new Date("2026-11-20T09:00:00Z"),
        },
      ],
    });

    const res = await GET(
      new NextRequest("http://localhost/api/venues/venue_non_finite_metrics/wifi-prediction"),
      { params: Promise.resolve({ venueId: "venue_non_finite_metrics" }) },
    );
    const data = await res.json();

    expect(data.predictions).toHaveLength(1);
    const prediction = data.predictions[0];
    if (_metric === "download") expect(prediction.download).toBe(expected);
    if (_metric === "upload") expect(prediction.upload).toBe(expected);
    if (_metric === "latency") expect(prediction.latency).toBe(expected);
    Object.values(prediction).forEach((value) => {
      if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
    });
  });
});
