import 'dart:async';
import 'package:flutter/material.dart';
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

  @override
  void initState() {
    super.initState();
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

  void _handleSubmit() {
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
          ],
        ),
      ),
    );
  }
}
