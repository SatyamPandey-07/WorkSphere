/// Lightweight venue model parsed from `GET /api/venues`.
class VenueSummary {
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
    this.hasGigabitWifi,
    this.hasPowerOutlets,
    this.ecoRouteMode,
    this.ecoRouteDurationMinutes,
    this.ecoCarbonSavedKg,
    this.amenities = const [],
  });

  final String id;
  final String name;
  final String? address;
  final String? category;
  final double? avgWifiSpeed;
  final double? avgNoiseLevel;
  final bool? isOpen;
  final double? avgRating;
  final double? latitude;
  final double? longitude;
  final bool? hasQuietZone;
  final bool? hasGigabitWifi;
  final bool? hasPowerOutlets;
  /// Eco-route mode from routing metadata (e.g. walking, cycling).
  final String? ecoRouteMode;
  /// Estimated eco-route duration in minutes.
  final int? ecoRouteDurationMinutes;
  /// Estimated CO2 saved vs driving, in kg.
  final double? ecoCarbonSavedKg;
  final List<String> amenities;

  bool hasAmenityLabel(String amenity) {
    String normalize(String value) =>
        value.toLowerCase().replaceAll(RegExp(r'[^a-z0-9]'), '');

    return amenities.any((value) => normalize(value) == normalize(amenity));
  }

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

  /// Maps decibel level to WorkSphere noise categories (<50, 50-69, >=70 dB).
  String get noiseLabel {
    final db = avgNoiseLevel;
    if (db == null) return 'Noise N/A';
    final rounded = db.round();
    if (db < 50) return '$rounded dB · Quiet';
    if (db < 70) return '$rounded dB · Moderate';
    return '$rounded dB · Loud';
  }

  String get wifiLabel {
    final speed = avgWifiSpeed;
    if (speed == null) return 'WiFi N/A';
    return '${speed.round()} Mbps';
  }

  String get openStatusLabel {
    if (isOpen == null) return 'Hours N/A';
    return isOpen! ? 'Open' : 'Closed';
  }

  bool get hasEcoRouteInfo =>
      ecoRouteMode?.trim().isNotEmpty == true ||
      (ecoCarbonSavedKg != null && ecoCarbonSavedKg! > 0);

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
