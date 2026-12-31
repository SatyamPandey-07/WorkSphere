import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/auth/session_manager.dart';

class ApiResponse<T> {
  const ApiResponse({
    required this.statusCode,
    required this.headers,
    required this.body,
    required this.data,
  });

  final int statusCode;
  final Map<String, String> headers;
  final String body;
  final T data;

  bool get isSuccess => statusCode >= 200 && statusCode < 300;
}

class ApiException implements Exception {
  const ApiException({
    required this.message,
    required this.statusCode,
    this.responseBody,
  });

  final String message;
  final int statusCode;
  final String? responseBody;

  @override
  String toString() => 'ApiException($statusCode): $message';
}

class ApiClient {
  ApiClient({
    http.Client? client,
    String? baseUrl,
    String? appVersion,
    Future<String?> Function()? accessTokenProvider,
    Future<String?> Function()? refreshAccessToken,
    Random? retryRandom,
    Future<void> Function(Duration)? retryDelay,
  })  : _client = client ?? http.Client(),
        baseUrl = baseUrl ??
            const String.fromEnvironment(
              'WORKSPHERE_API_BASE_URL',
              defaultValue: 'https://worksphere.app',
            ),
        appVersion = appVersion ??
            const String.fromEnvironment(
              'WORKSPHERE_APP_VERSION',
              defaultValue: '0.1.0',
            ),
        _accessTokenProvider = accessTokenProvider,
        _refreshAccessToken = refreshAccessToken,
        _retryRandom = retryRandom ?? Random(),
        _retryDelay = retryDelay ?? Future<void>.delayed;

  final http.Client _client;
  final String baseUrl;
  final String appVersion;
  final Future<String?> Function()? _accessTokenProvider;
  final Future<String?> Function()? _refreshAccessToken;
  final Random _retryRandom;
  final Future<void> Function(Duration) _retryDelay;
  Completer<String?>? _refreshCompleter;

  static const int _maxTransientRetries = 3;
  static const int _initialRetryMilliseconds = 500;
  static const int _maxRetryMilliseconds = 2000;

  static const String platformHeader = 'X-WorkSphere-Platform';
  static const String appVersionHeader = 'X-WorkSphere-App-Version';

  Uri resolve(String path, [Map<String, dynamic>? queryParameters]) {
    final base = Uri.parse(baseUrl);
    final normalizedPath =
        path.startsWith('/') ? path : '/${path.replaceAll(RegExp(r'^/+'), '')}';
    final basePath = base.path.endsWith('/')
        ? base.path.substring(0, base.path.length - 1)
        : base.path;
    final mergedPath = normalizedPath == '/'
        ? '${basePath.isEmpty ? '' : basePath}/'
        : '$basePath$normalizedPath';
    final mergedQuery = <String, String>{
      ...base.queryParameters,
      if (queryParameters != null)
        ...queryParameters.map(
          (key, value) => MapEntry(key, value?.toString() ?? ''),
        ),
    };

    return base.replace(
      path: mergedPath,
      queryParameters: mergedQuery.isEmpty ? null : mergedQuery,
    );
  }

