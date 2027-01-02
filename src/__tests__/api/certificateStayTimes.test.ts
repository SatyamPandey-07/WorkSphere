/**
 * Check-in / check-out times on attendance certificates (#11623).
 * None of these expectations depend on the machine's time zone.
 */

import { NextRequest } from "next/server";
import { PDFPage } from "pdf-lib";
import { GET as downloadCertificate } from "@/app/api/bookings/[bookingId]/certificate/route";
import { GET as verifyCertificate } from "@/app/api/certificates/verify/route";
import { prisma } from "@/lib/prisma";
import { computeAttendanceCertificateHash } from "@/lib/pdf/generateCertificate";

jest.mock("@clerk/nextjs/server", () => ({
  auth: jest.fn(async () => ({ userId: "u1" })),
}));

jest.mock("@/lib/auth", () => ({ ensureUserExists: jest.fn() }));

jest.mock("@/lib/prisma", () => ({
  prisma: { booking: { findFirst: jest.fn() } },
}));

const booking = {
  id: "booking_abc123",
  confirmationId: "CONF9876",
  date: "2026-11-20",
  time: "09:00",
  timeZone: "Asia/Kolkata" as string | null,
  duration: null as number | null,
  status: "COMPLETED",
  venue: { name: "Nomad Hub", address: "1 MG Road" },
  user: { firstName: "Sarah", lastName: "Connor" },
};

function givenBooking(overrides: Partial<typeof booking> = {}) {
  (prisma.booking.findFirst as jest.Mock).mockResolvedValue({
    ...booking,
    ...overrides,
  });
}

function hashFor(checkInTime: string, checkOutTime: string) {
  return computeAttendanceCertificateHash({
    certificateId: "WS-CERT-CONF9876",
    bookingId: booking.id,
    nomadName: "Sarah Connor",
    venueName: "Nomad Hub",
    checkInTime,
    checkOutTime,
  }).slice(0, 32);
}

async function verify(hash: string) {
  const res = await verifyCertificate(
    new NextRequest(
      `https://worksphere.app/api/certificates/verify?id=WS-CERT-CONF9876&hash=${hash}`,
    ),
  );
  return { status: res.status, body: await res.json() };
}

/** Downloads the PDF and returns the response status and every line drawn. */
async function download() {
  const drawText = jest.spyOn(PDFPage.prototype, "drawText");
  const res = await downloadCertificate(
    new NextRequest("https://worksphere.app/api/bookings/x/certificate"),
    { params: Promise.resolve({ bookingId: booking.id }) },
  );
  const lines = drawText.mock.calls.map(([text]) => text);
  drawText.mockRestore();
  return { status: res.status, lines };
}

const drawnHash = (lines: string[]) =>
  lines.join(" ").match(/&hash=([0-9a-f]{32})/)![1];

beforeEach(() => {
  jest.clearAllMocks();
});

describe("certificate download", () => {
  it("prints the booked local time and defaults to 60 minutes", async () => {
    givenBooking();

    const { status, lines } = await download();

    expect(status).toBe(200);
    expect(lines).toContain("2026-11-20 09:00 (Asia/Kolkata)");
    expect(lines).toContain("2026-11-20 10:00 (Asia/Kolkata)");
    expect(lines).toContain("1 hr");
  });

  it("issues a hash of the real instants that verifies", async () => {
    givenBooking();

    const hash = drawnHash((await download()).lines);

    expect(hash).toBe(
      hashFor("2026-11-20T03:30:00.000Z", "2026-11-20T04:30:00.000Z"),
    );
    expect((await verify(hash)).body.status).toBe("VERIFIED");
  });

  it.each([null, "Mars/Olympus"])(
    "treats time zone %p as UTC",
    async (timeZone) => {
      givenBooking({ timeZone });

      const { lines } = await download();

      expect(lines).toContain("2026-11-20 09:00 (UTC)");
      expect(drawnHash(lines)).toBe(
        hashFor("2026-11-20T09:00:00.000Z", "2026-11-20T10:00:00.000Z"),
      );
    },
  );

  it.each([
    ["an invalid date", { date: "2026-02-31" }],
    ["an invalid time", { time: "25:00" }],
    [
      "a time skipped by DST",
      { date: "2026-03-08", time: "02:30", timeZone: "America/New_York" },
    ],
  ])("answers 400 for %s", async (_name, overrides) => {
    givenBooking(overrides);

    expect((await download()).status).toBe(400);
  });

  it("uses the first occurrence of a time repeated by DST", async () => {
    givenBooking({
      date: "2026-11-01",
      time: "01:30",
      timeZone: "America/New_York",
    });

    expect(drawnHash((await download()).lines)).toBe(
      hashFor("2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"),
    );
  });
});

describe("certificate verification", () => {
  const correct = {
    checkInTime: "2026-11-20T03:30:00.000Z",
    checkOutTime: "2026-11-20T04:30:00.000Z",
    durationMinutes: 60,
  };

  it("returns the booked instants for a new certificate", async () => {
    givenBooking();

    const { status, body } = await verify(
      hashFor(correct.checkInTime, correct.checkOutTime),
    );

    expect(status).toBe(200);
    expect(body).toMatchObject(correct);
  });

  it("accepts a hash issued before the fix and returns correct times", async () => {
    givenBooking();

    // Old calculation: 09:00 read as UTC, 120 minute default
    const { status, body } = await verify(
      hashFor("2026-11-20T09:00:00.000Z", "2026-11-20T11:00:00.000Z"),
    );

    expect(status).toBe(200);
    expect(body).toMatchObject(correct);
  });

  it("accepts an old hash for a booking with its own duration", async () => {
    givenBooking({ duration: 180 });

    const { status, body } = await verify(
      hashFor("2026-11-20T09:00:00.000Z", "2026-11-20T12:00:00.000Z"),
    );

    expect(status).toBe(200);
    expect(body).toMatchObject({
      checkInTime: "2026-11-20T03:30:00.000Z",
      checkOutTime: "2026-11-20T06:30:00.000Z",
      durationMinutes: 180,
    });
  });

  it("still rejects a hash of other times", async () => {
    givenBooking();

    const { status, body } = await verify(
      hashFor("2026-11-20T09:00:00.000Z", "2026-11-20T10:00:00.000Z"),
    );

    expect(status).toBe(400);
    expect(body.status).toBe("TAMPERED");
  });

  it.each([{ date: "not-a-date" }, { time: "" }])(
    "answers INVALID rather than failing for %o",
    async (overrides) => {
      givenBooking(overrides);

      const { status, body } = await verify("0".repeat(32));

      expect(status).toBe(400);
      expect(body).toMatchObject({ valid: false, status: "INVALID" });
    },
  );
});
