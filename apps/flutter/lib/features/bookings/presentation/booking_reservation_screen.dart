import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:worksphere_app/core/widgets/network_status_pill.dart';

import '../data/booking_connectivity.dart';
import 'seat_hold_countdown_badge.dart';

/// Reservation screen that connects to [BookingConnectivity] and displays a
/// non-blocking inline offline notice when disconnected.
///
/// When [holdExpiresAt] is set, a live countdown badge shows the remaining
/// seat hold, and the reservation can no longer be submitted once it expires.
class BookingReservationScreen extends StatefulWidget {
  const BookingReservationScreen({
    super.key,
    required this.connectivity,
    this.onSubmit,
    this.holdExpiresAt,
    this.onHoldExpired,
    this.nowProvider = DateTime.now,
    this.startTime,
    this.hourlyRate,
    this.currencySymbol = '\$',
    this.onEndTimeChanged,
    this.venueName,
  }) : assert(hourlyRate == null ||
            (hourlyRate >= 0 && hourlyRate < double.infinity));

  final BookingConnectivity connectivity;
  final ValueChanged<bool>? onSubmit;

  /// When the current seat hold ends, or `null` when no seat is held.
  final DateTime? holdExpiresAt;

  /// Called once when the hold expires while the screen is open.
  final VoidCallback? onHoldExpired;

  final DateTime Function() nowProvider;

  /// Booking start, or the current time when the screen opens.
  final DateTime? startTime;

  /// Price per hour in [currencySymbol]. Omit when pricing is unavailable.
  final double? hourlyRate;
  final String currencySymbol;

  /// Called with the new end time when a duration is selected.
  final ValueChanged<DateTime>? onEndTimeChanged;
  final String? venueName;

  @override
  State<BookingReservationScreen> createState() =>
      _BookingReservationScreenState();
}

class _BookingReservationScreenState extends State<BookingReservationScreen> {
  static const _presets = <int>[1, 2, 4, 8];
  late final DateTime _defaultStart;
  int _durationHours = 1;
  bool _confirming = false;
  late bool _isOnline;
  StreamSubscription<bool>? _subscription;

  DateTime get _endTime =>
      (widget.startTime ?? _defaultStart).add(Duration(hours: _durationHours));

  bool get _isHoldExpired {
    final expiresAt = widget.holdExpiresAt;
    return expiresAt != null && !expiresAt.isAfter(widget.nowProvider());
  }

  @override
  void initState() {
    super.initState();
    _defaultStart = widget.nowProvider();
    _isOnline = widget.connectivity.isOnline;
    _subscription = widget.connectivity.onStatusChanged.listen((online) {
      if (!mounted) return;
      setState(() => _isOnline = online);
    });
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }

  void _handleHoldExpired() {
    setState(() {});
    widget.onHoldExpired?.call();
  }

  Future<void> _handleSubmit() async {
    // The hold can run out between the last frame and this tap.
    if (_isHoldExpired) {
      setState(() {});
      return;
    }
    if (_confirming) return;
    _confirming = true;
    final localizations = MaterialLocalizations.of(context);
    String formatTime(DateTime time) =>
        '${localizations.formatMediumDate(time)}, '
        '${localizations.formatTimeOfDay(TimeOfDay.fromDateTime(time))}';
    final rate = widget.hourlyRate;
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Confirm reservation'),
        content: Text(
          'Venue: ${widget.venueName ?? 'Workspace'}\n'
          'Start: ${formatTime(widget.startTime ?? _defaultStart)}\n'
          'End: ${formatTime(_endTime)}\n'
          'Estimated total: ${rate == null ? 'Unavailable' : '${widget.currencySymbol}${(rate * _durationHours).toStringAsFixed(2)}'}',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    _confirming = false;
    if (!mounted || confirmed != true) return;
    if (_isHoldExpired) {
      setState(() {});
      return;
    }
    HapticFeedback.lightImpact();
    widget.onSubmit?.call(_isOnline);
  }

  void _selectDuration(int hours) {
    if (_durationHours == hours) return;
    setState(() => _durationHours = hours);
    widget.onEndTimeChanged?.call(_endTime);
  }

  Widget _buildDurationPicker(BuildContext context) {
    final localizations = MaterialLocalizations.of(context);
    final end = _endTime;
    final endLabel = '${localizations.formatMediumDate(end)}, '
        '${localizations.formatTimeOfDay(TimeOfDay.fromDateTime(end))}';
    final rate = widget.hourlyRate;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Semantics(
          header: true,
          child: Text(
            'Booking duration',
            style: Theme.of(context).textTheme.titleMedium,
          ),
        ),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          children: [
            for (final hours in _presets)
              MergeSemantics(
                child: Semantics(
                  hint: 'Select this booking duration',
                  child: ChoiceChip(
                    key: Key('booking-duration-$hours'),
                    label: Text(
                      hours == 8 ? 'Full Day (8h)' : '${hours}h',
                      semanticsLabel: hours == 1
                          ? '1 hour'
                          : hours == 8
                              ? 'Full day, 8 hours'
                              : '$hours hours',
                    ),
                    selected: _durationHours == hours,
                    onSelected: (_) => _selectDuration(hours),
                  ),
                ),
              ),
          ],
        ),
        const SizedBox(height: 12),
        Semantics(
          liveRegion: true,
          child: Text('Ends: $endLabel', key: const Key('booking-end-time')),
        ),
        if (rate != null)
          Semantics(
            liveRegion: true,
            child: Text(
              'Estimated total: ${widget.currencySymbol}${(rate * _durationHours).toStringAsFixed(2)}',
              key: const Key('booking-total-cost'),
            ),
          ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final holdExpiresAt = widget.holdExpiresAt;
    final buttonLabel = _isOnline
        ? 'Confirm Reservation'
        : 'Queue Offline Draft';

    return Scaffold(
      appBar: AppBar(
        title: const Text('Reserve Desk'),
        actions: [NetworkStatusPill(connectivity: widget.connectivity)],
      ),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!_isOnline)
              Semantics(
                liveRegion: true,
                child: Container(
                  key: const Key('offline-booking-banner'),
                  margin: const EdgeInsets.only(bottom: 16),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: Colors.amber.shade100,
                    border: Border.all(color: Colors.amber.shade700),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: const Row(
                    children: [
                      Icon(Icons.wifi_off, color: Colors.black87),
                      SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'You are offline. Your reservation will be queued as a draft and synced once you reconnect.',
                          style: TextStyle(color: Colors.black87),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            if (holdExpiresAt != null) ...[
              Align(
                alignment: AlignmentDirectional.centerStart,
                child: SeatHoldCountdownBadge(
                  key: const Key('seat-hold-countdown-badge'),
                  expiresAt: holdExpiresAt,
                  onExpired: _handleHoldExpired,
                  nowProvider: widget.nowProvider,
                ),
              ),
              const SizedBox(height: 16),
            ],
            Text(
              _isHoldExpired
                  ? 'Your seat hold has expired. Select the seat again to continue.'
                  : 'Ready to complete your desk reservation.',
            ),
            const SizedBox(height: 16),
            _buildDurationPicker(context),
            const SizedBox(height: 24),
            MergeSemantics(
              child: Semantics(
                hint: _isHoldExpired
                    ? 'Select the seat again before continuing'
                    : _isOnline
                        ? 'Confirm this desk reservation'
                        : 'Save this reservation as an offline draft',
                child: ElevatedButton(
                  key: const Key('booking-submit-button'),
                  onPressed: _isHoldExpired ? null : _handleSubmit,
                  child: Text(buttonLabel),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
