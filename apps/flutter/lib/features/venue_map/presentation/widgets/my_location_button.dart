import 'package:flutter/material.dart';

/// Result status when attempting to resolve the user's current location.
enum LocationLookupStatus {
  /// A position was obtained.
  success,

  /// The app is not allowed to read the location.
  permissionDenied,

  /// No position for any other reason, such as GPS or location services
  /// being turned off. There is no separate "GPS disabled" status.
  unavailable,
}

/// Outcome of one location lookup, returned by a [LocationResolver].
class LocationLookupResult {
  /// Creates a result from its parts. Prefer the named constructors.
  const LocationLookupResult({
    required this.status,
    this.latitude,
    this.longitude,
  });

  /// A position in degrees.
  const LocationLookupResult.success({
    required double latitude,
    required double longitude,
  }) : this(
          status: LocationLookupStatus.success,
          latitude: latitude,
          longitude: longitude,
        );

  /// The lookup was refused. Carries no coordinates.
  const LocationLookupResult.permissionDenied()
      : this(status: LocationLookupStatus.permissionDenied);

  /// No position could be obtained. Use this when location services or GPS
  /// are disabled. Carries no coordinates.
  const LocationLookupResult.unavailable()
      : this(status: LocationLookupStatus.unavailable);

  /// Which of the three outcomes this is.
  final LocationLookupStatus status;

  /// Latitude in degrees. Set by [LocationLookupResult.success].
  final double? latitude;

  /// Longitude in degrees. Set by [LocationLookupResult.success].
  final double? longitude;
}

/// Looks up the current position.
///
/// The implementation owns all platform work: checking whether location
/// services are on, asking for permission and reading the position.
typedef LocationResolver = Future<LocationLookupResult> Function();

/// Moves the map camera to the given position, in degrees.
typedef RecenterCameraCallback = Future<void> Function(
  double latitude,
  double longitude,
);

/// Small floating "My Location" button that recenters a map.
///
/// The button does not talk to the device or to a map itself. On each press it
/// calls [resolveLocation] and, on success, passes the coordinates to
/// [onRecenter]. While that runs it is disabled and shows a spinner, so presses
/// cannot overlap. It applies no timeout: if either callback never completes,
/// the button stays disabled.
///
/// ## Failure states
///
/// Failures are shown in a floating [SnackBar] that replaces the current one.
/// The button then becomes pressable again. It does not open system settings
/// or retry.
///
/// - Permission denied ([LocationLookupStatus.permissionDenied]):
///   "Location permission denied. Enable location access to recenter the map."
/// - GPS or location services disabled, or any other reason
///   ([LocationLookupStatus.unavailable]):
///   "Location is currently unavailable. Please check your device settings."
/// - `success` with a null latitude or longitude:
///   "Current location is unavailable."
/// - [resolveLocation] or [onRecenter] throws:
///   "Unable to determine your location right now."
///
/// Temporary and permanent permission denial look the same. With no
/// [ScaffoldMessenger] above the button, nothing is shown.
///
/// ## Usage notes
///
/// At the time of writing no screen in the app uses this widget, including
/// `VenueMapView`. The app also has no location plugin among its dependencies
/// and the Android manifest declares no location permission, so both are needed
/// before a real [resolveLocation] can be written.
///
/// The hero tag is fixed, so use at most one instance per route.
///
/// ```dart
/// MyLocationButton(
///   resolveLocation: () async {
///     // The three values below come from your location plugin.
///     if (!servicesEnabled) {
///       return const LocationLookupResult.unavailable();
///     }
///     if (!permissionGranted) {
///       return const LocationLookupResult.permissionDenied();
///     }
///     return LocationLookupResult.success(
///       latitude: position.latitude,
///       longitude: position.longitude,
///     );
///   },
///   onRecenter: (latitude, longitude) async {
///     await mapController.animateCamera(
///       CameraUpdate.newLatLng(LatLng(latitude, longitude)),
///     );
///   },
/// )
/// ```
class MyLocationButton extends StatefulWidget {
  /// Creates the button.
  const MyLocationButton({
    super.key,
    required this.resolveLocation,
    required this.onRecenter,
    this.tooltip = 'My Location',
  });

  /// Called on each press to get the position.
  final LocationResolver resolveLocation;

  /// Called with the coordinates after a successful lookup, unless the button
  /// has been removed from the tree in the meantime.
  final RecenterCameraCallback onRecenter;

  /// Tooltip of the button. Defaults to `'My Location'`.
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
