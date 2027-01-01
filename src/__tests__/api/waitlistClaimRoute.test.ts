/**
 * @jest-environment node
 */
/**
 * Route-level concurrency test for POST /api/waitlist/[waitlistId]/claim.
 *
 * Verifies that two concurrent claim requests for a single available seat
 * result in exactly one 200 OK (one CONFIRMED booking) and one 409 Conflict.
 */

const mockAuth = jest.fn();

jest.mock("@clerk/nextjs/server", () => ({
  auth: () => mockAuth(),
}));

jest.mock("@/lib/prisma", () => {
  const db: any = {
    waitlist: [],
    seats: [],
    bookings: [],
    users: [
      { id: "u1", email: "u1@example.com" },
      { id: "u2", email: "u2@example.com" },
    ],
  };
  let seq = 0;
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  const match = (row: any, where: any = {}) =>
    Object.entries(where).every(([key, value]: [string, any]) => {
      if (value && typeof value === "object" && !(value instanceof Date)) {
        if ("in" in value) return value.in.includes(row[key]);
        if ("not" in value) return row[key] !== value.not;
        if ("lt" in value) return row[key] < value.lt;
        if ("has" in value) return (row[key] || []).includes(value.has);
        return true;
      }
      return row[key] === value;
    });

  const sortBy = (rows: any[], orderBy?: any) => {
    if (!orderBy) return rows;
    const [[key, dir]] = Object.entries(orderBy) as [string, string][];
    return [...rows].sort(
      (a, b) =>
        (a[key] > b[key] ? 1 : a[key] < b[key] ? -1 : 0) *
        (dir === "desc" ? -1 : 1),
    );
  };

  const withRelations = (rows: any[], include?: any) =>
    rows.map((row) => ({
      ...row,
      ...(include?.user
        ? { user: db.users.find((u: any) => u.id === row.userId) }
        : {}),
      ...(include?.venue ? { venue: { name: "Hub" } } : {}),
      ...(include?.seat
        ? { seat: db.seats.find((s: any) => s.id === row.seatId) ?? null }
        : {}),
    }));

  const tx: any = {
    $queryRaw: async () => {
      await tick();
      return [];
    },
    venueSeatWaitlist: {
      findFirst: async ({ where, include }: any) => (
        await tick(),
        withRelations(
          db.waitlist.filter((r: any) => match(r, where)),
          include,
        )[0] ?? null
      ),
      findUnique: async ({ where }: any) => (
        await tick(),
        db.waitlist.find((r: any) => r.id === where.id) ?? null
      ),
      findMany: async ({ where, include, orderBy }: any) => (
        await tick(),
        withRelations(
          sortBy(
            db.waitlist.filter((r: any) => match(r, where)),
            orderBy,
          ),
          include,
        )
      ),
      updateMany: async ({ where, data }: any) => {
        await tick();
        const rows = db.waitlist.filter((r: any) => match(r, where));
        rows.forEach((r: any) => Object.assign(r, data));
        return { count: rows.length };
      },
      update: async ({ where, data }: any) => {
        await tick();
        const row = db.waitlist.find((r: any) => r.id === where.id);
        Object.assign(row, data);
        return row;
      },
    },
    venueSeat: {
      findMany: async ({ where, orderBy, select }: any) => {
        await tick();
        const rows = sortBy(
          db.seats.filter((r: any) => match(r, where)),
          orderBy,
        );
        return select ? rows.map((r: any) => ({ id: r.id })) : rows;
      },
      findUnique: async ({ where }: any) => (
        await tick(),
        db.seats.find((s: any) => s.id === where.id) ?? null
      ),
      count: async ({ where }: any) => (
        await tick(),
        db.seats.filter((r: any) => match(r, where)).length
      ),
    },
    booking: {
      findMany: async ({ where }: any) => (
        await tick(),
        db.bookings.filter((r: any) => match(r, where))
      ),
      create: async ({ data }: any) => {
        await tick();
        const row = { id: `booking_${++seq}`, ...data };
        db.bookings.push(row);
        return row;
      },
    },
  };

  let chain: Promise<unknown> = Promise.resolve();
  const prisma = {
    ...tx,
    $transaction: async (callback: (client: any) => Promise<unknown>) => {
      const run = chain.then(() => callback(tx));
      chain = run.catch(() => undefined);
      return run;
    },
  };

  return { prisma, __db: db };
});

jest.mock("@/lib/notifications/dispatcher", () => ({
  NotificationDispatcher: class {
    send = jest.fn(async () => ({ success: true }));
  },
}));

import { POST } from "@/app/api/waitlist/[waitlistId]/claim/route";

const { __db } = jest.requireMock("@/lib/prisma") as { __db: any };

describe("POST /api/waitlist/[waitlistId]/claim concurrency", () => {
  beforeEach(() => {
    __db.waitlist.length = 0;
    __db.seats.length = 0;
    __db.bookings.length = 0;
    mockAuth.mockReset();
  });

  it("allows only one CONFIRMED booking and returns 409 Conflict to the second concurrent caller", async () => {
    __db.seats.push({
      id: "seat-1",
      venueId: "venue-1",
      seatNumber: "D-1",
      isEnabled: true,
    });

    __db.waitlist.push(
      {
        id: "wl-1",
        userId: "u1",
        venueId: "venue-1",
        seatId: null,
        date: "2027-01-10",
        time: "10:00",
        duration: 60,
        timeZone: "UTC",
        status: "NOTIFIED",
        claimExpiresAt: new Date(Date.now() + 10 * 60_000),
      },
      {
        id: "wl-2",
        userId: "u2",
        venueId: "venue-1",
        seatId: null,
        date: "2027-01-10",
        time: "10:00",
        duration: 60,
        timeZone: "UTC",
        status: "NOTIFIED",
        claimExpiresAt: new Date(Date.now() + 10 * 60_000),
      },
    );

    mockAuth
      .mockResolvedValueOnce({ userId: "u1" })
      .mockResolvedValueOnce({ userId: "u2" });

    const req1 = new Request("http://localhost/api/waitlist/wl-1/claim", {
      method: "POST",
    });
    const req2 = new Request("http://localhost/api/waitlist/wl-2/claim", {
      method: "POST",
    });

    const [res1, res2] = await Promise.all([
      POST(req1, { params: Promise.resolve({ waitlistId: "wl-1" }) }),
      POST(req2, { params: Promise.resolve({ waitlistId: "wl-2" }) }),
    ]);

    const statuses = [res1.status, res2.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);

    const confirmedBookings = __db.bookings.filter(
      (b: any) => b.status === "CONFIRMED",
    );
    expect(confirmedBookings).toHaveLength(1);
    expect(confirmedBookings[0].seatId).toBe("seat-1");
  });
});
