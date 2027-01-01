import 'package:flutter/material.dart';
import 'package:worksphere_app/features/itinerary/domain/itinerary_stop.dart';
import 'package:worksphere_app/features/itinerary/data/itinerary_repository.dart';
import 'package:worksphere_app/features/venue_discovery/domain/venue_summary.dart';

/// Bottom sheet that builds a new stop from a venue search or a typed name.
///
/// Only stops picked from search results carry coordinates, so only they get a
/// transit estimate.
class AddStopSheet extends StatefulWidget {
  const AddStopSheet({required this.repository, this.previous, super.key});

  final ItineraryRepository repository;
  final ItineraryStop? previous;

  @override
  State<AddStopSheet> createState() => _AddStopSheetState();
}

class _AddStopSheetState extends State<AddStopSheet> {
  final _nameController = TextEditingController();
  List<VenueSummary> _results = const [];
  String? _searchMessage;
  int _searchGeneration = 0;

  @override
  void dispose() {
    _nameController.dispose();
    super.dispose();
  }

  Future<void> _search() async {
    final query = _nameController.text.trim();
    if (query.isEmpty) return;
    final generation = ++_searchGeneration;
    var results = const <VenueSummary>[];
    String? message;
    try {
      results = await widget.repository.searchVenues(query);
      if (results.isEmpty) message = 'No venues found.';
    } catch (_) {
      message = 'Venue search failed. You can still add the name as typed.';
    }
    if (!mounted || generation != _searchGeneration) return;
    setState(() {
      _results = results;
      _searchMessage = message;
    });
  }

  /// Starts the new stop after the previous one, leaving time to get there.
  ItineraryStop _buildStop(String name, [VenueSummary? venue]) {
    final previous = widget.previous;
    var stop = ItineraryStop(
      id: 'stop-${DateTime.now().microsecondsSinceEpoch}',
      venueName: name,
      category: categoryForVenue(venue?.category),
      startMinutes: 9 * 60,
      endMinutes: 10 * 60,
      latitude: venue?.latitude,
      longitude: venue?.longitude,
    );
    if (previous != null) {
      final start =
          (previous.endMinutes + (estimateWalkingMinutes(previous, stop) ?? 0))
              .clamp(0, 24 * 60 - 1);
      stop = stop.copyWith(
        startMinutes: start,
        endMinutes: (start + 60).clamp(0, 24 * 60 - 1),
      );
    }
    return stop;
  }

  void _addTypedName() {
    final name = _nameController.text.trim();
    if (name.isNotEmpty) Navigator.pop(context, _buildStop(name));
  }

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: EdgeInsets.fromLTRB(
        16,
        16,
        16,
        16 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          TextField(
            key: const Key('itinerary_venue_field'),
            controller: _nameController,
            autofocus: true,
            textInputAction: TextInputAction.search,
            onSubmitted: (_) => _search(),
            decoration: InputDecoration(
              labelText: 'Venue name',
              suffixIcon: IconButton(
                key: const Key('itinerary_venue_search'),
                tooltip: 'Search venues',
                onPressed: _search,
                icon: const Icon(Icons.search),
              ),
            ),
          ),
          if (_searchMessage != null)
            Padding(
              padding: const EdgeInsets.only(top: 8),
              child: Text(_searchMessage!),
            ),
          Flexible(
            child: ListView(
              shrinkWrap: true,
              children: [
                for (final venue in _results)
                  ListTile(
                    title: Text(venue.name),
                    subtitle: venue.address == null
                        ? null
                        : Text(venue.address!),
                    onTap: () =>
                        Navigator.pop(context, _buildStop(venue.name, venue)),
                  ),
              ],
            ),
          ),
          TextButton(
            key: const Key('itinerary_add_typed'),
            onPressed: _addTypedName,
            child: const Text('Add as typed'),
          ),
        ],
      ),
    );
  }
}
