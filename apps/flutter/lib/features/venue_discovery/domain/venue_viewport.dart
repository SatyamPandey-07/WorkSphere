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
  factory VenueViewport.fromBounds({
    required double south,
    required double west,
    required double north,
    required double east,
  }) {
    return VenueViewport(
      south: south.clamp(-90.0, 90.0).toDouble(),
      west: west.clamp(-180.0, 180.0).toDouble(),
      north: north.clamp(-90.0, 90.0).toDouble(),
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
