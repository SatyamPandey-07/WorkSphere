import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../data/booking_connectivity.dart';

/// Reservation screen that connects to [BookingConnectivity] and displays a
/// non-blocking inline offline notice when disconnected.
class BookingReservationScreen extends StatefulWidget {
  const BookingReservationScreen({
    super.key,
    required this.connectivity,
    this.onSubmit,
  });

  final BookingConnectivity connectivity;
  final ValueChanged<bool>? onSubmit;

  @override
  State<BookingReservationScreen> createState() =>
      _BookingReservationScreenState();
}

class _BookingReservationScreenState extends State<BookingReservationScreen> {
  late bool _isOnline;
  StreamSubscription<bool>? _subscription;
 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217

 feat/flutter-booking-offline-notice-11217

 feat/flutter-pending-draft-badge

  @override
  void initState() {
    super.initState();
    _isOnline = widget.connectivity.isOnline;
    _subscription = widget.connectivity.onStatusChanged.listen((online) {
      if (!mounted) return;
      setState(() => _isOnline = online);
    });
 main

 fix/flutter-router-deep-link-hardening

  @override
  void initState() {
    super.initState();
    _isOnline = widget.connectivity.isOnline;
    _subscription = widget.connectivity.onStatusChanged.listen((online) {
      if (!mounted) return;
      setState(() => _isOnline = online);
    });


 fix/cors-vary-origin-11029
 main
  @override
  void initState() {
    super.initState();
    _isOnline = widget.connectivity.isOnline;
    _subscription = widget.connectivity.onStatusChanged.listen((online) {
      if (!mounted) return;
      setState(() => _isOnline = online);
    });

  Future<void> _queueReservation() async {
    setState(() => _isSubmitting = true);
    final localDate =
        BookingDateNormalization.toPickerDate(_reservationDate);
    final start = DateTime(
      localDate.year,
      localDate.month,
      localDate.day,
      9,
    );
    final end = DateTime(
      localDate.year,
      localDate.month,
      localDate.day,
      17,
    );
    try {
      BookingDateNormalization.validateRange(start: start, end: end);
      await widget.syncWorker.enqueueReservation(<String, dynamic>{
        'venueId': widget.venueId,
        'startTime': start.toUtc().toIso8601String(),
        'endTime': end.toUtc().toIso8601String(),
        'guests': _guestCount,
      });
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            widget.syncWorker.isOnline
                ? 'Reservation request saved.'
                : 'Reservation saved offline and will sync when connected.',
          ),
        ),
      );
    } on BookingDateRangeException catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text(error.toString())),
        );
      }
    } catch (_) {
      if (!mounted) {
        return;
      }
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Unable to save this reservation. Please try again.'),
        ),
      );
    } finally {
      if (mounted) {
        setState(() => _isSubmitting = false);
      }
    }
 main
 feat/flutter-booking-offline-notice-11217

 main
 main
 main
  }

  @override
  void dispose() {
    _subscription?.cancel();
    super.dispose();
  }

  void _handleSubmit() {
    HapticFeedback.lightImpact();
    widget.onSubmit?.call(_isOnline);
  }

  @override
  Widget build(BuildContext context) {
    final buttonLabel =
        _isOnline ? 'Confirm Reservation' : 'Queue Offline Draft';

    return Scaffold(
      appBar: AppBar(title: const Text('Reserve Desk')),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (!_isOnline)
              Container(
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
            const Text('Ready to complete your desk reservation.'),
            const SizedBox(height: 24),
            ElevatedButton(
              key: const Key('booking-submit-button'),
              onPressed: _handleSubmit,
              child: Text(buttonLabel),
            ),
 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217
 feat/flutter-booking-offline-notice-11217

 feat/flutter-pending-draft-badge
          ],
        ),
 main

 fix/flutter-router-deep-link-hardening
          ],
        ),

 fix/cors-vary-origin-11029
 main
          ],
        ),

            onChanged: (value) {
              if (value != null) {
                setState(() => _guestCount = value);
              }
            },
          ),
          const SizedBox(height: 20),
          FilledButton.icon(
            onPressed: _isSubmitting ? null : _queueReservation,
            icon: const Icon(Icons.event_available_outlined),
            label: Text(_isSubmitting ? 'Saving…' : 'Request reservation'),
          ),
          const SizedBox(height: 24),
          Text('Your booking requests', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          AnimatedBuilder(
            animation: widget.syncWorker,
            builder: (context, _) {
              final drafts = widget.syncWorker.drafts
                  .where((draft) => draft.payload['venueId'] == widget.venueId)
                  .toList(growable: false);
              if (drafts.isEmpty) {
                return const Text('No reservation requests yet.');
              }
              return Column(
                children: drafts.map(_buildDraftStatus).toList(growable: false),
              );
            },
          ),
        ],
      ),
    );
  }

  Widget _buildDraftStatus(BookingDraft draft) {
    final status = switch (draft.status) {
      BookingDraftStatus.pending =>
        draft.attemptCount > 0 ? 'Retry scheduled' : 'Waiting to sync',
      BookingDraftStatus.syncing => 'Syncing',
      BookingDraftStatus.completed => 'Confirmed',
      BookingDraftStatus.failed => 'Could not be submitted',
      BookingDraftStatus.conflict => 'Needs conflict resolution',
    };
    final icon = switch (draft.status) {
      BookingDraftStatus.pending => Icons.cloud_upload_outlined,
      BookingDraftStatus.syncing => Icons.sync,
      BookingDraftStatus.completed => Icons.check_circle_outline,
      BookingDraftStatus.failed => Icons.error_outline,
      BookingDraftStatus.conflict => Icons.sync_problem,
    };
    return ListTile(
      dense: true,
      contentPadding: EdgeInsets.zero,
      leading: Icon(icon),
      title: Text(status),
      subtitle: Text(
        draft.status == BookingDraftStatus.failed ||
                draft.status == BookingDraftStatus.conflict
            ? draft.lastError ?? 'Please review this reservation request.'
            : 'Request ${draft.idempotencyKey.substring(0, draft.idempotencyKey.length < 12 ? draft.idempotencyKey.length : 12)}',
 main
 feat/flutter-booking-offline-notice-11217

 main
 main
 main
      ),
    );
  }
}
