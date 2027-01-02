import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/core/api/sse_client.dart';

void main() {
  test('clamps non-positive heartbeat and reconnect durations', () async {
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      client: MockClient.streaming((request, _) async =>
          http.StreamedResponse(const Stream<List<int>>.empty(), 200)),
      inactivityTimeout: const Duration(seconds: 5),
      heartbeatTimeout: Duration.zero,
      initialReconnectDelay: const Duration(microseconds: -1),
      maxReconnectDelay: Duration.zero,
    );

    const minimumPositiveDuration = Duration(microseconds: 1);
    expect(sse.inactivityTimeout, minimumPositiveDuration);
    expect(sse.initialReconnectDelay, minimumPositiveDuration);
    expect(sse.maxReconnectDelay, minimumPositiveDuration);

    await sse.dispose();
  });

  test('parses event, id, and multiline data fields', () async {
    final client = MockClient.streaming((request, _) async {
      final body = Stream<List<int>>.fromIterable(<List<int>>[
        utf8.encode('id: 41\nevent: availability\ndata: first\n'),
        utf8.encode('data: second\n\n'),
      ]);
      return http.StreamedResponse(body, 200);
    });
    final sse = SseClient(uri: Uri.parse('https://example.test/events'), client: client);

    final event = await sse.events.first;

    expect(event.id, '41');
    expect(event.event, 'availability');
    expect(event.data, 'first\nsecond');
    await sse.dispose();
  });

  test('sends the last valid event id when reconnecting', () async {
    final requests = <http.BaseRequest>[];
    var attempt = 0;
    final client = MockClient.streaming((request, _) async {
      requests.add(request);
      attempt++;
      final body = attempt == 1
          ? Stream<List<int>>.fromIterable(<List<int>>[
              utf8.encode('id: cursor-1\ndata: update\n\n'),
            ])
          : const Stream<List<int>>.empty();
      return http.StreamedResponse(body, 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      client: client,
      initialReconnectDelay: Duration.zero,
      maxReconnectDelay: Duration.zero,
    );

    final firstEvent = Completer<SseEvent>();
    final subscription = sse.events.listen(firstEvent.complete);
    await firstEvent.future;
    await Future<void>.delayed(Duration.zero);
    expect(requests.last.headers['last-event-id'], 'cursor-1');
    expect(sse.lastEventId, 'cursor-1');
    await subscription.cancel();
    await sse.dispose();
  });

  test('reports a heartbeat timeout and schedules reconnect', () async {
    var requests = 0;
    final client = MockClient.streaming((request, _) async {
      requests++;
      final body = StreamController<List<int>>();
      unawaited(body.done);
      return http.StreamedResponse(body.stream, 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      client: client,
      heartbeatTimeout: const Duration(milliseconds: 10),
      initialReconnectDelay: const Duration(milliseconds: 1),
      maxReconnectDelay: const Duration(milliseconds: 2),
    );

    await expectLater(
      sse.events,
      emitsError(isA<SseConnectionException>()),
    );
    expect(requests, greaterThanOrEqualTo(1));
    await sse.dispose();
  });

  test('reconnects after disconnect with exponential backoff', () async {
    final requestTimes = <DateTime>[];
    final client = MockClient.streaming((request, _) async {
      requestTimes.add(DateTime.now());
      if (requestTimes.length < 4) throw StateError('network down');
      return http.StreamedResponse(const Stream<List<int>>.empty(), 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      client: client,
      initialReconnectDelay: const Duration(milliseconds: 5),
      maxReconnectDelay: const Duration(milliseconds: 20),
    );
    final subscription = sse.events.listen((_) {});

    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(requestTimes.length, greaterThanOrEqualTo(3));
    expect(
      requestTimes[2].difference(requestTimes[1]),
      greaterThanOrEqualTo(const Duration(milliseconds: 4)),
    );
    await subscription.cancel();
    await sse.dispose();
  });

  test('cancelling the stream stops reconnects and cleans up resources', () async {
    var requests = 0;
    final client = MockClient.streaming((request, _) async {
      requests++;
      return http.StreamedResponse(const Stream<List<int>>.empty(), 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      client: client,
      initialReconnectDelay: const Duration(milliseconds: 20),
      maxReconnectDelay: const Duration(milliseconds: 20),
    );
    final subscription = sse.events.listen((_) {});
    await Future<void>.delayed(Duration.zero);
    await subscription.cancel();
    final requestCount = requests;
    await Future<void>.delayed(const Duration(milliseconds: 30));

    expect(requests, requestCount);
    await sse.dispose();
  });

  test('surfaces HTTP failures and ignores invalid event ids', () async {
    final client = MockClient.streaming((request, _) async {
      return http.StreamedResponse(
        Stream<List<int>>.fromIterable(<List<int>>[
          utf8.encode('id: invalid\u0000id\ndata: okay\n\n'),
        ]),
        200,
      );
    });
    final sse = SseClient(uri: Uri.parse('https://example.test/events'), client: client);
    final event = await sse.events.first;

    expect(event.id, isNull);
    expect(sse.lastEventId, isNull);
    await sse.dispose();

    final failed = SseClient(
      uri: Uri.parse('https://example.test/events'),
      client: MockClient.streaming((request, _) async {
        return http.StreamedResponse(const Stream<List<int>>.empty(), 503);
      }),
      initialReconnectDelay: const Duration(seconds: 1),
    );
    await expectLater(failed.events, emitsError(isA<SseConnectionException>()));
    await failed.dispose();
  });
}
