/// Base58 alphabet used by Solana public keys (32–44 characters).
final RegExp _base58PubkeyPattern = RegExp(r'^[1-9A-HJ-NP-Za-km-z]{32,44}$');

/// Validates a Solana base58 public key string (recipient or reference).
bool isValidSolanaPublicKey(String value) {
  return _base58PubkeyPattern.hasMatch(value.trim());
}

/// Constructs a validated `solana:<recipient>` payment URI per the Solana Pay spec.
/// Throws an [ArgumentError] if `recipient`, `amount`, or `reference` is invalid.
Uri buildSolanaPayUri({
  required String recipient,
  required num amount,
  required String reference,
  String? label,
  String? message,
  String? memo,
  String? splToken,
}) {
  final trimmedRecipient = recipient.trim();
  if (!isValidSolanaPublicKey(trimmedRecipient)) {
    throw ArgumentError.value(
      recipient,
      'recipient',
      'Must be a valid base58 Solana public key (32-44 characters).',
    );
  }

  if (amount.isNaN || amount.isInfinite || amount <= 0) {
    throw ArgumentError.value(
      amount,
      'amount',
      'Must be a finite positive number.',
    );
  }

  final trimmedReference = reference.trim();
  if (!isValidSolanaPublicKey(trimmedReference)) {
    throw ArgumentError.value(
      reference,
      'reference',
      'Must be a valid base58 Solana reference public key.',
    );
  }

  final queryParameters = <String, String>{
    'amount': amount.toString(),
    'reference': trimmedReference,
  };

  if (splToken != null && splToken.trim().isNotEmpty) {
    queryParameters['spl-token'] = splToken.trim();
  }
  if (label != null && label.trim().isNotEmpty) {
    queryParameters['label'] = label.trim();
  }
  if (message != null && message.trim().isNotEmpty) {
    queryParameters['message'] = message.trim();
  }
  if (memo != null && memo.trim().isNotEmpty) {
    queryParameters['memo'] = memo.trim();
  }

  return Uri(
    scheme: 'solana',
    path: trimmedRecipient,
    queryParameters: queryParameters,
  );
}
