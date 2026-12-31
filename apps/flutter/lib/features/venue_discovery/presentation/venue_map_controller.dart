import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_viewport.dart';

typedef VenueViewportFetcher = Future<List<VenueSummary>> Function(
  VenueViewport viewport,
);

class VenueMapCluster {
  const VenueMapCluster({
    required this.id,
    required this.venues,
    required this.latitude,
    required this.longitude,
  });

  final String id;
  final List<VenueSummary> venues;
  final double latitude;
  final double longitude;

  bool get isCluster => venues.length > 1;
}

class VenueMapController extends ChangeNotifier {
  VenueMapController({
    required VenueViewportFetcher fetchVenues,
    this.debounceDuration = const Duration(milliseconds: 350),
    this.minimumPanFraction = 0.25,
    this.minimumViewportScaleChange = 0.2,
    this.minimumZoomChange = 0.5,
  }) : _fetchVenues = fetchVenues;

  final VenueViewportFetcher _fetchVenues;
  final Duration debounceDuration;
  final double minimumPanFraction;
  final double minimumViewportScaleChange;
  final double minimumZoomChange;

  Timer? _debounceTimer;
  VenueViewport? _viewport;
  VenueViewport? _lastFetchedViewport;
  double _zoom = 2;
  double? _lastFetchedZoom;
  List<VenueSummary> _venues = const [];
  List<VenueSummary> _selectedVenues = const [];
  bool _isLoading = false;
  String? _errorMessage;
  int _requestGeneration = 0;
  bool _initialFetchStarted = false;
  bool _disposed = false;

  VenueViewport? get viewport => _viewport;
  double get zoom => _zoom;
  List<VenueSummary> get venues => List.unmodifiable(_venues);
  List<VenueSummary> get selectedVenues => List.unmodifiable(_selectedVenues);
  bool get isLoading => _isLoading;
  String? get errorMessage => _errorMessage;
  bool get hasSelection => _selectedVenues.isNotEmpty;
  bool get hasPendingViewportSearch => _hasPendingViewportSearch;

  bool _hasPendingViewportSearch = false;

  List<VenueMapCluster> get clusters => clusterVenues(_venues, zoom: _zoom);

  /// Fits a camera to valid venue coordinates and returns the padded bounds.
  /// A null result means there is no usable location to display.
  VenueViewport? fitBoundsForVenues(
    Iterable<VenueSummary> venues, {
    required ValueChanged<VenueViewport> animateCamera,
  }) {
    final locatedVenues = venues.where((venue) {
      final latitude = venue.latitude;
      final longitude = venue.longitude;
      return latitude != null &&
          longitude != null &&
          latitude.isFinite &&
          longitude.isFinite &&
          latitude >= -85.0511 &&
          latitude <= 85.0511 &&
          longitude >= -180 &&
          longitude <= 180;
    }).toList(growable: false);
    if (locatedVenues.isEmpty) return null;

    final latitudes = locatedVenues.map((venue) => venue.latitude!);
    final longitudes = locatedVenues.map((venue) => venue.longitude!);
    final south = latitudes.reduce((a, b) => math.min(a, b).toDouble());
    final north = latitudes.reduce((a, b) => math.max(a, b).toDouble());
    final west = longitudes.reduce((a, b) => math.min(a, b).toDouble());
    final east = longitudes.reduce((a, b) => math.max(a, b).toDouble());
    final latitudePadding = math.max((north - south) * 0.1, 0.01);
    final longitudePadding = math.max((east - west) * 0.1, 0.01);
    final bounds = VenueViewport.fromBounds(
      south: math.max(-85.0511, south - latitudePadding).toDouble(),
      west: west - longitudePadding,
      north: math.min(85.0511, north + latitudePadding).toDouble(),
      east: east + longitudePadding,
    );

    animateCamera(bounds);
    return bounds;
  }

  void updateViewport(VenueViewport viewport, {required double zoom}) {
    if (_disposed) {
      return;
    }
    _viewport = viewport;
    _zoom = zoom;
    _debounceTimer?.cancel();
    if (_lastFetchedViewport == null) {
      if (!_initialFetchStarted) {
        _debounceTimer = Timer(debounceDuration, () {
          _debounceTimer = null;
          if (_lastFetchedViewport == null && !_initialFetchStarted) {
            unawaited(_loadViewport(_viewport ?? viewport, zoom: _zoom));
          }
        });
      }
      _notifyIfAlive();
      return;
    }

    _updatePendingViewportSearch();
    _notifyIfAlive();
  }

  Future<void> refreshNow() async {
    if (_disposed || _viewport == null) {
      return;
    }
    _debounceTimer?.cancel();
    _debounceTimer = null;
    await _loadViewport(_viewport!, zoom: _zoom);
  }

  Future<void> searchThisArea() => refreshNow();

  Future<void> _loadViewport(
    VenueViewport viewport, {
    required double zoom,
  }) async {
    if (_lastFetchedViewport == null) {
      _initialFetchStarted = true;
    }
    final generation = ++_requestGeneration;
    _isLoading = true;
    _errorMessage = null;
    _notifyIfAlive();

    try {
      final venues = await _fetchVenues(viewport);
      if (_disposed || generation != _requestGeneration) {
        return;
      }
      _venues = venues;
      _isLoading = false;
      _errorMessage = null;
      _lastFetchedViewport = viewport;
      _lastFetchedZoom = zoom;
      _updatePendingViewportSearch();
    } catch (_) {
      if (_disposed || generation != _requestGeneration) {
        return;
      }
      _isLoading = false;
      _errorMessage = 'Unable to load venues in this area. Please try again.';
    }
    _notifyIfAlive();
  }

