import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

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
  });

  final BookingConnectivity connectivity;
  final ValueChanged<bool>? onSubmit;

  /// When the current seat hold ends, or `null` when no seat is held.
  final DateTime? holdExpiresAt;

  /// Called once when the hold expires while the screen is open.
  final VoidCallback? onHoldExpired;

  final DateTime Function() nowProvider;

  @override
  State<BookingReservationScreen> createState() =>
      _BookingReservationScreenState();
}

class _BookingReservationScreenState extends State<BookingReservationScreen> {
  late bool _isOnline;
  StreamSubscription<bool>? _subscription;

  bool get _isHoldExpired {
    final expiresAt = widget.holdExpiresAt;
    return expiresAt != null && !expiresAt.isAfter(widget.nowProvider());
  }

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

  void _handleHoldExpired() {
    setState(() {});
    widget.onHoldExpired?.call();
  }

  void _handleSubmit() {
    // The hold can run out between the last frame and this tap.
    if (_isHoldExpired) {
      setState(() {});
      return;
    }
    HapticFeedback.lightImpact();
    widget.onSubmit?.call(_isOnline);
  }

  @override
  Widget build(BuildContext context) {
    final holdExpiresAt = widget.holdExpiresAt;
    final buttonLabel = _isOnline
        ? 'Confirm Reservation'
        : 'Queue Offline Draft';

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
            const SizedBox(height: 24),
            ElevatedButton(
              key: const Key('booking-submit-button'),
              onPressed: _isHoldExpired ? null : _handleSubmit,
              child: Text(buttonLabel),
            ),
          ],
        ),
      ),
    );
  }
}
