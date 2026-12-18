import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/features/solana_escrow/data/solana_escrow_service.dart';
import 'package:worksphere_app/features/solana_escrow/domain/escrow_models.dart';
import 'package:worksphere_app/features/solana_escrow/presentation/solana_escrow_progress_view.dart';

void main() {
  const signature = '111111111111111111111111111111111111111111111111111111111111111111111111111111111';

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
}
