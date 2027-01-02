import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:worksphere_app/features/venue_discovery/data/venue_discovery_repository.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_amenity_filter_controller.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_map_view.dart';

class VenueDiscoveryScreen extends StatefulWidget {
  const VenueDiscoveryScreen({
    super.key,
    required this.repository,
    this.category,
    this.onVenueTap,
    this.queryParameters = const {},
    this.onAmenityFiltersChanged,
    this.amenityPreferencesStore,
  });

  final VenueDiscoveryRepository repository;
  final String? category;
  final void Function(VenueSummary venue)? onVenueTap;
  final Map<String, List<String>> queryParameters;
  final ValueChanged<List<String>>? onAmenityFiltersChanged;
  final AmenityFilterPreferencesStore? amenityPreferencesStore;

  @override
  State<VenueDiscoveryScreen> createState() => _VenueDiscoveryScreenState();
}

class _VenueDiscoveryScreenState extends State<VenueDiscoveryScreen> {
  List<VenueSummary> _venues = const [];
  bool _isLoading = true;
  String? _errorMessage;
  bool _showMap = false;
  late final VenueAmenityFilterController _amenityFilterController;

  @override
  void initState() {
    super.initState();
    _amenityFilterController = VenueAmenityFilterController(
      queryParameters: widget.queryParameters,
      preferencesStore: widget.amenityPreferencesStore ??
          SecureStorageAmenityFilterPreferencesStore(),
    )..addListener(_onAmenityFiltersChanged);
    unawaited(_amenityFilterController.restorePersistedFilters());
    _loadVenues();
  }

  @override
  void didUpdateWidget(covariant VenueDiscoveryScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_queryParametersEqual(
      oldWidget.queryParameters,
      widget.queryParameters,
    )) {
      _amenityFilterController.updateFromQueryParameters(widget.queryParameters);
    }
  }

  static bool _queryParametersEqual(
    Map<String, List<String>> a,
    Map<String, List<String>> b,
  ) {
    if (a.length != b.length) return false;
    for (final entry in a.entries) {
      if (!b.containsKey(entry.key) ||
          !listEquals(entry.value, b[entry.key])) {
        return false;
      }
    }
    return true;
  }

  @override
  void dispose() {
    _amenityFilterController
      ..removeListener(_onAmenityFiltersChanged)
      ..dispose();
    super.dispose();
  }

  void _onAmenityFiltersChanged() {
    if (mounted) {
      setState(() {});
    }
  }

  void _toggleAmenity(VenueAmenity amenity) {
    _amenityFilterController.toggle(amenity);
    widget.onAmenityFiltersChanged?.call(
      VenueAmenity.values
          .where(_amenityFilterController.isSelected)
          .map((value) => value.queryValue)
          .toList(growable: false),
    );
  }

  void _clearAmenityFilters() {
    _amenityFilterController.clear();
    widget.onAmenityFiltersChanged?.call(const []);
  }

  Future<void> _loadVenues({bool showRefreshError = false}) async {
    if (!mounted) return;
    setState(() {
      _isLoading = _venues.isEmpty;
      _errorMessage = null;
    });

    try {
      final results = await widget.repository.fetchVenues(
        category: widget.category,
      );
      if (!mounted) return;
      setState(() {
        _venues = results;
        _isLoading = false;
        _errorMessage = null;
      });
    } catch (err) {
      if (!mounted) return;
      setState(() {
        _isLoading = false;
        _errorMessage = err.toString();
      });
      if (showRefreshError) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Unable to refresh venues. Please try again.'),
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Discover Venues'),
        actions: [
          IconButton(
            tooltip: _showMap ? 'Show venue list' : 'Show venue map',
            onPressed: () => setState(() => _showMap = !_showMap),
            icon: Icon(_showMap ? Icons.list : Icons.map_outlined),
          ),
        ],
      ),
      body: Column(
        children: [
          _buildAmenityFilters(),
          Expanded(
            child: _showMap
                ? VenueMapView(
                    repository: widget.repository,
                    category: widget.category,
                    amenityFilterController: _amenityFilterController,
                  )
                : _buildBody(context),
          ),
        ],
      ),
    );
  }

  Widget _buildAmenityFilters() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
      child: Wrap(
        spacing: 8,
        runSpacing: 4,
        children: [
          for (final amenity in VenueAmenity.values)
            FilterChip(
              key: Key('venue_amenity_${amenity.queryValue}'),
              label: Text(amenity.label),
              selected: _amenityFilterController.isSelected(amenity),
              onSelected: (_) => _toggleAmenity(amenity),
            ),
          if (_amenityFilterController.selectedAmenities.isNotEmpty)
            ActionChip(
              key: const Key('venue_amenity_clear'),
              label: const Text('Clear filters'),
              onPressed: _clearAmenityFilters,
            ),
        ],
      ),
    );
  }

  Widget _buildBody(BuildContext context) {
    final filteredVenues = _amenityFilterController.filterVenues(_venues);
    if (_isLoading) {
      return const Center(
        child: CircularProgressIndicator(
          key: Key('venue_discovery_loading'),
        ),
      );
    }

    if (_errorMessage != null && _venues.isEmpty) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.wifi_off, size: 40),
              const SizedBox(height: 12),
              Text(
                'Unable to load venues',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Text(
                _errorMessage!,
                textAlign: TextAlign.center,
              ),
              const SizedBox(height: 16),
              FilledButton(
                key: const Key('venue_discovery_retry'),
                onPressed: _loadVenues,
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }

    return RefreshIndicator(
      onRefresh: () => _loadVenues(showRefreshError: true),
      child: filteredVenues.isEmpty
          ? ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              children: const [
                SizedBox(height: 120),
                Center(child: Text('No matching venues found')),
              ],
            )
          : ListView.separated(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              itemCount: filteredVenues.length,
              separatorBuilder: (_, __) => const SizedBox(height: 12),
              itemBuilder: (context, index) {
                final venue = filteredVenues[index];
                return _VenueCard(
                  venue: venue,
                  onTap: widget.onVenueTap == null
                      ? null
                      : () => widget.onVenueTap!(venue),
                );
              },
            ),
    );
  }
}

