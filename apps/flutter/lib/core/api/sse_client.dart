import 'dart:async';
import 'dart:convert';
import 'package:http/http.dart' as http;

class SseEvent {
  final String? id;
  final String event;
  final String data;

  const SseEvent({
    this.id,
    this.event = 'message',
    required this.data,
  });
}

typedef SseDelayFn = Future<void> Function(Duration duration);

class SseClient {
  final Uri uri;
  final Map<String, String> headers;
  final http.Client _httpClient;
  final bool _ownsHttpClient;
  final Duration initialReconnectDelay;
  final Duration maxReconnectDelay;
  final int maxReconnectAttempts;
  final SseDelayFn _delayFn;

  final StreamController<SseEvent> _eventController =
      StreamController<SseEvent>.broadcast();

  StreamSubscription<String>? _lineSubscription;
  bool _isClosed = false;
  bool _isConnecting = false;
  int _reconnectAttempt = 0;
  String? _lastEventId;

  SseClient({
    required this.uri,
    this.headers = const {},
    http.Client? httpClient,
    this.initialReconnectDelay = const Duration(milliseconds: 500),
    this.maxReconnectDelay = const Duration(seconds: 30),
    this.maxReconnectAttempts = 10,
    SseDelayFn? delayFn,
  })  : _httpClient = httpClient ?? http.Client(),
        _ownsHttpClient = httpClient == null,
        _delayFn = delayFn ?? Future<void>.delayed;

  Stream<SseEvent> get events => _eventController.stream;

  bool get isClosed => _isClosed;

  Future<void> connect() async {
    if (_isClosed || _isConnecting) {
      return;
    }

    _isConnecting = true;
    try {
      await _openStreamConnection();
    } finally {
      _isConnecting = false;
    }
  }

  Future<void> _openStreamConnection() async {
    if (_isClosed) {
      return;
    }

    final request = http.Request('GET', uri);
    request.headers.addAll({
      'Accept': 'text/event-stream',
      'Cache-Control': 'no-cache',
      ...headers,
      if (_lastEventId != null) 'Last-Event-ID': _lastEventId!,
    });

    try {
      final response = await _httpClient.send(request);

      if (_isClosed) {
        await response.stream.drain<void>().catchError((_) {});
        return;
      }

      if (response.statusCode != 200) {
        await response.stream.drain<void>().catchError((_) {});
        await _scheduleReconnect();
        return;
      }

      _reconnectAttempt = 0;
      String? currentId;
      String currentEvent = 'message';
      final dataLines = <String>[];

      final completer = Completer<void>();

      _lineSubscription = response.stream
          .transform(utf8.decoder)
          .transform(const LineSplitter())
          .listen(
        (line) {
          if (_isClosed) return;

          if (line.isEmpty) {
            if (dataLines.isNotEmpty) {
              if (currentId != null) {
                _lastEventId = currentId;
              }
              if (!_eventController.isClosed) {
                _eventController.add(
                  SseEvent(
                    id: currentId,
                    event: currentEvent,
                    data: dataLines.join('\n'),
                  ),
                );
              }
              dataLines.clear();
            }
            currentEvent = 'message';
            return;
          }

          if (line.startsWith(':')) {
            return;
          }

          final colonIndex = line.indexOf(':');
          final field =
              colonIndex == -1 ? line : line.substring(0, colonIndex);
          var value =
              colonIndex == -1 ? '' : line.substring(colonIndex + 1);
          if (value.startsWith(' ')) {
            value = value.substring(1);
          }

          switch (field) {
            case 'id':
              currentId = value;
              break;
            case 'event':
              currentEvent = value.isEmpty ? 'message' : value;
              break;
            case 'data':
              dataLines.add(value);
              break;
          }
        },
        onError: (Object error, StackTrace stackTrace) {
          if (!completer.isCompleted) {
            completer.complete();
          }
        },
        onDone: () {
          if (!completer.isCompleted) {
            completer.complete();
          }
        },
        cancelOnError: true,
      );

      await completer.future;

      if (!_isClosed) {
        await _scheduleReconnect();
      }
    } catch (_) {
      if (!_isClosed) {
        await _scheduleReconnect();
      }
    }
  }

  Future<void> _scheduleReconnect() async {
    if (_isClosed) {
      return;
    }

    if (_reconnectAttempt >= maxReconnectAttempts) {
      if (!_eventController.isClosed) {
        _eventController.addError(
          StateError('Exceeded max SSE reconnect attempts ($maxReconnectAttempts)'),
        );
      }
      return;
    }

    final exponent = _reconnectAttempt.clamp(0, 10);
    final rawDelayMs =
        initialReconnectDelay.inMilliseconds * (1 << exponent);
    final boundedDelay = Duration(
      milliseconds: rawDelayMs.clamp(
        initialReconnectDelay.inMilliseconds,
        maxReconnectDelay.inMilliseconds,
      ),
    );

    _reconnectAttempt += 1;

    await _delayFn(boundedDelay);

    // Guard against close() being called while awaiting the reconnect backoff timer
    if (_isClosed) {
      return;
    }

    await _openStreamConnection();
  }

  Future<void> close() async {
    if (_isClosed) {
      return;
    }
    _isClosed = true;

    await _lineSubscription?.cancel();
    _lineSubscription = null;

    if (_ownsHttpClient) {
      _httpClient.close();
    }

    if (!_eventController.isClosed) {
      await _eventController.close();
    }
  }
}