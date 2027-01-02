import { NextRequest } from "next/server";
import { auth, currentUser } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import {
  GET as searchGet,
  POST as searchPost,
} from "@/app/api/venues/search/route";
import {
  GET as bookingsGet,
  POST as bookingsPost,
} from "@/app/api/bookings/route";
import { MAX_REQUEST_ID_LENGTH, REQUEST_ID_HEADER } from "@/lib/http/requestId";

jest.mock("@/lib/prisma", () => ({
  prisma: {
    $queryRaw: jest.fn(),
    venue: {
      findUnique: jest.fn(),
    },
    booking: {
      findMany: jest.fn(),
      create: jest.fn(),
    },
    user: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

jest.mock("@clerk/nextjs/server", () => ({
  auth: jest.fn(),
  currentUser: jest.fn(),
}));

jest.mock("@/lib/cache/venueCache", () => ({
  getLatestVenueTimestamp: jest.fn().mockResolvedValue(1700000000000),
  generateETag: jest.fn().mockReturnValue('"1700000000000"'),
}));

jest.mock("@/lib/search/phoneticVenueSearch", () => ({
  searchVenuesPhonetic: jest.fn().mockResolvedValue([]),
}));

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const SEARCH_URL = "https://work-sphere.vercel.app/api/venues/search";
const BOOKINGS_URL = "http://localhost:3000/api/bookings";

describe("X-Request-Id correlation header (#11426)", () => {
  const mockUser = {
    id: "user_reqid_1",
    primaryEmailAddress: {
      emailAddress: "reqid@example.com",
    },
  };

  it("uses the exact header name X-Request-Id", () => {
    expect(REQUEST_ID_HEADER).toBe("X-Request-Id");
  });

  beforeEach(() => {
    jest.clearAllMocks();
    (auth as jest.Mock).mockResolvedValue({ userId: mockUser.id });
    (currentUser as jest.Mock).mockResolvedValue(mockUser);
    (prisma.venue.findUnique as jest.Mock).mockResolvedValue({
      id: "v_1",
      maxCapacity: 10,
    });
    (prisma.booking.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.$transaction as jest.Mock).mockImplementation(
      async (promises: Promise<unknown>[]) => Promise.all(promises),
    );
    (prisma.booking.create as jest.Mock).mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        id: "b_1",
        ...data,
        venue: { id: data.venueId, name: "Cafe Hub" },
      }),
    );
  });

  describe("/api/venues/search", () => {
    it("generates a UUID v4 when GET request has no X-Request-Id", async () => {
      const request = new NextRequest(new URL(`${SEARCH_URL}?q=cafe`));
      const response = await searchGet(request);

      expect(response.status).toBe(200);
      expect(response.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
      expect(response.headers.get("cache-control")).toBe(
        "public, s-maxage=60, stale-while-revalidate=300",
      );
      expect(response.headers.get("vary")).toBe("Accept-Encoding, Accept");
      expect(response.headers.get("etag")).toBe('"1700000000000"');

      const body = await response.json();
      expect(body).toMatchObject({
        success: true,
        count: 0,
        venues: [],
        results: [],
        data: [],
      });
    });

    it("preserves a valid incoming X-Request-Id on GET 200 and trims outer whitespace", async () => {
      const request = new NextRequest(new URL(`${SEARCH_URL}?q=cafe`), {
        headers: { "x-request-id": "  req-venue_123:abc.1  " },
      });
      const response = await searchGet(request);

      expect(response.status).toBe(200);
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe(
        "req-venue_123:abc.1",
      );
    });

    it("preserves a valid incoming UUID X-Request-Id on GET 304 Not Modified", async () => {
      const incomingId = "550e8400-e29b-41d4-a716-446655440000";
      const request = new NextRequest(new URL(SEARCH_URL), {
        headers: {
          "if-none-match": '"1700000000000"',
          "X-Request-Id": incomingId,
        },
      });
      const response = await searchGet(request);

      expect(response.status).toBe(304);
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe(incomingId);
      expect(response.headers.get("etag")).toBe('"1700000000000"');
    });

    it("includes X-Request-Id on GET 400 validation error and 404 not found", async () => {
      const badReq = new NextRequest(new URL(`${SEARCH_URL}?lat=49.2`), {
        headers: { "X-Request-Id": "spatial-bad-1" },
      });
      const badRes = await searchGet(badReq);
      expect(badRes.status).toBe(400);
      expect(badRes.headers.get(REQUEST_ID_HEADER)).toBe("spatial-bad-1");

      (prisma.venue.findUnique as jest.Mock).mockResolvedValueOnce(null);
      const notFoundReq = new NextRequest(new URL(`${SEARCH_URL}?id=missing`), {
        headers: { "X-Request-Id": "venue-404-1" },
      });
      const notFoundRes = await searchGet(notFoundReq);
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get(REQUEST_ID_HEADER)).toBe("venue-404-1");
    });

    it.each([
      ["empty string", ""],
      ["whitespace only", "   "],
      ["contains internal space", "bad request id"],
      ["contains unsafe characters", "<script>alert(1)</script>"],
      ["exceeds max length", "a".repeat(MAX_REQUEST_ID_LENGTH + 1)],
    ])(
      "replaces invalid X-Request-Id (%s) with a UUID v4",
      async (_label, invalidId) => {
        const request = new NextRequest(new URL(`${SEARCH_URL}?q=cafe`), {
          headers: { "X-Request-Id": invalidId },
        });
        const response = await searchGet(request);
        const responseId = response.headers.get(REQUEST_ID_HEADER);

        expect(response.status).toBe(200);
        expect(responseId).toMatch(UUID_V4_PATTERN);
        expect(responseId).not.toBe(invalidId);
      },
    );

    it("handles POST 200, 400, 499, and invalid header responses with X-Request-Id", async () => {
      const validReq = new NextRequest(new URL(SEARCH_URL), {
        method: "POST",
        headers: { "X-Request-Id": "semantic-ok-1" },
        body: JSON.stringify({ query: "quiet cafe" }),
      });
      const validRes = await searchPost(validReq);
      expect(validRes.status).toBe(200);
      expect(validRes.headers.get(REQUEST_ID_HEADER)).toBe("semantic-ok-1");
      expect(await validRes.json()).toMatchObject({
        query: "quiet cafe",
        results: [],
      });

      const invalidHeaderReq = new NextRequest(new URL(SEARCH_URL), {
        method: "POST",
        headers: { "X-Request-Id": "bad header!" },
        body: JSON.stringify({ query: "quiet cafe" }),
      });
      const invalidHeaderRes = await searchPost(invalidHeaderReq);
      expect(invalidHeaderRes.status).toBe(200);
      expect(invalidHeaderRes.headers.get(REQUEST_ID_HEADER)).toMatch(
        UUID_V4_PATTERN,
      );

      const invalidReq = new NextRequest(new URL(SEARCH_URL), {
        method: "POST",
        body: JSON.stringify({ query: "" }),
      });
      const invalidRes = await searchPost(invalidReq);
      expect(invalidRes.status).toBe(400);
      expect(invalidRes.headers.get(REQUEST_ID_HEADER)).toMatch(
        UUID_V4_PATTERN,
      );

      const controller = new AbortController();
      controller.abort();
      const abortedReq = new NextRequest(new URL(SEARCH_URL), {
        method: "POST",
        signal: controller.signal,
        headers: { "X-Request-Id": "semantic-abort-1" },
        body: JSON.stringify({ query: "quiet cafe" }),
      });
      const abortedRes = await searchPost(abortedReq);
      expect(abortedRes.status).toBe(499);
      expect(abortedRes.headers.get(REQUEST_ID_HEADER)).toBe(
        "semantic-abort-1",
      );
    });

    it("includes X-Request-Id on GET 500 internal error", async () => {
      (prisma.venue.findUnique as jest.Mock).mockRejectedValueOnce(
        new Error("DB unavailable"),
      );
      const request = new NextRequest(new URL(`${SEARCH_URL}?id=boom`), {
        headers: { "X-Request-Id": "search-err-500" },
      });
      const response = await searchGet(request);

      expect(response.status).toBe(500);
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("search-err-500");
    });
  });

  describe("/api/bookings", () => {
    it("generates a UUID v4 when GET request has no X-Request-Id", async () => {
      const request = new NextRequest(BOOKINGS_URL);
      const response = await bookingsGet(request);

      expect(response.status).toBe(200);
      expect(response.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
      expect(await response.json()).toEqual({ success: true, data: [] });
    });

    it("preserves a valid incoming X-Request-Id on GET 200 and 401 unauthorized", async () => {
      const okReq = new NextRequest(BOOKINGS_URL, {
        headers: { "x-request-id": "booking-list-42" },
      });
      const okRes = await bookingsGet(okReq);
      expect(okRes.status).toBe(200);
      expect(okRes.headers.get(REQUEST_ID_HEADER)).toBe("booking-list-42");

      (auth as jest.Mock).mockResolvedValueOnce({ userId: null });
      const unauthReq = new NextRequest(BOOKINGS_URL, {
        headers: { "X-Request-Id": "booking-unauth-42" },
      });
      const unauthRes = await bookingsGet(unauthReq);
      expect(unauthRes.status).toBe(401);
      expect(unauthRes.headers.get(REQUEST_ID_HEADER)).toBe(
        "booking-unauth-42",
      );
    });

    it("replaces an invalid incoming X-Request-Id on GET with a UUID v4", async () => {
      const request = new NextRequest(BOOKINGS_URL, {
        headers: { "X-Request-Id": "invalid id with spaces" },
      });
      const response = await bookingsGet(request);

      expect(response.status).toBe(200);
      expect(response.headers.get(REQUEST_ID_HEADER)).toMatch(UUID_V4_PATTERN);
    });

    it("includes X-Request-Id on GET 500 unhandled error from apiHandler", async () => {
      (prisma.booking.findMany as jest.Mock).mockRejectedValueOnce(
        new Error("DB error"),
      );
      const request = new NextRequest(BOOKINGS_URL, {
        headers: { "X-Request-Id": "booking-500-err" },
      });
      const response = await bookingsGet(request);

      expect(response.status).toBe(500);
      expect(response.headers.get(REQUEST_ID_HEADER)).toBe("booking-500-err");
    });

    it("preserves or generates X-Request-Id on POST 200, 400 invalid JSON, and 404 venue not found", async () => {
      jest
        .spyOn(Date, "now")
        .mockReturnValue(new Date("2026-09-01T12:00:00.000Z").getTime());

      try {
        const okReq = new NextRequest(BOOKINGS_URL, {
          method: "POST",
          headers: { "X-Request-Id": "booking-create-1" },
          body: JSON.stringify({
            venueId: "v_1",
            date: "2026-10-01",
            time: "14:00",
          }),
        });
        const okRes = await bookingsPost(okReq);
        expect(okRes.status).toBe(200);
        expect(okRes.headers.get(REQUEST_ID_HEADER)).toBe("booking-create-1");
        expect(await okRes.json()).toMatchObject({
          success: true,
          data: [
            expect.objectContaining({ venueId: "v_1", date: "2026-10-01" }),
          ],
        });

        const invalidHeaderReq = new NextRequest(BOOKINGS_URL, {
          method: "POST",
          headers: { "X-Request-Id": "bad id/with spaces" },
          body: JSON.stringify({
            venueId: "v_1",
            date: "2026-10-01",
            time: "14:00",
          }),
        });
        const invalidHeaderRes = await bookingsPost(invalidHeaderReq);
        expect(invalidHeaderRes.status).toBe(200);
        expect(invalidHeaderRes.headers.get(REQUEST_ID_HEADER)).toMatch(
          UUID_V4_PATTERN,
        );

        const badJsonReq = new NextRequest(BOOKINGS_URL, {
          method: "POST",
          body: "{not json",
        });
        const badJsonRes = await bookingsPost(badJsonReq);
        expect(badJsonRes.status).toBe(400);
        expect(badJsonRes.headers.get(REQUEST_ID_HEADER)).toMatch(
          UUID_V4_PATTERN,
        );

        (prisma.venue.findUnique as jest.Mock).mockResolvedValueOnce(null);
        const missingVenueReq = new NextRequest(BOOKINGS_URL, {
          method: "POST",
          headers: { "X-Request-Id": "booking-404-venue" },
          body: JSON.stringify({
            venueId: "missing",
            date: "2026-10-01",
            time: "14:00",
          }),
        });
        const missingVenueRes = await bookingsPost(missingVenueReq);
        expect(missingVenueRes.status).toBe(404);
        expect(missingVenueRes.headers.get(REQUEST_ID_HEADER)).toBe(
          "booking-404-venue",
        );
      } finally {
        jest.restoreAllMocks();
      }
    });
  });
});
