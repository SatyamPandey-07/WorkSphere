import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:worksphere_app/core/widgets/network_status_pill.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';
import 'package:worksphere_app/features/venue_discovery/data/venue_discovery_repository.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_amenity_filter_controller.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_discovery_loading.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_map_view.dart';

enum _VenueSort {
  defaultOrder('Recommended'),
  rating('Top Rated'),
  wifi('Fastest WiFi'),
  noise('Quietest');

  const _VenueSort(this.label);
  final String label;
}

class VenueDiscoveryScreen extends StatefulWidget {
  const VenueDiscoveryScreen({
    super.key,
    required this.repository,
    this.category,
    this.onVenueTap,
    this.onReserveTap,
    this.queryParameters = const {},
    this.onAmenityFiltersChanged,
    this.amenityPreferencesStore,
    this.connectivity,
  });

  final VenueDiscoveryRepository repository;
  final String? category;
  final void Function(VenueSummary venue)? onVenueTap;
  final ValueChanged<VenueSummary>? onReserveTap;
  final Map<String, List<String>> queryParameters;
  final ValueChanged<List<String>>? onAmenityFiltersChanged;
  final AmenityFilterPreferencesStore? amenityPreferencesStore;
  final BookingConnectivity? connectivity;

  @override
  State<VenueDiscoveryScreen> createState() => _VenueDiscoveryScreenState();
}

class _VenueDiscoveryScreenState extends State<VenueDiscoveryScreen> {
  _VenueSort _sort = _VenueSort.defaultOrder;
  String? _selectedCategory;
  List<VenueSummary> _venues = const [];
  bool _isLoading = true;
  String? _errorMessage;
  bool _showMap = false;
  final TextEditingController _searchController = TextEditingController();
  final FocusNode _searchFocus = FocusNode();
  List<String> _recentSearches = const [];
  int _historyRevision = 0;
  Future<void> _historyWrite = Future<void>.value();
  static const _historyKey = 'venue_discovery.recent_searches';
  static const _storage = FlutterSecureStorage();
  Timer? _searchDebounce;
  int _loadGeneration = 0;
  final Set<String> _favoriteIds = {};
  final Set<String> _favoriteUpdates = {};
  bool _favoritesLoading = false;
  bool _favoritesLoaded = false;
  late final VenueAmenityFilterController _amenityFilterController;
  final ScrollController _amenityScrollController = ScrollController();

  @override
  void initState() {
    super.initState();
    _searchFocus.addListener(_onSearchFocusChanged);
    unawaited(_restoreSearchHistory());
    _selectedCategory = _normalizeCategory(widget.category);
    _amenityFilterController = VenueAmenityFilterController(
      queryParameters: widget.queryParameters,
      preferencesStore:
          widget.amenityPreferencesStore ??
          SecureStorageAmenityFilterPreferencesStore(),
    )..addListener(_onAmenityFiltersChanged);
    unawaited(_amenityFilterController.restorePersistedFilters());
    _loadVenues();
    unawaited(_loadFavorites());
  }

  Future<bool> _loadFavorites() async {
    if (_favoritesLoading) return false;
    setState(() => _favoritesLoading = true);
    try {
      final ids = await widget.repository.fetchFavoriteVenueIds();
      if (!mounted) return false;
      setState(() {
        _favoriteIds
          ..clear()
          ..addAll(ids);
        _favoritesLoaded = true;
      });
      return true;
    } catch (_) {
      return false;
    } finally {
      if (mounted) setState(() => _favoritesLoading = false);
    }
  }

