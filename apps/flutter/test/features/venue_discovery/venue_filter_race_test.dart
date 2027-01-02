import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/features/venue_discovery/data/venue_discovery_repository.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_discovery_screen.dart';

void main() {
  testWidgets('ignores older responses after rapid filter toggles',
      (tester) async {
    final pending = <Completer<http.Response>>[];
    var requests = 0;
    final repository = VenueDiscoveryRepository(
      baseUri: Uri.parse('https://worksphere.app'),
      client: MockClient((_) async {
        if (requests++ == 0) {
          return http.Response('{"venues":[{"id":"initial","name":"Initial"}]}', 200);
        }
        final response = Completer<http.Response>();
        pending.add(response);
        return response.future;
      }),
    );
    await tester.pumpWidget(
      MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
    );
    await tester.pumpAndSettle();
    final chip = find.byKey(const Key('venue_amenity_quiet-zone'));
    await tester.tap(chip);
    await tester.pump();
    await tester.tap(chip);
    await tester.pump();
    expect(pending, hasLength(2));

    pending[1].complete(
      http.Response('{"venues":[{"id":"new","name":"Newest"}]}', 200),
    );
    await tester.pumpAndSettle();
    expect(find.text('Newest'), findsOneWidget);
    pending[0].complete(
      http.Response('{"venues":[{"id":"old","name":"Stale"}]}', 200),
    );
    await tester.pumpAndSettle();
    expect(find.text('Newest'), findsOneWidget);
    expect(find.text('Stale'), findsNothing);
  });
}
