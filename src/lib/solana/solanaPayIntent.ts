import { Keypair, PublicKey } from "@solana/web3.js";

export interface SolanaPayIntent {
  /** Fresh cryptographic reference public key unique to this modal mount / tier */
  reference: PublicKey;
  referenceBase58: string;
  /** Exact expected amount in lamports (must match on-chain transfer) */
  expectedLamports: bigint;
  /** Desk tier / pass identifier */
  tierId: string;
  /** Monotonic mount token so stale async callbacks cannot settle a newer intent */
  intentId: string;
  createdAtMs: number;
}

export interface OnChainTransfer {
  signature: string;
  reference: string;
  lamports: bigint;
  confirmed: boolean;
}

/**
 * Generates a brand-new cryptographic reference Keypair per modal mount / booking intent.
 * Never caches or time-seeds the reference key, preventing cross-tier collisions within <500ms.
 */
export function createSolanaPayIntent(
  tierId: string,
  expectedLamports: bigint | number,
): SolanaPayIntent {
  const lamports =
    typeof expectedLamports === "bigint"
      ? expectedLamports
      : BigInt(Math.round(expectedLamports));
  if (lamports <= 0n) {
    throw new Error("expectedLamports must be a positive integer");
  }
  const keypair = Keypair.generate();
  const referenceBase58 = keypair.publicKey.toBase58();
  const intentId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${referenceBase58}-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return {
    reference: keypair.publicKey,
    referenceBase58,
    expectedLamports: lamports,
    tierId,
    intentId,
    createdAtMs: Date.now(),
  };
}

/**
 * Strict validator for `/api/payments/verify`:
 * requires exact reference match, confirmed status, AND exact lamports equality.
 */
export function verifyOnChainTransfer(
  intent: Pick<SolanaPayIntent, "referenceBase58" | "expectedLamports">,
  transfer: OnChainTransfer | null | undefined,
): { valid: boolean; reason?: string } {
  if (!transfer) {
    return { valid: false, reason: "no_transfer_found" };
  }
  if (!transfer.confirmed) {
    return { valid: false, reason: "transfer_unconfirmed" };
  }
  if (transfer.reference !== intent.referenceBase58) {
    return { valid: false, reason: "reference_mismatch" };
  }
  if (transfer.lamports !== intent.expectedLamports) {
    return { valid: false, reason: "amount_mismatch" };
  }
  return { valid: true };
}

/**
 * Starts a polling loop bound to an AbortSignal so closing/reopening the modal
 * immediately cancels the prior findReference loop and ignores late responses.
 */
export function startReferencePolling(params: {
  intent: SolanaPayIntent;
  signal: AbortSignal;
  intervalMs?: number;
  pollFn: (
    intent: SolanaPayIntent,
    signal: AbortSignal,
  ) => Promise<OnChainTransfer | null>;
  onVerified: (transfer: OnChainTransfer, intent: SolanaPayIntent) => void;
  onError?: (err: unknown) => void;
}): () => void {
  const {
    intent,
    signal,
    intervalMs = 1500,
    pollFn,
    onVerified,
    onError,
  } = params;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = () => {
    stopped = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  signal.addEventListener("abort", stop, { once: true });

  const tick = async () => {
    if (stopped || signal.aborted) return;
    try {
      const transfer = await pollFn(intent, signal);
      if (stopped || signal.aborted) return;
      const check = verifyOnChainTransfer(intent, transfer);
      if (check.valid && transfer) {
        stop();
        onVerified(transfer, intent);
        return;
      }
    } catch (err) {
      if (stopped || signal.aborted) return;
      onError?.(err);
    }
    if (!stopped && !signal.aborted) {
      timer = setTimeout(tick, intervalMs);
    }
  };

  void tick();
  return stop;
}
