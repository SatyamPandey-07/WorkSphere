import 'package:flutter/material.dart';

/// Result status when attempting to resolve the user's current location.
enum LocationLookupStatus {
  success,
  permissionDenied,
  unavailable,
}

class LocationLookupResult {
  const LocationLookupResult({
    required this.status,
    this.latitude,
    this.longitude,
  });

  const LocationLookupResult.success({
    required double latitude,
    required double longitude,
  }) : this(
          status: LocationLookupStatus.success,
          latitude: latitude,
          longitude: longitude,
        );

  const LocationLookupResult.permissionDenied()
      : this(status: LocationLookupStatus.permissionDenied);

  const LocationLookupResult.unavailable()
      : this(status: LocationLookupStatus.unavailable);

  final LocationLookupStatus status;
  final double? latitude;
  final double? longitude;
}

typedef LocationResolver = Future<LocationLookupResult> Function();
typedef RecenterCameraCallback = Future<void> Function(
  double latitude,
  double longitude,
);

/// Floating "My Location" button for VenueMapView that recenters the map
/// camera via VenueMapController and reports permission/availability errors
/// gracefully using a SnackBar.
class MyLocationButton extends StatefulWidget {
  const MyLocationButton({
    super.key,
    required this.resolveLocation,
    required this.onRecenter,
    this.tooltip = 'My Location',
  });

  final LocationResolver resolveLocation;
  final RecenterCameraCallback onRecenter;
  final String tooltip;

  @override
  State<MyLocationButton> createState() => _MyLocationButtonState();
}

class _MyLocationButtonState extends State<MyLocationButton> {
  bool _isLoading = false;

  void _showSnackBar(String message) {
    if (!mounted) return;
    final messenger = ScaffoldMessenger.maybeOf(context);
    if (messenger == null) return;
    messenger
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(message),
          behavior: SnackBarBehavior.floating,
        ),
      );
  }

  Future<void> _handlePressed() async {
    if (_isLoading) return;
    setState(() => _isLoading = true);

    try {
      final result = await widget.resolveLocation();
      if (!mounted) return;

      switch (result.status) {
        case LocationLookupStatus.success:
          final lat = result.latitude;
          final lng = result.longitude;
          if (lat == null || lng == null) {
            _showSnackBar('Current location is unavailable.');
            return;
          }
          await widget.onRecenter(lat, lng);
          break;
        case LocationLookupStatus.permissionDenied:
          _showSnackBar(
            'Location permission denied. Enable location access to recenter the map.',
          );
          break;
        case LocationLookupStatus.unavailable:
          _showSnackBar(
            'Location is currently unavailable. Please check your device settings.',
          );
          break;
      }
    } catch (_) {
      _showSnackBar('Unable to determine your location right now.');
    } finally {
      if (mounted) {
        setState(() => _isLoading = false);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return FloatingActionButton.small(
      heroTag: 'venue_map_my_location_fab',
      tooltip: widget.tooltip,
      onPressed: _isLoading ? null : _handlePressed,
      child: _isLoading
          ? const SizedBox(
              width: 18,
              height: 18,
              child: CircularProgressIndicator(strokeWidth: 2),
            )
          : const Icon(Icons.my_location),
    );
  }
}
