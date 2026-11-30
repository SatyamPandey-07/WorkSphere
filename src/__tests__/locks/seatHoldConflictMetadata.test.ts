import { POST } from "@/app/api/venues/[venueId]/seats/[seatId]/lock/extend/route";
import {
  extendSeatHold,
  extendSeatHoldWithFenceToken,
} from "@/features/seats/seatHoldService";
import {
  acquireSeatWebLock,
  resetMemorySeatLocks,
} from "@/lib/locks/seatHoldLock";

jest.mock("@clerk/nextjs/server", () => ({
  auth: jest.fn(),
}));

jest.mock("@/lib/redis", () => ({
  getRedis: jest.fn(() => null),
}));

import { auth } from "@clerk/nextjs/server";

const mockedAuth = auth as jest.MockedFunction<typeof auth>;

describe("Seat hold stale fence token conflict metadata (#10630)", () => {
  beforeEach(() => {
    resetMemorySeatLocks();
    jest.clearAllMocks();
    mockedAuth.mockResolvedValue({ userId: "user-holder-1" } as never);
  });

  afterEach(() => {
    resetMemorySeatLocks();
  });

  it("returns expectedFenceToken and receivedFenceToken when extendSeatHold rejects a stale token", async () => {
    const acquired = await acquireSeatWebLock(
      "venue-1",
      "seat-A1",
      "user-holder-1",
      "Gaurika",
      300,
    );
    expect(acquired.success).toBe(true);
    const currentToken = acquired.fencingToken!;

    // Advance fence token once so current stored token is strictly higher
    const advanced = await extendSeatHoldWithFenceToken(
      {
        venueId: "venue-1",
        seatId: "seat-A1",
        userId: "user-holder-1",
        fenceToken: currentToken + BigInt(5),
      },
      { redis: null },
    );
    expect(advanced.status).toBe("EXTENDED");

    // Attempt extension with a stale fence token via Redis Lua path
    const mockRedis = {
      eval: jest
        .fn()
        .mockResolvedValue([
          -2,
          "STALE_TOKEN",
          (currentToken + BigInt(5)).toString(),
        ]),
    };

    const staleResult = await extendSeatHold(
      {
        venueId: "venue-1",
        seatId: "seat-A1",
        userId: "user-holder-1",
        fenceToken: currentToken.toString(),
      },
      { redis: mockRedis },
    );

    expect(staleResult).toEqual({
      status: "REJECTED",
      reason: "STALE_TOKEN",
      currentFencingToken: (currentToken + BigInt(5)).toString(),
      expectedFenceToken: (currentToken + BigInt(5)).toString(),
      receivedFenceToken: currentToken.toString(),
    });
  });

  it("emits { expectedFenceToken, receivedFenceToken } in 409 Conflict HTTP response", async () => {
    const acquired = await acquireSeatWebLock(
      "venue-42",
      "seat-B7",
      "user-holder-1",
      "Gaurika",
      300,
    );
    expect(acquired.success).toBe(true);
    const activeFenceToken = acquired.fencingToken!.toString();

    // Send an equal (non-monotonic / stale) fence token
    const req = new Request(
      "http://localhost/api/venues/venue-42/seats/seat-B7/lock/extend",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fencingToken: activeFenceToken,
        }),
      },
    );

    const res = await POST(req, {
      params: Promise.resolve({ venueId: "venue-42", seatId: "seat-B7" }),
    });

    expect(res.status).toBe(409);
    const body = await res.json();

    expect(body).toMatchObject({
      code: "STALE_FENCE_TOKEN",
      expectedFenceToken: activeFenceToken,
      receivedFenceToken: activeFenceToken,
    });
    // Support both flat and nested details depending on apiError helper shape
    const metadata = body.details ?? body;
    expect(metadata.expectedFenceToken).toBe(activeFenceToken);
    expect(metadata.receivedFenceToken).toBe(activeFenceToken);
  });
});