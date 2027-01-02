/// Base58 alphabet used by Solana public keys (32–44 characters).
///
/// Base58 leaves out `0`, `O`, `I` and `l`.
final RegExp _base58PubkeyPattern = RegExp(r'^[1-9A-HJ-NP-Za-km-z]{32,44}$');

/// Validates a Solana base58 public key string (recipient or reference).
///
/// This checks shape only: 32 to 44 base58 characters, after trimming
/// surrounding whitespace. It does not decode the string, so it can accept a
/// value that is not 32 bytes long, and it does not check that the account
/// exists.
///
/// ```dart
/// isValidSolanaPublicKey('9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'); // true
/// isValidSolanaPublicKey('bad-ref'); // false
/// ```
bool isValidSolanaPublicKey(String value) {
  return _base58PubkeyPattern.hasMatch(value.trim());
}

/// Constructs a validated `solana:<recipient>` payment URI per the Solana Pay spec.
/// Throws an [ArgumentError] if `recipient`, `amount`, or `reference` is invalid.
///
/// ## URI format
///
/// The scheme is `solana`, the path is [recipient] (no `//`), and the rest is
/// the query string, in this order:
///
/// - `amount`, always present
/// - `reference`, always present
/// - `spl-token`, from [splToken]
/// - `label`
/// - `message`
/// - `memo`
///
/// The last four are left out when null or blank. All text values are trimmed.
/// [Uri] form-encodes the query, so a space becomes `+` and `#` becomes `%23`.
///
/// ## Amount
///
/// [amount] is in whole units, not lamports or token base units: `1.5` means
/// 1.5 SOL, or 1.5 tokens when [splToken] is set. It must be finite and greater
/// than zero.
///
/// It is written with [num.toString], without rounding or a decimal limit:
///
/// - an `int` such as `2` gives `2`, while the `double` `2.0` gives `2.0` on
///   native platforms;
/// - values below `0.000001` come out in exponent form (`0.0000001` gives
///   `1e-7`), as do values of `1e21` and above. The Solana Pay spec does not
///   allow scientific notation, so wallets may reject such a URI;
/// - floating point error is kept: `0.1 + 0.2` gives `0.30000000000000004`.
///
/// Callers should round to the token's decimals first.
///
/// ## Validation
///
/// [recipient] and [reference] must pass [isValidSolanaPublicKey].
/// [reference] is required, and exactly one can be given. It is not checked for
/// uniqueness or compared with [recipient]. [splToken] is not validated.
///
/// ## Example
///
/// ```dart
/// final uri = buildSolanaPayUri(
///   recipient: '7EYnhQoR9YM3N7UoaKRoA44Uy8JeaZV3qyouov87awMs',
///   amount: 1.5,
///   reference: '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin',
///   label: 'WorkSphere Escrow',
///   message: 'Seat reservation #11423',
/// );
///
/// uri.toString();
/// // solana:7EYnhQoR9YM3N7UoaKRoA44Uy8JeaZV3qyouov87awMs
/// //   ?amount=1.5
/// //   &reference=9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin
/// //   &label=WorkSphere+Escrow
/// //   &message=Seat+reservation+%2311423
/// // (one line in the real string)
///
/// uri.queryParameters['label']; // WorkSphere Escrow
/// ```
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
