import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/core/auth/auth_flow.dart';
import 'package:worksphere_app/core/auth/auth_screens.dart';

class _FakeSessionStore implements AuthSessionStore {
  AuthTokenPair? savedTokens;

  @override
  Future<void> saveTokens(AuthTokenPair tokens) async {
    savedTokens = tokens;
  }
}

class _FakeAuthService implements EmailPasswordAuthService {
  @override
  Future<AuthTokenPair> signIn({
    required String email,
    required String password,
  }) async {
    return const AuthTokenPair(
      accessToken: 'jwt-access-123',
      refreshToken: 'refresh-456',
    );
  }
}

void main() {
  group('auth_flow helpers', () {
    test('sanitizeRedirectRoute allows only relative internal paths', () {
      expect(sanitizeRedirectRoute('/bookings/123'), '/bookings/123');
      expect(sanitizeRedirectRoute('https://evil.example'), '/');
      expect(sanitizeRedirectRoute('//evil.example'), '/');
      expect(sanitizeRedirectRoute(null), '/');
    });

    test('parseOAuthCallbackUri extracts tokens and redirect target', () {
      final uri = Uri.parse(
        'worksphere://auth/callback?access_token=abc&refresh_token=def&redirect=/profile',
      );
      final result = parseOAuthCallbackUri(uri);
      expect(result.isSuccess, isTrue);
      expect(result.tokens?.accessToken, 'abc');
      expect(result.tokens?.refreshToken, 'def');
      expect(result.redirectTo, '/profile');
    });

    test('parseOAuthCallbackUri returns error when tokens are missing', () {
      final uri = Uri.parse('worksphere://auth/callback?redirect=/profile');
      final result = parseOAuthCallbackUri(uri);
      expect(result.isSuccess, isFalse);
      expect(result.errorMessage, isNotNull);
    });
  });

  testWidgets('SignInScreen stores tokens and redirects to intended route',
      (tester) async {
    final store = _FakeSessionStore();
    String? redirectedTo;

    await tester.pumpWidget(
      MaterialApp(
        home: SignInScreen(
          authService: _FakeAuthService(),
          sessionStore: store,
          intendedRoute: '/bookings',
          onAuthenticated: (route) => redirectedTo = route,
        ),
      ),
    );

    await tester.enterText(find.byType(TextFormField).at(0), 'dev@worksphere.app');
    await tester.enterText(find.byType(TextFormField).at(1), 'secret123');
    await tester.tap(find.widgetWithText(FilledButton, 'Sign In'));
    await tester.pumpAndSettle();

    expect(store.savedTokens?.accessToken, 'jwt-access-123');
    expect(store.savedTokens?.refreshToken, 'refresh-456');
    expect(redirectedTo, '/bookings');
  });

  testWidgets('OAuthCallbackScreen stores tokens from deep link and redirects',
      (tester) async {
    final store = _FakeSessionStore();
    String? redirectedTo;

    await tester.pumpWidget(
      MaterialApp(
        home: OAuthCallbackScreen(
          callbackUri: Uri.parse(
            'worksphere://auth/callback?access_token=oauth-jwt&refresh_token=oauth-ref&redirect=/venues/v1',
          ),
          sessionStore: store,
          onAuthenticated: (route) => redirectedTo = route,
        ),
      ),
    );
    await tester.pumpAndSettle();

    expect(store.savedTokens?.accessToken, 'oauth-jwt');
    expect(store.savedTokens?.refreshToken, 'oauth-ref');
    expect(redirectedTo, '/venues/v1');
  });
}
