class VenueViewport {
  const VenueViewport({
    required this.south,
    required this.west,
    required this.north,
    required this.east,
  });

  final double south;
  final double west;
  final double north;
  final double east;

  /// Creates a viewport after constraining coordinates to valid map bounds.
  ///
  /// Inverted latitudes (north below south) are swapped. Longitudes are kept
  /// in order, because west greater than east is a valid viewport that crosses
  /// the antimeridian. Throws an [ArgumentError] if any coordinate is NaN or
  /// infinite, since clamping cannot turn those into a real location.
  factory VenueViewport.fromBounds({
    required double south,
    required double west,
    required double north,
    required double east,
  }) {
    final viewport = tryFromBounds(
      south: south,
      west: west,
      north: north,
      east: east,
    );
    if (viewport == null) {
      throw ArgumentError(
        'Viewport bounds must be finite numbers, got '
        'south: $south, west: $west, north: $north, east: $east',
      );
    }
    return viewport;
  }

  /// Like [VenueViewport.fromBounds], but returns null instead of throwing
  /// when any coordinate is missing, NaN or infinite, so callers reading
  /// bounds from a map or a network response can skip a malformed viewport.
  static VenueViewport? tryFromBounds({
    required double? south,
    required double? west,
    required double? north,
    required double? east,
  }) {
    if (south == null ||
        west == null ||
        north == null ||
        east == null ||
        !south.isFinite ||
        !west.isFinite ||
        !north.isFinite ||
        !east.isFinite) {
      return null;
    }
    final low = south <= north ? south : north;
    final high = south <= north ? north : south;
    return VenueViewport(
      south: low.clamp(-90.0, 90.0).toDouble(),
      west: west.clamp(-180.0, 180.0).toDouble(),
      north: high.clamp(-90.0, 90.0).toDouble(),
      east: east.clamp(-180.0, 180.0).toDouble(),
    );
  }

  Map<String, String> toQueryParameters() => <String, String>{
        'minLat': '$south',
        'minLng': '$west',
        'maxLat': '$north',
        'maxLng': '$east',
      };

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is VenueViewport &&
          south == other.south &&
          west == other.west &&
          north == other.north &&
          east == other.east;

  @override
  int get hashCode => Object.hash(south, west, north, east);
}
