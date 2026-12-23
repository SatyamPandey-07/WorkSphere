import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/features/bookings/data/booking_reservation_api.dart';

void main() {
  group('HttpBookingReservationApi', () {
    for (final response
        in <({String body, int statusCode, String description})>[
      (
        body: '<html><body>Bad Gateway</body></html>',
        statusCode: 502,
        description: 'HTML gateway response',
      ),
      (
        body: '',
        statusCode: 503,
        description: 'empty response body',
      ),
    ]) {
      test('wraps ${response.description} in a structured exception', () async {
        final api = HttpBookingReservationApi(
          baseUri: Uri.parse('https://worksphere.app'),
          client: MockClient(
            (_) async => http.Response(response.body, response.statusCode),
          ),
        );

        await expectLater(
          api.createReservation(
            payload: const {'venueId': 'venue-1'},
            idempotencyKey: 'booking-request-1',
          ),
          throwsA(
            isA<BookingReservationApiException>()
                .having(
                  (error) => error.statusCode,
                  'statusCode',
                  response.statusCode,
                )
                .having((error) => error.isTransient, 'isTransient', isTrue)
                .having(
                  (error) => error.serverDetails,
                  'serverDetails',
                  isEmpty,
                ),
          ),
        );
      });
    }

    test('retains valid JSON error details for a conflict response', () async {
      final api = HttpBookingReservationApi(
        baseUri: Uri.parse('https://worksphere.app'),
        client: MockClient(
          (_) async => http.Response(
              '{"error":"Conflict","current":{"venueId":"venue-2"}}',
              409,
            ),
        ),
      );

      await expectLater(
        api.createReservation(
          payload: const {'venueId': 'venue-1'},
          idempotencyKey: 'booking-request-2',
        ),
        throwsA(
          isA<BookingReservationApiException>().having(
            (error) => error.serverDetails,
            'serverDetails',
            {'error': 'Conflict', 'current': {'venueId': 'venue-2'}},
          ),
        ),
      );
    });
  });
}
