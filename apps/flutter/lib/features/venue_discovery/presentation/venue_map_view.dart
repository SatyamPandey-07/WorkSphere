import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:maplibre_gl/maplibre_gl.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';
import 'package:worksphere_app/features/venue_discovery/data/venue_discovery_repository.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_viewport.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_amenity_filter_controller.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_map_controller.dart';

const String _defaultMapStyle =
    'https://tiles.openfreemap.org/styles/liberty';

class VenueMapView extends StatefulWidget {
  const VenueMapView({
    super.key,
    required this.repository,
    required this.amenityFilterController,
    this.category,
    this.onVenueTap,
    this.onReserveTap,
    this.styleUrl = const String.fromEnvironment(
      'WORKSPHERE_MAP_STYLE_URL',
      defaultValue: _defaultMapStyle,
    ),
    this.debounceDuration = const Duration(milliseconds: 350),
    this.connectivity,
  });

  final VenueDiscoveryRepository repository;
  final VenueAmenityFilterController amenityFilterController;
  final String? category;
  final ValueChanged<VenueSummary>? onVenueTap;
  final ValueChanged<VenueSummary>? onReserveTap;
  final String styleUrl;
  final Duration debounceDuration;
  final BookingConnectivity? connectivity;

  @override
  State<VenueMapView> createState() => _VenueMapViewState();
}

class _VenueMapViewState extends State<VenueMapView> {
  late VenueMapController _venueMapController;
  MapLibreMapController? _mapController;
  VenueViewport? _visibleViewport;
  String? _mapError;
  String? _lastFittedVenueIds;
  StreamSubscription<bool>? _connectivitySubscription;
  bool _isOnline = true;

  @override
  void initState() {
    super.initState();
    widget.amenityFilterController.addListener(_onAmenityFiltersChanged);
    _createVenueMapController();
    _bindConnectivity();
  }

  void _bindConnectivity() {
    _connectivitySubscription?.cancel();
    final connectivity = widget.connectivity;
    if (connectivity == null) {
      _isOnline = true;
      return;
    }
    _isOnline = connectivity.isOnline;
    _connectivitySubscription = connectivity.onStatusChanged.listen((online) {
      if (!mounted) return;
      setState(() => _isOnline = online);
    });
  }

  void _createVenueMapController() {
    _venueMapController = VenueMapController(
      debounceDuration: widget.debounceDuration,
      fetchVenues: (viewport) => widget.repository.fetchVenuesInViewport(
        viewport: viewport,
        category: widget.category,
      ),
    )..addListener(_onVenueMapChanged);
  }

