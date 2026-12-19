import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_mobile/features/passes/data/nomad_desk_pass.dart';

void main() {
  final fixedExpiry = DateTime.utc(2026, 6, 15, 18, 30, 0);

  group('NomadDeskPass.forBooking', () {
    test('builds a pass with the expected QR payload and fields', () {
      // Arrange & Act
      final pass = NomadDeskPass.forBooking(
        bookingId: 'booking-123',
        venueName: 'Nomad House',
        venueAddress: '12 Market Street',
        expiresAt: fixedExpiry,
      );

      // Assert
      expect(pass.bookingId, 'booking-123');
      expect(pass.venueName, 'Nomad House');
      expect(pass.qrPayload, 'worksphere://pass/booking-123');
      expect(pass.venueAddress, '12 Market Street');
      expect(pass.expiresAt, fixedExpiry);
    });

    test('URL-encodes special characters in bookingId for qrPayload', () {
      // Arrange & Act
      final pass = NomadDeskPass.forBooking(
        bookingId: 'booking/123?a=1',
        venueName: 'Nomad House',
      );

      // Assert
      expect(pass.qrPayload, 'worksphere://pass/booking%2F123%3Fa%3D1');
      expect(pass.venueAddress, isNull);
      expect(pass.expiresAt, isNull);
    });
  });

  group('NomadDeskPass.toJson', () {
    test('serializes all fields with expiresAt in UTC ISO-8601 format', () {
      // Arrange
      final pass = NomadDeskPass(
        bookingId: 'booking-123',
        venueName: 'Nomad House',
        qrPayload: 'worksphere://pass/booking-123',
        venueAddress: '12 Market Street',
        expiresAt: fixedExpiry,
      );

      // Act
      final json = pass.toJson();

      // Assert
      expect(json, {
        'bookingId': 'booking-123',
        'venueName': 'Nomad House',
        'qrPayload': 'worksphere://pass/booking-123',
        'venueAddress': '12 Market Street',
        'expiresAt': '2026-06-15T18:30:00.000Z',
      });
    });

    test('serializes nullable fields as null when absent', () {
      // Arrange
      final pass = NomadDeskPass(
        bookingId: 'booking-456',
        venueName: 'Quiet Loft',
        qrPayload: 'worksphere://pass/booking-456',
      );

      // Act
      final json = pass.toJson();

      // Assert
      expect(json, {
        'bookingId': 'booking-456',
        'venueName': 'Quiet Loft',
        'qrPayload': 'worksphere://pass/booking-456',
        'venueAddress': null,
        'expiresAt': null,
      });
    });
  });

  group('NomadDeskPass.decode', () {
    test('deserializes valid JSON with all fields populated', () {
      // Arrange
      final source = jsonEncode({
        'bookingId': 'booking-123',
        'venueName': 'Nomad House',
        'qrPayload': 'worksphere://pass/booking-123',
        'venueAddress': '12 Market Street',
        'expiresAt': '2026-06-15T18:30:00.000Z',
      });

      // Act
      final pass = NomadDeskPass.decode(source);

      // Assert
      expect(pass.bookingId, 'booking-123');
      expect(pass.venueName, 'Nomad House');
      expect(pass.qrPayload, 'worksphere://pass/booking-123');
      expect(pass.venueAddress, '12 Market Street');
      expect(pass.expiresAt, fixedExpiry);
    });

    test('deserializes valid JSON with optional fields omitted or null', () {
      // Arrange
      final sourceOmitted = jsonEncode({
        'bookingId': 'booking-1',
        'venueName': 'Nomad House',
        'qrPayload': 'worksphere://pass/booking-1',
      });
      final sourceNull = jsonEncode({
        'bookingId': 'booking-2',
        'venueName': 'Nomad House',
        'qrPayload': 'worksphere://pass/booking-2',
        'venueAddress': null,
        'expiresAt': null,
      });

      // Act
      final passOmitted = NomadDeskPass.decode(sourceOmitted);
      final passNull = NomadDeskPass.decode(sourceNull);

      // Assert
      expect(passOmitted.venueAddress, isNull);
      expect(passOmitted.expiresAt, isNull);
      expect(passNull.venueAddress, isNull);
      expect(passNull.expiresAt, isNull);
    });

    test('allows an empty venueName string', () {
      // Arrange
      final source = jsonEncode({
        'bookingId': 'booking-empty-venue',
        'venueName': '',
        'qrPayload': 'worksphere://pass/booking-empty-venue',
      });

      // Act
      final pass = NomadDeskPass.decode(source);

      // Assert
      expect(pass.venueName, '');
    });
  });

  group('NomadDeskPass serialization round-trip', () {
    test('encode then decode preserves all fields including expiresAt', () {
      // Arrange
      final original = NomadDeskPass.forBooking(
        bookingId: 'booking-rt-1',
        venueName: 'Work Hub',
        venueAddress: '99 King Street',
        expiresAt: fixedExpiry,
      );

      // Act
      final encoded = original.encode();
      final decoded = NomadDeskPass.decode(encoded);

      // Assert
      expect(decoded.bookingId, original.bookingId);
      expect(decoded.venueName, original.venueName);
      expect(decoded.qrPayload, original.qrPayload);
      expect(decoded.venueAddress, original.venueAddress);
      expect(decoded.expiresAt, original.expiresAt);
    });

    test('encode then decode preserves null optional fields', () {
      // Arrange
      final original = NomadDeskPass.forBooking(
        bookingId: 'booking-rt-2',
        venueName: 'Work Hub',
      );

      // Act
      final decoded = NomadDeskPass.decode(original.encode());

      // Assert
      expect(decoded.bookingId, original.bookingId);
      expect(decoded.venueName, original.venueName);
      expect(decoded.qrPayload, original.qrPayload);
      expect(decoded.venueAddress, isNull);
      expect(decoded.expiresAt, isNull);
    });
  });

  group('NomadDeskPass invalid JSON payloads', () {
    test('throws FormatException for malformed JSON', () {
      // Arrange
      const malformed = '{not valid json';

      // Act & Assert
      expect(() => NomadDeskPass.decode(malformed), throwsFormatException);
    });

    test('throws FormatException when top-level JSON is not an object', () {
      // Arrange
      final payloads = ['[]', '"string"', '42', 'true', 'null'];

      // Act & Assert
      for (final payload in payloads) {
        expect(() => NomadDeskPass.decode(payload), throwsFormatException);
      }
    });

    test('throws FormatException when required fields are missing or null', () {
      // Arrange
      final payloads = [
        jsonEncode({
          'venueName': 'Nomad House',
          'qrPayload': 'worksphere://pass/1',
        }),
        jsonEncode({
          'bookingId': '1',
          'qrPayload': 'worksphere://pass/1',
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 'Nomad House',
        }),
        jsonEncode({
          'bookingId': null,
          'venueName': 'Nomad House',
          'qrPayload': 'worksphere://pass/1',
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': null,
          'qrPayload': 'worksphere://pass/1',
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 'Nomad House',
          'qrPayload': null,
        }),
      ];

      // Act & Assert
      for (final payload in payloads) {
        expect(() => NomadDeskPass.decode(payload), throwsFormatException);
      }
    });

    test('throws FormatException when bookingId or qrPayload is blank', () {
      // Arrange
      final payloads = [
        jsonEncode({
          'bookingId': '   ',
          'venueName': 'Nomad House',
          'qrPayload': 'worksphere://pass/1',
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 'Nomad House',
          'qrPayload': '',
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 'Nomad House',
          'qrPayload': '   ',
        }),
      ];

      // Act & Assert
      for (final payload in payloads) {
        expect(() => NomadDeskPass.decode(payload), throwsFormatException);
      }
    });

    test('throws FormatException when fields have incorrect types', () {
      // Arrange
      final payloads = [
        jsonEncode({
          'bookingId': 123,
          'venueName': 'Nomad House',
          'qrPayload': 'worksphere://pass/1',
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 456,
          'qrPayload': 'worksphere://pass/1',
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 'Nomad House',
          'qrPayload': false,
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 'Nomad House',
          'qrPayload': 'worksphere://pass/1',
          'venueAddress': 789,
        }),
        jsonEncode({
          'bookingId': '1',
          'venueName': 'Nomad House',
          'qrPayload': 'worksphere://pass/1',
          'expiresAt': 1700000000,
        }),
      ];

      // Act & Assert
      for (final payload in payloads) {
        expect(() => NomadDeskPass.decode(payload), throwsFormatException);
      }
    });

    test('throws FormatException when expiresAt is not a valid ISO-8601 date',
        () {
      // Arrange
      final source = jsonEncode({
        'bookingId': '1',
        'venueName': 'Nomad House',
        'qrPayload': 'worksphere://pass/1',
        'expiresAt': 'not-a-date',
      });

      // Act & Assert
      expect(() => NomadDeskPass.decode(source), throwsFormatException);
    });
  });

  group('NomadDeskPass expiresAt timestamps', () {
    test('preserves past, exact, and future UTC timestamps across decode', () {
      // Arrange
      final reference = DateTime.utc(2026, 6, 15, 12, 0, 0);
      final past = reference.subtract(const Duration(minutes: 1));
      final future = reference.add(const Duration(minutes: 1));

      // Act
      final pastPass = NomadDeskPass.decode(
        NomadDeskPass.forBooking(
          bookingId: 'past',
          venueName: 'Nomad House',
          expiresAt: past,
        ).encode(),
      );
      final exactPass = NomadDeskPass.decode(
        NomadDeskPass.forBooking(
          bookingId: 'exact',
          venueName: 'Nomad House',
          expiresAt: reference,
        ).encode(),
      );
      final futurePass = NomadDeskPass.decode(
        NomadDeskPass.forBooking(
          bookingId: 'future',
          venueName: 'Nomad House',
          expiresAt: future,
        ).encode(),
      );

      // Assert
      expect(pastPass.expiresAt!.isBefore(reference), isTrue);
      expect(exactPass.expiresAt!.isAtSameMomentAs(reference), isTrue);
      expect(futurePass.expiresAt!.isAfter(reference), isTrue);
    });
  });
}
