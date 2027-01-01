import 'package:flutter/material.dart';

/// Allowed route parameter ID format: alphanumeric, hyphen, underscore (1–64 chars).
final RegExp _validIdPattern = RegExp(r'^[A-Za-z0-9_-]{1,64}$');

/// Whitelisted query parameter keys accepted on deep links.
const Set<String> _allowedVenueQueryKeys = <String>{'tab', 'date', 'tier', 'ref'};
const Set<String> _allowedBookingQueryKeys = <String>{'step', 'draftId', 'ref'};

/// Validates a venue or booking ID before constructing destination screens.
bool isValidResourceId(String? id) {
  if (id == null || id.isEmpty) return false;
  return _validIdPattern.hasMatch(id);
}

/// Filters out unknown query parameters so malformed deep-link keys cannot
/// crash or pollute destination screens.
Map<String, String> sanitizeQueryParams(
  Map<String, String> params,
  Set<String> allowedKeys,
) {
  final sanitized = <String, String>{};
  params.forEach((key, value) {
    if (allowedKeys.contains(key) && value.trim().isNotEmpty) {
      sanitized[key] = value.trim();
    }
  });
  return sanitized;
}

/// Builds an auth redirect [Uri] that preserves the original path, query
/// parameters, and fragment so users return cleanly after signing in.
Uri buildAuthRedirectUri(Uri targetUri, {String authPath = '/auth'}) {
  final redirectTarget = Uri(
    path: targetUri.path,
    queryParameters:
        targetUri.queryParameters.isEmpty ? null : targetUri.queryParameters,
    fragment: targetUri.fragment.isEmpty ? null : targetUri.fragment,
  ).toString();

  return Uri(
    path: authPath,
    queryParameters: <String, String>{'redirect': redirectTarget},
  );
}

/// Extracts and validates the redirect target from an auth callback URI while
/// preserving its query parameters and fragment.
Uri? parseAuthRedirectTarget(Uri authUri) {
  final raw = authUri.queryParameters['redirect'];
  if (raw == null || raw.isEmpty) return null;
  final parsed = Uri.tryParse(raw);
  if (parsed == null || parsed.hasScheme || !parsed.path.startsWith('/')) {
    return null;
  }
  return parsed;
}

/// Friendly fallback screen shown for malformed IDs or unknown deep links.
class DeepLinkFallbackScreen extends StatelessWidget {
  const DeepLinkFallbackScreen({
    super.key,
    required this.onBackToDiscover,
    this.message =
        'We could not open that link. It may be invalid or no longer available.',
  });

