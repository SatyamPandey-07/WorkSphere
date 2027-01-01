import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/features/itinerary/data/itinerary_repository.dart';
import 'package:worksphere_app/features/itinerary/domain/itinerary_stop.dart';

import 'fakes.dart';

void main() {
  final date = DateTime(2027, 3, 5);

  ItineraryRepository repository(MockClient client, [MemoryStore? store]) {
    return ItineraryRepository(
      baseUri: Uri.parse('https://example.test'),
      client: client,
      accessTokenProvider: () async => 'token',
      store: store ?? MemoryStore(),
    );
  }

  final offline = MockClient((_) async => http.Response('', 500));

  test('saves and restores a day plan in order', () async {
    final store = MemoryStore();
    await repository(offline, store).save(date, [stop('b'), stop('a')]);

    final restored = await repository(offline, store).load(date);

    expect(restored.map((s) => s.id), ['b', 'a']);
    expect(
      await repository(offline, store).load(DateTime(2027, 3, 6)),
      isEmpty,
    );
  });

  test('treats a damaged saved plan as empty', () async {
    final store = MemoryStore()..values['itinerary.2027-03-05'] = '{not json';

    expect(await repository(offline, store).load(date), isEmpty);
  });

  test('maps only the bookings on the selected day', () async {
    final client = MockClient((request) async {
      expect(request.url.path, '/api/bookings');
      expect(request.headers['Authorization'], 'Bearer token');
      Map<String, dynamic> row(String id, String day, String time) => {
        'id': id,
        'date': day,
        'time': time,
        'status': 'CONFIRMED',
        'duration': null,
        'venue': {
          'name': 'Venue $id',
          'category': 'cafe',
          'latitude': 12.9,
          'longitude': 77.6,
        },
      };
      return http.Response(
        jsonEncode({
          'success': true,
          'data': [
            row('late', '2027-03-05', '14:30'),
            row('other', '2027-03-06', '09:00'),
            row('early', '2027-03-05', '09:00'),
          ],
        }),
        200,
      );
    });

    final stops = await repository(client).fetchBookedStops(date);

    expect(stops.map((s) => s.bookingId), ['early', 'late']);
    expect(stops.first.timeSlot, '09:00 - 10:00');
    expect(stops.first.category, StopCategory.coffee);
    expect(stops.first.bookingLabel, 'Confirmed');
    expect(stops.first.latitude, 12.9);
  });

  test('merge keeps the order, updates status and skips new cancellations', () {
    final plan = [
      stop('manual', start: 15 * 60),
      stop('a', bookingId: 'a', status: 'CONFIRMED'),
    ];

    final merged = mergeBookedStops(plan, [
      stop('a', bookingId: 'a', status: 'CANCELLED'),
      stop('b', bookingId: 'b', status: 'PENDING', start: 8 * 60),
      stop('c', bookingId: 'c', status: 'CANCELLED'),
    ]);

    expect(merged.map((s) => s.id), ['b', 'manual', 'a']);
    expect(merged.last.bookingLabel, 'Cancelled');
  });

  test('estimates walking time only when both stops have coordinates', () {
    // 0.009 degrees of latitude is about 1 km, or 12 minutes at 5 km/h.
    final from = stop('a', latitude: 0, longitude: 0);
    final to = stop('b', latitude: 0.009, longitude: 0);

    expect(estimateWalkingMinutes(from, to), 13);
    expect(estimateWalkingMinutes(from, stop('c')), isNull);
  });
}
