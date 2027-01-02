import 'dart:async';
import 'dart:convert';

import 'package:http/http.dart' as http;

const _minimumPositiveDuration = Duration(microseconds: 1);

Duration _positiveDuration(Duration duration) =>
    duration > Duration.zero ? duration : _minimumPositiveDuration;

/// The lifecycle states of an [SseClient] connection.
enum SseConnectionState {
  /// The initial HTTP request, or a reconnect attempt, is in flight.
  connecting,

  /// A 2xx response arrived and the body subscription is active.
  connected,

  /// The connection dropped; a backoff delay is running before the next attempt.
  reconnecting,

  /// [SseClient.dispose] ran; no further connections will be made.
  closed,
}

/// A parsed Server-Sent Event frame emitted by [SseClient.events].
class SseEvent {
  /// Creates an [SseEvent] with its [event] type, joined [data] payload, and optional [id].
  const SseEvent({required this.event, required this.data, this.id});

  /// Event type from the SSE `event:` field, defaulting to `'message'`.
  final String event;

  /// Payload reconstructed from one or more `data:` lines joined by `'\n'`.
  final String data;

  /// Optional event identifier from the SSE `id:` field (excluding NUL characters).
  final String? id;
}

/// Exception emitted on [SseClient.events] when the stream stalls past [SseClient.inactivityTimeout].
class SseConnectionException implements Exception {
  /// Creates an [SseConnectionException] describing the connection timeout or failure.
  const SseConnectionException(this.message);

  /// Human-readable reason for the SSE connection interruption.
  final String message;

  @override
  String toString() => 'SseConnectionException: $message';
}

/// Owns the HTTP connection, body subscription, heartbeat timer, and
/// reconnect timer for an SSE stream. The owner must call [dispose] from its
/// widget's dispose method.
class SseClient {
  /// Creates an SSE client for [uri] with configurable inactivity and backoff bounds.
  ///
  /// When [httpClient] (or legacy alias [client]) is omitted, the client allocates
  /// its own [http.Client] and closes it when [dispose] completes.
  SseClient({
    required this.uri,
    http.Client? httpClient,
    http.Client? client,
    Duration inactivityTimeout = const Duration(seconds: 45),
    Duration? heartbeatTimeout,
    Duration initialReconnectDelay = const Duration(seconds: 1),
    Duration maxReconnectDelay = const Duration(seconds: 30),
  }) : assert(httpClient == null || client == null),
       _httpClient = httpClient ?? client ?? http.Client(),
       inactivityTimeout = _positiveDuration(
         heartbeatTimeout ?? inactivityTimeout,
       ),
       initialReconnectDelay = _positiveDuration(initialReconnectDelay),
       maxReconnectDelay = _positiveDuration(maxReconnectDelay);

  final Uri uri;
  final Duration initialReconnectDelay;
  final Duration maxReconnectDelay;
  final Duration inactivityTimeout;
  final http.Client _httpClient;
  final StreamController<SseEvent> _events =
      StreamController<SseEvent>.broadcast();
  final StreamController<SseConnectionState> _stateController =
      StreamController<SseConnectionState>.broadcast();

  StreamSubscription<SseEvent>? _bodySubscription;
  Timer? _inactivityTimer;
  Timer? _reconnectTimer;
  int _reconnectAttempt = 0;
  String? _lastEventId;
  bool _disposed = false;
  bool _connecting = false;
  Future<void>? _disposeFuture;
  Future<void>? _reconnectFuture;
  int _connectionGeneration = 0;
  SseConnectionState _state = SseConnectionState.connecting;

  /// Broadcast stream of parsed events and connection/watchdog errors.
  Stream<SseEvent> get events => _events.stream;

  /// Broadcast stream of connection lifecycle state changes.
  ///
  /// Each new listener first receives the state that is current at subscription
  /// time, so callers attaching after construction still observe `connecting`
  /// before later transitions such as `connected` or `closed`.
  Stream<SseConnectionState> get connectionState =>
      Stream<SseConnectionState>.multi((controller) {
        StreamSubscription<SseConnectionState>? subscription;
        controller.onCancel = () async {
          await subscription?.cancel();
        };
        controller.add(_state);
        if (_stateController.isClosed) {
          controller.close();
          return;
        }
        subscription = _stateController.stream.listen(
          controller.add,
          onError: controller.addError,
          onDone: controller.close,
        );
      }, isBroadcast: true);

  /// Most recent non-empty event identifier received, sent as `Last-Event-ID` on reconnect.
  String? get lastEventId => _lastEventId;

  /// Whether [dispose] has been called on this client.
  bool get isDisposed => _disposed;

  void _setState(SseConnectionState next) {
    if (_state == next) return;
    _state = next;
    if (!_stateController.isClosed) _stateController.add(next);
  }

