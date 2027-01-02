/// Lightweight venue model parsed from `GET /api/venues`.
///
/// `VenueDiscoveryRepository.fetchVenues` decodes the response body, reads the
/// `venues` array, keeps only the entries that are JSON objects and passes each
/// one to [VenueSummary.fromJson]. A body that is not a JSON object throws a
/// `VenueDiscoveryException`; a missing or non-list `venues` value gives an
/// empty list.
///
/// ## Nullable fields and defaults
///
/// Only [id] and [name] are required. Every other field is nullable and is
/// `null` when the server omits it or sends a value that cannot be used (a
/// wrong type, a non-finite number, an out-of-range coordinate). `fromJson`
/// never throws on a bad field, so one malformed venue does not break the list.
/// The exceptions are:
///
/// - [id] falls back to an empty string when `id` is missing.
/// - [name] falls back to `Unnamed Venue` when `name` is missing.
/// - [amenities] falls back to an empty, unmodifiable list.
///
/// ## JSON field mapping
///
/// `fromJson` accepts several key spellings for most fields. It tries them in
/// the order listed here. For the WiFi, noise and coordinate fields it takes
/// the first key whose value is usable; for the other fields it takes the first
/// key that is present and then applies the rules in the Notes column.
///
/// | Field | JSON keys, in order | Notes |
/// | --- | --- | --- |
/// | [id] | `id` | `toString()` of the value |
/// | [name] | `name` | `toString()` of the value |
/// | [address] | `address` | `toString()` of the value |
/// | [category] | `category` | `toString()` of the value |
/// | [avgWifiSpeed] | `avgWifiSpeed`, `wifiSpeed` | number or numeric string |
/// | [avgNoiseLevel] | `avgNoiseLevel`, `noiseLevel` | number or numeric string |
/// | [isOpen] | `isOpen` | a real JSON boolean only; `"true"` gives `null` |
/// | [avgRating] | `avgRating` | number or numeric string |
/// | [latitude] | `latitude`, `lat`, `location.latitude`, `location.lat`, then index 1 of the coordinates list | must be within +/-90 |
/// | [longitude] | `longitude`, `lng`, `lon`, `location.longitude`, `location.lng`, `location.lon`, then index 0 of the coordinates list | must be within +/-180 |
/// | [hasQuietZone] | `hasQuietZone`, `quietZone` | see the boolean rules below |
/// | [hasGigabitWifi] | `hasGigabitWifi`, `gigabitWifi` | see the boolean rules below |
/// | [hasPowerOutlets] | `hasPowerOutlets`, `powerOutlets` | see the boolean rules below |
/// | [ecoRouteMode] | `ecoRouteMode`, `ecoCommuteMode`, `ecoRoute.mode`, `ecoRoute.transportMode`, `ecoRoute.type` | trimmed; empty gives `null` |
/// | [ecoRouteDurationMinutes] | `ecoRouteDurationMinutes`, `ecoRoute.durationMinutes`, then `ecoRouteDurationSeconds`, `ecoRoute.durationSeconds` divided by 60 | rounded; zero or less gives `null` |
/// | [ecoCarbonSavedKg] | `co2SavedKg`, `carbonSavedKg`, `ecoCarbonSavedKg`, then the same three names inside `ecoRoute`, then `ecoRoute.savingsKg` | negative gives `null` |
/// | [amenities] | `amenities` | a list, or an object (see below) |
///
/// Parsing rules shared by several fields:
///
/// - **Numbers:** a finite JSON number, or a string that `double.tryParse`
///   accepts. `NaN`, `Infinity` and anything else give `null`.
/// - **Coordinates:** the GeoJSON `coordinates` list is read as
///   `[longitude, latitude]`. It is looked up on the top-level `coordinates`
///   key first and then on `location.coordinates`. A flat key that is out of
///   range is skipped, so a later spelling can still supply the value.
/// - **Booleans:** a JSON boolean, a number (non-zero is `true`), or one of the
///   strings `true`, `1`, `yes`, `false`, `0`, `no` (case-insensitive,
///   trimmed). Anything else gives `null`.
/// - **Amenities:** a list keeps every entry, converted with `toString()`. An
///   object keeps the keys whose value is exactly `true`. Any other type gives
///   an empty list.
///
/// ## Derived getters
///
/// [noiseLabel], [wifiLabel], [openStatusLabel], [hasEcoRouteInfo],
/// [ecoRouteLabel] and [carbonSavedLabel] turn the raw fields into the strings
/// the venue cards show. Each one has a fixed fallback for a `null` field,
/// described on the getter.
///
/// ## Testing
///
/// The mapping is covered by
/// `test/features/venue_discovery/venue_summary_test.dart`, which calls
/// [VenueSummary.fromJson] directly with plain maps and needs no network:
///
/// ```sh
/// flutter test test/features/venue_discovery/venue_summary_test.dart
/// ```
class VenueSummary {
  /// Creates a venue. Only [id] and [name] are required; the optional fields
  /// default to `null` and [amenities] to an empty list. Use
  /// [VenueSummary.fromJson] to build one from an API response.
  const VenueSummary({
    required this.id,
    required this.name,
    this.address,
    this.category,
    this.avgWifiSpeed,
    this.avgNoiseLevel,
    this.isOpen,
    this.avgRating,
    this.latitude,
    this.longitude,
    this.hasQuietZone,
    this.open24Hours,
    this.hasGigabitWifi,
    this.hasPowerOutlets,
    this.ecoRouteMode,
    this.ecoRouteDurationMinutes,
    this.ecoCarbonSavedKg,
    this.amenities = const [],
  });

