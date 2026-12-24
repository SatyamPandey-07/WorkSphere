/// Escrow lifecycle models and confirmation state definitions for Solana bookings.
///
/// ## Escrow State-Transition Overview
///
/// ```text
///   [pending] ──(tx broadcast)──▶ [submitted] ──(processed)──▶ [confirmed] ──(finalized)──▶ [released]
///       │                              │                            │
///       │                              ├──(timeout / RPC stall)──▶ [timedOut]
///       ├──(user cancel / expire)──────┼──(on-chain error)──────▶ [failed]
///       │                              │
///       └──────────────────────────────┴──(dispute / void)──────▶ [refunded]
/// ```
///
/// ## Terminal & Error States
/// - [EscrowStatus.released]: Funds settled to the venue authority after checkout.
/// - [EscrowStatus.refunded]: Funds returned to the nomad wallet (e.g., cancelled hold or dispute).
/// - [EscrowStatus.failed]: Transaction rejected on-chain, invalid amount/reference, or
///   unrecoverable RPC error. Callers should surface the failure reason and let the user retry
///   with a fresh payment intent.
/// - [EscrowStatus.timedOut]: Polling exceeded the configured attempt/deadline window without
///   reaching the target confirmation level. Treat as *indeterminate*—never assume funds were
///   lost until re-queried against the cluster.
library escrow_models;

/// Lifecycle and on-chain confirmation states for a Solana booking escrow.
enum EscrowStatus {
  /// Escrow intent created locally; awaiting wallet signature or Solana Pay scan.
  pending,

  /// Transaction signed and submitted to the RPC node; signature is known.
  submitted,

  /// Transaction reached the `confirmed` commitment level (supermajority voted).
  confirmed,

  /// Escrow settled and released to the venue/merchant destination account.
  released,

  /// Escrow funds refunded back to the user's wallet.
  refunded,

  /// Transaction failed on-chain or failed verification (e.g., amount/reference mismatch).
  failed,

  /// Confirmation polling exhausted its timeout window before reaching a terminal state.
  timedOut,
}

/// Solana RPC commitment levels used during escrow polling.
enum EscrowCommitment {
  /// Node has received and processed the transaction, but cluster finality is pending.
  processed,

  /// Transaction has been voted on by a supermajority of the cluster.
  confirmed,

  /// Transaction is finalized and irreversible under normal consensus conditions.
  finalized,
}

/// Snapshot of a single escrow record returned by [SolanaEscrowService].
class EscrowRecord {
  /// Creates an immutable [EscrowRecord].
  const EscrowRecord({
    required this.escrowId,
    required this.reference,
    required this.expectedLamports,
    required this.status,
    required this.createdAt,
    this.signature,
    this.commitment,
    this.failureReason,
  });

  /// Unique identifier for the booking escrow.
  final String escrowId;

  /// Base58 reference public key uniquely tying the on-chain transfer to this booking intent.
  final String reference;

  /// Exact expected transfer amount in lamports.
  final int expectedLamports;

  /// Current lifecycle state of the escrow.
  final EscrowStatus status;

  /// UTC timestamp when the escrow intent was created.
  final DateTime createdAt;

  /// Base58 transaction signature once broadcast, or `null` if still [EscrowStatus.pending].
  final String? signature;

  /// Latest observed RPC commitment level, if confirmed on-chain.
  final EscrowCommitment? commitment;

  /// Human-readable error or timeout context when [status] is
  /// [EscrowStatus.failed] or [EscrowStatus.timedOut].
  final String? failureReason;

  /// Whether the escrow is in a non-retryable terminal state.
  bool get isTerminal =>
      status == EscrowStatus.released ||
      status == EscrowStatus.refunded ||
      status == EscrowStatus.failed;
}

/// Configuration controlling how [SolanaEscrowService] polls for confirmation.
class EscrowPollingConfig {
  /// Creates an [EscrowPollingConfig] with safe defaults for mobile networks.
  const EscrowPollingConfig({
    this.interval = const Duration(seconds: 2),
    this.maxAttempts = 30,
    this.timeout = const Duration(seconds: 60),
    this.targetCommitment = EscrowCommitment.confirmed,
  });

  /// Delay between consecutive RPC status checks.
  final Duration interval;

  /// Maximum number of polling iterations before transitioning to [EscrowStatus.timedOut].
  final int maxAttempts;

  /// Hard wall-clock deadline for a single polling session.
  final Duration timeout;

  /// Minimum commitment level required to consider payment confirmed.
  final EscrowCommitment targetCommitment;
}

/// Result returned when an escrow polling cycle finishes or aborts.
class EscrowPollResult {
  /// Creates an [EscrowPollResult].
  const EscrowPollResult({
    required this.record,
    required this.attempts,
    required this.elapsed,
  });

  /// Final observed [EscrowRecord] (may be [EscrowStatus.timedOut] or [EscrowStatus.failed]).
  final EscrowRecord record;

  /// Total number of RPC checks executed before returning.
  final int attempts;

  /// Wall-clock duration elapsed during polling.
  final Duration elapsed;
}
