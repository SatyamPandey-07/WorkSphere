import { describe, expect, it, vi } from "vitest";
import {
  createSolanaPayIntent,
  startReferencePolling,
  verifyOnChainTransfer,
} from "../../../lib/solana/solanaPayIntent";

describe("Solana Pay Intent & Verification (#9954)", () => {
  it("generates a unique cryptographic reference on rapid back-to-back opens (<500ms)", () => {
    const standard = createSolanaPayIntent("standard-desk", 50_000_000n);
    const booth = createSolanaPayIntent("private-booth", 250_000_000n);

    expect(standard.referenceBase58).not.toBe(booth.referenceBase58);
    expect(standard.intentId).not.toBe(booth.intentId);
    expect(standard.expectedLamports).toBe(50_000_000n);
    expect(booth.expectedLamports).toBe(250_000_000n);
  });

  it("rejects non-positive lamports", () => {
    expect(() => createSolanaPayIntent("bad-tier", 0)).toThrow();
    expect(() => createSolanaPayIntent("bad-tier", -100n)).toThrow();
  });

  it("validates confirmed status, exact reference, and exact lamports amount", () => {
    const intent = createSolanaPayIntent("private-booth", 250_000_000n);

    expect(
      verifyOnChainTransfer(intent, {
        signature: "sig-ok",
        reference: intent.referenceBase58,
        lamports: 250_000_000n,
        confirmed: true,
      }),
    ).toEqual({ valid: true });

    expect(
      verifyOnChainTransfer(intent, {
        signature: "sig-wrong-amt",
        reference: intent.referenceBase58,
        lamports: 50_000_000n,
        confirmed: true,
      }),
    ).toEqual({ valid: false, reason: "amount_mismatch" });

    expect(
      verifyOnChainTransfer(intent, {
        signature: "sig-wrong-ref",
        reference: "stale-ref-pubkey",
        lamports: 250_000_000n,
        confirmed: true,
      }),
    ).toEqual({ valid: false, reason: "reference_mismatch" });

    expect(
      verifyOnChainTransfer(intent, {
        signature: "sig-unconfirmed",
        reference: intent.referenceBase58,
        lamports: 250_000_000n,
        confirmed: false,
      }),
    ).toEqual({ valid: false, reason: "transfer_unconfirmed" });
  });

  it("aborts polling via AbortController on modal close and ignores stale callbacks", async () => {
    const controller = new AbortController();
    const intent = createSolanaPayIntent("standard-desk", 50_000_000n);
    const onVerified = vi.fn();

    let resolveLate!: (v: {
      signature: string;
      reference: string;
      lamports: bigint;
      confirmed: boolean;
    }) => void;
    const pollFn = vi.fn(
      () =>
        new Promise<{
          signature: string;
          reference: string;
          lamports: bigint;
          confirmed: boolean;
        }>((res) => {
          resolveLate = res;
        }),
    );

    startReferencePolling({
      intent,
      signal: controller.signal,
      intervalMs: 50,
      pollFn,
      onVerified,
    });

    controller.abort();
    resolveLate({
      signature: "sig-stale",
      reference: intent.referenceBase58,
      lamports: 50_000_000n,
      confirmed: true,
    });

    await Promise.resolve();
    expect(onVerified).not.toHaveBeenCalled();
  });
});