  Future<Map<String, String>> _headers(
    Map<String, String>? headers, {
    String? accessToken,
  }) async {
    final token = accessToken ?? await _accessTokenProvider?.call();
    return <String, String>{
      'Accept': 'application/json',
      if (headers != null) ...headers,
      'Content-Type': 'application/json',
      platformHeader: 'flutter',
      appVersionHeader: appVersion,
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
  }

  Future<ApiResponse<T>> get<T>(
    String path, {
    Map<String, String>? headers,
    Map<String, dynamic>? queryParameters,
    T Function(dynamic json)? decoder,
  }) {
    return _send<T>(
      method: 'GET',
      uri: resolve(path, queryParameters),
      headers: headers,
      decoder: decoder,
    );
  }

  Future<ApiResponse<T>> post<T>(
    String path, {
    Object? body,
    Map<String, String>? headers,
    Map<String, dynamic>? queryParameters,
    T Function(dynamic json)? decoder,
  }) {
    return _send<T>(
      method: 'POST',
      uri: resolve(path, queryParameters),
      headers: headers,
      body: body,
      decoder: decoder,
    );
  }

  Future<ApiResponse<T>> put<T>(
    String path, {
    Object? body,
    Map<String, String>? headers,
    Map<String, dynamic>? queryParameters,
    T Function(dynamic json)? decoder,
  }) {
    return _send<T>(
      method: 'PUT',
      uri: resolve(path, queryParameters),
      headers: headers,
      body: body,
      decoder: decoder,
    );
  }

  Future<ApiResponse<T>> patch<T>(
    String path, {
    Object? body,
    Map<String, String>? headers,
    Map<String, dynamic>? queryParameters,
    T Function(dynamic json)? decoder,
  }) {
    return _send<T>(
      method: 'PATCH',
      uri: resolve(path, queryParameters),
      headers: headers,
      body: body,
      decoder: decoder,
    );
  }

  Future<ApiResponse<T>> delete<T>(
    String path, {
    Object? body,
    Map<String, String>? headers,
    Map<String, dynamic>? queryParameters,
    T Function(dynamic json)? decoder,
  }) {
    return _send<T>(
      method: 'DELETE',
      uri: resolve(path, queryParameters),
      headers: headers,
      body: body,
      decoder: decoder,
    );
  }

  Future<ApiResponse<T>> _send<T>({
    required String method,
    required Uri uri,
    Map<String, String>? headers,
    Object? body,
    T Function(dynamic json)? decoder,
  }) async {
    final encodedBody = body == null
        ? null
        : body is String
            ? body
            : jsonEncode(body);
    var transientRetries = 0;
    var refreshed = false;
    String? accessToken;
    late http.Response response;
    while (true) {
      response = await _request(
        method: method,
        uri: uri,
        headers: headers,
        body: encodedBody,
        accessToken: accessToken,
      );

      if (response.statusCode == 401 && !refreshed) {
        refreshed = true;
        try {
          accessToken = await _refreshOnce();
        } catch (_) {
          throw const ApiException(
            message: 'Authentication refresh failed.',
            statusCode: 401,
          );
        }
        if (accessToken == null || accessToken.isEmpty) {
          throw _apiException(response);
        }
        continue;
      }

      if (method == 'GET' &&
          (response.statusCode == 502 || response.statusCode == 503) &&
          transientRetries < _maxTransientRetries) {
        final ceiling = min(
          _maxRetryMilliseconds,
          _initialRetryMilliseconds * (1 << transientRetries),
        );
        transientRetries++;
        // Full jitter spreads retries across the current exponential window.
        await _retryDelay(
          Duration(milliseconds: _retryRandom.nextInt(ceiling + 1)),
        );
        continue;
      }
      break;
    }

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw _apiException(response);
    }

    dynamic json;
    if (response.body.isNotEmpty) {
      try {
        json = jsonDecode(response.body);
      } on FormatException {
        json = response.body;
      }
    }

    final T data = decoder == null
        ? (json as T?)
        : decoder(json);

    return ApiResponse<T>(
      statusCode: response.statusCode,
      headers: response.headers,
      body: response.body,
      data: data,
    );
  }

  Future<http.Response> _request({
    required String method,
    required Uri uri,
    Map<String, String>? headers,
    String? body,
    String? accessToken,
  }) async {
    final requestHeaders = await _headers(headers, accessToken: accessToken);
    switch (method) {
      case 'GET':
        return _client.get(uri, headers: requestHeaders);
      case 'POST':
        return _client.post(uri, headers: requestHeaders, body: body);
      case 'PUT':
        return _client.put(uri, headers: requestHeaders, body: body);
      case 'PATCH':
        return _client.patch(uri, headers: requestHeaders, body: body);
      case 'DELETE':
        return _client.delete(uri, headers: requestHeaders, body: body);
      default:
        throw UnsupportedError('Unsupported HTTP method: $method');
    }
  }

  Future<String?> _refreshOnce() {
    final current = _refreshCompleter;
    if (current != null) return current.future;

    final completer = Completer<String?>();
    _refreshCompleter = completer;
    () async {
      try {
        final refresh = _refreshAccessToken;
        completer.complete(refresh == null ? null : await refresh());
      } catch (error, stackTrace) {
        completer.completeError(error, stackTrace);
      } finally {
        if (identical(_refreshCompleter, completer)) {
          _refreshCompleter = null;
        }
      }
    }();
    return completer.future;
  }

  ApiException _apiException(http.Response response) => ApiException(
        message: _errorMessage(response.body),
        statusCode: response.statusCode,
        responseBody: response.body,
      );

  String _errorMessage(String body) {
    if (body.isEmpty) {
      return 'Request failed';
    }
    try {
      final decoded = jsonDecode(body);
      if (decoded is Map<String, dynamic>) {
        final message = decoded['message'] ?? decoded['error'];
        if (message != null) {
          return message.toString();
        }
      }
    } on FormatException {
      // Proxy and gateway failures can return plain text or HTML instead of
      // the JSON error envelope used by the API.
    }
    return body;
  }

  void close() => _client.close();
}
