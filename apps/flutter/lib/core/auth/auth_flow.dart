class AuthTokenPair {
  const AuthTokenPair({
    required this.accessToken,
    required this.refreshToken,
  });

  final String accessToken;
  final String refreshToken;

  bool get isValid => accessToken.isNotEmpty && refreshToken.isNotEmpty;
}

class OAuthCallbackResult {
  const OAuthCallbackResult({
    this.tokens,
    this.redirectTo,
    this.errorMessage,
  });

  final AuthTokenPair? tokens;
  final String? redirectTo;
  final String? errorMessage;

  bool get isSuccess => tokens != null && tokens!.isValid && errorMessage == null;
}

/// Validates that a post-login redirect target is an internal relative route.
String sanitizeRedirectRoute(String? candidate, {String fallback = '/'}) {
  if (candidate == null || candidate.trim().isEmpty) return fallback;
  final trimmed = candidate.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) {
    return fallback;
  }
  return trimmed;
}

/// Parses an OAuth deep-link callback URI containing JWT and refresh tokens.
OAuthCallbackResult parseOAuthCallbackUri(Uri uri) {
  final error = uri.queryParameters['error'];
  if (error != null && error.isNotEmpty) {
    return OAuthCallbackResult(errorMessage: error);
  }

  final accessToken = uri.queryParameters['access_token'] ?? uri.queryParameters['token'] ?? '';
  final refreshToken = uri.queryParameters['refresh_token'] ?? '';
  final redirectTo = sanitizeRedirectRoute(uri.queryParameters['redirect']);

  if (accessToken.isEmpty || refreshToken.isEmpty) {
    return const OAuthCallbackResult(
      errorMessage: 'Missing authentication tokens in callback URI.',
    );
  }

  return OAuthCallbackResult(
    tokens: AuthTokenPair(
      accessToken: accessToken,
      refreshToken: refreshToken,
    ),
    redirectTo: redirectTo,
  );
}

/// Adapter interface matching SessionManager token persistence.
abstract class AuthSessionStore {
  Future<void> saveTokens(AuthTokenPair tokens);
}

/// Adapter interface for email/password authentication.
abstract class EmailPasswordAuthService {
  Future<AuthTokenPair> signIn({
    required String email,
    required String password,
  });
}
