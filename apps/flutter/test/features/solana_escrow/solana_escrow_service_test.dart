import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/features/solana_escrow/data/solana_escrow_service.dart';
import 'package:worksphere_app/features/solana_escrow/domain/escrow_models.dart';

class _FakeWalletSigner implements WalletSigner {
  _FakeWalletSigner(this.handler);

  final Future<String> Function(String txBase64, String payerWallet) handler;

  @override
  Future<String> signAndSendTransaction({
    required String serializedTransactionBase64,
    required String payerWallet,
  }) {
    return handler(serializedTransactionBase64, payerWallet);
  }
}

void main() {
  final baseUri = Uri.parse('https://worksphere.app');
  const validSignature =
      '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
  const walletPubkey = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';

  group('SolanaEscrowService', () {
    test(
      'requests unsigned tx, signs via wallet, and confirms settlement',
        () async {
      final recordedActions = <String>[];
      final client = MockClient((request) async {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        final action = (body['action'] ?? 'deposit').toString();
        recordedActions.add(action);

        if (action == 'deposit') {
          return http.Response(
            jsonEncode({
              'success': true,
              'data': {
                'serializedTransaction': 'AQIDBA==',
                'escrowVault': 'EscrowVault11111111111111111111111111111111',
                'escrowBump': 254,
                'amountBaseUnits': '250000000',
                'recentBlockhash': '11111111111111111111111111111111',
                'bookingId': 'bk_1',
                'currency': 'SOL',
              },
            }),
            200,
          );
        }

        return http.Response(
          jsonEncode({
            'success': true,
            'data': {
              'state': 'confirmed',
              'bookingId': 'bk_1',
              'signature': validSignature,
            },
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final result = await service.depositAndConfirm(
        bookingId: 'bk_1',
        payerWallet: walletPubkey,
        amount: 0.25,
        currency: SolanaCurrency.sol,
        signer: _FakeWalletSigner((txBase64, _) async {
          expect(txBase64, 'AQIDBA==');
          return validSignature;
        }),
      );

      expect(recordedActions, ['deposit', 'confirm']);
      expect(result.confirmed, isTrue);
      expect(result.signature, validSignature);
      expect(result.state, 'confirmed');
      },
    );

    test('handles wallet rejection gracefully without confirming', () async {
      var confirmCalled = false;
      final client = MockClient((request) async {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        if (body['action'] == 'confirm') {
          confirmCalled = true;
        }
        return http.Response(
          jsonEncode({
            'success': true,
            'data': {
              'serializedTransaction': 'AQIDBA==',
              'escrowVault': 'EscrowVault11111111111111111111111111111111',
              'escrowBump': 254,
              'amountBaseUnits': '250000000',
              'recentBlockhash': '11111111111111111111111111111111',
              'bookingId': 'bk_2',
              'currency': 'SOL',
            },
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      await expectLater(
        () => service.depositAndConfirm(
          bookingId: 'bk_2',
          payerWallet: walletPubkey,
          amount: 0.25,
          currency: SolanaCurrency.sol,
          signer: _FakeWalletSigner((_, __) async {
            throw const WalletSigningException(
              kind: WalletSigningFailureKind.rejected,
              message: 'User rejected transaction in wallet',
            );
          }),
        ),
        throwsA(
          isA<WalletSigningException>().having(
            (e) => e.kind,
            'kind',
            WalletSigningFailureKind.rejected,
          ),
        ),
      );
      expect(confirmCalled, isFalse);
    });

    test(
      'handles wallet signing timeout gracefully without confirming',
        () async {
      var confirmCalled = false;
      final client = MockClient((request) async {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        if (body['action'] == 'confirm') {
          confirmCalled = true;
        }
        return http.Response(
          jsonEncode({
            'success': true,
            'data': {
              'serializedTransaction': 'AQIDBA==',
              'escrowVault': 'EscrowVault11111111111111111111111111111111',
              'escrowBump': 254,
              'amountBaseUnits': '250000000',
              'recentBlockhash': '11111111111111111111111111111111',
              'bookingId': 'bk_3',
              'currency': 'SOL',
            },
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
        signingTimeout: const Duration(milliseconds: 20),
      );

      await expectLater(
        () => service.depositAndConfirm(
          bookingId: 'bk_3',
          payerWallet: walletPubkey,
          amount: 0.25,
          currency: SolanaCurrency.sol,
          signer: _FakeWalletSigner((_, __) => Completer<String>().future),
        ),
        throwsA(
          isA<WalletSigningException>().having(
            (e) => e.kind,
            'kind',
            WalletSigningFailureKind.timeout,
          ),
        ),
      );
      expect(confirmCalled, isFalse);
      },
    );

    test('rejects invalid signature format before calling confirm', () async {
      var confirmCalled = false;
      final client = MockClient((request) async {
        final body = jsonDecode(request.body) as Map<String, dynamic>;
        if (body['action'] == 'confirm') {
          confirmCalled = true;
        }
        return http.Response(
          jsonEncode({
            'success': true,
            'data': {
              'serializedTransaction': 'AQIDBA==',
              'escrowVault': 'EscrowVault11111111111111111111111111111111',
              'escrowBump': 254,
              'amountBaseUnits': '250000000',
              'recentBlockhash': '11111111111111111111111111111111',
              'bookingId': 'bk_4',
              'currency': 'SOL',
            },
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      await expectLater(
        () => service.depositAndConfirm(
          bookingId: 'bk_4',
          payerWallet: walletPubkey,
          amount: 0.25,
          currency: SolanaCurrency.sol,
          signer: _FakeWalletSigner((_, __) async => 'not-a-valid-sig'),
        ),
        throwsA(
          isA<WalletSigningException>().having(
            (e) => e.kind,
            'kind',
            WalletSigningFailureKind.invalidSignature,
          ),
        ),
      );
      expect(confirmCalled, isFalse);
    });
  });

  group('SolanaEscrowService.pollTransactionStatus', () {
    test(
      'emits pending then confirmed when transaction settles on-chain',
        () async {
      var pollCount = 0;
      final requestedUris = <Uri>[];
      final authHeaders = <String?>[];

      final client = MockClient((request) async {
        pollCount += 1;
        requestedUris.add(request.url);
        authHeaders.add(request.headers['Authorization']);

        if (pollCount < 3) {
          return http.Response(
            jsonEncode({
              'reference': 'ref_1',
              'status': 'PENDING',
              'signature': validSignature,
            }),
            200,
          );
        }

        return http.Response(
          jsonEncode({
            'reference': 'ref_1',
            'status': 'CONFIRMED',
            'signature': validSignature,
            'slot': 248901234,
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_1',
            signature: validSignature,
            pollInterval: const Duration(milliseconds: 5),
            timeout: const Duration(seconds: 2),
          )
          .toList();

      expect(statuses.map((s) => s.status).toList(), [
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.confirmed,
      ]);
      expect(statuses.last.isConfirmed, isTrue);
      expect(statuses.last.slot, 248901234);
      expect(statuses.last.signature, validSignature);
      expect(statuses.last.attempt, 3);
      expect(requestedUris.first.path, '/api/payments/solana/status');
      expect(requestedUris.first.queryParameters['reference'], 'ref_1');
      expect(
        requestedUris.first.queryParameters['signature'],
        validSignature,
      );
      expect(authHeaders, everyElement('Bearer clerk_jwt'));
      },
    );

    test(
      'treats HTTP 503 PROCESSING as pending and recovers on confirmation',
        () async {
      var pollCount = 0;

      final client = MockClient((request) async {
        pollCount += 1;
        if (pollCount == 1) {
          return http.Response(
            jsonEncode({
              'reference': 'ref_503',
              'status': 'PROCESSING',
              'message': 'Payment verification is temporarily unavailable.',
            }),
            503,
          );
        }

        return http.Response(
          jsonEncode({
            'reference': 'ref_503',
            'status': 'CONFIRMED',
            'signature': validSignature,
            'slot': 999,
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_503',
            pollInterval: const Duration(milliseconds: 5),
            timeout: const Duration(seconds: 2),
          )
          .toList();

      expect(statuses.map((s) => s.status).toList(), [
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.confirmed,
      ]);
      expect(statuses.first.isPending, isTrue);
      },
    );

    test(
      'honors Retry-After when the status endpoint returns HTTP 429',
        () async {
      var pollCount = 0;
      final stopwatch = Stopwatch()..start();
      final client = MockClient((request) async {
        pollCount += 1;
        if (pollCount == 1) {
          return http.Response(
            jsonEncode({'message': 'Rate limited'}),
            429,
            headers: {'retry-after': '1'},
          );
        }

        return http.Response(
          jsonEncode({
            'reference': 'ref_429',
            'status': 'CONFIRMED',
            'signature': validSignature,
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_429',
              pollInterval: const Duration(milliseconds: 5),
            timeout: const Duration(seconds: 3),
          )
          .toList();

      expect(statuses.map((s) => s.status).toList(), [
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.confirmed,
      ]);
      expect(
        stopwatch.elapsed,
        greaterThanOrEqualTo(const Duration(milliseconds: 900)),
      );
      expect(pollCount, 2);
      },
    );

    test(
      'uses exponential backoff when HTTP 429 has no Retry-After header',
        () async {
      var pollCount = 0;
      final stopwatch = Stopwatch()..start();
      final client = MockClient((request) async {
        pollCount += 1;
        if (pollCount <= 2) {
          return http.Response(jsonEncode({'message': 'Rate limited'}), 429);
        }

        return http.Response(
          jsonEncode({
            'reference': 'ref_429_backoff',
            'status': 'CONFIRMED',
            'signature': validSignature,
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_429_backoff',
            pollInterval: const Duration(milliseconds: 20),
            timeout: const Duration(seconds: 2),
          )
          .toList();

      expect(statuses.map((s) => s.status).toList(), [
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.confirmed,
      ]);
      expect(
        stopwatch.elapsed,
        greaterThanOrEqualTo(const Duration(milliseconds: 50)),
      );
      expect(pollCount, 3);
      },
    );

    test('honors an HTTP-date Retry-After header', () async {
      var pollCount = 0;
      final stopwatch = Stopwatch()..start();
      final retryAt = HttpDate.format(
        DateTime.now().toUtc().add(const Duration(seconds: 2)),
      );
      final client = MockClient((request) async {
        pollCount += 1;
        if (pollCount == 1) {
          return http.Response(
            jsonEncode({'message': 'Rate limited'}),
            429,
            headers: {'retry-after': retryAt},
          );
        }

        return http.Response(
          jsonEncode({
            'reference': 'ref_429_date',
            'status': 'CONFIRMED',
            'signature': validSignature,
          }),
          200,
        );
    });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_429_date',
            pollInterval: const Duration(milliseconds: 5),
            timeout: const Duration(seconds: 4),
          )
          .toList();

      expect(statuses.last.status, EscrowTransactionPollStatus.confirmed);
      expect(
        stopwatch.elapsed,
        greaterThanOrEqualTo(const Duration(seconds: 1)),
      );
      expect(pollCount, 2);
    });

    test(
      'falls back to exponential backoff for malformed Retry-After',
      () async {
      var pollCount = 0;
        final stopwatch = Stopwatch()..start();
      final client = MockClient((request) async {
        pollCount += 1;
        if (pollCount == 1) {
            return http.Response(
              jsonEncode({'message': 'Rate limited'}),
              429,
              headers: {'retry-after': 'not-a-valid-date'},
            );
          }

          return http.Response(
            jsonEncode({
              'reference': 'ref_429_invalid',
              'status': 'CONFIRMED',
              'signature': validSignature,
            }),
            200,
          );
        });

        final service = SolanaEscrowService(
          baseUri: baseUri,
          tokenProvider: () async => 'clerk_jwt',
          client: client,
        );

        final statuses = await service
            .pollTransactionStatus(
              reference: 'ref_429_invalid',
              pollInterval: const Duration(milliseconds: 40),
              timeout: const Duration(seconds: 2),
            )
            .toList();

        expect(statuses.last.status, EscrowTransactionPollStatus.confirmed);
        expect(
          stopwatch.elapsed,
          greaterThanOrEqualTo(const Duration(milliseconds: 30)),
        );
        expect(pollCount, 2);
      },
    );

    test(
      'backs off when backend translates RPC rate limits to HTTP 503',
      () async {
        var pollCount = 0;
        final stopwatch = Stopwatch()..start();
        final client = MockClient((request) async {
          pollCount += 1;
          if (pollCount == 1) {
            return http.Response(
              jsonEncode({
                'status': 'PROCESSING',
                'rateLimited': true,
                'message': 'Payment verification is temporarily unavailable.',
              }),
              503,
            );
          }

          return http.Response(
            jsonEncode({
              'reference': 'ref_503_rate_limited',
              'status': 'CONFIRMED',
              'signature': validSignature,
            }),
            200,
          );
        });

        final service = SolanaEscrowService(
          baseUri: baseUri,
          tokenProvider: () async => 'clerk_jwt',
          client: client,
        );

        final statuses = await service
            .pollTransactionStatus(
              reference: 'ref_503_rate_limited',
              pollInterval: const Duration(milliseconds: 40),
              timeout: const Duration(seconds: 2),
            )
            .toList();

        expect(statuses.map((status) => status.status).toList(), [
          EscrowTransactionPollStatus.pending,
          EscrowTransactionPollStatus.confirmed,
        ]);
        expect(
          stopwatch.elapsed,
          greaterThanOrEqualTo(const Duration(milliseconds: 30)),
        );
        expect(pollCount, 2);
      },
    );

    test('emits expired when server reports EXPIRED status', () async {
      var pollCount = 0;
      final client = MockClient((request) async {
        pollCount += 1;
        if (pollCount == 1) {
          return http.Response(
            jsonEncode({'reference': 'ref_exp', 'status': 'PENDING'}),
            200,
          );
        }

        return http.Response(
          jsonEncode({
            'reference': 'ref_exp',
            'status': 'EXPIRED',
            'message': 'Transaction expired. Please generate a new QR code.',
          }),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_exp',
            pollInterval: const Duration(milliseconds: 5),
            timeout: const Duration(seconds: 2),
          )
          .toList();

      expect(statuses.map((s) => s.status).toList(), [
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.expired,
      ]);
      expect(statuses.last.isExpired, isTrue);
      expect(statuses.last.message, contains('expired'));
      expect(pollCount, 2);
    });

    test(
      'emits expired when bounded timeout or maxAttempts is exceeded',
        () async {
      var pollCount = 0;
      final client = MockClient((request) async {
        pollCount += 1;
        return http.Response(
            jsonEncode({'reference': 'ref_timeout', 'status': 'PENDING'}),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_timeout',
            pollInterval: const Duration(milliseconds: 5),
            timeout: const Duration(seconds: 2),
            maxAttempts: 2,
          )
          .toList();

      expect(statuses.map((s) => s.status).toList(), [
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.pending,
        EscrowTransactionPollStatus.expired,
      ]);
      expect(pollCount, 2);
      },
    );

    test('emits expired when status request exceeds polling timeout', () async {
      final client = MockClient((request) async {
        await Future<void>.delayed(const Duration(milliseconds: 80));
        return http.Response(
          jsonEncode({'reference': 'ref_hang', 'status': 'PENDING'}),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final statuses = await service
          .pollTransactionStatus(
            reference: 'ref_hang',
            pollInterval: const Duration(milliseconds: 5),
            timeout: const Duration(milliseconds: 20),
          )
          .toList();

      expect(statuses, hasLength(1));
      expect(statuses.single.status, EscrowTransactionPollStatus.expired);
    });

    test('stops polling when subscription is cancelled', () async {
      var pollCount = 0;
      final client = MockClient((request) async {
        pollCount += 1;
        return http.Response(
          jsonEncode({'reference': 'ref_cancel', 'status': 'PENDING'}),
          200,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      final received = <EscrowTransactionStatus>[];
      final firstEvent = Completer<void>();
      final sub = service
          .pollTransactionStatus(
            reference: 'ref_cancel',
            pollInterval: const Duration(milliseconds: 20),
            timeout: const Duration(seconds: 5),
          )
          .listen((event) {
        received.add(event);
        if (!firstEvent.isCompleted) {
          firstEvent.complete();
        }
      });

      await firstEvent.future;
      await sub.cancel();
      final countAtCancel = pollCount;
      await Future<void>.delayed(const Duration(milliseconds: 60));

      expect(received, hasLength(1));
      expect(received.single.status, EscrowTransactionPollStatus.pending);
      expect(pollCount, countAtCancel);
    });

    test('emits EscrowApiException on terminal error responses', () async {
      final client = MockClient((request) async {
        return http.Response(
          jsonEncode({'error': 'Missing required reference query parameter'}),
          400,
        );
      });

      final service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => 'clerk_jwt',
        client: client,
      );

      await expectLater(
        service
            .pollTransactionStatus(
              reference: 'ref_bad',
              pollInterval: const Duration(milliseconds: 5),
              timeout: const Duration(seconds: 1),
            )
            .toList(),
        throwsA(
          isA<EscrowApiException>().having(
            (e) => e.statusCode,
            'statusCode',
            400,
          ),
        ),
      );
    });
  });

  group('Solana Explorer links and confirmation progress', () {
    late SolanaEscrowService service;

    setUp(() {
      service = SolanaEscrowService(
        baseUri: baseUri,
        tokenProvider: () async => null,
      );
    });

    test('creates a devnet Explorer URL with the cluster query', () {
      final link = service.explorerLinkForSignature(
        signature: validSignature,
        cluster: SolanaExplorerCluster.devnet,
      );

      expect(link.uri.host, 'explorer.solana.com');
      expect(link.uri.path, '/tx/$validSignature');
      expect(link.uri.queryParameters, {'cluster': 'devnet'});
      expect(link.url, contains('cluster=devnet'));
    });

    test('creates a mainnet-beta Explorer URL without a cluster query', () {
      final link = service.explorerLinkForSignature(signature: validSignature);

      expect(link.uri.path, '/tx/$validSignature');
      expect(link.uri.queryParameters, isEmpty);
      expect(link.url, 'https://explorer.solana.com/tx/$validSignature');
    });

    test('trims signatures and rejects invalid signatures', () {
      final link = service.explorerLinkForSignature(
        signature: '  $validSignature  ',
      );
      expect(link.signature, validSignature);
      expect(
        () => service.explorerLinkForSignature(signature: 'not-a-signature'),
        throwsArgumentError,
      );
    });

    test('exposes normalized progress for polling states', () {
      const pending = EscrowTransactionStatus(
        status: EscrowTransactionPollStatus.pending,
        reference: 'ref_progress',
      );
      const confirmed = EscrowTransactionStatus(
        status: EscrowTransactionPollStatus.confirmed,
        reference: 'ref_progress',
      );
      const expired = EscrowTransactionStatus(
        status: EscrowTransactionPollStatus.expired,
        reference: 'ref_progress',
      );

      expect(pending.progress, 0.5);
      expect(confirmed.progress, 1.0);
      expect(expired.progress, 0.0);
    });
  });
}
