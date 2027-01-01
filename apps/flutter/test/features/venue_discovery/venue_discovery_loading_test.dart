import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_discovery_loading.dart';

void main() {
  group('VenueDiscoveryLoading', () {
    for (final brightness in [Brightness.light, Brightness.dark]) {
      testWidgets('renders correctly in $brightness theme', (tester) async {
        final semantics = tester.ensureSemantics();
        addTearDown(semantics.dispose);
        await tester.pumpWidget(
          MaterialApp(
            theme: ThemeData(
              colorScheme: ColorScheme.fromSeed(
                seedColor: Colors.blue,
                brightness: brightness,
              ),
            ),
            home: MediaQuery(
              data: const MediaQueryData(disableAnimations: true),
              child: const Scaffold(body: VenueDiscoveryLoading()),
            ),
          ),
        );

        expect(find.byType(VenueDiscoveryLoading), findsOneWidget);
        expect(find.byType(Card), findsNWidgets(5));
        expect(find.bySemanticsLabel('Loading venues'), findsOneWidget);
      });
    }
  });
}