  /// Venue identifier from `id`. Empty when the server sent none.
  final String id;

  /// Display name from `name`. `Unnamed Venue` when the server sent none.
  final String name;

  /// Street address from `address`, or `null`.
  final String? address;

  /// Venue category from `category` (for example `cafe`), or `null`.
  final String? category;

  /// Average measured WiFi speed in Mbps, or `null` when unknown.
  final double? avgWifiSpeed;

  /// Average measured noise level in dB, or `null` when unknown.
  final double? avgNoiseLevel;

  /// Whether the venue is open now, or `null` when the server did not send a
  /// JSON boolean.
  final bool? isOpen;

  /// Average user rating, or `null` when there is none.
  final double? avgRating;

  /// Latitude in degrees, within +/-90, or `null` when missing or invalid.
  final double? latitude;

  /// Longitude in degrees, within +/-180, or `null` when missing or invalid.
  final double? longitude;

  /// Whether the venue has a quiet zone, or `null` when unknown.
  final bool? hasQuietZone;

  /// Whether the venue provides round-the-clock access, or null if unknown.
  final bool? open24Hours;

  /// Whether the venue has gigabit WiFi, or `null` when unknown.
  final bool? hasGigabitWifi;

  /// Whether the venue has power outlets, or `null` when unknown.
  final bool? hasPowerOutlets;

  /// Eco-route mode from routing metadata (e.g. walking, cycling).
  final String? ecoRouteMode;
  /// Estimated eco-route duration in minutes.
  final int? ecoRouteDurationMinutes;
  /// Estimated CO2 saved vs driving, in kg.
  final double? ecoCarbonSavedKg;

  /// Amenity labels such as `quiet-zone` or `parking`. Never `null`, and the
  /// list cannot be modified.
  final List<String> amenities;

  /// Whether [amenities] contains [amenity], ignoring case and every character
  /// that is not a letter or digit, so `Quiet Zone`, `quiet-zone` and
  /// `quiet_zone` all match.
  bool hasAmenityLabel(String amenity) {
    String normalize(String value) =>
        value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');

    return amenities.any((value) => normalize(value) == normalize(amenity));
  }

