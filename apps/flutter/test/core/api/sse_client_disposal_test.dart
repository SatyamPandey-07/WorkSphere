import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/core/api/sse_client.dart';

void main() {
  test('dispose cancels a pending reconnect and closes the HTTP client', () async {
    var requests = 0;
    final client = MockClient((request) async {
      requests++;
      return http.StreamedResponse(const Stream<List<int>>.empty(), 503);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
      initialReconnectDelay: const Duration(milliseconds: 20),
    );

    sse.connect();
    await Future<void>.delayed(Duration.zero);
    await sse.dispose();
    await Future<void>.delayed(const Duration(milliseconds: 30));

    expect(requests, 1);
    expect(sse.isDisposed, isTrue);
  });

  test('repeated disposal is safe and cancels the active stream', () async {
    final body = StreamController<List<int>>();
    final client = MockClient((request) async {
      return http.StreamedResponse(body.stream, 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
    );

    sse.connect();
    await Future<void>.delayed(Duration.zero);
    await sse.dispose();
    await sse.dispose();
    await body.close();

    expect(sse.isDisposed, isTrue);
  });

  test('late timer and stream callbacks do not emit after disposal', () async {
    final body = StreamController<List<int>>();
    final client = MockClient((request) async {
      return http.StreamedResponse(body.stream, 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
    );
    final events = <SseEvent>[];
    final subscription = sse.events.listen(events.add);

    sse.connect();
    await Future<void>.delayed(Duration.zero);
    await sse.dispose();
    body.add('data: late\n\n'.codeUnits);
    await Future<void>.delayed(Duration.zero);

    expect(events, isEmpty);
    await subscription.cancel();
    await body.close();
  });
}
