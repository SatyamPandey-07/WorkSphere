import 'dart:math';

/// Same stop categories as the web `ItineraryTimeline` component.
enum StopCategory { coffee, desk, lounge }

/// One workspace stop in a day plan.
class ItineraryStop {
  const ItineraryStop({
    required this.id,
    required this.venueName,
    required this.category,
    required this.startMinutes,
    required this.endMinutes,
    this.latitude,
    this.longitude,
    this.bookingId,
    this.bookingStatus,
  });

  final String id;
  final String venueName;
  final StopCategory category;

  /// Minutes after midnight.
  final int startMinutes;
  final int endMinutes;

  final double? latitude;
  final double? longitude;

  /// Set only for stops imported from `GET /api/bookings`.
  final String? bookingId;

  /// Server `BookingStatus` value, or null when the stop is not booked.
  final String? bookingStatus;

  bool get isCancelled => bookingStatus?.startsWith('CANCELLED') ?? false;

  String get bookingLabel => switch (bookingStatus) {
    null => 'Not booked',
    'CONFIRMED' => 'Confirmed',
    'PENDING' => 'Pending',
    'CHECKED_IN' => 'Checked in',
    'COMPLETED' => 'Completed',
    'CANCELLED' => 'Cancelled',
    'CANCELLED_BY_OPERATOR' => 'Cancelled by venue',
    final other => other,
  };

  String get timeSlot =>
      '${formatMinutes(startMinutes)} - ${formatMinutes(endMinutes)}';

  ItineraryStop copyWith({
    int? startMinutes,
    int? endMinutes,
    String? bookingStatus,
  }) {
    return ItineraryStop(
      id: id,
      venueName: venueName,
      category: category,
      startMinutes: startMinutes ?? this.startMinutes,
      endMinutes: endMinutes ?? this.endMinutes,
      latitude: latitude,
      longitude: longitude,
      bookingId: bookingId,
      bookingStatus: bookingStatus ?? this.bookingStatus,
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
    'id': id,
    'venueName': venueName,
    'category': category.name,
    'startMinutes': startMinutes,
    'endMinutes': endMinutes,
    'latitude': latitude,
    'longitude': longitude,
    'bookingId': bookingId,
    'bookingStatus': bookingStatus,
  };

  factory ItineraryStop.fromJson(Map<String, dynamic> json) {
    return ItineraryStop(
      id: json['id'] as String,
      venueName: json['venueName'] as String,
      category: StopCategory.values.byName(json['category'] as String),
      startMinutes: json['startMinutes'] as int,
      endMinutes: json['endMinutes'] as int,
      latitude: (json['latitude'] as num?)?.toDouble(),
      longitude: (json['longitude'] as num?)?.toDouble(),
      bookingId: json['bookingId'] as String?,
      bookingStatus: json['bookingStatus'] as String?,
    );
  }
}

String formatMinutes(int minutes) {
  final hour = (minutes ~/ 60).toString().padLeft(2, '0');
  final minute = (minutes % 60).toString().padLeft(2, '0');
  return '$hour:$minute';
}

StopCategory categoryForVenue(String? venueCategory) {
  final value = venueCategory?.toLowerCase() ?? '';
  if (value.contains('cafe') || value.contains('coffee')) {
    return StopCategory.coffee;
  }
  if (value.contains('cowork')) return StopCategory.desk;
  return StopCategory.lounge;
}

/// Walking time between two stops from their straight-line distance at 5 km/h.
///
/// Returns null when either stop has no coordinates. This is an estimate, not
/// a routed travel time.
int? estimateWalkingMinutes(ItineraryStop from, ItineraryStop to) {
  final lat1 = from.latitude, lon1 = from.longitude;
  final lat2 = to.latitude, lon2 = to.longitude;
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return null;

  double radians(double degrees) => degrees * pi / 180;
  final a =
      pow(sin(radians(lat2 - lat1) / 2), 2) +
      cos(radians(lat1)) *
          cos(radians(lat2)) *
          pow(sin(radians(lon2 - lon1) / 2), 2);
  final metres = 2 * 6371000 * asin(min(1, sqrt(a)));
  return (metres / (5000 / 60)).ceil();
}