  @override
  void didUpdateWidget(covariant VenueMapView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.repository != widget.repository ||
        oldWidget.category != widget.category ||
        oldWidget.debounceDuration != widget.debounceDuration) {
      final previousZoom = _venueMapController.zoom;
      _venueMapController
        ..removeListener(_onVenueMapChanged)
        ..dispose();
      _createVenueMapController();
      final viewport = _visibleViewport;
      _lastFittedVenueIds = null;
      if (viewport != null) {
        _venueMapController.updateViewport(
          viewport,
          zoom: previousZoom,
        );
      }
    }
    if (oldWidget.amenityFilterController != widget.amenityFilterController) {
      oldWidget.amenityFilterController
          .removeListener(_onAmenityFiltersChanged);
      widget.amenityFilterController.addListener(_onAmenityFiltersChanged);
      _lastFittedVenueIds = null;
      _fitFilteredVenues();
    }
    if (oldWidget.connectivity != widget.connectivity) {
      _bindConnectivity();
    }
  }

  void _onVenueMapChanged() {
    if (mounted) {
      final selected = _venueMapController.selectedVenues;
      if (selected.isNotEmpty &&
          !selected.every((venue) =>
              _venueMapController.venues.any((v) => v.id == venue.id))) {
        _venueMapController.clearSelection();
      }
      setState(() {});
      _fitFilteredVenues();
    }
  }

  void _onAmenityFiltersChanged() {
    if (mounted) {
      final selected = _venueMapController.selectedVenues;
      final visible = widget.amenityFilterController
          .filterVenues(_venueMapController.venues);
      if (selected.isNotEmpty &&
          !selected.every((venue) => visible.any((v) => v.id == venue.id))) {
        _venueMapController.clearSelection();
      }
      setState(() {});
      _fitFilteredVenues();
    }
  }

  void _fitFilteredVenues() {
    final mapController = _mapController;
    if (mapController == null) return;

    final visibleVenues = widget.amenityFilterController
        .filterVenues(_venueMapController.venues);
    final venueLocations = visibleVenues
        .map((venue) => '${venue.id}:${venue.latitude}:${venue.longitude}')
        .join('\u0000');
    if (venueLocations == _lastFittedVenueIds) return;
    _lastFittedVenueIds = venueLocations;

    _venueMapController.fitBoundsForVenues(
      visibleVenues,
      animateCamera: (bounds) {
        unawaited(
          mapController.animateCamera(
            CameraUpdate.newLatLngBounds(
              LatLngBounds(
                southwest: LatLng(bounds.south, bounds.west),
                northeast: LatLng(bounds.north, bounds.east),
              ),
              left: 48,
              top: 48,
              right: 48,
              bottom: 48,
            ),
          ),
        );
      },
    );
  }

  void _onMapCreated(MapLibreMapController mapController) {
    _mapController = mapController;
    _refreshVisibleViewport();
    _fitFilteredVenues();
  }

  Future<void> _refreshVisibleViewport() async {
    final mapController = _mapController;
    if (!mounted || mapController == null) {
      return;
    }

    try {
      final bounds = await mapController.getVisibleRegion();
      final camera = mapController.cameraPosition;
      if (!mounted || mapController != _mapController) {
        return;
      }
      final viewport = VenueViewport.tryFromBounds(
        south: bounds.southwest.latitude,
        west: bounds.southwest.longitude,
        north: bounds.northeast.latitude,
        east: bounds.northeast.longitude,
      );
      if (viewport == null) {
        setState(() {
          _mapError = 'Unable to read the visible map area.';
        });
        return;
      }
      setState(() {
        _visibleViewport = viewport;
        _mapError = null;
      });
      _venueMapController.updateViewport(viewport, zoom: camera?.zoom ?? 12.0);
    } catch (_) {
      if (mounted) {
        setState(() {
          _mapError = 'Unable to read the visible map area.';
        });
      }
    }
  }

  void _selectCluster(VenueMapCluster cluster) {
    if (cluster.isCluster) {
      _venueMapController.selectCluster(cluster.venues);
    } else {
      _venueMapController.selectVenue(cluster.venues.single);
    }
  }

  void _openVenue(VenueSummary venue, {required bool reserve}) {
    final callback = reserve ? widget.onReserveTap : widget.onVenueTap;
    if (callback == null) return;
    _venueMapController.clearSelection();
    callback(venue);
  }

  @override
  void dispose() {
    _connectivitySubscription?.cancel();
    _mapController = null;
    widget.amenityFilterController.removeListener(_onAmenityFiltersChanged);
    _venueMapController
      ..removeListener(_onVenueMapChanged)
      ..dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (widget.styleUrl.trim().isEmpty) {
      return const _MapUnavailable(
        message: 'Map configuration is unavailable. Please try again later.',
      );
    }

    return Stack(
      fit: StackFit.expand,
      children: [
        MapLibreMap(
          styleString: widget.styleUrl,
          initialCameraPosition: const CameraPosition(
            target: LatLng(20, 0),
            zoom: 2,
          ),
          onMapCreated: _onMapCreated,
          onCameraIdle: _refreshVisibleViewport,
          onMapClick: (_, __) => _venueMapController.clearSelection(),
          compassEnabled: true,
          rotateGesturesEnabled: true,
          tiltGesturesEnabled: false,
          zoomGesturesEnabled: true,
          scrollGesturesEnabled: true,
        ),
        if (_visibleViewport case final viewport?)
          LayoutBuilder(
            builder: (context, constraints) {
              return Stack(
                children: [
                  for (final cluster in VenueMapController.clusterVenues(
                    widget.amenityFilterController
                        .filterVenues(_venueMapController.venues),
                    zoom: _venueMapController.zoom,
                  ))
                    _buildClusterMarker(cluster, viewport, constraints.biggest),
                ],
              );
            },
          ),
        if (_venueMapController.hasSelection)
          Positioned(
            left: 12,
            right: 12,
            bottom: 12,
            child: _VenuePreviewSheet(
              venues: _venueMapController.selectedVenues,
              onClose: _venueMapController.clearSelection,
              onDetails: widget.onVenueTap == null
                  ? null
                  : (venue) => _openVenue(venue, reserve: false),
              onReserve: widget.onReserveTap == null
                  ? null
                  : (venue) => _openVenue(venue, reserve: true),
            ),
          ),
        Positioned(
          top: 12,
          left: 12,
          right: 12,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              if (!_isOnline)
                Card(
                  key: const Key('venue_map_offline_banner'),
                  color: Theme.of(context).colorScheme.surfaceContainerHighest,
                  child: const Padding(
                    padding: EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    child: Row(
                      children: [
                        Icon(Icons.wifi_off, size: 18),
                        SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            'You are offline. Showing cached map view.',
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              _buildMapStatus(),
            ],
          ),
        ),
        if (_venueMapController.hasPendingViewportSearch &&
            !_venueMapController.isLoading)
          Positioned(
            left: 0,
            right: 0,
            bottom: _venueMapController.hasSelection ? 280 : 24,
            child: Center(
              child: Semantics(
                button: true,
                label: 'Search this area',
                child: FilledButton.icon(
                  onPressed: _venueMapController.searchThisArea,
                  icon: const Icon(Icons.search),
                  label: const Text('Search this area'),
                ),
              ),
            ),
          ),
      ],
    );
  }

  Widget _buildClusterMarker(
    VenueMapCluster cluster,
    VenueViewport viewport,
    Size size,
  ) {
    final position = _screenPosition(
      latitude: cluster.latitude,
      longitude: cluster.longitude,
      viewport: viewport,
      size: size,
    );
    if (position == null) {
      return const SizedBox.shrink();
    }

    final selectedIds =
        _venueMapController.selectedVenues.map((v) => v.id).toSet();
    final isSelected =
        cluster.venues.any((venue) => selectedIds.contains(venue.id));

    return Positioned(
      left: position.dx - 22,
      top: position.dy - 22,
      child: Semantics(
        button: true,
        label: cluster.isCluster
            ? '${cluster.venues.length} venues in this area'
            : cluster.venues.single.name,
        child: GestureDetector(
          onTap: () => _selectCluster(cluster),
          child: Container(
            constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
            padding: const EdgeInsets.symmetric(horizontal: 10),
            decoration: BoxDecoration(
              color: isSelected || cluster.isCluster
                  ? Theme.of(context).colorScheme.primary
                  : Theme.of(context).colorScheme.surface,
              borderRadius: BorderRadius.circular(24),
              border: Border.all(
                color: Theme.of(context).colorScheme.primary,
                width: isSelected ? 4 : 2,
              ),
              boxShadow: const [
                BoxShadow(color: Colors.black26, blurRadius: 6),
              ],
            ),
            alignment: Alignment.center,
            child: cluster.isCluster
                ? Text(
                    '${cluster.venues.length}',
                    style: TextStyle(
                      color: Theme.of(context).colorScheme.onPrimary,
                      fontWeight: FontWeight.bold,
                    ),
                  )
                : Icon(
                    Icons.location_on,
                    color: isSelected
                        ? Theme.of(context).colorScheme.onPrimary
                        : Theme.of(context).colorScheme.primary,
                  ),
          ),
        ),
      ),
    );
  }

  Widget _buildMapStatus() {
    if (_mapError != null) {
      return _MapStatusCard(
        message: _mapError!,
        actionLabel: 'Retry',
        onAction: _refreshVisibleViewport,
      );
    }
    if (_venueMapController.isLoading) {
      return const _MapStatusCard(
        message: 'Loading venues in this areaâ€¦',
        showProgress: true,
      );
    }
    if (_venueMapController.errorMessage != null) {
      return _MapStatusCard(
        message: _venueMapController.errorMessage!,
        actionLabel: 'Retry',
        onAction: _venueMapController.refreshNow,
      );
    }
    if (_visibleViewport != null &&
        widget.amenityFilterController
            .filterVenues(_venueMapController.venues)
            .isEmpty) {
      final hasActiveFilters =
          widget.amenityFilterController.hasActiveFilters;
      return _MapStatusCard(
        message: hasActiveFilters
            ? 'No venues match your active filters.'
            : 'No venues found in this area.',
        actionLabel: hasActiveFilters ? 'Clear filters' : null,
        onAction: hasActiveFilters
            ? () => widget.amenityFilterController.clear()
            : null,
      );
    }
    return const SizedBox.shrink();
  }

  Offset? _screenPosition({
    required double latitude,
    required double longitude,
    required VenueViewport viewport,
    required Size size,
  }) {
    final west = _mercatorX(viewport.west);
    var east = _mercatorX(viewport.east);
    var pointX = _mercatorX(longitude);
    if (east < west) {
      east += 1;
    }
    if (pointX < west) {
      pointX += 1;
    }

    final north = _mercatorY(viewport.north);
    final south = _mercatorY(viewport.south);
    final pointY = _mercatorY(latitude);
    final width = east - west;
    final height = south - north;
    if (width <= 0 || height <= 0) {
      return null;
    }

    final x = (pointX - west) / width * size.width;
    final y = (pointY - north) / height * size.height;
    if (x < 0 || x > size.width || y < 0 || y > size.height) {
      return null;
    }
    return Offset(x, y);
  }

  double _mercatorX(double longitude) => (longitude + 180) / 360;

  double _mercatorY(double latitude) {
    final safeLatitude = latitude.clamp(-85.0511, 85.0511);
    final sinLatitude = math.sin(safeLatitude * math.pi / 180);
    return 0.5 -
        math.log((1 + sinLatitude) / (1 - sinLatitude)) / (4 * math.pi);
  }
}

class _VenuePreviewSheet extends StatelessWidget {
  const _VenuePreviewSheet({
    required this.venues,
    required this.onClose,
    this.onDetails,
    this.onReserve,
  });

  final List<VenueSummary> venues;
  final VoidCallback onClose;
  final ValueChanged<VenueSummary>? onDetails;
  final ValueChanged<VenueSummary>? onReserve;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      top: false,
      child: Card(
        key: const Key('venue_map_preview'),
        elevation: 8,
        clipBehavior: Clip.antiAlias,
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 270),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(12, 8, 4, 0),
                child: Row(
                  children: [
                    Expanded(
                      child: Text(
                        venues.length > 1
                            ? '${venues.length} nearby venues'
                            : 'Venue preview',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                    ),
                    IconButton(
                      key: const Key('venue_map_preview_close'),
                      tooltip: 'Close venue preview',
                      onPressed: onClose,
                      icon: const Icon(Icons.close),
                    ),
                  ],
                ),
              ),
              Flexible(
                child: ListView.builder(
                  shrinkWrap: true,
                  itemCount: venues.length,
                  itemBuilder: (context, index) {
                    final venue = venues[index];
                    return Padding(
                      padding: const EdgeInsets.fromLTRB(12, 4, 12, 8),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(venue.name,
                              style: Theme.of(context).textTheme.titleSmall),
                          Text(
                            [
                              if (venue.address?.isNotEmpty == true) venue.address!,
                              venue.openStatusLabel,
                              venue.wifiLabel,
                              venue.noiseLabel,
                            ].join(' Â· '),
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                          ),
                          const SizedBox(height: 4),
                          Wrap(
                            spacing: 8,
                            children: [
                              TextButton(
                                onPressed: onDetails == null
                                    ? null
                                    : () => onDetails!(venue),
                                child: const Text('View Details'),
                              ),
                              FilledButton.tonal(
                                onPressed: onReserve == null
                                    ? null
                                    : () => onReserve!(venue),
                                child: const Text('Reserve'),
                              ),
                            ],
                          ),
                        ],
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _MapStatusCard extends StatelessWidget {
  const _MapStatusCard({
    required this.message,
    this.showProgress = false,
    this.actionLabel,
    this.onAction,
  });

  final String message;
  final bool showProgress;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(
          children: [
            if (showProgress) ...[
              const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
              const SizedBox(width: 12),
            ],
            Expanded(child: Text(message)),
            if (actionLabel != null && onAction != null)
              TextButton(onPressed: onAction, child: Text(actionLabel!)),
          ],
        ),
      ),
    );
  }
}

class _MapUnavailable extends StatelessWidget {
  const _MapUnavailable({required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.map_outlined, size: 40),
            const SizedBox(height: 12),
            Text(message, textAlign: TextAlign.center),
          ],
        ),
      ),
    );
  }
}
