import { PasscardReplayGuard, signCheckinTimestamp } from "@/lib/offline/syncQueue";

describe("PasscardReplayGuard", () => {
  const secret = "test-passcard-signing-secret";

  it("accepts a valid passcard scan and rejects immediate nonce replay", () => {
    let now = 1_700_000_000_000;
    const guard = new PasscardReplayGuard({
      secretKey: secret,
      maxPastSkewMs: 60_000,
      maxFutureSkewMs: 15_000,
      nonceTtlMs: 30_000,
      nowFn: () => now,
    });

    const sig = signCheckinTimestamp("seat-A1", now, "nonce-1", secret);
    const first = guard.verifyAndConsume({
      seatId: "seat-A1",
      timestamp: now,
      nonce: "nonce-1",
      signature: sig,
    });
    expect(first).toEqual({ valid: true });

    const replay = guard.verifyAndConsume({
      seatId: "seat-A1",
      timestamp: now,
      nonce: "nonce-1",
      signature: sig,
    });
    expect(replay).toEqual({ valid: false, reason: "replayed_nonce" });

    // Once nonce TTL expires, a new scan with a fresh timestamp and nonce succeeds
    now += 35_000;
    const sig2 = signCheckinTimestamp("seat-A1", now, "nonce-2", secret);
    expect(
      guard.verifyAndConsume({
        seatId: "seat-A1",
        timestamp: now,
        nonce: "nonce-2",
        signature: sig2,
      }),
    ).toEqual({ valid: true });
  });

  it("rejects expired timestamps, excessive future skew, and tampered signatures", () => {
    const now = 1_700_000_000_000;
    const guard = new PasscardReplayGuard({
      secretKey: secret,
      maxPastSkewMs: 60_000,
      maxFutureSkewMs: 15_000,
      nowFn: () => now,
    });

    const expiredTs = now - 61_000;
    expect(
      guard.verifyAndConsume({
        seatId: "seat-B2",
        timestamp: expiredTs,
        nonce: "nonce-exp",
        signature: signCheckinTimestamp("seat-B2", expiredTs, "nonce-exp", secret),
      }),
    ).toEqual({ valid: false, reason: "timestamp_expired" });

    const futureTs = now + 20_000;
    expect(
      guard.verifyAndConsume({
        seatId: "seat-B2",
        timestamp: futureTs,
        nonce: "nonce-fut",
        signature: signCheckinTimestamp("seat-B2", futureTs, "nonce-fut", secret),
      }),
    ).toEqual({ valid: false, reason: "timestamp_future_skew" });

    const validSig = signCheckinTimestamp("seat-B2", now, "nonce-tamper", secret);
    const tamperedSig =
      validSig.slice(0, -2) + (validSig.endsWith("00") ? "ff" : "00");
    expect(
      guard.verifyAndConsume({
        seatId: "seat-B2",
        timestamp: now,
        nonce: "nonce-tamper",
        signature: tamperedSig,
      }),
    ).toEqual({ valid: false, reason: "invalid_signature" });
  });
});