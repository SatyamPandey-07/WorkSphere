import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/core/api/api_client.dart';

void main() {
  test('coalesces concurrent 401 refresh calls into a single shared Future',
      () async {
    var refreshCalls = 0;
    final refreshCompleter = Completer<String?>();
    final seenAuthHeaders = <String?>[];

    final client = ApiClient(
      initialAccessToken: 'expired-token',
      refreshToken: () {
        refreshCalls += 1;
        return refreshCompleter.future;
      },
      send: (method, uri, headers, body) async {
        final auth = headers['Authorization'];
        seenAuthHeaders.add(auth);
        if (auth == 'Bearer expired-token') {
          return const ApiResponse(statusCode: 401, body: 'unauthorized');
        }
        return ApiResponse(statusCode: 200, body: 'ok:${uri.path}');
      },
    );

    final futures = List.generate(
      5,
      (i) => client.get(Uri.parse('https://api.worksphere.app/venues/$i')),
    );

    // Wait a microtask so all 5 requests hit 401 and await the shared refresh.
    await Future<void>.delayed(Duration.zero);
    expect(refreshCalls, 1);
    expect(client.isRefreshing, isTrue);

    refreshCompleter.complete('fresh-token');
    final responses = await Future.wait(futures);

    expect(refreshCalls, 1);
    expect(client.isRefreshing, isFalse);
    expect(client.accessToken, 'fresh-token');
    for (var i = 0; i < responses.length; i++) {
      expect(responses[i].statusCode, 200);
      expect(responses[i].body, 'ok:/venues/$i');
    }
    expect(
      seenAuthHeaders.where((h) => h == 'Bearer fresh-token').length,
      5,
    );
  });

  test('clears shared Future after refresh failure so subsequent 401 retries',
      () async {
    var refreshCalls = 0;

    final client = ApiClient(
      initialAccessToken: 'expired-token',
      refreshToken: () async {
        refreshCalls += 1;
        if (refreshCalls == 1) {
          throw Exception('temporary refresh outage');
        }
        return 'recovered-token';
      },
      send: (method, uri, headers, body) async {
        if (headers['Authorization'] == 'Bearer expired-token') {
          return const ApiResponse(statusCode: 401, body: 'unauthorized');
        }
        return const ApiResponse(statusCode: 200, body: 'ok');
      },
    );

    await expectLater(
      client.get(Uri.parse('https://api.worksphere.app/me')),
      throwsA(isA<Exception>()),
    );
    expect(client.isRefreshing, isFalse);
    expect(refreshCalls, 1);

    final res = await client.get(Uri.parse('https://api.worksphere.app/me'));
    expect(refreshCalls, 2);
    expect(res.statusCode, 200);
    expect(client.accessToken, 'recovered-token');
  });
}
