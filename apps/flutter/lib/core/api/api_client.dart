import 'dart:async';

class ApiResponse {
  const ApiResponse({
    required this.statusCode,
    this.body = '',
    this.headers = const {},
  });

  final int statusCode;
  final String body;
  final Map<String, String> headers;
}

class ApiClientException implements Exception {
  const ApiClientException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  @override
  String toString() => 'ApiClientException($statusCode): $message';
}

typedef HttpSender = Future<ApiResponse> Function(
  String method,
  Uri uri,
  Map<String, String> headers,
  Object? body,
);

typedef TokenRefresher = Future<String?> Function();

/// HTTP API client that coalesces concurrent 401 token-refresh calls using a
/// single shared Future so parallel requests trigger only one refresh cycle.
class ApiClient {
  ApiClient({
    required this.send,
    required this.refreshToken,
    String? initialAccessToken,
  }) : _accessToken = initialAccessToken;

  final HttpSender send;
  final TokenRefresher refreshToken;

  String? _accessToken;
  Future<String?>? _inFlightRefresh;

  String? get accessToken => _accessToken;

  /// Exposed for tests to inspect whether a refresh call is currently active.
  bool get isRefreshing => _inFlightRefresh != null;

  /// Coalesces concurrent refresh attempts onto a single shared Future.
  Future<String?> _coalescedRefresh() {
    final existing = _inFlightRefresh;
    if (existing != null) {
      return existing;
    }

    final refreshFuture = () async {
      try {
        final nextToken = await refreshToken();
        if (nextToken != null && nextToken.isNotEmpty) {
          _accessToken = nextToken;
        }
        return nextToken;
      } finally {
        _inFlightRefresh = null;
      }
    }();

    _inFlightRefresh = refreshFuture;
    return refreshFuture;
  }

  Map<String, String> _buildHeaders(Map<String, String>? extra) {
    final headers = <String, String>{...?extra};
    if (_accessToken != null && _accessToken!.isNotEmpty) {
      headers['Authorization'] = 'Bearer $_accessToken';
    }
    return headers;
  }

  Future<ApiResponse> request(
    String method,
    Uri uri, {
    Map<String, String>? headers,
    Object? body,
  }) async {
    final response = await send(method, uri, _buildHeaders(headers), body);
    if (response.statusCode != 401) {
      return response;
    }

    final newToken = await _coalescedRefresh();
    if (newToken == null || newToken.isEmpty) {
      return response;
    }

    // Retry once with the newly refreshed access token.
    return send(method, uri, _buildHeaders(headers), body);
  }

  Future<ApiResponse> get(Uri uri, {Map<String, String>? headers}) {
    return request('GET', uri, headers: headers);
  }
}
