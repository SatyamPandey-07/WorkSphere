import 'dart:convert';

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

    group('payload validation before HTTP POST', () {
      for (final invalidCase in <({
        String description,
        Map<String, dynamic> payload,
        String expectedName,
      })>[
        (
          description: 'missing venueId',
          payload: const {'amount': 50},
          expectedName: 'venueId',
        ),
        (
          description: 'empty venueId',
          payload: const {'venueId': '', 'amount': 50},
          expectedName: 'venueId',
        ),
        (
          description: 'whitespace-only venueId',
          payload: const {'venueId': '   \t\n  ', 'amount': 50},
          expectedName: 'venueId',
        ),
        (
          description: 'negative integer amount',
          payload: const {'venueId': 'venue-1', 'amount': -1},
          expectedName: 'amount',
        ),
        (
          description: 'negative decimal amount',
          payload: const {'venueId': 'venue-1', 'amount': -0.01},
          expectedName: 'amount',
        ),
        (
          description: 'NaN amount',
          payload: const {'venueId': 'venue-1', 'amount': double.nan},
          expectedName: 'amount',
        ),
        (
          description: 'infinite amount',
          payload: const {'venueId': 'venue-1', 'amount': double.infinity},
          expectedName: 'amount',
        ),
        (
          description: 'non-numeric amount',
          payload: const {'venueId': 'venue-1', 'amount': '50'},
          expectedName: 'amount',
        ),
      ]) {
        test(
          'throws ArgumentError and skips HTTP POST for ${invalidCase.description}',
          () async {
            var requestCount = 0;
            final api = HttpBookingReservationApi(
              baseUri: Uri.parse('https://worksphere.app'),
              client: MockClient((_) async {
                requestCount++;
                return http.Response('', 201);
              }),
            );

            await expectLater(
              api.createReservation(
                payload: invalidCase.payload,
                idempotencyKey: 'invalid-request-key',
              ),
              throwsA(
                isA<ArgumentError>().having(
                  (error) => error.name,
                  'name',
                  invalidCase.expectedName,
                ),
              ),
            );
            expect(requestCount, 0);
          },
        );
      }

      for (final validAmount in <num>[0, 0.0, 25, 149.99]) {
        test('sends HTTP POST for valid amount $validAmount', () async {
          http.Request? capturedRequest;
          final api = HttpBookingReservationApi(
            baseUri: Uri.parse('https://worksphere.app'),
            client: MockClient((request) async {
              capturedRequest = request;
              return http.Response('', 201);
            }),
          );

          await api.createReservation(
            payload: {'venueId': 'venue-1', 'amount': validAmount},
            idempotencyKey: 'valid-request-$validAmount',
          );

          expect(capturedRequest, isNotNull);
          expect(capturedRequest!.method, 'POST');
          expect(capturedRequest!.url.path, '/api/bookings');
          expect(
            capturedRequest!.headers['Idempotency-Key'],
            'valid-request-$validAmount',
          );
          expect(
            jsonDecode(capturedRequest!.body),
            {'venueId': 'venue-1', 'amount': validAmount},
          );
        });
      }
    });
  });
}
