import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:worksphere_app/core/auth/session_manager.dart';
import 'package:worksphere_app/features/itinerary/domain/itinerary_stop.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';

/// Keeps day plans on the device and reads venues and bookings from the API.
///
/// Stop order is not synced: the server has no route that stores an itinerary.
class ItineraryRepository {
  ItineraryRepository({
    required this.baseUri,
    http.Client? client,
    Future<String?> Function()? accessTokenProvider,
    SecureCredentialStore? store,
  }) : _client = client ?? http.Client(),
       _accessTokenProvider = accessTokenProvider,
       _store = store ?? FlutterSecureCredentialStore();

  final Uri baseUri;
  final http.Client _client;
  final Future<String?> Function()? _accessTokenProvider;
  final SecureCredentialStore _store;

  Future<Map<String, dynamic>> _getJson(
    String path, [
    Map<String, String>? query,
  ]) async {
    final token = await _accessTokenProvider?.call();
    final response = await _client.get(
      baseUri.replace(path: path, queryParameters: query),
      headers: <String, String>{
        'Accept': 'application/json',
        if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
      },
    );
    if (response.statusCode != 200) {
      throw http.ClientException('HTTP ${response.statusCode}');
    }
    final body = jsonDecode(response.body);
    if (body is! Map<String, dynamic>) {
      throw const FormatException('Invalid response payload');
    }
    return body;
  }

  /// Venues matching [query], from `GET /api/venues`.
  Future<List<VenueSummary>> searchVenues(String query) async {
    final body = await _getJson('/api/venues', {'q': query, 'limit': '20'});
    final rows = body['venues'];
    if (rows is! List) return const [];
    return rows
        .whereType<Map<String, dynamic>>()
        .map(VenueSummary.fromJson)
        .toList();
  }

  static String dateKey(DateTime date) {
    final month = date.month.toString().padLeft(2, '0');
    final day = date.day.toString().padLeft(2, '0');
    return '${date.year}-$month-$day';
  }

  Future<List<ItineraryStop>> load(DateTime date) async {
    final raw = await _store.read('itinerary.${dateKey(date)}');
    if (raw == null) return const [];
    try {
      return (jsonDecode(raw) as List)
          .map((item) => ItineraryStop.fromJson(item as Map<String, dynamic>))
          .toList();
    } catch (_) {
      // A damaged entry should not make the planner unusable.
      return const [];
    }
  }

  Future<void> save(DateTime date, List<ItineraryStop> stops) {
    return _store.write(
      'itinerary.${dateKey(date)}',
      jsonEncode([for (final stop in stops) stop.toJson()]),
    );
  }

  /// Bookings on [date] from `GET /api/bookings`, as stops ordered by time.
  Future<List<ItineraryStop>> fetchBookedStops(DateTime date) async {
    final rows = (await _getJson('/api/bookings'))['data'];
    if (rows is! List) {
      throw const FormatException('Invalid bookings response payload');
    }

    final stops = <ItineraryStop>[];
    for (final row in rows.whereType<Map<String, dynamic>>()) {
      if (row['date'] != dateKey(date)) continue;
      final time = RegExp(r'^(\d{2}):(\d{2})').firstMatch('${row['time']}');
      final venueJson = row['venue'];
      if (time == null || venueJson is! Map<String, dynamic>) continue;

      final venue = VenueSummary.fromJson(venueJson);
      final start = int.parse(time[1]!) * 60 + int.parse(time[2]!);
      final duration = row['duration'] is int ? row['duration'] as int : 60;
      stops.add(
        ItineraryStop(
          id: 'booking-${row['id']}',
          venueName: venue.name,
          category: categoryForVenue(venue.category),
          startMinutes: start,
          endMinutes: (start + duration).clamp(start, 24 * 60 - 1),
          latitude: venue.latitude,
          longitude: venue.longitude,
          bookingId: '${row['id']}',
          bookingStatus: row['status']?.toString(),
        ),
      );
    }
    stops.sort((a, b) => a.startMinutes.compareTo(b.startMinutes));
    return stops;
  }
}

/// Applies fresh booking data to a plan without disturbing the user's order.
///
/// Known bookings are replaced in place. New ones are inserted by start time,
/// except cancelled bookings, which are not added.
List<ItineraryStop> mergeBookedStops(
  List<ItineraryStop> plan,
  List<ItineraryStop> booked,
) {
  final incoming = {for (final stop in booked) stop.bookingId: stop};
  final merged = [
    for (final stop in plan)
      stop.bookingId == null ? stop : incoming.remove(stop.bookingId) ?? stop,
  ];
  for (final stop in incoming.values.where((stop) => !stop.isCancelled)) {
    final index = merged.indexWhere(
      (other) => other.startMinutes > stop.startMinutes,
    );
    merged.insert(index == -1 ? merged.length : index, stop);
  }
  return merged;
}
