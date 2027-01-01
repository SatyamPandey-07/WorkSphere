 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217

 feat/flutter-pending-draft-badge
 main

 fix/flutter-router-deep-link-hardening

 fix/cors-vary-origin-11029

 docs/flutter-venue-map-viewport-11306

 docs/flutter-solana-escrow-lifecycle
 main
 main
 main
 main
﻿import 'dart:async';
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
 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217

 feat/flutter-pending-draft-badge
 main

 fix/flutter-router-deep-link-hardening

 fix/cors-vary-origin-11029

 docs/flutter-venue-map-viewport-11306

 main

import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/features/solana_escrow/domain/escrow_models.dart';

Duration? _parseRetryAfter(String? value) {
  if (value == null || value.trim().isEmpty) return null;

  final trimmedValue = value.trim();
  final seconds = int.tryParse(trimmedValue);
  if (seconds != null) {
    return seconds >= 0 ? Duration(seconds: seconds) : null;
  }

  try {
    final retryAt = HttpDate.parse(trimmedValue).toUtc();
    final delay = retryAt.difference(DateTime.now().toUtc());
    return delay.isNegative ? Duration.zero : delay;
  } on HttpException {
    return null;
  } on FormatException {
    return null;
  }
}

class SolanaEscrowService {
  SolanaEscrowService({
    required this.baseUri,
    required this.tokenProvider,
    http.Client? client,
    this.signingTimeout = const Duration(seconds: 60),
    this.pollInterval = const Duration(seconds: 2),
    this.pollingTimeout = const Duration(seconds: 60),
    this.maxPollAttempts = 30,
    this.unlockGuard,
  }) : _client = client ?? http.Client();

  final Uri baseUri;
  final Future<String?> Function() tokenProvider;
  final http.Client _client;
  final Duration signingTimeout;
  final Duration pollInterval;
  final Duration pollingTimeout;
  final int maxPollAttempts;
  final BiometricUnlockGuard? unlockGuard;

  Uri get _endpoint => baseUri.replace(path: '/api/pay/solana');

  /// Builds a Solana Explorer link for a transaction signature.
  /// Devnet links include the cluster query parameter; mainnet-beta is default.
  SolanaExplorerLink explorerLinkForSignature({
    required String signature,
    SolanaExplorerCluster cluster = SolanaExplorerCluster.mainnetBeta,
  }) {
    final normalizedSignature = signature.trim();
    if (!isValidBase58Signature(normalizedSignature)) {
      throw ArgumentError.value(
        signature,
        'signature',
        'Invalid Solana transaction signature.',
      );
    }
    return SolanaExplorerLink(signature: normalizedSignature, cluster: cluster);
  }

  Uri _statusEndpoint({required String reference, String? signature}) {
    final normalizedSignature = signature?.trim();
    return baseUri.replace(
      path: '/api/payments/solana/status',
      queryParameters: <String, String>{
        'reference': reference,
        if (normalizedSignature != null && normalizedSignature.isNotEmpty)
          'signature': normalizedSignature,
      },
    );
  }

  Future<Map<String, String>> _headers() async {
    final token = await tokenProvider();
    return <String, String>{
      'Content-Type': 'application/json',
      'Accept': 'application/json',
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
  }

  /// Requests an unsigned serialized escrow deposit transaction from
  /// `POST /api/pay/solana`.
  Future<UnsignedEscrowDeposit> requestUnsignedDeposit({
    required String bookingId,
    required String payerWallet,
    required double amount,
    required SolanaCurrency currency,
  }) async {
    await unlockGuard?.requireUnlock();
    final response = await _client.post(
      _endpoint,
      headers: await _headers(),
      body: jsonEncode(<String, dynamic>{
        'bookingId': bookingId,
        'payerWallet': payerWallet,
        'amount': amount,
        'currency': currency.apiValue,
      }),
    );

    final decoded = _decodeJsonMap(response.body);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw EscrowApiException(
        decoded['error']?.toString() ??
            'Failed to build escrow transaction (HTTP ${response.statusCode})',
        statusCode: response.statusCode,
      );
    }

    final data = decoded['data'];
    if (data is! Map<String, dynamic>) {
      throw const EscrowApiException('Malformed /api/pay/solana deposit data');
    }

    final deposit = UnsignedEscrowDeposit.fromJson(data);
    if (deposit.serializedTransaction.isEmpty) {
      throw const EscrowApiException(
        'Missing serializedTransaction in response',
      );
    }
    return deposit;
  }

