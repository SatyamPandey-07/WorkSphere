import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:local_auth/local_auth.dart';
import 'package:worksphere_app/core/auth/biometric_unlock.dart';
import 'package:worksphere_app/features/solana_escrow/data/solana_escrow_service.dart';
import 'package:worksphere_app/features/solana_escrow/domain/escrow_models.dart';
import 'package:worksphere_app/features/solana_escrow/presentation/solana_escrow_progress_view.dart';

class _StubAuthenticator implements BiometricAuthenticator {
  const _StubAuthenticator(this.result);

  final bool result;

  @override
  Future<bool> canCheckBiometrics() async => true;

  @override
  Future<List<BiometricType>> getAvailableBiometrics() async =>
      const [BiometricType.fingerprint];

  @override
  Future<bool> isDeviceSupported() async => true;

  @override
  Future<bool> authenticate({String? localizedReason}) async => result;
}

void main() {
  final signature = List<String>.filled(87, '1').join();

  testWidgets('copies the confirmed transaction explorer URL', (tester) async {
    String? copied;
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied = (call.arguments as Map)['text'] as String;
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null),
    );
    final client = MockClient(
      (_) async => http.Response(
        '{"status":"CONFIRMED","signature":"$signature"}',
        200,
      ),
    );
    addTearDown(client.close);
    final service = SolanaEscrowService(
      baseUri: Uri.parse('https://api.example.test'),
      tokenProvider: () async => null,
      client: client,
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SolanaEscrowProgressView(
            service: service,
            reference: 'booking-123',
            cluster: SolanaExplorerCluster.devnet,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('solana_escrow_copy_explorer_link')));
    await tester.pumpAndSettle();
    expect(copied, 'https://explorer.solana.com/tx/$signature?cluster=devnet');
    expect(find.text('Explorer link copied'), findsOneWidget);
  });

  testWidgets('shows confirmation progress and opens the cluster explorer link',
      (tester) async {
    final client = MockClient((request) async {
      expect(request.url.path, '/api/payments/solana/status');
      return http.Response(
        '{"status":"CONFIRMED","signature":"$signature"}',
        200,
        headers: {'content-type': 'application/json'},
      );
    });
    final service = SolanaEscrowService(
      baseUri: Uri.parse('https://api.example.test'),
      tokenProvider: () async => null,
      client: client,
      pollInterval: Duration.zero,
    );
    Uri? openedUri;

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SolanaEscrowProgressView(
            service: service,
            reference: 'booking-123',
            signature: signature,
            cluster: SolanaExplorerCluster.devnet,
            onOpenExplorer: (uri) => openedUri = uri,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Transaction confirmed'), findsOneWidget);
    expect(find.byKey(const Key('solana_escrow_explorer_link')), findsOneWidget);

    await tester.tap(find.byKey(const Key('solana_escrow_explorer_link')));
    expect(
      openedUri,
      Uri.https(
        'explorer.solana.com',
        '/tx/$signature',
        {'cluster': 'devnet'},
      ),
    );

    client.close();
  });

  testWidgets('copies the transaction signature and confirms with a snackbar',
      (tester) async {
    final copied = <String>[];
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copied.add((call.arguments as Map)['text'] as String);
        }
        return null;
      },
    );
    addTearDown(
      () => tester.binding.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null),
    );
    final client = MockClient(
      (request) async => http.Response(
        '{"status":"CONFIRMED","signature":"$signature"}',
        200,
        headers: {'content-type': 'application/json'},
      ),
    );
    final service = SolanaEscrowService(
      baseUri: Uri.parse('https://api.example.test'),
      tokenProvider: () async => null,
      client: client,
      pollInterval: Duration.zero,
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SolanaEscrowProgressView(
            service: service,
            reference: 'booking-123',
            signature: signature,
            onOpenExplorer: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    await tester.tap(find.byKey(const Key('solana_escrow_copy_signature')));
    await tester.pumpAndSettle();

    expect(copied, [signature]);
    expect(find.text('Transaction signature copied'), findsOneWidget);

    client.close();
  });

  testWidgets('hides the copy button when the signature is not valid base58',
      (tester) async {
    final client = MockClient(
      (request) async => http.Response(
        '{"status":"CONFIRMED"}',
        200,
        headers: {'content-type': 'application/json'},
      ),
    );
    final service = SolanaEscrowService(
      baseUri: Uri.parse('https://api.example.test'),
      tokenProvider: () async => null,
      client: client,
      pollInterval: Duration.zero,
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SolanaEscrowProgressView(
            service: service,
            reference: 'booking-123',
            signature: 'not-a-signature',
            onOpenExplorer: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(find.text('Transaction confirmed'), findsOneWidget);

    expect(find.byKey(const Key('solana_escrow_copy_signature')), findsNothing);
    expect(find.byKey(const Key('solana_escrow_explorer_link')), findsNothing);

    client.close();
  });

  testWidgets('blocks escrow release when biometric authentication is cancelled',
      (tester) async {
    var releaseRequests = 0;
    final client = MockClient((request) async {
      if (request.method == 'POST') releaseRequests++;
      return http.Response(
        request.method == 'GET'
            ? '{"status":"CONFIRMED"}'
            : '{"success":true,"data":{"released":true}}',
        200,
      );
    });
    final service = SolanaEscrowService(
      baseUri: Uri.parse('https://api.example.test'),
      tokenProvider: () async => null,
      client: client,
      pollInterval: Duration.zero,
      unlockGuard: BiometricUnlockGuard(
        authenticator: const _StubAuthenticator(false),
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SolanaEscrowProgressView(
            service: service,
            reference: 'booking-123',
            bookingId: 'booking-123',
            onOpenExplorer: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();

    final releaseButton = find.byKey(const Key('solana_escrow_release'));
    expect(releaseButton, findsOneWidget);
    await tester.tap(releaseButton);
    await tester.pumpAndSettle();

    expect(releaseRequests, 0);
    expect(
      find.byKey(const Key('solana_escrow_release_error')),
      findsOneWidget,
    );
    expect(find.textContaining('Biometric authentication'), findsOneWidget);
    client.close();
  });

  testWidgets('releases escrow after biometric authentication succeeds',
      (tester) async {
    var releaseBody = <String, dynamic>{};
    final client = MockClient((request) async {
      if (request.method == 'POST') {
        releaseBody = jsonDecode(request.body) as Map<String, dynamic>;
      }
      return http.Response(
        request.method == 'GET'
            ? '{"status":"CONFIRMED"}'
            : '{"success":true,"data":{"released":true,"bookingId":"booking-123","signature":"sig","escrowVault":"vault"}}',
        200,
      );
    });
    final service = SolanaEscrowService(
      baseUri: Uri.parse('https://api.example.test'),
      tokenProvider: () async => null,
      client: client,
      pollInterval: Duration.zero,
      unlockGuard: BiometricUnlockGuard(
        authenticator: const _StubAuthenticator(true),
      ),
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SolanaEscrowProgressView(
            service: service,
            reference: 'booking-123',
            bookingId: 'booking-123',
            recipientWallet: 'recipient-wallet',
            onOpenExplorer: (_) {},
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('solana_escrow_release')));
    await tester.pumpAndSettle();

    expect(releaseBody, {
      'action': 'release',
      'bookingId': 'booking-123',
      'recipientWallet': 'recipient-wallet',
    });
    expect(find.text('Escrow released successfully'), findsOneWidget);
    client.close();
  });
}