  final VoidCallback onBackToDiscover;
  final String message;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Page Not Found')),
      body: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.link_off, size: 48),
              const SizedBox(height: 16),
              Text(
                message,
                key: const Key('deep-link-fallback-message'),
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 24),
              ElevatedButton(
                key: const Key('back-to-discover-cta'),
                onPressed: onBackToDiscover,
                child: const Text('Back to Discover'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// Simple route resolver hardening venue/booking deep links and auth redirects.
///
/// ### Supported Deep-Link Paths
/// - `/` and [discoverRoute] (default `'/discover'`): opens the Discover screen.
/// - `/venues/:id`: opens the Venue detail screen when `:id` passes
///   [isValidResourceId] (1 to 64 chars: `A-Z`, `a-z`, `0-9`, `-`, `_`).
///   Allowed query keys: `tab`, `date`, `tier`, `ref`. Fragments are preserved.
/// - `/bookings/:id`: opens the Booking detail screen when `:id` passes
///   [isValidResourceId] and [isAuthenticated] is `true`.
///   Allowed query keys: `step`, `draftId`, `ref`. Fragments are preserved.
///
/// Unknown or blank query parameters are stripped by [sanitizeQueryParams].
///
/// ### Auth Redirect Preservation
/// When [isAuthenticated] is `false` for `/bookings/:id`, [onGenerateRoute]
/// redirects to `/auth?redirect=...` using [buildAuthRedirectUri]. The
/// `redirect` parameter preserves the original path, query parameters, and
/// fragment. After sign-in, [parseAuthRedirectTarget] extracts and validates
/// that internal target URI (rejecting external schemes or non-root paths).
///
/// ### Examples
/// Valid routes:
/// - `/discover` -> Discover screen
/// - `/venues/ws_101?tab=amenities&ref=share#hours` -> Venue detail screen
/// - `/bookings/bk-42?step=confirm&draftId=d1` -> Booking detail screen (or
///   `/auth?redirect=%2Fbookings%2Fbk-42%3Fstep%3Dconfirm%26draftId%3Dd1`
///   when unauthenticated)
///
/// Invalid routes and fallback behavior (renders [DeepLinkFallbackScreen]):
/// - `venues/ws_101` (missing leading `/`) -> `'Malformed deep link.'`
/// - `/venues/bad id!` (invalid ID) -> `'Invalid venue ID.'`
/// - `/bookings/bad$id` (invalid ID) -> `'Invalid booking ID.'`
/// - `/unknown/path` -> `'Unknown route.'`
///
/// On [DeepLinkFallbackScreen], tapping **Back to Discover** navigates to
/// [discoverRoute] via `pushReplacementNamed`.
class AppRouter {
  /// Creates an [AppRouter] with authentication state and fallback route.
  const AppRouter({
    this.isAuthenticated = true,
    this.discoverRoute = '/discover',
  });

  /// Whether the user is currently signed in for protected `/bookings/:id`
  /// routes.
  final bool isAuthenticated;

  /// Fallback route used for Discover and the [DeepLinkFallbackScreen] CTA.
  final String discoverRoute;

  /// Resolves [settings] into a validated destination route, an auth redirect
  /// route, or a [DeepLinkFallbackScreen] fallback route.
  Route<dynamic> onGenerateRoute(RouteSettings settings) {
    final rawName = settings.name ?? discoverRoute;
    final uri = Uri.tryParse(rawName);

    if (uri == null || !uri.path.startsWith('/')) {
      return _fallbackRoute('Malformed deep link.');
    }

    final segments = uri.pathSegments;

    // Discover route
    if (uri.path == '/' || uri.path == discoverRoute) {
      return MaterialPageRoute<void>(
        settings: settings,
        builder: (_) => const Scaffold(
          key: Key('discover-screen'),
          body: Center(child: Text('Discover')),
        ),
      );
    }

    // Venue detail route: /venues/:id
    if (segments.length == 2 && segments[0] == 'venues') {
      final venueId = segments[1];
      if (!isValidResourceId(venueId)) {
        return _fallbackRoute('Invalid venue ID.');
      }
      final query =
          sanitizeQueryParams(uri.queryParameters, _allowedVenueQueryKeys);
      return MaterialPageRoute<void>(
        settings: RouteSettings(
          name: Uri(
            path: uri.path,
            queryParameters: query.isEmpty ? null : query,
            fragment: uri.fragment.isEmpty ? null : uri.fragment,
          ).toString(),
        ),
        builder: (_) => Scaffold(
          key: const Key('venue-detail-screen'),
          body: Center(child: Text('Venue: $venueId')),
        ),
      );
    }

    // Booking detail route: /bookings/:id (requires auth)
    if (segments.length == 2 && segments[0] == 'bookings') {
      final bookingId = segments[1];
      if (!isValidResourceId(bookingId)) {
        return _fallbackRoute('Invalid booking ID.');
      }
      if (!isAuthenticated) {
        final redirectUri = buildAuthRedirectUri(uri);
        return MaterialPageRoute<void>(
          settings: RouteSettings(name: redirectUri.toString()),
          builder: (_) => Scaffold(
            key: const Key('auth-redirect-screen'),
            body: Center(child: Text('Redirect: ${redirectUri.toString()}')),
          ),
        );
      }
      final query =
          sanitizeQueryParams(uri.queryParameters, _allowedBookingQueryKeys);
      return MaterialPageRoute<void>(
        settings: RouteSettings(
          name: Uri(
            path: uri.path,
            queryParameters: query.isEmpty ? null : query,
            fragment: uri.fragment.isEmpty ? null : uri.fragment,
          ).toString(),
        ),
        builder: (_) => Scaffold(
          key: const Key('booking-detail-screen'),
          body: Center(child: Text('Booking: $bookingId')),
        ),
      );
    }

    return _fallbackRoute('Unknown route.');
  }

  MaterialPageRoute<void> _fallbackRoute(String reason) {
    return MaterialPageRoute<void>(
      builder: (context) => DeepLinkFallbackScreen(
        message: reason,
        onBackToDiscover: () =>
            Navigator.of(context).pushReplacementNamed(discoverRoute),
      ),
    );
  }
}