  /// Opens the SSE connection if not already connected, connecting, scheduled to reconnect, or disposed.
  ///
  /// Sends `Accept: text/event-stream`, `Cache-Control: no-cache`, and `Last-Event-ID`
  /// when [lastEventId] is available.
  void connect() {
    if (_disposed ||
        _connecting ||
        _bodySubscription != null ||
        _reconnectTimer != null) {
      return;
    }
    _connecting = true;
    _setState(SseConnectionState.connecting);
    unawaited(_openConnection(_connectionGeneration));
  }

  /// Immediately replaces the current connection, preserving the resume ID.
  Future<void> reconnect() {
    if (_disposed) return Future<void>.value();
    final activeReconnect = _reconnectFuture;
    if (activeReconnect != null) return activeReconnect;

    late final Future<void> operation;
    operation = _replaceConnection().whenComplete(() {
      if (identical(_reconnectFuture, operation)) _reconnectFuture = null;
    });
    _reconnectFuture = operation;
    return operation;
  }

  Future<void> _replaceConnection() async {
    if (_disposed) return;

    _connectionGeneration++;
    _reconnectAttempt = 0;
    _cancelInactivityWatchdog();
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    final subscription = _bodySubscription;
    _bodySubscription = null;
    _connecting = false;
    await subscription?.cancel();

    if (!_disposed) connect();
  }

  Future<void> _openConnection(int generation) async {
    try {
      if (_disposed || generation != _connectionGeneration) return;
      final request = http.Request('GET', uri)
        ..headers['Accept'] = 'text/event-stream'
        ..headers['Cache-Control'] = 'no-cache';
      if (_lastEventId != null) {
        request.headers['Last-Event-ID'] = _lastEventId!;
      }
      final response = await _httpClient.send(request);
      if (_disposed || generation != _connectionGeneration) {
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
      _setState(SseConnectionState.connected);
      _bodySubscription =
          _parse(
            response.stream,
            onActivity: () => _resetInactivityWatchdog(generation),
          ).listen(
            (event) => _onEvent(event, generation),
            onError: (error, stackTrace) =>
                _onConnectionFailure(error, stackTrace, generation),
            onDone: () => _onConnectionClosed(generation),
            cancelOnError: true,
          );
      _resetInactivityWatchdog(generation);
    } catch (error, stackTrace) {
      _onConnectionFailure(error, stackTrace, generation);
    } finally {
      if (generation == _connectionGeneration) _connecting = false;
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

    await for (final line in const Utf8Decoder(allowMalformed: true)
        .bind(bytes)
        .transform(const LineSplitter())) {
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

  void _onEvent(SseEvent event, int generation) {
    if (_disposed || generation != _connectionGeneration) return;
    if (event.id != null && event.id!.isNotEmpty) _lastEventId = event.id;
    _events.add(event);
  }

  void _onConnectionClosed(int generation) {
    if (_disposed || generation != _connectionGeneration) return;
    _cancelInactivityWatchdog();
    _bodySubscription = null;
    _scheduleReconnect();
  }

  void _onConnectionFailure(
    Object error, [
    StackTrace? stackTrace,
    int? generation,
  ]) {
    if (_disposed ||
        (generation != null && generation != _connectionGeneration)) {
      return;
    }
    _cancelInactivityWatchdog();
    _bodySubscription = null;
    if (!_events.isClosed)
      _events.addError(error, stackTrace ?? StackTrace.current);
    _scheduleReconnect();
  }

  void _resetInactivityWatchdog(int generation) {
    if (_disposed ||
        generation != _connectionGeneration ||
        _bodySubscription == null) {
      return;
    }
    _inactivityTimer?.cancel();
    _inactivityTimer = Timer(
      inactivityTimeout,
      () => _onInactivityTimeout(generation),
    );
  }

  void _cancelInactivityWatchdog() {
    _inactivityTimer?.cancel();
    _inactivityTimer = null;
  }

  void _onInactivityTimeout(int generation) {
    _inactivityTimer = null;
    final subscription = _bodySubscription;
    if (_disposed ||
        generation != _connectionGeneration ||
        subscription == null) {
      return;
    }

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
      if (generation == _connectionGeneration) _scheduleReconnect();
    }());
  }

  void _scheduleReconnect() {
    if (_disposed || _reconnectTimer != null) return;
    _setState(SseConnectionState.reconnecting);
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

  /// Cancels active timers, subscriptions, and the underlying HTTP client, then closes [events].
  ///
  /// Safe to call multiple times: concurrent callers await the same in-flight cleanup [Future].
  Future<void> dispose() {
    final activeDisposal = _disposeFuture;
    if (activeDisposal != null) return activeDisposal;

    _disposed = true;
    final cleanup = _disposeResources();
    _disposeFuture = cleanup;
    return cleanup;
  }

  Future<void> _disposeResources() async {
    _connectionGeneration++;
    _cancelInactivityWatchdog();
    _reconnectTimer?.cancel();
    _reconnectTimer = null;
    _setState(SseConnectionState.closed);
    await _bodySubscription?.cancel();
    _bodySubscription = null;
    _connecting = false;
    _httpClient.close();
    await _events.close();
    await _stateController.close();
  }
}