  /// Builds a venue from one entry of the `venues` array.
  ///
  /// It does not throw for bad field values: each field falls back to `null`
  /// (or the defaults on [VenueSummary]). See the class documentation for the
  /// key lookup order and the parsing rules.
  factory VenueSummary.fromJson(Map<String, dynamic> json) {
    double? toDouble(dynamic value) {
      if (value is num && value.isFinite) return value.toDouble();
      if (value is String) {
        final parsed = double.tryParse(value);
        return parsed != null && parsed.isFinite ? parsed : null;
      }
      return null;
    }

    double? coordinate(dynamic value, double limit) {
      final parsed = toDouble(value);
      return parsed != null && parsed.abs() <= limit ? parsed : null;
    }

    final location = json['location'];
    final locationMap =
        location is Map<String, dynamic> ? location : const <String, dynamic>{};
    final coordinates = json['coordinates'] ?? locationMap['coordinates'];
    final coordinateList = coordinates is List ? coordinates : const [];
    final rawAmenities = json['amenities'];
    final amenities = <String>[];
    if (rawAmenities is List) {
      amenities.addAll(rawAmenities.map((value) => value.toString()));
    } else if (rawAmenities is Map) {
      for (final entry in rawAmenities.entries) {
        if (entry.value == true) {
          amenities.add(entry.key.toString());
        }
      }
    }
    bool? toBool(dynamic value) {
      if (value is bool) return value;
      if (value is num) return value != 0;
      if (value is String) {
        switch (value.trim().toLowerCase()) {
          case 'true':
          case '1':
          case 'yes':
            return true;
          case 'false':
          case '0':
          case 'no':
            return false;
        }
      }
      return null;
    }

    final ecoRoute = json['ecoRoute'];
    final ecoRouteMap =
        ecoRoute is Map<String, dynamic> ? ecoRoute : const <String, dynamic>{};
    final ecoMode = (json['ecoRouteMode'] ??
            json['ecoCommuteMode'] ??
            ecoRouteMap['mode'] ??
            ecoRouteMap['transportMode'] ??
            ecoRouteMap['type'])
        ?.toString();
    final ecoDurationMinutes = () {
      final direct = toDouble(
        json['ecoRouteDurationMinutes'] ?? ecoRouteMap['durationMinutes'],
      );
      if (direct != null) return direct.round();
      final seconds = toDouble(
        json['ecoRouteDurationSeconds'] ?? ecoRouteMap['durationSeconds'],
      );
      return seconds == null ? null : (seconds / 60).round();
    }();
    final ecoCarbonSavedKg = toDouble(
      json['co2SavedKg'] ??
          json['carbonSavedKg'] ??
          json['ecoCarbonSavedKg'] ??
          ecoRouteMap['co2SavedKg'] ??
          ecoRouteMap['carbonSavedKg'] ??
          ecoRouteMap['savingsKg'],
    );

    return VenueSummary(
      id: (json['id'] ?? '').toString(),
      name: (json['name'] ?? 'Unnamed Venue').toString(),
      address: json['address']?.toString(),
      category: json['category']?.toString(),
      avgWifiSpeed:
          toDouble(json['avgWifiSpeed']) ?? toDouble(json['wifiSpeed']),
      avgNoiseLevel:
          toDouble(json['avgNoiseLevel']) ?? toDouble(json['noiseLevel']),
      isOpen: json['isOpen'] is bool ? json['isOpen'] as bool : null,
      avgRating: toDouble(json['avgRating']),
      latitude: coordinate(json['latitude'], 90) ??
          coordinate(json['lat'], 90) ??
          coordinate(locationMap['latitude'], 90) ??
          coordinate(locationMap['lat'], 90) ??
          (coordinateList.length > 1 ? coordinate(coordinateList[1], 90) : null),
      longitude: coordinate(json['longitude'], 180) ??
          coordinate(json['lng'], 180) ??
          coordinate(json['lon'], 180) ??
          coordinate(locationMap['longitude'], 180) ??
          coordinate(locationMap['lng'], 180) ??
          coordinate(locationMap['lon'], 180) ??
          (coordinateList.isNotEmpty ? coordinate(coordinateList[0], 180) : null),
      hasQuietZone: toBool(json['hasQuietZone'] ?? json['quietZone']),
      open24Hours: toBool(json['open24Hours'] ?? json['is24Hours']) ??
          _isRoundTheClock(json['openingHours']),
      hasGigabitWifi:
          toBool(json['hasGigabitWifi'] ?? json['gigabitWifi']),
      hasPowerOutlets:
          toBool(json['hasPowerOutlets'] ?? json['powerOutlets']),
      ecoRouteMode: ecoMode?.trim().isEmpty == true ? null : ecoMode?.trim(),
      ecoRouteDurationMinutes:
          ecoDurationMinutes != null && ecoDurationMinutes > 0
              ? ecoDurationMinutes
              : null,
      ecoCarbonSavedKg: ecoCarbonSavedKg != null && ecoCarbonSavedKg >= 0
          ? ecoCarbonSavedKg
          : null,
      amenities: List<String>.unmodifiable(amenities),
    );
  }

