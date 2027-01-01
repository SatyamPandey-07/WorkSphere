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

    test('fromBounds swaps inverted latitudes', () {
      final viewport = VenueViewport.fromBounds(
        south: 45,
        west: -10,
        north: 40,
        east: 10,
      );

      expect(viewport.south, 40);
      expect(viewport.north, 45);
    });

    test('fromBounds keeps west greater than east across the antimeridian', () {
      final viewport = VenueViewport.fromBounds(
        south: -20,
        west: 170,
        north: 20,
        east: -170,
      );

      expect(viewport.west, 170);
      expect(viewport.east, -170);
    });

    test('fromBounds rejects NaN and infinite coordinates', () {
      expect(
        () => VenueViewport.fromBounds(
          south: double.nan,
          west: 0,
          north: 10,
          east: 10,
        ),
        throwsArgumentError,
      );
      expect(
        () => VenueViewport.fromBounds(
          south: 0,
          west: double.negativeInfinity,
          north: 10,
          east: 10,
        ),
        throwsArgumentError,
      );
    });

    test('tryFromBounds returns null for missing or non-finite coordinates', () {
      expect(
        VenueViewport.tryFromBounds(
          south: null,
          west: 0,
          north: 10,
          east: 10,
        ),
        isNull,
      );
      expect(
        VenueViewport.tryFromBounds(
          south: 0,
          west: 0,
          north: double.nan,
          east: 10,
        ),
        isNull,
      );
      expect(
        VenueViewport.tryFromBounds(
          south: 0,
          west: 0,
          north: 10,
          east: double.infinity,
        ),
        isNull,
      );
    });

    test('tryFromBounds clamps and normalises valid input', () {
      expect(
        VenueViewport.tryFromBounds(
          south: 95,
          west: -200,
          north: -95,
          east: 200,
        ),
        const VenueViewport(south: -90, west: -180, north: 90, east: 180),
      );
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
