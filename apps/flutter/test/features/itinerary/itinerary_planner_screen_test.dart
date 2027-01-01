import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/features/itinerary/data/itinerary_repository.dart';
import 'package:worksphere_app/features/itinerary/presentation/itinerary_planner_screen.dart';

import 'fakes.dart';

void main() {
  final date = DateTime(2027, 3, 5);

  Future<ItineraryRepository> pumpPlanner(
    WidgetTester tester, {
    MemoryStore? store,
    http.Response Function(http.Request)? handler,
  }) async {
    final client = MockClient(
      (request) async => handler?.call(request) ?? http.Response('', 500),
    );
    final repository = ItineraryRepository(
      baseUri: Uri.parse('https://example.test'),
      client: client,
      store: store ?? MemoryStore(),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: ItineraryPlannerScreen(repository: repository, initialDate: date),
      ),
    );
    await tester.pumpAndSettle();
    return repository;
  }

  testWidgets('chains stops and shows transit time and booking status', (
    tester,
  ) async {
    var venueNumber = 0;
    final repository = await pumpPlanner(
      tester,
      handler: (request) {
        venueNumber++;
        return http.Response(
          jsonEncode({
            'venues': [
              {
                'id': 'v$venueNumber',
                'name': 'Desk $venueNumber',
                'latitude': venueNumber * 0.009,
                'longitude': 0,
              },
            ],
          }),
          200,
        );
      },
    );
    expect(find.text('No stops planned for this day.'), findsOneWidget);

    for (final name in ['Desk 1', 'Desk 2']) {
      await tester.tap(find.byKey(const Key('itinerary_add_stop')));
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('itinerary_venue_field')),
        'desk',
      );
      await tester.tap(find.byKey(const Key('itinerary_venue_search')));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(ListTile, name));
      await tester.pumpAndSettle();
    }

    expect(find.text('09:00 - 10:00 · Not booked'), findsOneWidget);
    expect(find.text('10:13 - 11:13 · Not booked'), findsOneWidget);
    expect(find.text('~13 min walk (straight line)'), findsOneWidget);
    expect((await repository.load(date)).length, 2);
  });

  testWidgets('reorders, flags the overlap and removes a stop', (tester) async {
    final store = MemoryStore();
    final seed = ItineraryRepository(
      baseUri: Uri.parse('https://example.test'),
      store: store,
    );
    await seed.save(date, [stop('a'), stop('b', start: 11 * 60)]);
    final repository = await pumpPlanner(tester, store: store);

    tester
        .widget<ReorderableListView>(find.byType(ReorderableListView))
        .onReorderItem!(0, 1);
    await tester.pumpAndSettle();

    expect((await repository.load(date)).map((s) => s.id), ['b', 'a']);
    expect(
      find.text('Transit time unknown · Overlaps the previous stop'),
      findsOneWidget,
    );

    await tester.tap(find.byKey(const Key('itinerary_remove_b')));
    await tester.pumpAndSettle();

    expect(find.text('Venue b'), findsNothing);
    expect((await repository.load(date)).single.id, 'a');
  });

  testWidgets('imports bookings with their status', (tester) async {
    await pumpPlanner(
      tester,
      handler: (_) => http.Response(
        jsonEncode({
          'success': true,
          'data': [
            {
              'id': 'b1',
              'date': '2027-03-05',
              'time': '13:00',
              'duration': 90,
              'status': 'PENDING',
              'venue': {'name': 'Harbor Desk'},
            },
          ],
        }),
        200,
      ),
    );

    await tester.tap(find.byKey(const Key('itinerary_import_bookings')));
    await tester.pumpAndSettle();

    expect(find.text('Harbor Desk'), findsOneWidget);
    expect(find.text('13:00 - 14:30 · Pending'), findsOneWidget);
  });

  testWidgets('keeps the plan when bookings cannot be loaded', (tester) async {
    final store = MemoryStore();
    final seed = ItineraryRepository(
      baseUri: Uri.parse('https://example.test'),
      store: store,
    );
    await seed.save(date, [stop('a')]);
    await pumpPlanner(tester, store: store);

    await tester.tap(find.byKey(const Key('itinerary_import_bookings')));
    await tester.pumpAndSettle();

    expect(
      find.text('Could not load your bookings. Your plan was not changed.'),
      findsOneWidget,
    );
    expect(find.text('Venue a'), findsOneWidget);
  });
}