  void _updatePendingViewportSearch() {
    final fetchedViewport = _lastFetchedViewport;
    if (fetchedViewport == null) {
      _hasPendingViewportSearch = false;
      return;
    }

    _hasPendingViewportSearch = _hasMeaningfulViewportDrift(
      fetchedViewport,
      _viewport!,
      fetchedZoom: _lastFetchedZoom ?? _zoom,
      currentZoom: _zoom,
    );
  }

  bool _hasMeaningfulViewportDrift(
    VenueViewport fetched,
    VenueViewport current, {
    required double fetchedZoom,
    required double currentZoom,
  }) {
    if ((currentZoom - fetchedZoom).abs() >= minimumZoomChange) {
      return true;
    }

    final fetchedWidth = _longitudeSpan(fetched);
    final currentWidth = _longitudeSpan(current);
    final fetchedHeight = fetched.north - fetched.south;
    final currentHeight = current.north - current.south;
    if (_relativeChange(fetchedWidth, currentWidth) >=
            minimumViewportScaleChange ||
        _relativeChange(fetchedHeight, currentHeight) >=
            minimumViewportScaleChange) {
      return true;
    }

    final horizontalDrift = _longitudeDistance(
      _longitudeCenter(fetched),
      _longitudeCenter(current),
    );
    final verticalDrift = (_latitudeCenter(fetched) - _latitudeCenter(current))
        .abs();
    final normalizedHorizontalDrift = fetchedWidth == 0
        ? 0
        : horizontalDrift / fetchedWidth;
    final normalizedVerticalDrift = fetchedHeight == 0
        ? 0
        : verticalDrift / fetchedHeight;
    return normalizedHorizontalDrift >= minimumPanFraction ||
        normalizedVerticalDrift >= minimumPanFraction;
  }

  double _longitudeSpan(VenueViewport viewport) {
    final span = viewport.east - viewport.west;
    return span >= 0 ? span : span + 360;
  }

  double _longitudeCenter(VenueViewport viewport) {
    final center = viewport.west + _longitudeSpan(viewport) / 2;
    return ((center + 180) % 360) - 180;
  }

  double _longitudeDistance(double first, double second) {
    final distance = (first - second).abs();
    return math.min(distance, 360 - distance).toDouble();
  }

  double _latitudeCenter(VenueViewport viewport) =>
      (viewport.south + viewport.north) / 2;

  double _relativeChange(double baseline, double current) {
    if (baseline == 0) {
      return current == 0 ? 0 : double.infinity;
    }
    return (current - baseline).abs() / baseline.abs();
  }

  void selectVenue(VenueSummary venue) {
    if (_disposed) {
      return;
    }
    _selectedVenues = <VenueSummary>[venue];
    notifyListeners();
  }

  void selectCluster(Iterable<VenueSummary> venues) {
    if (_disposed) {
      return;
    }
    _selectedVenues = List<VenueSummary>.unmodifiable(venues);
    notifyListeners();
  }

  void clearSelection() {
    if (_disposed || _selectedVenues.isEmpty) {
      return;
    }
    _selectedVenues = const [];
    notifyListeners();
  }

  static List<VenueMapCluster> clusterVenues(
    Iterable<VenueSummary> venues, {
    required double zoom,
    double cellSize = 52,
  }) {
    final groups = <String, List<VenueSummary>>{};
    final scale = 256 * math.pow(2, zoom);

    for (final venue in venues) {
      final latitude = venue.latitude;
      final longitude = venue.longitude;
      if (latitude == null ||
          longitude == null ||
          latitude < -85.0511 ||
          latitude > 85.0511 ||
          longitude < -180 ||
          longitude > 180) {
        continue;
      }

      final sinLatitude = math.sin(latitude * math.pi / 180);
      final worldX = (longitude + 180) / 360 * scale;
      final worldY = (0.5 -
              math.log((1 + sinLatitude) / (1 - sinLatitude)) /
                  (4 * math.pi)) *
          scale;
      final pointX = worldX / cellSize;
      final pointY = worldY / cellSize;
      final axialQ = math.sqrt(3) / 3 * pointX - pointY / 3;
      final axialR = 2 / 3 * pointY;
      final cubeX = axialQ;
      final cubeZ = axialR;
      final cubeY = -cubeX - cubeZ;
      var roundedX = cubeX.round();
      var roundedY = cubeY.round();
      var roundedZ = cubeZ.round();
      final xDifference = (roundedX - cubeX).abs();
      final yDifference = (roundedY - cubeY).abs();
      final zDifference = (roundedZ - cubeZ).abs();
      if (xDifference > yDifference && xDifference > zDifference) {
        roundedX = -roundedY - roundedZ;
      } else if (yDifference > zDifference) {
        roundedY = -roundedX - roundedZ;
      } else {
        roundedZ = -roundedX - roundedY;
      }
      final key = '$roundedX:$roundedZ';
      groups.putIfAbsent(key, () => <VenueSummary>[]).add(venue);
    }

    return groups.entries.map((entry) {
      final members = List<VenueSummary>.unmodifiable(entry.value);
      final latitude = members
              .map((venue) => venue.latitude!)
              .reduce((a, b) => a + b) /
          members.length;
      final longitude = members
              .map((venue) => venue.longitude!)
              .reduce((a, b) => a + b) /
          members.length;
      return VenueMapCluster(
        id: entry.key,
        venues: members,
        latitude: latitude,
        longitude: longitude,
      );
    }).toList(growable: false);
  }

  void _notifyIfAlive() {
    if (!_disposed) {
      notifyListeners();
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _requestGeneration++;
    _debounceTimer?.cancel();
    _debounceTimer = null;
    super.dispose();
  }
}
