import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/api/sse_client.dart';

void main() {
  test('emits connecting then connected on a successful first connection',
      () async {
    final body = StreamController<List<int>>();
    final client = _StreamingHttpClient(
      (request) async => http.StreamedResponse(body.stream, 200),
    );
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
    );

    final states = <SseConnectionState>[];
    final subscription = sse.connectionState.listen(states.add);

    sse.connect();
    await Future<void>.delayed(Duration.zero);

    expect(states, containsAllInOrder([
      SseConnectionState.connecting,
      SseConnectionState.connected,
    ]));

    await subscription.cancel();
    await sse.dispose();
    await body.close();
  });

  test('emits reconnecting after a drop then connected on recovery', () async {
    var attempts = 0;
    final replacementStarted = Completer<void>();
    final body = StreamController<List<int>>();
    final client = _StreamingHttpClient((request) async {
      final index = attempts++;
      if (index == 1) replacementStarted.complete();
      if (index == 0) {
        // An empty stream closes immediately, triggering a reconnect.
        return http.StreamedResponse(const Stream<List<int>>.empty(), 200);
      }
      return http.StreamedResponse(body.stream, 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
      initialReconnectDelay: Duration.zero,
      maxReconnectDelay: Duration.zero,
    );

    final states = <SseConnectionState>[];
    final subscription = sse.connectionState.listen(states.add);

    sse.connect();
    await replacementStarted.future.timeout(const Duration(seconds: 1));
    await Future<void>.delayed(Duration.zero);

    expect(states, containsAllInOrder([
      SseConnectionState.connecting,
      SseConnectionState.connected,
      SseConnectionState.reconnecting,
      SseConnectionState.connected,
    ]));

    await subscription.cancel();
    await sse.dispose();
    await body.close();
  });

  test('replays the current state to a listener that attaches later', () async {
    final body = StreamController<List<int>>();
    final client = _StreamingHttpClient(
      (request) async => http.StreamedResponse(body.stream, 200),
    );
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
    );

    sse.connect();
    await sse.connectionState
        .firstWhere((state) => state == SseConnectionState.connected)
        .timeout(const Duration(seconds: 1));

    final states = <SseConnectionState>[];
    final subscription = sse.connectionState.listen(states.add);
    await Future<void>.delayed(Duration.zero);

    expect(states, equals(<SseConnectionState>[SseConnectionState.connected]));

    await subscription.cancel();
    await sse.dispose();
    await body.close();
  });

  test('emits closed when dispose is called', () async {
    final body = StreamController<List<int>>();
    final client = _StreamingHttpClient(
      (request) async => http.StreamedResponse(body.stream, 200),
    );
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
    );

    final states = <SseConnectionState>[];
    final subscription = sse.connectionState.listen(states.add);

    sse.connect();
    await Future<void>.delayed(Duration.zero);
    await sse.dispose();
    await body.close();

    expect(states.last, equals(SseConnectionState.closed));
    await subscription.cancel();
  });
}

class _StreamingHttpClient extends http.BaseClient {
  _StreamingHttpClient(this._send);

  final Future<http.StreamedResponse> Function(http.BaseRequest request) _send;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      _send(request);
}
