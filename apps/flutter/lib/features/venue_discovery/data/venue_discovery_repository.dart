import 'dart:convert';

import 'package:http/http.dart' as http;
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_viewport.dart';

class VenueDiscoveryException implements Exception {
  const VenueDiscoveryException(this.message, {this.statusCode});

  final String message;
  final int? statusCode;

  @override
  String toString() => 'VenueDiscoveryException($statusCode): $message';
}

class VenueDiscoveryRepository {
  VenueDiscoveryRepository({
    required this.baseUri,
    http.Client? client,
  }) : _client = client ?? http.Client();

  final Uri baseUri;
  final http.Client _client;

  Future<Set<String>> fetchFavoriteVenueIds() async {
    final response = await _client.get(
      baseUri.replace(path: '/api/favorites'),
      headers: const {'Accept': 'application/json'},
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw VenueDiscoveryException(
        'Failed to load favorites',
        statusCode: response.statusCode,
      );
    }
    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic> || decoded['favorites'] is! List) {
      throw const VenueDiscoveryException('Invalid favorites response');
    }
    return {
      for (final favorite
          in (decoded['favorites'] as List).whereType<Map<String, dynamic>>())
        for (final id in [favorite['venueId'], favorite['venuePlaceId']])
          if (id is String && id.isNotEmpty) id,
    };
  }

  Future<void> setVenueFavorite(VenueSummary venue, bool favorite) async {
    final uri = baseUri.replace(
      path: '/api/favorites',
      queryParameters: favorite ? null : {'venueId': venue.id},
    );
    final response = favorite
        ? await _client.post(
            uri,
            headers: const {
              'Accept': 'application/json',
              'Content-Type': 'application/json',
            },
            body: jsonEncode({
              'venueId': venue.id,
              'name': venue.name,
              'latitude': venue.latitude,
              'longitude': venue.longitude,
              'category': venue.category,
              'address': venue.address,
            }),
          )
        : await _client.delete(uri);
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw VenueDiscoveryException(
        'Failed to update favorite',
        statusCode: response.statusCode,
      );
    }
  }

  Future<List<VenueSummary>> fetchVenues({
    String? category,
    String? query,
    int page = 1,
    int limit = 20,
    VenueViewport? viewport,
  }) async {
    final queryParams = <String, String>{
      'page': '$page',
      'limit': '$limit',
      if (category != null && category.trim().isNotEmpty)
        'category': category.trim(),
      if (query != null && query.trim().isNotEmpty) 'q': query.trim(),
      if (viewport != null) ...viewport.toQueryParameters(),
    };

    final uri = baseUri.replace(
      path: '/api/venues',
      queryParameters: queryParams,
    );

    final response = await _client.get(
      uri,
      headers: const {'Accept': 'application/json'},
    );

    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw VenueDiscoveryException(
        'Failed to load venues (HTTP ${response.statusCode})',
        statusCode: response.statusCode,
      );
    }

    final decoded = jsonDecode(response.body);
    if (decoded is! Map<String, dynamic>) {
      throw const VenueDiscoveryException('Invalid venues response payload');
    }

    final rawList = decoded['venues'];
    if (rawList is! List) {
      return const [];
    }

    return rawList
        .whereType<Map<String, dynamic>>()
        .map(VenueSummary.fromJson)
        .toList(growable: false);
  }

  Future<List<VenueSummary>> fetchVenuesInViewport({
    required VenueViewport viewport,
    String? category,
  }) {
    return fetchVenues(
      category: category,
      limit: 100,
      viewport: viewport,
    );
  }
}