  Future<void> _toggleFavorite(VenueSummary venue) async {
    if (_favoritesLoading || _favoriteUpdates.contains(venue.id)) return;
    if (!_favoritesLoaded && !await _loadFavorites()) {
      if (mounted) _showFavoriteError();
      return;
    }
    if (!mounted) return;
    final wasFavorite = _favoriteIds.contains(venue.id);
    setState(() {
      _favoriteUpdates.add(venue.id);
      if (wasFavorite) {
        _favoriteIds.remove(venue.id);
      } else {
        _favoriteIds.add(venue.id);
      }
    });
    try {
      await widget.repository.setVenueFavorite(venue, !wasFavorite);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        if (wasFavorite) {
          _favoriteIds.add(venue.id);
        } else {
          _favoriteIds.remove(venue.id);
        }
      });
      _showFavoriteError();
    } finally {
      if (mounted) setState(() => _favoriteUpdates.remove(venue.id));
    }
  }

  void _showFavoriteError() {
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(
        const SnackBar(content: Text('Unable to update favorites. Try again.')),
      );
  }

  @override
  void didUpdateWidget(covariant VenueDiscoveryScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!_queryParametersEqual(
      oldWidget.queryParameters,
      widget.queryParameters,
    )) {
      _amenityFilterController.updateFromQueryParameters(
        widget.queryParameters,
      );
    }
  }

  static bool _queryParametersEqual(
    Map<String, List<String>> a,
    Map<String, List<String>> b,
  ) {
    if (a.length != b.length) return false;
    for (final entry in a.entries) {
      if (!b.containsKey(entry.key) || !listEquals(entry.value, b[entry.key])) {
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
    _amenityScrollController.dispose();
    _searchDebounce?.cancel();
    _searchFocus
      ..removeListener(_onSearchFocusChanged)
      ..dispose();
    _searchController.dispose();
    super.dispose();
  }

  void _onSearchFocusChanged() {
    if (mounted) setState(() {});
  }

  Future<void> _restoreSearchHistory() async {
    final revision = _historyRevision;
    try {
      final raw = await _storage.read(key: _historyKey);
      if (!mounted || revision != _historyRevision || raw == null) return;
      final values = jsonDecode(raw);
      if (values is List) {
        setState(() {
          _recentSearches = values.whereType<String>().take(5).toList();
        });
      }
    } catch (_) {
      // History is optional when local storage is unavailable.
    }
  }

  void _setSearchHistory(List<String> values) {
    _historyRevision++;
    setState(() => _recentSearches = values);
    _historyWrite = _historyWrite.then((_) async {
      try {
        if (values.isEmpty) {
          await _storage.delete(key: _historyKey);
        } else {
          await _storage.write(key: _historyKey, value: jsonEncode(values));
        }
      } catch (_) {
        // Keep in-memory history usable if persistence fails.
      }
    });
  }

  void _rememberSearch(String value) {
    final term = value.trim();
    if (term.isEmpty) return;
    _setSearchHistory([
      term,
      ..._recentSearches.where((item) => item.toLowerCase() != term.toLowerCase()),
    ].take(5).toList());
  }

  void _selectSearch(String term) {
    _searchDebounce?.cancel();
    _searchDebounce = null;
    _searchController.text = term;
    _searchController.selection = TextSelection.collapsed(offset: term.length);
    _rememberSearch(term);
    _searchFocus.unfocus();
    unawaited(_loadVenues());
  }

  void _clearSearchHistory() {
    if (_searchDebounce != null) {
      _searchDebounce!.cancel();
      _searchDebounce = null;
      unawaited(_loadVenues());
    }
    _setSearchHistory(const []);
  }

  void _onAmenityFiltersChanged() {
    if (mounted) {
      setState(() {});
    }
  }

  void _toggleAmenity(VenueAmenity amenity) {
    _amenityFilterController.toggle(amenity);
    unawaited(_loadVenues());
    widget.onAmenityFiltersChanged?.call(
      VenueAmenity.values
          .where(_amenityFilterController.isSelected)
          .map((value) => value.queryValue)
          .toList(growable: false),
    );
  }

  void _clearAmenityFilters({bool reload = true}) {
    _amenityFilterController.clear();
    if (reload) unawaited(_loadVenues());
    widget.onAmenityFiltersChanged?.call(const []);
  }

  String? _normalizeCategory(String? category) {
    final normalized = category?.trim().toLowerCase();
    const supportedCategories = {'cafe', 'coworking', 'library'};
    return supportedCategories.contains(normalized) ? normalized : null;
  }

  void _selectCategory(String? category) {
    final normalized = _normalizeCategory(category);

    if (_selectedCategory == normalized) return;

    setState(() {
      _selectedCategory = normalized;
    });

    unawaited(_loadVenues());
  }

  Future<void> _loadVenues({bool showRefreshError = false}) async {
    final generation = ++_loadGeneration;
    if (!mounted) return;
    setState(() {
      _isLoading = _venues.isEmpty;
      _errorMessage = null;
    });

    try {
      final results = await widget.repository.fetchVenues(
        category: _selectedCategory,
        query: _searchController.text,
      );
      if (!mounted || generation != _loadGeneration) return;
      setState(() {
        _venues = results;
        _isLoading = false;
        _errorMessage = null;
      });
    } catch (err) {
      if (!mounted || generation != _loadGeneration) return;
      setState(() {
        _isLoading = false;
        _errorMessage = err.toString();
      });
      if (showRefreshError) {
        ScaffoldMessenger.of(context)
          ..clearSnackBars()
          ..showSnackBar(
            SnackBar(
              content: const Text(
                'Unable to refresh venues. Please try again.',
              ),
              action: SnackBarAction(
                label: 'Retry',
                onPressed: () {
                  unawaited(_loadVenues(showRefreshError: true));
                },
              ),
            ),
          );
      }
    }
  }

  void _onSearchChanged(String value) {
    // Invalidate the old response immediately, including during the debounce.
    _loadGeneration++;
    setState(() {});
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 300), () {
      _searchDebounce = null;
      _rememberSearch(value);
      unawaited(_loadVenues());
    });
  }

  void _clearSearch() {
    _searchDebounce?.cancel();
    _searchDebounce = null;
    _searchController.clear();
    setState(() {});
    unawaited(_loadVenues());
  }

  void _clearAllFilters() {
    final hadSearch = _searchController.text.isNotEmpty;
    final hadCategory = _selectedCategory != null;
    _searchDebounce?.cancel();
    _searchDebounce = null;
    _searchController.clear();
    _selectedCategory = null;
    final hadAmenities = _amenityFilterController.hasActiveFilters;
    _clearAmenityFilters(reload: false);
    setState(() {});
    if (hadSearch || hadCategory || hadAmenities) unawaited(_loadVenues());
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Discover Venues'),
        actions: [
          NetworkStatusPill(connectivity: widget.connectivity),
          IconButton(
            tooltip: _showMap ? 'Show venue list' : 'Show venue map',
            onPressed: () => setState(() => _showMap = !_showMap),
            icon: Icon(_showMap ? Icons.list : Icons.map_outlined),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
            child: TextField(
              key: const Key('venue_discovery_search'),
              controller: _searchController,
              focusNode: _searchFocus,
              onChanged: _onSearchChanged,
              decoration: InputDecoration(
                labelText: 'Search venues',
                prefixIcon: const Icon(Icons.search),
                suffixIcon: _searchController.text.isEmpty
                    ? null
                    : IconButton(
                        key: const Key('venue_discovery_search_clear'),
                        tooltip: 'Clear search',
                        onPressed: _clearSearch,
                        icon: const Icon(Icons.clear),
                      ),
                border: const OutlineInputBorder(),
                isDense: true,
              ),
            ),
          ),
          if (_searchFocus.hasFocus && _recentSearches.isNotEmpty)
            TextFieldTapRegion(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 12),
                child: Wrap(
                  spacing: 8,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    for (final term in _recentSearches)
                      ActionChip(
                        key: ValueKey('venue_search_history_$term'),
                        label: Text(term),
                        onPressed: () => _selectSearch(term),
                      ),
                    TextButton(
                      key: const Key('venue_search_history_clear'),
                      onPressed: _clearSearchHistory,
                      child: const Text('Clear history'),
                    ),
                  ],
                ),
              ),
            ),
          _buildCategoryFilters(),
          _buildAmenityFilters(),
          _buildSortSelector(),
          Expanded(
            child: _showMap
                ? VenueMapView(
                    repository: widget.repository,
                    category: _selectedCategory,
                    amenityFilterController: _amenityFilterController,
                    onVenueTap: widget.onVenueTap,
                    onReserveTap: widget.onReserveTap,
                  )
                : _buildBody(context),
          ),
        ],
      ),
    );
  }

  Widget _buildSortSelector() {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12),
      child: Align(
        alignment: AlignmentDirectional.centerEnd,
        child: DropdownButton<_VenueSort>(
          key: const Key('venue_sort_selector'),
          value: _sort,
          isDense: true,
          underline: const SizedBox.shrink(),
          items: [
            for (final sort in _VenueSort.values)
              DropdownMenuItem(value: sort, child: Text(sort.label)),
          ],
          onChanged: (sort) {
            if (sort != null) setState(() => _sort = sort);
          },
        ),
      ),
    );
  }

  List<VenueSummary> _sortVenues(List<VenueSummary> venues) {
    if (_sort == _VenueSort.defaultOrder) return venues;
    double? metric(VenueSummary venue) => switch (_sort) {
          _VenueSort.rating => venue.avgRating,
          _VenueSort.wifi => venue.avgWifiSpeed,
          _VenueSort.noise => venue.avgNoiseLevel,
          _VenueSort.defaultOrder => null,
        };
    final indexed = venues.asMap().entries.toList();
    indexed.sort((a, b) {
      final left = metric(a.value);
      final right = metric(b.value);
      if (left == null && right == null) return a.key.compareTo(b.key);
      if (left == null) return 1;
      if (right == null) return -1;
      final order = _sort == _VenueSort.noise
          ? left.compareTo(right)
          : right.compareTo(left);
      return order == 0 ? a.key.compareTo(b.key) : order;
    });
    return indexed.map((entry) => entry.value).toList(growable: false);
  }

  Widget _buildCategoryFilters() {
    const categories = <Map<String, String?>>[
      {'label': 'All', 'value': null, 'key': 'all'},
      {'label': 'Cafe', 'value': 'cafe', 'key': 'cafe'},
      {'label': 'Coworking', 'value': 'coworking', 'key': 'coworking'},
      {'label': 'Library', 'value': 'library', 'key': 'library'},
    ];

    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          children: [
            for (final category in categories) ...[
              ChoiceChip(
                key: Key('venue_category_${category['key']}'),
                label: Text(category['label']!),
                selected: _selectedCategory == category['value'],
                onSelected: (_) => _selectCategory(category['value']),
              ),
              const SizedBox(width: 8),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildAmenityFilters() {
    final selectedCount = _amenityFilterController.activeFilterCount;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Text('Amenities', style: Theme.of(context).textTheme.labelLarge),
              if (selectedCount > 0) ...[
                const SizedBox(width: 8),
                Semantics(
                  label: _amenityFilterController.activeFilterCountLabel,
                  child: Container(
                    key: const Key('venue_amenity_filter_count'),
                    constraints: const BoxConstraints(minWidth: 20),
                    padding: const EdgeInsets.symmetric(
                      horizontal: 6,
                      vertical: 2,
                    ),
                    decoration: BoxDecoration(
                      color: Theme.of(context).colorScheme.primary,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: Text(
                      '$selectedCount',
                      textAlign: TextAlign.center,
                      style: Theme.of(context).textTheme.labelSmall?.copyWith(
                        color: Theme.of(context).colorScheme.onPrimary,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                  ),
                ),
              ],
            ],
          ),
          Scrollbar(
            controller: _amenityScrollController,
            thumbVisibility: true,
            child: SingleChildScrollView(
              controller: _amenityScrollController,
              scrollDirection: Axis.horizontal,
              child: Row(
                children: [
                  for (final amenity in VenueAmenity.values) ...[
                    FilterChip(
                      key: Key('venue_amenity_${amenity.queryValue}'),
                      label: Text(amenity.label),
                      selected: _amenityFilterController.isSelected(amenity),
                      onSelected: (_) => _toggleAmenity(amenity),
                    ),
                    const SizedBox(width: 8),
                  ],
                  if (_amenityFilterController.hasActiveFilters)
                    ActionChip(
                      key: const Key('venue_amenity_clear'),
                      label: const Text('Clear filters'),
                      onPressed: () => _clearAmenityFilters(),
                    ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildBody(BuildContext context) {
    final filteredVenues = _sortVenues(
      _amenityFilterController.filterVenues(_venues),
    );
    final hasFilters =
        _amenityFilterController.selectedAmenities.isNotEmpty ||
        _searchController.text.trim().isNotEmpty ||
        _selectedCategory != null;
    if (_isLoading) {
      return const VenueDiscoveryLoading(key: Key('venue_discovery_loading'));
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
              Text(_errorMessage!, textAlign: TextAlign.center),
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
              padding: const EdgeInsets.all(24),
              children: [
                const SizedBox(height: 64),
                _VenueEmptyState(
                  hasFilters: hasFilters,
                  onClearFilters: _clearAllFilters,
                ),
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
                  isFavorite: _favoriteIds.contains(venue.id),
                  favoriteEnabled:
                      !_favoritesLoading &&
                      !_favoriteUpdates.contains(venue.id) &&
                      venue.id.isNotEmpty,
                  onFavoritePressed: () => unawaited(_toggleFavorite(venue)),
                  onTap: widget.onVenueTap == null
                      ? null
                      : () => widget.onVenueTap!(venue),
                );
              },
            ),
    );
  }
}

class _VenueEmptyState extends StatelessWidget {
  const _VenueEmptyState({
    required this.hasFilters,
    required this.onClearFilters,
  });

  final bool hasFilters;
  final VoidCallback onClearFilters;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        ExcludeSemantics(
          child: Container(
            width: 88,
            height: 88,
            decoration: BoxDecoration(
              color: colors.surfaceContainerHighest,
              shape: BoxShape.circle,
            ),
            child: Icon(
              Icons.location_searching,
              size: 44,
              color: colors.primary,
            ),
          ),
        ),
        const SizedBox(height: 16),
        Text(
          'No matching venues found',
          style: Theme.of(context).textTheme.titleMedium,
          textAlign: TextAlign.center,
        ),
        const SizedBox(height: 8),
        Text(
          hasFilters
              ? 'Try clearing your filters to see more venues.'
              : 'Check back later for more venues in your area.',
          textAlign: TextAlign.center,
        ),
        if (hasFilters) ...[
          const SizedBox(height: 16),
          FilledButton.icon(
            key: const Key('venue_empty_clear_filters'),
            onPressed: onClearFilters,
            icon: const Icon(Icons.filter_alt_off_outlined),
            label: const Text('Clear Filters'),
          ),
        ],
      ],
    );
  }
}

class _VenueCard extends StatelessWidget {
  const _VenueCard({
    required this.venue,
    required this.isFavorite,
    required this.favoriteEnabled,
    required this.onFavoritePressed,
    this.onTap,
  });

  final VenueSummary venue;
  final bool isFavorite;
  final bool favoriteEnabled;
  final VoidCallback onFavoritePressed;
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
                  _StatusChip(label: venue.openStatusLabel, color: openColor),
                  IconButton(
                    key: Key('venue_favorite_${venue.id}'),
                    tooltip: isFavorite
                        ? 'Remove from favorites'
                        : 'Add to favorites',
                    isSelected: isFavorite,
                    onPressed: favoriteEnabled ? onFavoritePressed : null,
                    icon: const Icon(Icons.bookmark_border),
                    selectedIcon: const Icon(Icons.bookmark),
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
                  _MetricBadge(icon: Icons.wifi, label: venue.wifiLabel),
                  _MetricBadge(icon: Icons.graphic_eq, label: venue.noiseLabel),
                  if (venue.ecoRouteLabel != null)
                    _MetricBadge(
                      key: Key('venue_eco_route_${venue.id}'),
                      icon: Icons.directions_walk,
                      label: venue.ecoRouteLabel!,
                    ),
                  if (venue.carbonSavedLabel != null)
                    _MetricBadge(
                      key: Key('venue_carbon_saved_${venue.id}'),
                      icon: Icons.eco_outlined,
                      label: venue.carbonSavedLabel!,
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
  const _StatusChip({required this.label, required this.color});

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
  const _MetricBadge({super.key, required this.icon, required this.label});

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
