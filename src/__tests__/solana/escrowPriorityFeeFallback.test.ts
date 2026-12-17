import { Connection, Keypair } from "@solana/web3.js";
import {
  EscrowClient,
  EscrowRpcConnectionPool,
  SolanaEscrowClient,
  resolveCappedPriorityFee,
} from "@/lib/solana/escrowClient";
import {
  DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS,
  resetPriorityFeeEstimator,
} from "@/lib/solana/priorityFeeEstimator";

describe("escrowClient empty recent-fee samples fallback (#10640)", () => {
  beforeEach(() => {
    resetPriorityFeeEstimator();
  });

  afterEach(() => {
    resetPriorityFeeEstimator();
    jest.restoreAllMocks();
  });

  it("returns deterministic baseline micro-lamports when getRecentPrioritizationFees returns []", async () => {
    const mockConnection = {
      rpcEndpoint: "https://rpc.test.local",
      getRecentPrioritizationFees: jest.fn().mockResolvedValue([]),
    } as unknown as Connection;

    const pool = new EscrowRpcConnectionPool(
      { endpoints: ["https://rpc.test.local"], maxRetriesPerEndpoint: 0 },
      { createConnection: () => mockConnection },
    );
    const client = new EscrowClient({}, pool);

    const estimate = await client.estimatePriorityFee([
      Keypair.generate().publicKey,
    ]);

    expect(mockConnection.getRecentPrioritizationFees).toHaveBeenCalledTimes(1);
    expect(Number.isNaN(estimate.microLamports)).toBe(false);
    expect(estimate.microLamports).toBe(
      DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS,
    );
    expect(estimate.microLamports).toBeGreaterThan(0);
    expect(estimate.sampleCount).toBe(0);
    expect(estimate.source).toBe("fallback");
  });

  it("falls back to safe baseline micro-lamports in resolveCappedPriorityFee when estimated fee is null, 0, or NaN", () => {
    for (const badEstimate of [null, undefined, 0, Number.NaN, -10]) {
      const diagnostics = resolveCappedPriorityFee({
        estimatedMicroLamports: badEstimate as number | null,
      });

      expect(Number.isNaN(diagnostics.appliedMicroLamports)).toBe(false);
      expect(diagnostics.appliedMicroLamports).toBe(
        DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS,
      );
      expect(diagnostics.estimatedMicroLamports).toBe(
        DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS,
      );
      expect(diagnostics.wasCapped).toBe(false);
    }
  });

  it("applies deterministic baseline priority fee in SolanaEscrowClient.settleEscrow when RPC returns empty/zero samples", async () => {
    const submitSettlement = jest
      .fn()
      .mockResolvedValue({ txSignature: "sig_fallback_10640" });

    const settlementClient = new SolanaEscrowClient(
      {
        estimatePriorityFee: jest.fn().mockResolvedValue({
          microLamports: 0,
          percentile: 75,
          sampleCount: 0,
          source: "fallback",
          timestamp: Date.now(),
        }),
        submitSettlement,
      },
      [
        {
          escrowId: "escrow-10640",
          bookingId: "booking-10640",
          state: "funded",
          totalLamports: 100_000_000,
          fundedAtUnixSeconds: 1_700_000_000,
          gracePeriodSeconds: 86_400,
          hostCheckedIn: true,
        },
      ],
    );

    const receipt = await settlementClient.settleEscrow({
      escrowId: "escrow-10640",
      targetState: "released",
      idempotencyKey: "idem-10640",
      nowUnixSeconds: 1_700_000_100,
    });

    expect(receipt.priorityFeeDiagnostics).toBeDefined();
    expect(receipt.priorityFeeDiagnostics?.appliedMicroLamports).toBe(
      DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS,
    );
    expect(submitSettlement).toHaveBeenCalledWith(
      expect.objectContaining({ escrowId: "escrow-10640", state: "released" }),
      "idem-10640",
      expect.objectContaining({
        priorityFeeMicroLamports: DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS,
      }),
    );
  });
});