  static bool? _isRoundTheClock(dynamic value) {
    if (value is! String) return null;
    final normalized = value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');
    return const {
      '247',
      'open247',
      '24hours',
      'open24hours',
      '24hoursaday',
      '24hoursaday7daysaweek',
    }.contains(normalized)
        ? true
        : null;
  }

  /// Maps decibel level to WorkSphere noise categories (<50, 50-69, >=70 dB).
  ///
  /// For example `42 dB · Quiet`. Returns `Noise N/A` when [avgNoiseLevel] is
  /// `null`.
  String get noiseLabel {
    final db = avgNoiseLevel;
    if (db == null) return 'Noise N/A';
    final rounded = db.round();
    if (db < 50) return '$rounded dB · Quiet';
    if (db < 70) return '$rounded dB · Moderate';
    return '$rounded dB · Loud';
  }

  /// WiFi speed rounded to whole Mbps, for example `121 Mbps`. Returns
  /// `WiFi N/A` when [avgWifiSpeed] is `null`.
  String get wifiLabel {
    final speed = avgWifiSpeed;
    if (speed == null) return 'WiFi N/A';
    return '${speed.round()} Mbps';
  }

  /// `Open` or `Closed`, or `Hours N/A` when [isOpen] is `null`.
  String get openStatusLabel {
    if (isOpen == null) return 'Hours N/A';
    return isOpen! ? 'Open' : 'Closed';
  }

  /// Whether there is any eco-route data worth showing: a non-empty
  /// [ecoRouteMode], or a [ecoCarbonSavedKg] above zero.
  bool get hasEcoRouteInfo =>
      ecoRouteMode?.trim().isNotEmpty == true ||
      (ecoCarbonSavedKg != null && ecoCarbonSavedKg! > 0);

  /// Short eco-route label such as `Walk 9 min`, or `null` when there is no
  /// [ecoRouteMode].
  ///
  /// Known modes are shown as `Walk`, `Cycle`, `Eco ride`, `Transit` or
  /// `Drive`. Any other mode is title-cased with `-` and `_` turned into
  /// spaces. The duration is added only when [ecoRouteDurationMinutes] is set.
  String? get ecoRouteLabel {
    final mode = ecoRouteMode?.trim();
    if (mode == null || mode.isEmpty) return null;
    final normalized = mode.toLowerCase().replaceAll('_', '-');
    final label = switch (normalized) {
      'walking' || 'walk' => 'Walk',
      'cycling' || 'cycle' || 'bike' || 'bicycle' => 'Cycle',
      'micro-mobility' || 'micromobility' || 'scooter' || 'e-bike' => 'Eco ride',
      'transit' => 'Transit',
      'driving' || 'car' => 'Drive',
      _ => mode
          .replaceAll('-', ' ')
          .replaceAll('_', ' ')
          .split(' ')
          .where((part) => part.isNotEmpty)
          .map((part) => '${part[0].toUpperCase()}${part.substring(1)}')
          .join(' '),
    };
    final minutes = ecoRouteDurationMinutes;
    return minutes == null ? label : '$label $minutes min';
  }

  /// CO2 saving label, or `null` when [ecoCarbonSavedKg] is missing or not
  /// above zero.
  ///
  /// Below 1 kg it is shown in grams (`420 g CO2 saved`); from 1 kg it is shown
  /// in kilograms with one decimal, or none from 10 kg (`2.5 kg CO2 saved`).
  String? get carbonSavedLabel {
    final kg = ecoCarbonSavedKg;
    if (kg == null || kg <= 0) return null;
    final grams = kg * 1000;
    if (grams < 1000) {
      final roundedGrams =
          grams >= 100 ? grams.round().toString() : grams.toStringAsFixed(0);
      return '$roundedGrams g CO2 saved';
    }
    final precision = kg >= 10 ? 0 : 1;
    return '${kg.toStringAsFixed(precision)} kg CO2 saved';
  }
}
