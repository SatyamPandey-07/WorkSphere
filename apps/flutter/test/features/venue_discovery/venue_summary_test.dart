import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';

void main() {
  group('VenueSummary.fromJson', () {
    test('parses venue fields, metrics, and GeoJSON coordinates', () {
      final venue = VenueSummary.fromJson({
        'id': 'venue-1',
        'name': 'Quiet Cafe',
        'address': '12 Main Street',
        'category': 'cafe',
        'wifiSpeed': '120.5',
        'noiseLevel': 42,
        'avgRating': 4.5,
        'isOpen': true,
        'location': {'coordinates': [-122.42, 37.77]},
        'amenities': {'quiet-zone': true, 'parking': false},
        'gigabitWifi': 'yes',
        'powerOutlets': 1,
      });

      expect(venue.id, 'venue-1');
      expect(venue.name, 'Quiet Cafe');
      expect(venue.address, '12 Main Street');
      expect(venue.category, 'cafe');
      expect(venue.avgWifiSpeed, 120.5);
      expect(venue.avgNoiseLevel, 42);
      expect(venue.avgRating, 4.5);
      expect(venue.isOpen, isTrue);
      expect(venue.latitude, 37.77);
      expect(venue.longitude, -122.42);
      expect(venue.amenities, ['quiet-zone']);
      expect(venue.hasAmenityLabel('Quiet Zone'), isTrue);
      expect(venue.hasGigabitWifi, isTrue);
      expect(venue.hasPowerOutlets, isTrue);
      expect(venue.noiseLabel, '42 dB · Quiet');
      expect(venue.wifiLabel, '121 Mbps');
      expect(venue.openStatusLabel, 'Open');
    });

    test('defaults missing and malformed optional fields safely', () {
      final venue = VenueSummary.fromJson({
        'location': 'unknown',
        'coordinates': 'invalid',
        'avgWifiSpeed': 'NaN',
        'avgNoiseLevel': 'Infinity',
        'avgRating': {},
        'isOpen': 'true',
        'hasQuietZone': 'unknown',
        'amenities': 42,
      });

      expect(venue.id, isEmpty);
      expect(venue.name, 'Unnamed Venue');
      expect(venue.address, isNull);
      expect(venue.category, isNull);
      expect(venue.avgWifiSpeed, isNull);
      expect(venue.avgNoiseLevel, isNull);
      expect(venue.avgRating, isNull);
      expect(venue.isOpen, isNull);
      expect(venue.latitude, isNull);
      expect(venue.longitude, isNull);
      expect(venue.hasQuietZone, isNull);
      expect(venue.amenities, isEmpty);
      expect(venue.noiseLabel, 'Noise N/A');
      expect(venue.wifiLabel, 'WiFi N/A');
      expect(venue.openStatusLabel, 'Hours N/A');
    });

    test('accepts coordinate boundaries and rejects out of range values', () {
      final boundary = VenueSummary.fromJson({'lat': '-90', 'lng': '180'});
      expect(boundary.latitude, -90);
      expect(boundary.longitude, 180);

      final invalid = VenueSummary.fromJson({'lat': 90.01, 'lng': -180.01});
      expect(invalid.latitude, isNull);
      expect(invalid.longitude, isNull);

      final fallback = VenueSummary.fromJson({
        'latitude': 'NaN',
        'longitude': 181,
        'coordinates': [-73.9, 40.7],
      });
      expect(fallback.latitude, 40.7);
      expect(fallback.longitude, -73.9);
    });
  });
}
