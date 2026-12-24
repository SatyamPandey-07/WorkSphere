import 'dart:async';
import 'escrow_models.dart';

/// Service contract for creating, polling, releasing, and refunding Solana booking escrows.
///
/// ## Failure & Timeout Guidance for Contributors
/// - Do not treat [EscrowStatus.timedOut] as a hard failure; re-query [getEscrowStatus] first.
/// - Always verify both [EscrowRecord.reference] and [EscrowRecord.expectedLamports].
/// - Cancel active polling when the payment screen/modal disposes.
abstract class SolanaEscrowService {
  /// Initializes a new escrow payment intent in [EscrowStatus.pending].
  Future<EscrowRecord> createEscrow({required String bookingId, required int expectedLamports});

  /// Fetches the current on-chain / backend status of [escrowId].
  Future<EscrowRecord> getEscrowStatus(String escrowId);

  /// Polls for confirmation of [escrowId] according to [config].
  Future<EscrowPollResult> pollConfirmation({
    required String escrowId,
    EscrowPollingConfig config = const EscrowPollingConfig(),
  });

  /// Releases a confirmed escrow to the venue authority upon completed checkout.
  Future<EscrowRecord> releaseEscrow(String escrowId);

  /// Refunds an eligible escrow back to the nomad's wallet.
  Future<EscrowRecord> refundEscrow({required String escrowId, String? reason});
}
