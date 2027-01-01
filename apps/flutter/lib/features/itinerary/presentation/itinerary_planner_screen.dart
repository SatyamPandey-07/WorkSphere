import 'package:flutter/material.dart';
import 'package:worksphere_app/features/itinerary/data/itinerary_repository.dart';
import 'package:worksphere_app/features/itinerary/domain/itinerary_stop.dart';
import 'package:worksphere_app/features/itinerary/presentation/add_stop_sheet.dart';

/// Multi-stop workday planner: chain workspace stops across one day.
class ItineraryPlannerScreen extends StatefulWidget {
  const ItineraryPlannerScreen({
    required this.repository,
    this.initialDate,
    super.key,
  });

  final ItineraryRepository repository;
  final DateTime? initialDate;

  @override
  State<ItineraryPlannerScreen> createState() => _ItineraryPlannerScreenState();
}

class _ItineraryPlannerScreenState extends State<ItineraryPlannerScreen> {
  late DateTime _date = DateUtils.dateOnly(
    widget.initialDate ?? DateTime.now(),
  );
  List<ItineraryStop> _stops = [];
  bool _isLoading = true;
  bool _isImporting = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final date = _date;
    final stops = await widget.repository.load(date);
    if (!mounted || date != _date) return;
    setState(() {
      _stops = List.of(stops);
      _isLoading = false;
    });
  }

  void _showDate(DateTime date) {
    setState(() {
      _date = DateUtils.dateOnly(date);
      _stops = [];
      _isLoading = true;
    });
    _load();
  }

  Future<void> _pickDate() async {
    final picked = await showDatePicker(
      context: context,
      initialDate: _date,
      firstDate: DateTime(2020),
      lastDate: DateTime(2100),
    );
    if (picked != null && mounted) _showDate(picked);
  }

  void _update(List<ItineraryStop> stops) {
    setState(() => _stops = stops);
    widget.repository.save(_date, stops);
  }

  Future<void> _importBookings() async {
    final date = _date;
    setState(() => _isImporting = true);
    String message;
    try {
      final booked = await widget.repository.fetchBookedStops(date);
      if (!mounted || date != _date) return;
      _update(mergeBookedStops(_stops, booked));
      message = booked.isEmpty
          ? 'No bookings on this day.'
          : 'Bookings are up to date.';
    } catch (_) {
      message = 'Could not load your bookings. Your plan was not changed.';
    } finally {
      if (mounted) setState(() => _isImporting = false);
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _addStop() async {
    final date = _date;
    final stop = await showModalBottomSheet<ItineraryStop>(
      context: context,
      isScrollControlled: true,
      builder: (_) => AddStopSheet(
        repository: widget.repository,
        previous: _stops.isEmpty ? null : _stops.last,
      ),
    );
    if (stop != null && mounted && date == _date) _update([..._stops, stop]);
  }

  Future<void> _editTime(ItineraryStop stop) async {
    final date = _date;
    final picked = await showTimePicker(
      context: context,
      helpText: 'Start time',
      initialTime: TimeOfDay(
        hour: stop.startMinutes ~/ 60,
        minute: stop.startMinutes % 60,
      ),
    );
    if (picked == null || !mounted || date != _date) return;
    final start = picked.hour * 60 + picked.minute;
    final end = (start + stop.endMinutes - stop.startMinutes).clamp(
      start,
      24 * 60 - 1,
    );
    _update([
      for (final other in _stops)
        other.id == stop.id
            ? other.copyWith(startMinutes: start, endMinutes: end)
            : other,
    ]);
  }

  void _reorder(int oldIndex, int newIndex) {
    final stops = List.of(_stops);
    stops.insert(newIndex, stops.removeAt(oldIndex));
    _update(stops);
  }

  /// Travel time from the stop before [index], and whether the gap allows it.
  Widget _transitLine(int index) {
    final previous = _stops[index - 1];
    final stop = _stops[index];
    final minutes = estimateWalkingMinutes(previous, stop);
    final gap = stop.startMinutes - previous.endMinutes;
    final tooTight = gap < (minutes ?? 0);
    final travel = minutes == null
        ? 'Transit time unknown'
        : '~$minutes min walk (straight line)';
    final warning = gap < 0
        ? ' · Overlaps the previous stop'
        : ' · Only $gap min between stops';
    return Text(
      tooTight ? '$travel$warning' : travel,
      key: Key('itinerary_transit_${stop.id}'),
      style: tooTight
          ? TextStyle(color: Theme.of(context).colorScheme.error)
          : null,
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Workday itinerary'),
        actions: [
          IconButton(
            key: const Key('itinerary_import_bookings'),
            tooltip: 'Import my bookings',
            onPressed: _isImporting || _isLoading ? null : _importBookings,
            icon: const Icon(Icons.event_available),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('itinerary_add_stop'),
        onPressed: _isLoading ? null : _addStop,
        icon: const Icon(Icons.add_location_alt),
        label: const Text('Add stop'),
      ),
      body: Column(
        children: [
          Row(
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              IconButton(
                tooltip: 'Previous day',
                onPressed: () =>
                    _showDate(DateTime(_date.year, _date.month, _date.day - 1)),
                icon: const Icon(Icons.chevron_left),
              ),
              TextButton(
                onPressed: _pickDate,
                child: Text(ItineraryRepository.dateKey(_date)),
              ),
              IconButton(
                tooltip: 'Next day',
                onPressed: () =>
                    _showDate(DateTime(_date.year, _date.month, _date.day + 1)),
                icon: const Icon(Icons.chevron_right),
              ),
            ],
          ),
          Expanded(child: _buildStops()),
        ],
      ),
    );
  }

  Widget _buildStops() {
    if (_isLoading) return const Center(child: CircularProgressIndicator());
    if (_stops.isEmpty) {
      return const Center(child: Text('No stops planned for this day.'));
    }
    return ReorderableListView.builder(
      padding: const EdgeInsets.only(bottom: 96),
      itemCount: _stops.length,
      onReorderItem: _reorder,
      itemBuilder: (context, index) {
        final stop = _stops[index];
        return Card(
          key: ValueKey(stop.id),
          margin: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
          child: ListTile(
            onTap: stop.bookingId == null ? () => _editTime(stop) : null,
            leading: Icon(switch (stop.category) {
              StopCategory.coffee => Icons.local_cafe,
              StopCategory.desk => Icons.desk,
              StopCategory.lounge => Icons.weekend,
            }, semanticLabel: stop.category.name),
            title: Text(stop.venueName),
            subtitle: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text('${stop.timeSlot} · ${stop.bookingLabel}'),
                if (index > 0) _transitLine(index),
              ],
            ),
            trailing: Padding(
              // Leaves room for the drag handle added on desktop.
              padding: const EdgeInsets.only(right: 24),
              child: IconButton(
                key: Key('itinerary_remove_${stop.id}'),
                tooltip: 'Remove stop',
                onPressed: () => _update(
                  _stops.where((other) => other.id != stop.id).toList(),
                ),
                icon: const Icon(Icons.close),
              ),
            ),
          ),
        );
      },
    );
  }
}
