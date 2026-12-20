import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_viewport.dart';

void main() {
  group('VenueViewport', () {
    test('stores bounds and serializes them as query parameters', () {
      const viewport = VenueViewport(
        south: 37.7,
        west: -122.5,
        north: 37.8,
        east: -122.4,
      );

      expect(viewport.south, 37.7);
      expect(viewport.west, -122.5);
      expect(viewport.north, 37.8);
      expect(viewport.east, -122.4);
      expect(viewport.toQueryParameters(), {
        'minLat': '37.7',
        'minLng': '-122.5',
        'maxLat': '37.8',
        'maxLng': '-122.4',
      });
    });

    test('fromBounds clamps coordinates to geographic limits', () {
      final viewport = VenueViewport.fromBounds(
        south: -95,
        west: -200,
        north: 95,
        east: 200,
      );

      expect(viewport.south, -90);
      expect(viewport.west, -180);
      expect(viewport.north, 90);
      expect(viewport.east, 180);
    });

    test('fromBounds preserves coordinates already within limits', () {
      final viewport = VenueViewport.fromBounds(
        south: -45,
        west: -120,
        north: 45,
        east: 120,
      );

      expect(viewport, const VenueViewport(
        south: -45,
        west: -120,
        north: 45,
        east: 120,
      ));
    });

    test('uses value equality and matching hash codes', () {
      const first = VenueViewport(
        south: 10,
        west: 20,
        north: 30,
        east: 40,
      );
      const equivalent = VenueViewport(
        south: 10,
        west: 20,
        north: 30,
        east: 40,
      );
      const different = VenueViewport(
        south: 11,
        west: 20,
        north: 30,
        east: 40,
      );

      expect(first, equals(equivalent));
      expect(first.hashCode, equivalent.hashCode);
      expect(first, isNot(equals(different)));
      expect({first, equivalent}, hasLength(1));
    });
  });
}
