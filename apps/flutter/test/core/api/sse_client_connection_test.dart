import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/api/sse_client.dart';

class _StreamingClient extends http.BaseClient {
  final body = StreamController<List<int>>();
  int requests = 0;

  @override
  Future<http.StreamedResponse> send(http.BaseRequest request) async {
    requests++;
    return http.StreamedResponse(body.stream, 200);
  }
}

void main() {
  test('repeated connects reuse the active stream', () async {
    final client = _StreamingClient();
    final sse = SseClient(
      uri: Uri.parse('https://example.test/events'),
      httpClient: client,
    );

    sse.connect();
    sse.connect();
    await Future<void>.delayed(Duration.zero);
    sse.connect();
    await Future<void>.delayed(Duration.zero);

    expect(client.requests, 1);
    await sse.dispose();
    await client.body.close();
  });
}
