import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/api/sse_client.dart';

void main() {
  test('repeated connects reuse the active stream', () async {
    final client = _StreamingClient();
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
    );

    sse.connect();
    sse.connect();
    await Future<void>.delayed(Duration.zero);
    sse.connect();
    await Future<void>.delayed(Duration.zero);

    expect(client.requests, 1);
    await sse.dispose();
    await client.body.close();
  });

  test('sends latest event ID when reconnecting after a stream drop', () async {
    final requests = <http.BaseRequest>[];
    final secondRequestStarted = Completer<void>();
    var requestCount = 0;
    final bodies = <StreamController<List<int>>>[
      StreamController<List<int>>(),
      StreamController<List<int>>(),
    ];
    final client = _StreamingHttpClient((request) async {
      requests.add(request);
      final index = requestCount++;
      if (index == 1) secondRequestStarted.complete();
      return http.StreamedResponse(bodies[index].stream, 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
      inactivityTimeout: const Duration(seconds: 5),
      initialReconnectDelay: Duration.zero,
      maxReconnectDelay: Duration.zero,
    );
    final received = Completer<SseEvent>();
    final subscription = sse.events.listen(received.complete);

    sse.connect();
    await Future<void>.delayed(Duration.zero);
    bodies.first.add(utf8.encode('id: cursor-1\ndata: update\n\n'));
    final event = await received.future.timeout(const Duration(seconds: 1));
    expect(event.id, 'cursor-1');
    expect(sse.lastEventId, 'cursor-1');

    await bodies.first.close();
    await secondRequestStarted.future.timeout(const Duration(seconds: 1));

    expect(requests, hasLength(2));
    expect(requests.first.headers['last-event-id'], isNull);
    expect(requests.last.headers['last-event-id'], 'cursor-1');

    await subscription.cancel();
    await sse.dispose();
    await bodies.last.close();
  });

  test('ignores malformed event IDs when building the resume header', () async {
    final requests = <http.BaseRequest>[];
    final reconnectStarted = Completer<void>();
    var requestCount = 0;
    final client = _StreamingHttpClient((request) async {
      requests.add(request);
      final index = requestCount++;
      if (index > 0) reconnectStarted.complete();
      if (index > 0) {
        return http.StreamedResponse(const Stream<List<int>>.empty(), 200);
      }
      return http.StreamedResponse(
        Stream<List<int>>.fromIterable([
          utf8.encode('id: invalid\u0000cursor\ndata: update\n\n'),
        ]),
        200,
      );
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
      initialReconnectDelay: Duration.zero,
      maxReconnectDelay: Duration.zero,
    );
    final received = Completer<SseEvent>();
    final subscription = sse.events.listen(received.complete);

    sse.connect();
    final event = await received.future.timeout(const Duration(seconds: 1));
    expect(event.id, isNull);
    expect(sse.lastEventId, isNull);

    await reconnectStarted.future.timeout(const Duration(seconds: 1));
    expect(requestCount, greaterThan(1));
    expect(
      requests
          .skip(1)
          .every((request) => request.headers['last-event-id'] == null),
      isTrue,
    );

    await subscription.cancel();
    await sse.dispose();
  });
}

class _StreamingClient extends http.BaseClient {
  final body = StreamController<List<int>>();
  int requests = 0;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    requests++;
    return http.StreamedResponse(body.stream, 200);
  }
}

class _StreamingHttpClient extends http.BaseClient {
  _StreamingHttpClient(this._send);

  final Future<http.StreamedResponse> Function(http.BaseRequest request) _send;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      _send(request);
}
