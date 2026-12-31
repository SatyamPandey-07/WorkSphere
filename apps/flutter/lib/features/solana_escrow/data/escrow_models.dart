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
enum EscrowCommitment { processed, confirmed, finalized }

/// Snapshot of a single escrow record returned by [SolanaEscrowService].
class EscrowRecord {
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

  final String escrowId;
  final String reference;
  final int expectedLamports;
  final EscrowStatus status;
  final DateTime createdAt;
  final String? signature;
  final EscrowCommitment? commitment;
  final String? failureReason;

  bool get isTerminal =>
      status == EscrowStatus.released ||
      status == EscrowStatus.refunded ||
      status == EscrowStatus.failed;
}

/// Configuration controlling how [SolanaEscrowService] polls for confirmation.
class EscrowPollingConfig {
  const EscrowPollingConfig({
    this.interval = const Duration(seconds: 2),
    this.maxAttempts = 30,
    this.timeout = const Duration(seconds: 60),
    this.targetCommitment = EscrowCommitment.confirmed,
  });

  final Duration interval;
  final int maxAttempts;
  final Duration timeout;
  final EscrowCommitment targetCommitment;
}

/// Result returned when an escrow polling cycle finishes or aborts.
class EscrowPollResult {
  const EscrowPollResult({
    required this.record,
    required this.attempts,
    required this.elapsed,
  });

  final EscrowRecord record;
  final int attempts;
  final Duration elapsed;
}
