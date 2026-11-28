import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

class SseEvent {
  const SseEvent({
    required this.event,
    required this.data,
    this.id,
  });

  final String event;
  final String data;
  final String? id;

  @override
  String toString() => 'SseEvent(event: $event, id: $id, data: $data)';
}

class SseConnectionException implements Exception {
  const SseConnectionException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  @override
  String toString() => statusCode == null
      ? 'SSE connection failed: $message'
      : 'SSE connection failed ($statusCode): $message';
}

/// A single-subscription SSE client with replay and reconnect support.
///
/// The connection starts when [events] is first listened to. Cancelling that
/// subscription, or calling [dispose], closes the HTTP stream and prevents any
/// further reconnect attempts.
class SseClient {
  SseClient({
    required Uri uri,
    http.Client? client,
    this.heartbeatTimeout = const Duration(seconds: 45),
    this.initialReconnectDelay = const Duration(seconds: 1),
    this.maxReconnectDelay = const Duration(seconds: 30),
    Map<String, String>? headers,
  })  : _uri = uri,
        _client = client ?? http.Client(),
        _headers = Map<String, String>.unmodifiable(headers ?? const {}),
        _events = StreamController<SseEvent>(sync: true) {
    _events
      ..onListen = _start
      ..onCancel = _stop;
  }

  factory SseClient.venueAvailability({
    required Uri baseUri,
    required String venueId,
    http.Client? client,
    Duration heartbeatTimeout = const Duration(seconds: 45),
    Duration initialReconnectDelay = const Duration(seconds: 1),
    Duration maxReconnectDelay = const Duration(seconds: 30),
    Map<String, String>? headers,
  }) {
    return SseClient(
      uri: baseUri.replace(
        path: '/api/reservations/events',
        queryParameters: <String, String>{'venueId': venueId},
      ),
      client: client,
      heartbeatTimeout: heartbeatTimeout,
      initialReconnectDelay: initialReconnectDelay,
      maxReconnectDelay: maxReconnectDelay,
      headers: headers,
    );
  }

  final Uri _uri;
  final http.Client _client;
  final Map<String, String> _headers;
  final StreamController<SseEvent> _events;

  final Duration heartbeatTimeout;
  final Duration initialReconnectDelay;
  final Duration maxReconnectDelay;

  StreamSubscription<String>? _bodySubscription;
  Timer? _heartbeatTimer;
  Timer? _reconnectTimer;
  String? _lastEventId;
  int _reconnectAttempt = 0;
  bool _started = false;
  bool _disposed = false;

  Stream<SseEvent> get events => _events.stream;

  String? get lastEventId => _lastEventId;

  void _start() {
    if (_started || _disposed) return;
    _started = true;
    unawaited(_connect());
  }

  Future<void> _connect() async {
    if (_disposed) return;
    _cancelReconnectTimer();
    _cancelHeartbeatTimer();

    final request = http.Request('GET', _uri)
      ..headers.addAll(<String, String>{
        'Accept': 'text/event-stream',
        'Cache-Control': 'no-cache',
        ..._headers,
        if (_lastEventId != null && _lastEventId!.isNotEmpty)
          'Last-Event-ID': _lastEventId!,
      });

    try {
      final response = await _client.send(request);
      if (_disposed) {
        await response.stream.drain<void>();
        return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        await response.stream.drain<void>();
        throw SseConnectionException(
          'Unexpected HTTP response',
          statusCode: response.statusCode,
        );
      }

      _reconnectAttempt = 0;
      _armHeartbeatTimer();
      _bodySubscription = _readEvents(response.stream).listen(
        _emitEvent,
        onError: _handleConnectionError,
        onDone: _handleConnectionDone,
        cancelOnError: true,
      );
    } catch (error, stackTrace) {
      _handleConnectionError(error, stackTrace);
    }
  }

  Stream<SseEvent> _readEvents(Stream<List<int>> body) async* {
    String? eventName;
    String? eventId;
    final dataLines = <String>[];
    final pending = <SseEvent>[];

    void resetEvent() {
      eventName = null;
      eventId = null;
      dataLines.clear();
    }

    void dispatch() {
      if (dataLines.isEmpty) {
        resetEvent();
        return;
      }
      final event = SseEvent(
        event: eventName?.isNotEmpty == true ? eventName! : 'message',
        id: eventId,
        data: dataLines.join('\n'),
      );
      resetEvent();
      // This callback is replaced below by the yielded event.
      pending.add(event);
    }

    await for (final line in utf8.decoder.bind(body).transform(const LineSplitter())) {
      if (line.isEmpty) {
        dispatch();
        while (pending.isNotEmpty) yield pending.removeAt(0);
        continue;
      }
      if (line.startsWith(':')) continue;

      final separator = line.indexOf(':');
      final field = separator < 0 ? line : line.substring(0, separator);
      var value = separator < 0 ? '' : line.substring(separator + 1);
      if (value.startsWith(' ')) value = value.substring(1);

      switch (field) {
        case 'event':
          eventName = value;
        case 'data':
          dataLines.add(value);
        case 'id':
          if (!value.contains('\u0000')) eventId = value;
        case 'retry':
          // Server retry hints are intentionally ignored; client backoff is
          // bounded by the constructor settings.
      }
    }
  }

  void _emitEvent(SseEvent event) {
    if (_disposed) return;
    _armHeartbeatTimer();
    if (event.id != null && event.id!.isNotEmpty) _lastEventId = event.id;
    _events.add(event);
  }

  void _handleConnectionDone() {
    _bodySubscription = null;
    _cancelHeartbeatTimer();
    _scheduleReconnect();
  }

  void _handleConnectionError(Object error, [StackTrace? stackTrace]) {
    if (_disposed) return;
    _bodySubscription = null;
    _cancelHeartbeatTimer();
    _events.addError(error, stackTrace ?? StackTrace.current);
    _scheduleReconnect();
  }

  void _armHeartbeatTimer() {
    _cancelHeartbeatTimer();
    if (heartbeatTimeout <= Duration.zero) return;
    _heartbeatTimer = Timer(heartbeatTimeout, () {
      if (_disposed) return;
      unawaited(_bodySubscription?.cancel());
      _bodySubscription = null;
      _handleConnectionError(
        const SseConnectionException('Heartbeat timeout'),
      );
    });
  }

  void _scheduleReconnect() {
    if (_disposed || _reconnectTimer != null) return;
    _reconnectAttempt++;
    final multiplier = 1 << (_reconnectAttempt - 1).clamp(0, 30).toInt();
    final delay = Duration(
      microseconds: (initialReconnectDelay.inMicroseconds * multiplier)
          .clamp(0, maxReconnectDelay.inMicroseconds)
          .toInt(),
    );
    _reconnectTimer = Timer(delay, () {
      _reconnectTimer = null;
      unawaited(_connect());
    });
  }

  void _cancelHeartbeatTimer() {
    _heartbeatTimer?.cancel();
    _heartbeatTimer = null;
  }

  void _cancelReconnectTimer() {
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
  }

  Future<void> _stop() async {
    if (_disposed) return;
    _disposed = true;
    _cancelReconnectTimer();
    _cancelHeartbeatTimer();
    await _bodySubscription?.cancel();
    _bodySubscription = null;
    if (!_events.isClosed) await _events.close();
  }

  Future<void> dispose() => _stop();
}
