import {
  PasscardReplayGuard,
  signCheckinTimestamp,
} from "@/lib/offline/syncQueue";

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

    const nonce1 = "0123456789abcdef0123456789abcdef";
    const sig = signCheckinTimestamp("seat-A1", now, nonce1, secret);
    const first = guard.verifyAndConsume({
      seatId: "seat-A1",
      timestamp: now,
      nonce: nonce1,
      signature: sig,
    });
    expect(first).toEqual({ valid: true });

    const replay = guard.verifyAndConsume({
      seatId: "seat-A1",
      timestamp: now,
      nonce: nonce1,
      signature: sig,
    });
    expect(replay).toEqual({ valid: false, reason: "replayed_nonce" });

    // Once nonce TTL expires, a new scan with a fresh timestamp and nonce succeeds
    now += 35_000;
    const nonce2 = "1123456789abcdef0123456789abcdef";
    const sig2 = signCheckinTimestamp("seat-A1", now, nonce2, secret);
    expect(
      guard.verifyAndConsume({
        seatId: "seat-A1",
        timestamp: now,
        nonce: nonce2,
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
        nonce: "2223456789abcdef0123456789abcdef",
        signature: signCheckinTimestamp(
          "seat-B2",
          expiredTs,
          "2223456789abcdef0123456789abcdef",
          secret,
        ),
      }),
    ).toEqual({ valid: false, reason: "timestamp_expired" });

    const futureTs = now + 20_000;
    expect(
      guard.verifyAndConsume({
        seatId: "seat-B2",
        timestamp: futureTs,
        nonce: "3333456789abcdef0123456789abcdef",
        signature: signCheckinTimestamp(
          "seat-B2",
          futureTs,
          "3333456789abcdef0123456789abcdef",
          secret,
        ),
      }),
    ).toEqual({ valid: false, reason: "timestamp_future_skew" });

    const validNonce = "4444456789abcdef0123456789abcdef";
    const validSig = signCheckinTimestamp("seat-B2", now, validNonce, secret);
    const tamperedSig =
      validSig.slice(0, -2) + (validSig.endsWith("00") ? "ff" : "00");
    expect(
      guard.verifyAndConsume({
        seatId: "seat-B2",
        timestamp: now,
        nonce: validNonce,
        signature: tamperedSig,
      }),
    ).toEqual({ valid: false, reason: "invalid_signature" });
  });

  it("rejects malformed replay nonces before checking their signatures", () => {
    const now = 1_700_000_000_000;
    const guard = new PasscardReplayGuard({
      secretKey: secret,
      nowFn: () => now,
    });

    for (const nonce of [
      "not-hex",
      "a".repeat(31),
      "a".repeat(34),
      "A".repeat(32),
    ]) {
      expect(
        guard.verifyAndConsume({
          seatId: "seat-C3",
          timestamp: now,
          nonce,
          signature: "invalid-signature",
        }),
      ).toEqual({ valid: false, reason: "malformed_nonce" });
    }
  });
});
