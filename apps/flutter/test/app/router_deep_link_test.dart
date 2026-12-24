import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import '../../lib/app/router.dart';

void main() {
  group('AppRouter deep-link hardening', () {
    test('validates venue and booking resource IDs', () {
      expect(isValidResourceId('venue_123-abc'), isTrue);
      expect(isValidResourceId(''), isFalse);
      expect(isValidResourceId(null), isFalse);
      expect(isValidResourceId('../admin'), isFalse);
      expect(isValidResourceId('bad id!'), isFalse);
      expect(isValidResourceId('a' * 65), isFalse);
    });

    test('sanitizes unknown query parameters on venue and booking routes', () {
      final sanitized = sanitizeQueryParams(
        {'tab': 'reviews', 'evil': 'drop_table', 'ref': 'share'},
        {'tab', 'ref'},
      );
      expect(sanitized, {'tab': 'reviews', 'ref': 'share'});
    });

    test('preserves query and fragment parameters on auth redirect', () {
      final original = Uri.parse('/bookings/bk-42?step=confirm&ref=push#summary');
      final authUri = buildAuthRedirectUri(original);
      final restored = parseAuthRedirectTarget(authUri);

      expect(authUri.path, '/auth');
      expect(restored, isNotNull);
      expect(restored!.path, '/bookings/bk-42');
      expect(restored.queryParameters, {'step': 'confirm', 'ref': 'push'});
      expect(restored.fragment, 'summary');
    });

    testWidgets(
      'renders friendly fallback with Back to Discover CTA for malformed venue ID',
      (tester) async {
        const router = AppRouter();

        await tester.pumpWidget(
          MaterialApp(
            initialRoute: '/venues/bad!id',
            onGenerateRoute: router.onGenerateRoute,
          ),
        );

        expect(find.byKey(const Key('deep-link-fallback-message')), findsOneWidget);
        expect(find.byKey(const Key('back-to-discover-cta')), findsOneWidget);
        expect(find.text('Back to Discover'), findsOneWidget);

        await tester.tap(find.byKey(const Key('back-to-discover-cta')));
        await tester.pumpAndSettle();

        expect(find.byKey(const Key('discover-screen')), findsOneWidget);
      },
    );

    testWidgets(
      'redirects unauthenticated booking deep link while preserving query and fragment',
      (tester) async {
        const router = AppRouter(isAuthenticated: false);

        await tester.pumpWidget(
          MaterialApp(
            initialRoute: '/bookings/bk-99?step=pay#receipt',
            onGenerateRoute: router.onGenerateRoute,
          ),
        );

        expect(find.byKey(const Key('auth-redirect-screen')), findsOneWidget);
        expect(find.textContaining('/auth?redirect='), findsOneWidget);
        expect(find.textContaining('step%3Dpay'), findsOneWidget);
        expect(find.textContaining('%23receipt'), findsOneWidget);
      },
    );
  });
}
