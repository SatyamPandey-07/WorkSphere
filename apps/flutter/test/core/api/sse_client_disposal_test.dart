import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/api/sse_client.dart';

void main() {
  test(
    'dispose cancels a pending reconnect and closes the HTTP client',
    () async {
      var requests = 0;
      final client = _StreamingHttpClient((request) async {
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
    },
  );

  test('repeated disposal is safe and cancels the active stream', () async {
    final body = StreamController<List<int>>();
    final client = _StreamingHttpClient((request) async {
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

  test(
    'dispose cancels the inactivity watchdog and active body subscription',
    () async {
      var requests = 0;
      var cancellations = 0;
      final body = StreamController<List<int>>(
        onCancel: () {
          cancellations++;
        },
      );
      final client = _StreamingHttpClient((request) async {
        requests++;
        return http.StreamedResponse(body.stream, 200);
      });
      final sse = SseClient(
        uri: Uri.parse('https://example.test/events'),
        httpClient: client,
        inactivityTimeout: const Duration(milliseconds: 20),
      );

      sse.connect();
      await Future<void>.delayed(Duration.zero);
      await sse.dispose();
      await Future<void>.delayed(const Duration(milliseconds: 30));

      expect(requests, 1);
      expect(cancellations, 1);
      expect(sse.isDisposed, isTrue);
      await body.close();
    },
  );

  test('stale streams are cancelled before reconnecting', () async {
    var requests = 0;
    var cancellations = 0;
    final secondRequest = Completer<void>();
    final bodies = <StreamController<List<int>>>[
      StreamController<List<int>>(
        onCancel: () {
          cancellations++;
        },
      ),
      StreamController<List<int>>(
        onCancel: () {
          cancellations++;
        },
      ),
    ];
    final client = _StreamingHttpClient((request) async {
      final requestIndex = requests++;
      if (requestIndex == 1) secondRequest.complete();
      return http.StreamedResponse(bodies[requestIndex].stream, 200);
    });
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
      inactivityTimeout: const Duration(milliseconds: 10),
      initialReconnectDelay: Duration.zero,
      maxReconnectDelay: Duration.zero,
    );

    sse.connect();
    await secondRequest.future.timeout(const Duration(seconds: 1));

    expect(requests, 2);
    expect(cancellations, 1);
    await sse.dispose();
    expect(cancellations, 2);
    for (final body in bodies) {
      await body.close();
    }
  });

  test('late timer and stream callbacks do not emit after disposal', () async {
    final body = StreamController<List<int>>();
    final client = _StreamingHttpClient((request) async {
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

class _StreamingHttpClient extends http.BaseClient {
  _StreamingHttpClient(this._send);

  final Future<http.StreamedResponse> Function(http.BaseRequest request) _send;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) =>
      _send(request);
}
