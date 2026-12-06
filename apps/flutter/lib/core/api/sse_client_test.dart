import 'dart:async';
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:worksphere_mobile/core/api/sse_client.dart';

class MockHttpClient extends http.BaseClient {
  int sendCallCount = 0;
  final List<Future<http.StreamedResponse> Function(http.BaseRequest)>
      _handlers = [];

  void enqueueHandler(
    Future<http.StreamedResponse> Function(http.BaseRequest) handler,
  ) {
    _handlers.add(handler);
  }

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    sendCallCount += 1;
    if (_handlers.isEmpty) {
      throw StateError('Unexpected zombie socket send() call #$sendCallCount');
    }
    final handler = _handlers.removeAt(0);
    return handler(request);
  }
}

void main() {
  group('SseClient reconnect lifecycle', () {
    test(
      'never opens a zombie socket when close() is called while awaiting reconnect delay',
      () async {
        final mockHttp = MockHttpClient();
        final reconnectDelayCompleter = Completer<void>();
        var delayInvoked = false;

        // First connection drops immediately with HTTP 503 to trigger reconnect backoff
        mockHttp.enqueueHandler((_) async {
          return http.StreamedResponse(
            const Stream<List<int>>.empty(),
            503,
          );
        });

        final client = SseClient(
          uri: Uri.parse('https://work-sphere-one.vercel.app/api/events'),
          httpClient: mockHttp,
          initialReconnectDelay: const Duration(milliseconds: 250),
          delayFn: (duration) {
            delayInvoked = true;
            return reconnectDelayCompleter.future;
          },
        );

        final connectFuture = client.connect();

        // Wait until the initial failed attempt enters the reconnect delay
        await Future<void>.delayed(Duration.zero);
        expect(mockHttp.sendCallCount, equals(1));
        expect(delayInvoked, isTrue);

        // Call close() while SseClient is awaiting Future.delayed(...)
        await client.close();
        expect(client.isClosed, isTrue);

        // Complete the pending reconnect delay timer
        reconnectDelayCompleter.complete();
        await connectFuture;

        // Ensure zero additional httpClient.send() calls occurred (no zombie socket)
        expect(mockHttp.sendCallCount, equals(1));
      },
    );

    test(
      'reconnects and streams events normally when not closed during delay',
      () async {
        final mockHttp = MockHttpClient();
        final secondStreamController = StreamController<List<int>>();

        // 1st attempt fails with 503 -> triggers reconnect
        mockHttp.enqueueHandler((_) async {
          return http.StreamedResponse(
            const Stream<List<int>>.empty(),
            503,
          );
        });

        // 2nd attempt succeeds with 200 text/event-stream
        mockHttp.enqueueHandler((_) async {
          return http.StreamedResponse(
            secondStreamController.stream,
            200,
            headers: {'content-type': 'text/event-stream'},
          );
        });

        final client = SseClient(
          uri: Uri.parse('https://work-sphere-one.vercel.app/api/events'),
          httpClient: mockHttp,
          initialReconnectDelay: const Duration(milliseconds: 10),
        );

        final receivedEvents = <SseEvent>[];
        final sub = client.events.listen(receivedEvents.add);

        final connectFuture = client.connect();
        await Future<void>.delayed(const Duration(milliseconds: 40));

        secondStreamController.add(
          utf8.encode('id: evt-1\nevent: seat_update\ndata: {"available":4}\n\n'),
        );
        await Future<void>.delayed(const Duration(milliseconds: 20));

        expect(mockHttp.sendCallCount, equals(2));
        expect(receivedEvents, hasLength(1));
        expect(receivedEvents.first.id, equals('evt-1'));
        expect(receivedEvents.first.event, equals('seat_update'));
        expect(receivedEvents.first.data, equals('{"available":4}'));

        await sub.cancel();
        await client.close();
        await secondStreamController.close();
        await connectFuture;
      },
    );
  });
}