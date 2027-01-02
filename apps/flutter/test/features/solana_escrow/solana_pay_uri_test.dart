import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/solana_escrow/domain/solana_pay_uri.dart';

void main() {
  const validRecipient = '7EYnhQoR9YM3N7UoaKRoA44Uy8JeaZV3qyouov87awMs';
  const validReference = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin';

  group('buildSolanaPayUri', () {
    test('constructs a valid solana: pay URI with required and optional params', () {
      final uri = buildSolanaPayUri(
        recipient: validRecipient,
        amount: 1.5,
        reference: validReference,
        label: 'WorkSphere Escrow',
        message: 'Seat reservation #11423',
      );

      expect(uri.scheme, 'solana');
      expect(uri.path, validRecipient);
      expect(uri.queryParameters['amount'], '1.5');
      expect(uri.queryParameters['reference'], validReference);
      expect(uri.queryParameters['label'], 'WorkSphere Escrow');
      expect(uri.queryParameters['message'], 'Seat reservation #11423');
    });

    test('throws ArgumentError for invalid recipient', () {
      expect(
        () => buildSolanaPayUri(
          recipient: 'invalid-recipient',
          amount: 1.0,
          reference: validReference,
        ),
        throwsArgumentError,
      );
    });

    test('throws ArgumentError for zero, negative, or non-finite amount', () {
      for (final badAmount in <num>[0, -0.5, double.nan, double.infinity]) {
        expect(
          () => buildSolanaPayUri(
            recipient: validRecipient,
            amount: badAmount,
            reference: validReference,
          ),
          throwsArgumentError,
        );
      }
    });

    test('throws ArgumentError for missing or invalid reference', () {
      expect(
        () => buildSolanaPayUri(
          recipient: validRecipient,
          amount: 0.25,
          reference: 'bad-ref',
        ),
        throwsArgumentError,
      );
    });
  });
}
