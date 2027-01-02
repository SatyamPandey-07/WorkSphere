import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_map/presentation/widgets/my_location_button.dart';

void main() {
  Widget wrapWithScaffold(Widget child) {
    return MaterialApp(
      home: Scaffold(
        floatingActionButton: child,
        body: const SizedBox.expand(),
      ),
    );
  }

  testWidgets('recenters camera when location lookup succeeds', (tester) async {
    double? recenteredLat;
    double? recenteredLng;

    await tester.pumpWidget(
      wrapWithScaffold(
        MyLocationButton(
          resolveLocation: () async => const LocationLookupResult.success(
            latitude: 19.0760,
            longitude: 72.8777,
          ),
          onRecenter: (lat, lng) async {
            recenteredLat = lat;
            recenteredLng = lng;
          },
        ),
      ),
    );

    await tester.tap(find.byIcon(Icons.my_location));
    await tester.pumpAndSettle();

    expect(recenteredLat, 19.0760);
    expect(recenteredLng, 72.8777);
    expect(find.byType(SnackBar), findsNothing);
  });

  testWidgets('shows SnackBar when location permission is denied',
      (tester) async {
    var recenterCalled = false;

    await tester.pumpWidget(
      wrapWithScaffold(
        MyLocationButton(
          resolveLocation: () async =>
              const LocationLookupResult.permissionDenied(),
          onRecenter: (lat, lng) async {
            recenterCalled = true;
          },
        ),
      ),
    );

    await tester.tap(find.byIcon(Icons.my_location));
    await tester.pumpAndSettle();

    expect(recenterCalled, isFalse);
    expect(find.byType(SnackBar), findsOneWidget);
    expect(
      find.text(
        'Location permission denied. Enable location access to recenter the map.',
      ),
      findsOneWidget,
    );
  });

  testWidgets('shows SnackBar when location is unavailable', (tester) async {
    var recenterCalled = false;

    await tester.pumpWidget(
      wrapWithScaffold(
        MyLocationButton(
          resolveLocation: () async =>
              const LocationLookupResult.unavailable(),
          onRecenter: (lat, lng) async {
            recenterCalled = true;
          },
        ),
      ),
    );

    await tester.tap(find.byIcon(Icons.my_location));
    await tester.pumpAndSettle();

    expect(recenterCalled, isFalse);
    expect(find.byType(SnackBar), findsOneWidget);
    expect(
      find.text(
        'Location is currently unavailable. Please check your device settings.',
      ),
      findsOneWidget,
    );
  });
}
