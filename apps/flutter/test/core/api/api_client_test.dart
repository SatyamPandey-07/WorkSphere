import 'dart:convert';
import 'dart:async';
import 'dart:math';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/core/api/api_client.dart';

void main() {
  group('ApiClient', () {
    test('retries GET 502 and 503 with bounded exponential jitter', () async {
      final delays = <Duration>[];
      final statuses = [502, 503, 503, 200];
      var requests = 0;
      final api = ApiClient(
        client: MockClient((request) async {
          expect(request.method, 'GET');
          return http.Response('{}', statuses[requests++]);
        }),
        retryRandom: Random(42),
        retryDelay: (delay) async => delays.add(delay),
      );

      final response = await api.get<Map<String, dynamic>>('/venues');
      expect(response.statusCode, 200);
      expect(requests, 4);
      expect(delays, hasLength(3));
      for (var i = 0; i < delays.length; i++) {
        expect(delays[i].inMilliseconds, inInclusiveRange(0, 500 * (1 << i)));
      }
    });

    test('stops retrying GET after the limit', () async {
      var requests = 0;
      var delays = 0;
      final api = ApiClient(
        client: MockClient((request) async {
          requests++;
          return http.Response('unavailable', 503);
        }),
        retryDelay: (_) async {
          delays++;
        },
      );

      await expectLater(
        api.get<dynamic>('/venues'),
        throwsA(isA<ApiException>().having((e) => e.statusCode, 'status', 503)),
      );
      expect(requests, 4);
      expect(delays, 3);
    });

    test('does not retry mutations or other GET status codes', () async {
      var requests = 0;
      var delays = 0;
      final api = ApiClient(
        client: MockClient((request) async {
          requests++;
          return http.Response('failed', request.method == 'GET' ? 500 : 502);
        }),
        retryDelay: (_) async {
          delays++;
        },
      );

      await expectLater(api.post<dynamic>('/venues'), throwsA(isA<ApiException>()));
      await expectLater(api.get<dynamic>('/venues'), throwsA(isA<ApiException>()));
      expect(requests, 2);
      expect(delays, 0);
    });

    test('attaches WorkSphere headers and configured app version', () async {
      final client = MockClient((request) async {
        expect(request.headers[ApiClient.platformHeader], 'flutter');
        expect(request.headers[ApiClient.appVersionHeader], '2.4.1');
        return http.Response(jsonEncode({'ok': true}), 200);
      });
      final api = ApiClient(
        client: client,
        baseUrl: 'https://api.example.com',
        appVersion: '2.4.1',
      );

      await api.get<Map<String, dynamic>>(
        '/health',
        decoder: (json) => json as Map<String, dynamic>,
      );
    });

    test('shares one refresh across three simultaneous 401 responses', () async {
      var requestCount = 0;
      var refreshCount = 0;
      final refreshStarted = Completer<void>();
      final refreshGate = Completer<String?>();
      final retriedHeaders = <String>[];
      final client = MockClient((request) async {
        requestCount++;
        if (requestCount <= 3) {
          return http.Response('unauthorized', 401);
        }
        retriedHeaders.add(request.headers['authorization'] ?? '');
        return http.Response(jsonEncode({'ok': true}), 200);
      });
      final api = ApiClient(
        client: client,
        baseUrl: 'https://api.example.com',
        refreshAccessToken: () {
          refreshCount++;
          if (!refreshStarted.isCompleted) refreshStarted.complete();
          return refreshGate.future;
        },
      );

      final requests = <Future<ApiResponse<Map<String, dynamic>>>>[
        api.get<Map<String, dynamic>>('/one', decoder: (json) => json as Map<String, dynamic>),
        api.get<Map<String, dynamic>>('/two', decoder: (json) => json as Map<String, dynamic>),
        api.get<Map<String, dynamic>>('/three', decoder: (json) => json as Map<String, dynamic>),
      ];
      await refreshStarted.future;
      expect(refreshCount, 1);
      refreshGate.complete('fresh-token');
      final responses = await Future.wait(requests);

      expect(responses, hasLength(3));
      expect(requestCount, 6);
      expect(retriedHeaders, everyElement('Bearer fresh-token'));
    });

    test('releases all waiters on refresh failure and allows a later refresh', () async {
      var requestCount = 0;
      var refreshCount = 0;
      final refreshStarted = Completer<void>();
      final secondRefreshStarted = Completer<void>();
      final firstRefresh = Completer<String?>();
      final secondRefresh = Completer<String?>();
      final client = MockClient((request) async {
        requestCount++;
        if (requestCount == 1 || requestCount == 2 || requestCount == 3) {
          return http.Response('unauthorized', 401);
        }
        return http.Response(jsonEncode({'ok': true}), 200);
      });
      final api = ApiClient(
        client: client,
        refreshAccessToken: () {
          refreshCount++;
          if (!refreshStarted.isCompleted) refreshStarted.complete();
          if (refreshCount == 2 && !secondRefreshStarted.isCompleted) {
            secondRefreshStarted.complete();
          }
          return refreshCount == 1 ? firstRefresh.future : secondRefresh.future;
        },
      );

      final first = <Future<ApiResponse<Map<String, dynamic>>>>[
        api.get<Map<String, dynamic>>('/one', decoder: (json) => json as Map<String, dynamic>),
        api.get<Map<String, dynamic>>('/two', decoder: (json) => json as Map<String, dynamic>),
      ];
      await refreshStarted.future;
      expect(refreshCount, 1);
      firstRefresh.completeError(StateError('refresh failed'));
      await expectLater(Future.wait(first), throwsA(isA<ApiException>()));

      final later = api.get<Map<String, dynamic>>(
        '/later',
        decoder: (json) => json as Map<String, dynamic>,
      );
      await secondRefreshStarted.future;
      expect(refreshCount, 2);
      secondRefresh.complete('next-token');
      await later;
    });

    test('uses configured base URL and resolves query parameters', () async {
      final client = MockClient((request) async {
        expect(request.url, Uri.parse(
          'https://api.example.com/v1/bookings?page=2&status=open',
        ));
        return http.Response(jsonEncode([]), 200);
      });
      final api = ApiClient(
        client: client,
        baseUrl: 'https://api.example.com/v1',
        appVersion: '1.0.0',
      );

      await api.get<List<dynamic>>(
        '/bookings',
        queryParameters: {'page': 2, 'status': 'open'},
        decoder: (json) => json as List<dynamic>,
      );
    });

    test('attaches headers to GET, POST, PUT, PATCH, and DELETE', () async {
      final methods = <String>[];
      final client = MockClient((request) async {
        methods.add(request.method);
        expect(request.headers[ApiClient.platformHeader], 'flutter');
        expect(request.headers[ApiClient.appVersionHeader], '3.0.0');
        return http.Response('{}', 200);
      });
      final api = ApiClient(
        client: client,
        baseUrl: 'https://api.example.com',
        appVersion: '3.0.0',
      );

      await api.get<Map<String, dynamic>>('/get');
      await api.post<Map<String, dynamic>>('/post', body: {'value': 1});
      await api.put<Map<String, dynamic>>('/put', body: {'value': 2});
      await api.patch<Map<String, dynamic>>('/patch', body: {'value': 3});
      await api.delete<Map<String, dynamic>>('/delete');

      expect(methods, ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    });

    test('returns typed decoded response data', () async {
      final client = MockClient((request) async {
        return http.Response(
          jsonEncode({'id': 'booking-1', 'title': 'Focus session'}),
          200,
        );
      });
      final api = ApiClient(
        client: client,
        baseUrl: 'https://api.example.com',
        appVersion: '1.2.3',
      );

      final response = await api.get<_Booking>(
        '/bookings/booking-1',
        decoder: (json) => _Booking.fromJson(json as Map<String, dynamic>),
      );

      expect(response.statusCode, 200);
      expect(response.isSuccess, isTrue);
      expect(response.data.id, 'booking-1');
      expect(response.data.title, 'Focus session');
    });

    test('encodes request JSON and throws typed API errors', () async {
      String? recordedBody;
      final successClient = MockClient((request) async {
        recordedBody = request.body;
        return http.Response(jsonEncode({'saved': true}), 201);
      });
      final api = ApiClient(
        client: successClient,
        baseUrl: 'https://api.example.com',
        appVersion: '1.0.0',
      );

      final response = await api.post<Map<String, dynamic>>(
        '/bookings',
        body: {'title': 'Deep work'},
        decoder: (json) => json as Map<String, dynamic>,
      );

      expect(recordedBody, jsonEncode({'title': 'Deep work'}));
      expect(response.statusCode, 201);
      expect(response.data['saved'], isTrue);

      final errorApi = ApiClient(
        client: MockClient((request) async {
          return http.Response(jsonEncode({'message': 'Booking not found'}), 404);
        }),
        baseUrl: 'https://api.example.com',
        appVersion: '1.0.0',
      );

      await expectLater(
        errorApi.get<Map<String, dynamic>>('/bookings/missing'),
        throwsA(
          isA<ApiException>()
              .having((error) => error.statusCode, 'statusCode', 404)
              .having(
                (error) => error.message,
                'message',
                'Booking not found',
              ),
        ),
      );
    });

    test('wraps malformed JSON error bodies in ApiException', () async {
      final failures = <http.Response>[
        http.Response('upstream unavailable', 502),
        http.Response('<html><body>Gateway timeout</body></html>', 504),
      ];

      for (final failure in failures) {
        final api = ApiClient(
          client: MockClient((_) async => failure),
          baseUrl: 'https://api.example.com',
        );

        await expectLater(
          api.get<Map<String, dynamic>>('/venues'),
          throwsA(
            isA<ApiException>()
                .having(
                  (error) => error.statusCode,
                  'statusCode',
                  failure.statusCode,
                )
                .having((error) => error.message, 'message', failure.body)
                .having(
                  (error) => error.responseBody,
                  'responseBody',
                  failure.body,
                ),
          ),
        );
      }
    });
  });
}

class _Booking {
  const _Booking({required this.id, required this.title});

  final String id;
  final String title;

  factory _Booking.fromJson(Map<String, dynamic> json) {
    return _Booking(
      id: json['id'] as String,
      title: json['title'] as String,
    );
  }
}
