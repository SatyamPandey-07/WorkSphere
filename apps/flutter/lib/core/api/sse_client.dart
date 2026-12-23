import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

class SseEvent {
  const SseEvent({required this.event, required this.data, this.id});

  final String event;
  final String data;
  final String? id;
}

class SseConnectionException implements Exception {
  const SseConnectionException(this.message);

  final String message;

  @override
  String toString() => 'SseConnectionException: $message';
}

/// Owns the HTTP connection, body subscription, heartbeat timer, and
/// reconnect timer for an SSE stream. The owner must call [dispose] from its
/// widget's dispose method.
class SseClient {
  SseClient({
    required this.uri,
    http.Client? httpClient,
    http.Client? client,
    Duration inactivityTimeout = const Duration(seconds: 45),
    Duration? heartbeatTimeout,
    this.initialReconnectDelay = const Duration(seconds: 1),
    this.maxReconnectDelay = const Duration(seconds: 30),
  }) : assert(httpClient == null || client == null),
       _httpClient = httpClient ?? client ?? http.Client(),
       inactivityTimeout = heartbeatTimeout ?? inactivityTimeout;

  final Uri uri;
  final Duration initialReconnectDelay;
  final Duration maxReconnectDelay;
  final Duration inactivityTimeout;
  final http.Client _httpClient;
  final StreamController<SseEvent> _events =
      StreamController<SseEvent>.broadcast();

  StreamSubscription<SseEvent>? _bodySubscription;
  Timer? _inactivityTimer;
  Timer? _reconnectTimer;
  int _reconnectAttempt = 0;
  String? _lastEventId;
  bool _disposed = false;
  bool _connecting = false;
  Future<void>? _disposeFuture;

  Stream<SseEvent> get events => _events.stream;
  String? get lastEventId => _lastEventId;
  bool get isDisposed => _disposed;

  void connect() {
    if (_disposed ||
        _connecting ||
        _bodySubscription != null ||
        _reconnectTimer != null) {
      return;
    }
    _connecting = true;
    unawaited(_openConnection());
  }

  Future<void> _openConnection() async {
    try {
      if (_disposed) return;
      final request = http.Request('GET', uri)
        ..headers['Accept'] = 'text/event-stream'
        ..headers['Cache-Control'] = 'no-cache';
      if (_lastEventId != null) {
        request.headers['Last-Event-ID'] = _lastEventId!;
      }
      final response = await _httpClient.send(request);
      if (_disposed) {
        await response.stream.drain<void>();
        return;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        await response.stream.drain<void>();
        throw StateError(
          'SSE request failed with HTTP ${response.statusCode}.',
        );
      }

      _reconnectAttempt = 0;
      _bodySubscription =
          _parse(response.stream, onActivity: _resetInactivityWatchdog).listen(
            _onEvent,
            onError: _onConnectionFailure,
            onDone: _onConnectionClosed,
            cancelOnError: true,
          );
      _resetInactivityWatchdog();
    } catch (error, stackTrace) {
      _onConnectionFailure(error, stackTrace);
    } finally {
      _connecting = false;
    }
  }

  Stream<SseEvent> _parse(
    Stream<List<int>> bytes, {
    required void Function() onActivity,
  }) async* {
    String? eventName;
    String? eventId;
    final data = <String>[];
    final pending = <SseEvent>[];

    void dispatch() {
      if (data.isEmpty) return;
      final event = SseEvent(
        event: eventName?.isNotEmpty == true ? eventName! : 'message',
        data: data.join('\n'),
        id: eventId,
      );
      eventName = null;
      eventId = null;
      data.clear();
      pending.add(event);
    }

    await for (final line
        in utf8.decoder.bind(bytes).transform(const LineSplitter())) {
      onActivity();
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
          data.add(value);
        case 'id':
          if (!value.contains('\u0000')) eventId = value;
      }
    }
  }

  void _onEvent(SseEvent event) {
    if (_disposed) return;
    if (event.id != null && event.id!.isNotEmpty) _lastEventId = event.id;
    _events.add(event);
  }

  void _onConnectionClosed() {
    _cancelInactivityWatchdog();
    _bodySubscription = null;
    _scheduleReconnect();
  }

  void _onConnectionFailure(Object error, [StackTrace? stackTrace]) {
    if (_disposed) return;
    _cancelInactivityWatchdog();
    _bodySubscription = null;
    if (!_events.isClosed)
      _events.addError(error, stackTrace ?? StackTrace.current);
    _scheduleReconnect();
  }

  void _resetInactivityWatchdog() {
    if (_disposed || _bodySubscription == null) return;
    _inactivityTimer?.cancel();
    _inactivityTimer = Timer(inactivityTimeout, _onInactivityTimeout);
  }

  void _cancelInactivityWatchdog() {
    _inactivityTimer?.cancel();
    _inactivityTimer = null;
  }

  void _onInactivityTimeout() {
    _inactivityTimer = null;
    final subscription = _bodySubscription;
    if (_disposed || subscription == null) return;

    _bodySubscription = null;
    if (!_events.isClosed) {
      _events.addError(
        SseConnectionException(
          'No SSE data or heartbeat received within $inactivityTimeout.',
        ),
      );
    }
    unawaited(() async {
      try {
        await subscription.cancel();
      } catch (_) {
        // Reconnect even when cancelling a stalled transport reports an error.
      }
      _scheduleReconnect();
    }());
  }

  void _scheduleReconnect() {
    if (_disposed || _reconnectTimer != null) return;
    final exponent = _reconnectAttempt.clamp(0, 30).toInt();
    final delay = Duration(
      microseconds: (initialReconnectDelay.inMicroseconds * (1 << exponent))
          .clamp(0, maxReconnectDelay.inMicroseconds)
          .toInt(),
    );
    _reconnectAttempt++;
    _reconnectTimer = Timer(delay, () {
      _reconnectTimer = null;
      if (!_disposed) connect();
    });
  }

  Future<void> dispose() {
    final activeDisposal = _disposeFuture;
    if (activeDisposal != null) return activeDisposal;

    _disposed = true;
    final cleanup = _disposeResources();
    _disposeFuture = cleanup;
    return cleanup;
  }

  Future<void> _disposeResources() async {
    _cancelInactivityWatchdog();
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    await _bodySubscription?.cancel();
    _bodySubscription = null;
    _connecting = false;
    _httpClient.close();
    await _events.close();
  }
}