  /// Confirms settlement for a signed escrow deposit transaction via
  /// `POST /api/pay/solana` (`action: "confirm"`).
  Future<EscrowSettlementResult> confirmDeposit({
    required String bookingId,
    required String payerWallet,
    required double amount,
    required SolanaCurrency currency,
    required String signature,
  }) async {
    await unlockGuard?.requireUnlock();
    final response = await _client.post(
      _endpoint,
      headers: await _headers(),
      body: jsonEncode(<String, dynamic>{
        'action': 'confirm',
        'bookingId': bookingId,
        'payerWallet': payerWallet,
        'amount': amount,
        'currency': currency.apiValue,
        'signature': signature,
      }),
    );

    final decoded = _decodeJsonMap(response.body);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw EscrowApiException(
        decoded['error']?.toString() ??
            'Failed to confirm escrow deposit (HTTP ${response.statusCode})',
        statusCode: response.statusCode,
      );
    }

    final data = decoded['data'];
    final state = data is Map<String, dynamic>
        ? (data['state']?.toString() ?? 'confirmed')
        : 'confirmed';

    return EscrowSettlementResult(
      bookingId: bookingId,
      signature: signature,
      confirmed: true,
      state: state,
    );
  }

  /// Releases a confirmed escrow after a fresh biometric/device check.
  /// Missing or unsuccessful authentication always blocks the request.
  Future<EscrowReleaseResult> releaseEscrow({
    required String bookingId,
    String? recipientWallet,
  }) async {
    final guard = unlockGuard;
    if (guard == null) {
      throw const BiometricUnlockException(
        'Biometric authentication is required to release escrow.',
      );
    }
    await guard.requireUnlock();

    final response = await _client.post(
      _endpoint,
      headers: await _headers(),
      body: jsonEncode(<String, dynamic>{
        'action': 'release',
        'bookingId': bookingId,
        if (recipientWallet != null && recipientWallet.trim().isNotEmpty)
          'recipientWallet': recipientWallet.trim(),
      }),
    );

    final decoded = _decodeJsonMap(response.body);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw EscrowApiException(
        decoded['error']?.toString() ??
            'Failed to release escrow (HTTP ${response.statusCode})',
        statusCode: response.statusCode,
      );
    }

    final data = decoded['data'];
    if (data is! Map<String, dynamic> || data['released'] != true) {
      throw const EscrowApiException('Malformed escrow release response');
    }
    return EscrowReleaseResult(
      bookingId: (data['bookingId'] ?? bookingId).toString(),
      signature: (data['signature'] ?? '').toString(),
      escrowVault: (data['escrowVault'] ?? '').toString(),
    );
  }

  /// End-to-end flow: build unsigned tx -> sign via MWA/deep-link -> confirm.
  /// Handles wallet rejection and signing timeout gracefully via typed
  /// [WalletSigningException] errors without calling confirmation.
  Future<EscrowSettlementResult> depositAndConfirm({
    required String bookingId,
    required String payerWallet,
    required double amount,
    required SolanaCurrency currency,
    required WalletSigner signer,
  }) async {
    final unsigned = await requestUnsignedDeposit(
      bookingId: bookingId,
      payerWallet: payerWallet,
      amount: amount,
      currency: currency,
    );

    final String signature;
    try {
      signature = await signer
          .signAndSendTransaction(
            serializedTransactionBase64: unsigned.serializedTransaction,
            payerWallet: payerWallet,
          )
          .timeout(signingTimeout);
    } on TimeoutException {
      throw WalletSigningException(
        kind: WalletSigningFailureKind.timeout,
        message:
            'Wallet signing timed out after ${signingTimeout.inSeconds}s. Please try again.',
      );
    } on WalletSigningException {
      rethrow;
    } catch (err) {
      throw WalletSigningException(
        kind: WalletSigningFailureKind.unavailable,
        message: err.toString(),
      );
    }

    if (!isValidBase58Signature(signature)) {
      throw const WalletSigningException(
        kind: WalletSigningFailureKind.invalidSignature,
        message: 'Wallet returned an invalid Solana transaction signature.',
      );
    }

    return confirmDeposit(
      bookingId: bookingId,
      payerWallet: payerWallet,
      amount: amount,
      currency: currency,
      signature: signature.trim(),
    );
  }

  /// Polls `GET /api/payments/solana/status` within bounded [timeout] and
  /// [maxAttempts] limits, emitting `pending`, `confirmed`, and `expired`
  /// [EscrowTransactionStatus] states.
  Stream<EscrowTransactionStatus> pollTransactionStatus({
    required String reference,
    String? signature,
    Duration? pollInterval,
    Duration? timeout,
    int? maxAttempts,
  }) {
    final trimmedReference = reference.trim();
    if (trimmedReference.isEmpty) {
      throw ArgumentError.value(
        reference,
        'reference',
        'Transaction reference must not be empty.',
      );
    }

    final effectiveInterval = pollInterval ?? this.pollInterval;
    final effectiveTimeout = timeout ?? pollingTimeout;
    final effectiveMaxAttempts = maxAttempts ?? maxPollAttempts;

    late final StreamController<EscrowTransactionStatus> controller;
    var cancelled = false;
    Timer? waitTimer;
    Completer<void>? waitCompleter;

    void cancelWait() {
      waitTimer?.cancel();
      waitTimer = null;
      if (waitCompleter != null && !waitCompleter!.isCompleted) {
        waitCompleter!.complete();
      }
      waitCompleter = null;
    }

    Future<void> waitForNextPoll(Duration duration) async {
      if (cancelled || duration <= Duration.zero) return;
      final completer = Completer<void>();
      waitCompleter = completer;
      waitTimer = Timer(duration, () {
        if (!completer.isCompleted) {
          completer.complete();
        }
      });
      await completer.future;
      waitTimer = null;
      waitCompleter = null;
    }

    void emitStatus(EscrowTransactionStatus status) {
      if (!cancelled && !controller.isClosed) {
        controller.add(status);
      }
    }

    Future<void> run() async {
      final stopwatch = Stopwatch()..start();
      var attempt = 0;
      var rateLimitRetries = 0;
      var lastSignature = signature != null && signature.trim().isNotEmpty
          ? signature.trim()
          : null;

      try {
        while (!cancelled && !controller.isClosed) {
          final elapsed = stopwatch.elapsed;
          if (elapsed >= effectiveTimeout || attempt >= effectiveMaxAttempts) {
            emitStatus(
              EscrowTransactionStatus(
                status: EscrowTransactionPollStatus.expired,
                reference: trimmedReference,
                signature: lastSignature,
                message: elapsed >= effectiveTimeout
                    ? 'Transaction confirmation polling timed out.'
                    : 'Transaction confirmation polling reached maximum attempts.',
                attempt: attempt,
              ),
            );
            break;
          }

          final remaining = effectiveTimeout - elapsed;
          final requestTimeout = remaining > Duration.zero
              ? remaining
              : const Duration(milliseconds: 1);
          attempt += 1;

          final http.Response response;
          try {
            response = await _client
                .get(
                  _statusEndpoint(
                    reference: trimmedReference,
                    signature: lastSignature,
                  ),
                  headers: await _headers(),
                )
                .timeout(requestTimeout);
          } on TimeoutException {
            emitStatus(
              EscrowTransactionStatus(
                status: EscrowTransactionPollStatus.expired,
                reference: trimmedReference,
                signature: lastSignature,
                message: 'Transaction confirmation polling timed out.',
                attempt: attempt,
              ),
            );
            break;
          }

          if (cancelled || controller.isClosed) break;

          final decoded = _decodeJsonMap(response.body);
          final rawStatus = (decoded['status'] ?? '')
              .toString()
              .trim()
              .toUpperCase();
          final responseSignature = decoded['signature']?.toString().trim();
          if (responseSignature != null && responseSignature.isNotEmpty) {
            lastSignature = responseSignature;
          }
          final slot = (decoded['slot'] as num?)?.toInt();
          final message = (decoded['message'] ?? decoded['error'])?.toString();

          final isRateLimited = response.statusCode == 429 ||
              (response.statusCode == 503 && decoded['rateLimited'] == true);

          if (isRateLimited) {
            emitStatus(
              EscrowTransactionStatus(
                status: EscrowTransactionPollStatus.pending,
                reference: trimmedReference,
                signature: lastSignature,
                slot: slot,
                message: message ?? 'Solana RPC rate limit reached. Retrying.',
                attempt: attempt,
              ),
            );

            final elapsedAfter = stopwatch.elapsed;
            if (elapsedAfter >= effectiveTimeout ||
                attempt >= effectiveMaxAttempts) {
              emitStatus(
                EscrowTransactionStatus(
                  status: EscrowTransactionPollStatus.expired,
                  reference: trimmedReference,
                  signature: lastSignature,
                  slot: slot,
                  message: elapsedAfter >= effectiveTimeout
                      ? 'Transaction confirmation polling timed out.'
                      : 'Transaction confirmation polling reached maximum attempts.',
                  attempt: attempt,
                ),
              );
              break;
            }

            final retryAfter = _parseRetryAfter(
              response.headers['retry-after'],
            );
            final multiplier =
                1 << (rateLimitRetries > 10 ? 10 : rateLimitRetries);
            final backoff = effectiveInterval * multiplier;
            rateLimitRetries += 1;

            final remainingAfter = effectiveTimeout - elapsedAfter;
            final requestedDelay = retryAfter ?? backoff;
            final delay = requestedDelay < remainingAfter
                ? requestedDelay
                : remainingAfter;

            await waitForNextPoll(delay);
            continue;
          }

          rateLimitRetries = 0;

          if (response.statusCode == 503 ||
              rawStatus == 'PENDING' ||
              rawStatus == 'PROCESSING') {
            emitStatus(
              EscrowTransactionStatus(
                status: EscrowTransactionPollStatus.pending,
                reference: trimmedReference,
                signature: lastSignature,
                slot: slot,
                message: message,
                attempt: attempt,
              ),
            );

            final elapsedAfter = stopwatch.elapsed;
            if (elapsedAfter >= effectiveTimeout ||
                attempt >= effectiveMaxAttempts) {
              emitStatus(
                EscrowTransactionStatus(
                  status: EscrowTransactionPollStatus.expired,
                  reference: trimmedReference,
                  signature: lastSignature,
                  slot: slot,
                  message: elapsedAfter >= effectiveTimeout
                      ? 'Transaction confirmation polling timed out.'
                      : 'Transaction confirmation polling reached maximum attempts.',
                  attempt: attempt,
                ),
              );
              break;
            }

            final remainingAfter = effectiveTimeout - elapsedAfter;
            final delay = remainingAfter < effectiveInterval
                ? remainingAfter
                : effectiveInterval;
            await waitForNextPoll(delay);
            continue;
          }

          if (response.statusCode < 200 || response.statusCode >= 300) {
            if (!cancelled && !controller.isClosed) {
              controller.addError(
                EscrowApiException(
                  decoded['error']?.toString() ??
                      'Failed to check escrow transaction status (HTTP ${response.statusCode})',
                  statusCode: response.statusCode,
                ),
              );
            }
            break;
          }

          if (rawStatus == 'CONFIRMED') {
            emitStatus(
              EscrowTransactionStatus(
                status: EscrowTransactionPollStatus.confirmed,
                reference: trimmedReference,
                signature: lastSignature,
                slot: slot,
                message: message,
                attempt: attempt,
              ),
            );
            break;
          }

          if (rawStatus == 'EXPIRED') {
            emitStatus(
              EscrowTransactionStatus(
                status: EscrowTransactionPollStatus.expired,
                reference: trimmedReference,
                signature: lastSignature,
                slot: slot,
                message: message ?? 'Transaction expired.',
                attempt: attempt,
              ),
            );
            break;
          }

          if (rawStatus == 'FAILED') {
            if (!cancelled && !controller.isClosed) {
              controller.addError(
                EscrowApiException(
                  message ?? 'Transaction failed on-chain.',
                  statusCode: response.statusCode,
                ),
              );
            }
            break;
          }

          if (!cancelled && !controller.isClosed) {
            controller.addError(
              EscrowApiException(
                'Unexpected escrow status: ${rawStatus.isEmpty ? 'unknown' : rawStatus}',
                statusCode: response.statusCode,
              ),
            );
          }
          break;
        }
      } catch (err, st) {
        if (!cancelled && !controller.isClosed) {
          controller.addError(err, st);
        }
      } finally {
        cancelWait();
        if (!controller.isClosed) {
          await controller.close();
        }
      }
    }

    controller = StreamController<EscrowTransactionStatus>(
      onListen: () {
        unawaited(run());
      },
      onCancel: () {
        cancelled = true;
        cancelWait();
      },
    );

    return controller.stream;
  }

  Map<String, dynamic> _decodeJsonMap(String body) {
    try {
      final parsed = jsonDecode(body);
      return parsed is Map<String, dynamic> ? parsed : const {};
    } catch (_) {
      return const {};
    }
  }
 main
 feat/flutter-booking-offline-notice-11217
 main
 main
 main
 main
 main
}
