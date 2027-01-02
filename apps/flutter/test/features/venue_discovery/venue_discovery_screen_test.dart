import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:worksphere_app/features/venue_discovery/data/venue_discovery_repository.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_discovery_loading.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_discovery_screen.dart';

void main() {
  group('VenueDiscoveryScreen', () {
    testWidgets('shows recent searches on focus and clears history', (tester) async {
      final queries = <String?>[];
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((request) async {
          queries.add(request.url.queryParameters['q']);
          return http.Response('{"venues":[]}', 200);
        }),
      );
      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      final search = find.byKey(const Key('venue_discovery_search'));
      await tester.enterText(search, 'Library');
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pumpAndSettle();
      final chip = find.byKey(const ValueKey('venue_search_history_Library'));
      expect(chip, findsOneWidget);
      await tester.tap(chip);
      await tester.pumpAndSettle();
      expect(queries.last, 'Library');
      expect(chip, findsNothing);
      await tester.tap(search);
      await tester.pumpAndSettle();
      expect(chip, findsOneWidget);
      await tester.tap(find.byKey(const Key('venue_search_history_clear')));
      await tester.pumpAndSettle();
      expect(chip, findsNothing);
      expect(find.text('Clear history'), findsNothing);
    });

    testWidgets('sorts venues by rating, WiFi speed, and noise', (tester) async {
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((_) async => http.Response(
          '{"venues":['
          '{"id":"a","name":"Alpha","avgRating":4,"wifiSpeed":100,"noiseLevel":60},'
          '{"id":"b","name":"Beta","avgRating":5,"wifiSpeed":50,"noiseLevel":40},'
          '{"id":"c","name":"Gamma","wifiSpeed":900,"noiseLevel":50},'
          '{"id":"d","name":"Delta"}]}',
          200,
        )),
      );
      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      Future<void> select(String label) async {
        await tester.tap(find.byKey(const Key('venue_sort_selector')));
        await tester.pumpAndSettle();
        await tester.tap(find.text(label).last);
        await tester.pumpAndSettle();
      }
      void expectOrder(List<String> names) {
        final positions = names.map((name) => tester.getTopLeft(find.text(name)).dy);
        final values = positions.toList();
        for (var i = 1; i < values.length; i++) {
          expect(values[i], greaterThan(values[i - 1]));
        }
      }

      await select('Top Rated');
      expectOrder(['Beta', 'Alpha', 'Gamma', 'Delta']);
      await select('Fastest WiFi');
      expectOrder(['Gamma', 'Alpha', 'Beta', 'Delta']);
      await select('Quietest');
      expectOrder(['Beta', 'Gamma', 'Alpha', 'Delta']);
    });

    testWidgets('optimistically toggles a venue favorite and persists it',
        (tester) async {
      final saveResponse = Completer<http.Response>();
      final methods = <String>[];
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: MockClient((request) async {
          if (request.url.path == '/api/venues') {
            return http.Response(
              '{"venues":[{"id":"v1","name":"Library"}]}',
              200,
            );
          }
          methods.add(request.method);
          if (request.method == 'GET') {
            return http.Response('{"favorites":[]}', 200);
          }
          if (request.method == 'POST') return saveResponse.future;
          expect(request.url.queryParameters['venueId'], 'v1');
          return http.Response('{"success":true}', 200);
        }),
      );
      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      final button = find.byKey(const Key('venue_favorite_v1'));
      expect(find.byIcon(Icons.bookmark_border), findsOneWidget);
      await tester.tap(button);
      await tester.pump();
      expect(find.byIcon(Icons.bookmark), findsOneWidget);
      expect(tester.widget<IconButton>(button).onPressed, isNull);

      saveResponse.complete(http.Response('{"favorite":{}}', 201));
      await tester.pumpAndSettle();
      await tester.tap(button);
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.bookmark_border), findsOneWidget);
      expect(methods, ['GET', 'POST', 'DELETE']);
    });

    testWidgets('restores favorite state when saving fails', (tester) async {
      final saveResponse = Completer<http.Response>();
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: MockClient((request) async {
          if (request.url.path == '/api/venues') {
            return http.Response(
              '{"venues":[{"id":"v1","name":"Library"}]}',
              200,
            );
          }
          if (request.method == 'GET') {
            return http.Response('{"favorites":[]}', 200);
          }
          return saveResponse.future;
        }),
      );
      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('venue_favorite_v1')));
      await tester.pump();
      expect(find.byIcon(Icons.bookmark), findsOneWidget);
      saveResponse.complete(http.Response('', 500));
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.bookmark_border), findsOneWidget);
      expect(find.text('Unable to update favorites. Try again.'), findsOneWidget);
    });

    testWidgets('starts with the saved favorite state', (tester) async {
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: MockClient((request) async {
          return request.url.path == '/api/venues'
              ? http.Response('{"venues":[{"id":"v1","name":"Library"}]}', 200)
              : http.Response('{"favorites":[{"venueId":"v1"}]}', 200);
        }),
      );
      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      expect(find.byIcon(Icons.bookmark), findsOneWidget);
    });

    testWidgets('clears amenity filters from the empty state', (tester) async {
      final changes = <List<String>>[];
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((_) async => http.Response(
              '{"venues":[{"id":"v1","name":"Library",'
              '"hasQuietZone":false}]}',
              200,
            )),
      );

      await tester.pumpWidget(
        MaterialApp(
          home: VenueDiscoveryScreen(
            repository: repository,
            onAmenityFiltersChanged: changes.add,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Library'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_amenity_quiet-zone')));
      await tester.pumpAndSettle();
      expect(find.text('No matching venues found'), findsOneWidget);
      expect(find.byKey(const Key('venue_empty_clear_filters')), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_empty_clear_filters')));
      await tester.pumpAndSettle();
      expect(find.text('Library'), findsOneWidget);
      expect(find.text('No matching venues found'), findsNothing);
      expect(find.byKey(const Key('venue_amenity_filter_count')), findsNothing);
      expect(changes, [
        ['quiet-zone'],
        <String>[],
      ]);
    });

    testWidgets('clears a search and reloads venues from the empty state',
        (tester) async {
      final queries = <String?>[];
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((request) async {
          final query = request.url.queryParameters['q'];
          queries.add(query);
          return http.Response(
            query == null
                ? '{"venues":[{"id":"v1","name":"Library"}]}'
                : '{"venues":[]}',
            200,
          );
        }),
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      await tester.enterText(
        find.byKey(const Key('venue_discovery_search')),
        'unmatched',
      );
      await tester.pump(const Duration(milliseconds: 300));
      await tester.pumpAndSettle();
      expect(find.text('No matching venues found'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_empty_clear_filters')));
      await tester.pumpAndSettle();
      expect(queries, [null, 'unmatched', null]);
      expect(find.text('Library'), findsOneWidget);
      expect(find.byKey(const Key('venue_discovery_search_clear')), findsNothing);
    });

    testWidgets('updates the active amenity filter count badge on toggle',
        (tester) async {
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((_) async => http.Response('{"venues":[]}', 200)),
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('venue_amenity_filter_count')), findsNothing);
      expect(find.byType(Scrollbar), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_amenity_quiet-zone')));
      await tester.pumpAndSettle();
      expect(find.text('1'), findsOneWidget);
      expect(
        find.byKey(const Key('venue_amenity_filter_count')),
        findsOneWidget,
      );

      await tester.tap(find.byKey(const Key('venue_amenity_gigabit-wifi')));
      await tester.pumpAndSettle();
      expect(find.text('2'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_amenity_quiet-zone')));
      await tester.pumpAndSettle();
      expect(find.text('1'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_amenity_gigabit-wifi')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('venue_amenity_filter_count')), findsNothing);
    });

    testWidgets('filters venues reactively with open-now and power-outlets toggles',
        (tester) async {
      final changes = <List<String>>[];
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((_) async => http.Response(
              jsonEncode({
                'venues': [
                  {
                    'id': 'open-powered',
                    'name': 'Open Powered Cafe',
                    'isOpen': true,
                    'hasPowerOutlets': true,
                  },
                  {
                    'id': 'open-no-power',
                    'name': 'Open No Power Cafe',
                    'isOpen': true,
                    'hasPowerOutlets': false,
                  },
                  {
                    'id': 'closed-powered',
                    'name': 'Closed Powered Cafe',
                    'isOpen': false,
                    'hasPowerOutlets': true,
                  },
                ],
              }),
              200,
            )),
      );

      await tester.pumpWidget(
        MaterialApp(
          home: VenueDiscoveryScreen(
            repository: repository,
            onAmenityFiltersChanged: changes.add,
          ),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Open Powered Cafe'), findsOneWidget);
      expect(find.text('Open No Power Cafe'), findsOneWidget);
      expect(find.text('Closed Powered Cafe'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_amenity_open-now')));
      await tester.pumpAndSettle();

      expect(find.text('Open Powered Cafe'), findsOneWidget);
      expect(find.text('Open No Power Cafe'), findsOneWidget);
      expect(find.text('Closed Powered Cafe'), findsNothing);
      expect(find.text('1'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_amenity_power-outlets')));
      await tester.pumpAndSettle();

      expect(find.text('Open Powered Cafe'), findsOneWidget);
      expect(find.text('Open No Power Cafe'), findsNothing);
      expect(find.text('Closed Powered Cafe'), findsNothing);
      expect(find.text('2'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_amenity_clear')));
      await tester.pumpAndSettle();

      expect(find.text('Open Powered Cafe'), findsOneWidget);
      expect(find.text('Open No Power Cafe'), findsOneWidget);
      expect(find.text('Closed Powered Cafe'), findsOneWidget);
      expect(find.byKey(const Key('venue_amenity_filter_count')), findsNothing);
      expect(changes, [
        ['open-now'],
        ['power-outlets', 'open-now'],
        <String>[],
      ]);
    });

    testWidgets('debounces venue search and clear reloads unfiltered results',
        (tester) async {
      final queries = <String?>[];
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((request) async {
          final query = request.url.queryParameters['q'];
          queries.add(query);
          final venueName = query == null ? 'All Venues' : 'Coffee Corner';
          return http.Response(
            jsonEncode({
              'venues': [
                {
                  'id': venueName,
                  'name': venueName,
                  'avgWifiSpeed': 100,
                  'avgNoiseLevel': 45,
                  'isOpen': true,
                },
              ],
            }),
            200,
          );
        }),
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      expect(find.text('All Venues'), findsOneWidget);
      expect(queries, [null]);

      await tester.enterText(
        find.byKey(const Key('venue_discovery_search')),
        'coffee',
      );
      await tester.pump(const Duration(milliseconds: 299));
      expect(queries, [null]);

      await tester.pump(const Duration(milliseconds: 1));
      await tester.pumpAndSettle();
      expect(queries, [null, 'coffee']);
      expect(find.text('Coffee Corner'), findsOneWidget);
      expect(find.text('All Venues'), findsNothing);

      await tester.tap(find.byKey(const Key('venue_discovery_search_clear')));
      await tester.pumpAndSettle();
      expect(queries, [null, 'coffee', null]);
      expect(find.text('All Venues'), findsOneWidget);
      expect(find.text('Coffee Corner'), findsNothing);
    });

    testWidgets('renders loading state then venue cards with badges',
        (tester) async {
      final completer = Completer<http.Response>();
      final client = _venueMockClient((_) => completer.future);
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: client,
      );

      await tester.pumpWidget(
        MaterialApp(
          home: VenueDiscoveryScreen(repository: repository),
        ),
      );

      expect(find.byKey(const Key('venue_discovery_loading')), findsOneWidget);
      expect(find.byType(VenueDiscoveryLoading), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(VenueDiscoveryLoading),
          matching: find.byType(Card),
        ),
        findsWidgets,
      );
      expect(find.byType(CircularProgressIndicator), findsNothing);
      expect(find.text('Bandra Quiet Hub'), findsNothing);

      completer.complete(
        http.Response(
          jsonEncode({
            'venues': [
              {
                'id': 'v-1',
                'name': 'Bandra Quiet Hub',
                'address': '14 Chapel Road, Mumbai',
                'avgWifiSpeed': 185.4,
                'avgNoiseLevel': 42.0,
                'isOpen': true,
              },
              {
                'id': 'v-2',
                'name': 'Lower Parel Roasters',
                'address': 'Kamala Mills',
                'avgWifiSpeed': 75.0,
                'avgNoiseLevel': 72.0,
                'isOpen': false,
              },
            ],
          }),
          200,
        ),
      );

      await tester.pumpAndSettle();

      expect(find.byType(VenueDiscoveryLoading), findsNothing);
      expect(find.text('Bandra Quiet Hub'), findsOneWidget);
      expect(find.text('185 Mbps'), findsOneWidget);
      expect(find.text('42 dB · Quiet'), findsOneWidget);
      expect(find.text('Open'), findsOneWidget);

      expect(find.text('Lower Parel Roasters'), findsOneWidget);
      expect(find.text('75 Mbps'), findsOneWidget);
      expect(find.text('72 dB · Loud'), findsOneWidget);
      expect(find.text('Closed'), findsOneWidget);
    });

    testWidgets('shows eco-routing and carbon-saved badges when metadata exists',
        (tester) async {
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((_) async => http.Response(
              jsonEncode({
                'venues': [
                  {
                    'id': 'eco-venue',
                    'name': 'Eco Venue',
                    'avgWifiSpeed': 120,
                    'avgNoiseLevel': 44,
                    'isOpen': true,
                    'ecoRoute': {
                      'mode': 'walking',
                      'durationMinutes': 8,
                      'co2SavedKg': 0.35,
                    },
                  },
                  {
                    'id': 'plain-venue',
                    'name': 'Plain Venue',
                    'avgWifiSpeed': 80,
                    'avgNoiseLevel': 55,
                    'isOpen': true,
                  },
                ],
              }),
              200,
            )),
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();

      expect(find.byKey(const Key('venue_eco_route_eco-venue')), findsOneWidget);
      expect(find.text('Walk 8 min'), findsOneWidget);
      expect(
        find.byKey(const Key('venue_carbon_saved_eco-venue')),
        findsOneWidget,
      );
      expect(find.text('350 g CO2 saved'), findsOneWidget);

      expect(find.byKey(const Key('venue_eco_route_plain-venue')), findsNothing);
      expect(
        find.byKey(const Key('venue_carbon_saved_plain-venue')),
        findsNothing,
      );
    });

    testWidgets('shows error state and retries on button tap', (tester) async {
      var attempt = 0;
      final client = _venueMockClient((_) async {
        attempt += 1;
        if (attempt == 1) {
          return http.Response('{"error":"upstream"}', 503);
        }
        return http.Response(
          jsonEncode({
            'venues': [
              {
                'id': 'v-3',
                'name': 'Powai Study Loft',
                'avgWifiSpeed': 120,
                'avgNoiseLevel': 55,
                'isOpen': true,
              },
            ],
          }),
          200,
        );
      });

      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: client,
      );

      await tester.pumpWidget(
        MaterialApp(
          home: VenueDiscoveryScreen(repository: repository),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Unable to load venues'), findsOneWidget);
      await tester.tap(find.byKey(const Key('venue_discovery_retry')));
      await tester.pumpAndSettle();

      expect(find.text('Powai Study Loft'), findsOneWidget);
      expect(attempt, 2);
    });

    testWidgets('supports pull-to-refresh to reload venues', (tester) async {
      var calls = 0;
      final client = _venueMockClient((_) async {
        calls += 1;
        return http.Response(
          jsonEncode({
            'venues': [
              {
                'id': 'v-$calls',
                'name': 'Venue Refresh $calls',
                'avgWifiSpeed': 100,
                'avgNoiseLevel': 45,
                'isOpen': true,
              },
            ],
          }),
          200,
        );
      });

      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: client,
      );

      await tester.pumpWidget(
        MaterialApp(
          home: VenueDiscoveryScreen(repository: repository),
        ),
      );
      await tester.pumpAndSettle();

      expect(find.text('Venue Refresh 1'), findsOneWidget);

      await tester.fling(find.byType(ListView), const Offset(0, 300), 1000);
      await tester.pumpAndSettle();

      expect(find.text('Venue Refresh 2'), findsOneWidget);
      expect(calls, 2);
    });

    testWidgets('shows a snackbar when pull-to-refresh fails', (tester) async {
      var calls = 0;
      final client = _venueMockClient((_) async {
        calls++;
        if (calls == 1) {
          return http.Response(
            jsonEncode({
              'venues': [
                {
                  'id': 'v-1',
                  'name': 'Refresh Failure Venue',
                  'avgWifiSpeed': 100,
                  'avgNoiseLevel': 45,
                  'isOpen': true,
                },
              ],
            }),
            200,
          );
        }
        return http.Response('{"error":"upstream"}', 503);
      });

      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: client,
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();

      await tester.fling(find.byType(ListView), const Offset(0, 300), 1000);
      await tester.pumpAndSettle();

      expect(calls, 2);
      expect(find.byType(SnackBar), findsOneWidget);
      expect(
        find.text('Unable to refresh venues. Please try again.'),
        findsOneWidget,
      );
      expect(find.text('Retry'), findsOneWidget);
      expect(find.text('Refresh Failure Venue'), findsOneWidget);
    });

    testWidgets('retries loading venues when snackbar Retry action is tapped',
        (tester) async {
      var calls = 0;
      final client = _venueMockClient((_) async {
        calls++;
        if (calls == 1) {
          return http.Response(
            jsonEncode({
              'venues': [
                {
                  'id': 'v-1',
                  'name': 'Initial Venue',
                  'avgWifiSpeed': 100,
                  'avgNoiseLevel': 45,
                  'isOpen': true,
                },
              ],
            }),
            200,
          );
        }
        if (calls == 2) {
          return http.Response('{"error":"upstream"}', 503);
        }
        return http.Response(
          jsonEncode({
            'venues': [
              {
                'id': 'v-2',
                'name': 'Recovered Venue',
                'avgWifiSpeed': 150,
                'avgNoiseLevel': 40,
                'isOpen': true,
              },
            ],
          }),
          200,
        );
      });

      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: client,
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();

      await tester.fling(find.byType(ListView), const Offset(0, 300), 1000);
      await tester.pumpAndSettle();

      expect(calls, 2);
      expect(find.text('Retry'), findsOneWidget);

      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();

      expect(calls, 3);
      expect(find.text('Recovered Venue'), findsOneWidget);
    });

    testWidgets('does not stack duplicate snackbars on rapid refresh retries',
        (tester) async {
      var calls = 0;
      final client = _venueMockClient((_) async {
        calls++;
        if (calls == 1) {
          return http.Response(
            jsonEncode({
              'venues': [
                {
                  'id': 'v-1',
                  'name': 'Stable Venue',
                  'avgWifiSpeed': 100,
                  'avgNoiseLevel': 45,
                  'isOpen': true,
                },
              ],
            }),
            200,
          );
        }
        return http.Response('{"error":"upstream"}', 503);
      });

      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: client,
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();

      await tester.fling(find.byType(ListView), const Offset(0, 300), 1000);
      await tester.pumpAndSettle();
      await tester.fling(find.byType(ListView), const Offset(0, 300), 1000);
      await tester.pumpAndSettle();

      expect(calls, 3);
      expect(find.byType(SnackBar), findsOneWidget);
      expect(
        find.text('Unable to refresh venues. Please try again.'),
        findsOneWidget,
      );
    });

    testWidgets('filters venues by category and resets to all', (tester) async {
      final categories = <String?>[];
      final repository = VenueDiscoveryRepository(
        baseUri: Uri.parse('https://worksphere.app'),
        client: _venueMockClient((request) async {
          final category = request.url.queryParameters['category'];
          categories.add(category);
          final name = switch (category) {
            'cafe' => 'Cafe Venue',
            'coworking' => 'Coworking Venue',
            'library' => 'Library Venue',
            _ => 'All Venues',
          };
          return http.Response(
            jsonEncode({
              'venues': [
                {'id': 'v1', 'name': name},
              ],
            }),
            200,
          );
        }),
      );

      await tester.pumpWidget(
        MaterialApp(home: VenueDiscoveryScreen(repository: repository)),
      );
      await tester.pumpAndSettle();
      expect(find.text('All Venues'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_category_cafe')));
      await tester.pumpAndSettle();
      expect(find.text('Cafe Venue'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_category_coworking')));
      await tester.pumpAndSettle();
      expect(find.text('Coworking Venue'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_category_library')));
      await tester.pumpAndSettle();
      expect(find.text('Library Venue'), findsOneWidget);

      await tester.tap(find.byKey(const Key('venue_category_all')));
      await tester.pumpAndSettle();
      expect(find.text('All Venues'), findsOneWidget);
      expect(categories, [null, 'cafe', 'coworking', 'library', null]);
    });

  });
}

// Keep venue-only fixtures independent of the favorites endpoint.
MockClient _venueMockClient(Future<http.Response> Function(http.Request) handler) {
  return MockClient((request) async {
    if (request.url.path == '/api/favorites') {
      return http.Response('{"favorites":[]}', 200);
    }
    return handler(request);
  });
}
