import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/solana_escrow/domain/escrow_models.dart';

void main() {
  const signature = 'transactionSignature';

  test('formats mainnet links without a cluster query', () {
    const link = SolanaExplorerLink(
      signature: signature,
      cluster: SolanaExplorerCluster.mainnetBeta,
    );
    expect(link.url, 'https://explorer.solana.com/tx/$signature');
  });

  test('formats devnet links with the cluster query', () {
    const link = SolanaExplorerLink(
      signature: signature,
      cluster: SolanaExplorerCluster.devnet,
    );
    expect(link.url, 'https://explorer.solana.com/tx/$signature?cluster=devnet');
  });
}