class _VenueCard extends StatelessWidget {
  const _VenueCard({
    required this.venue,
    this.onTap,
  });

  final VenueSummary venue;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final openColor = venue.isOpen == true
        ? Colors.green.shade700
        : venue.isOpen == false
            ? Colors.red.shade700
            : Colors.grey.shade700;

    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      venue.name,
                      style: Theme.of(context).textTheme.titleMedium,
                    ),
                  ),
                  _StatusChip(
                    label: venue.openStatusLabel,
                    color: openColor,
                  ),
                ],
              ),
              if (venue.address?.isNotEmpty == true) ...[
                const SizedBox(height: 4),
                Text(
                  venue.address!,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
              const SizedBox(height: 12),
              if (venue.avgRating != null) ...[
                const SizedBox(height: 4),
                _StarRatingBadge(rating: venue.avgRating!),
              ],
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  _MetricBadge(
                    icon: Icons.wifi,
                    label: venue.wifiLabel,
                  ),
                  _MetricBadge(
                    icon: Icons.graphic_eq,
                    label: venue.noiseLabel,
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _StatusChip extends StatelessWidget {
  const _StatusChip({
    required this.label,
    required this.color,
  });

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: color,
          fontSize: 12,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }
}

class _MetricBadge extends StatelessWidget {
  const _MetricBadge({
    required this.icon,
    required this.label,
  });

  final IconData icon;
  final String label;

  @override
  Widget build(BuildContext context) {
    return Chip(
      avatar: Icon(icon, size: 16),
      label: Text(label),
      visualDensity: VisualDensity.compact,
    );
  }
}

/// Compact star rating + numeric badge shown on each venue card.
/// Renders nothing when [rating] is zero or negative.
class _StarRatingBadge extends StatelessWidget {
  const _StarRatingBadge({required this.rating});

  final double rating;

  @override
  Widget build(BuildContext context) {
    if (rating <= 0) return const SizedBox.shrink();
    final clamped = rating.clamp(0.0, 5.0);
    final fullStars = clamped.floor();
    final hasHalf = (clamped - fullStars) >= 0.5;
    final starColor = Theme.of(context).colorScheme.primary;

    return Semantics(
      label: 'Rating: ${clamped.toStringAsFixed(1)} out of 5',
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (int i = 0; i < 5; i++)
            Icon(
              i < fullStars
                  ? Icons.star
                  : (i == fullStars && hasHalf)
                      ? Icons.star_half
                      : Icons.star_border,
              size: 14,
              color: starColor,
            ),
          const SizedBox(width: 4),
          Text(
            clamped.toStringAsFixed(1),
            style: Theme.of(context).textTheme.labelSmall?.copyWith(
                  fontWeight: FontWeight.w600,
                ),
          ),
        ],
      ),
    );
  }
}
