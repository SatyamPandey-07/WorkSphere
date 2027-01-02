import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/material.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';

/// Compact connectivity indicator for screen app bars.
class NetworkStatusPill extends StatefulWidget {
  const NetworkStatusPill({super.key, this.connectivity});

  final BookingConnectivity? connectivity;

  @override
  State<NetworkStatusPill> createState() => _NetworkStatusPillState();
}

class _NetworkStatusPillState extends State<NetworkStatusPill> {
  late Stream<bool> _updates;

  void _configure() {
    _updates = widget.connectivity?.onStatusChanged ??
        bookingConnectivityChanges(Connectivity());
  }

  @override
  void initState() {
    super.initState();
    _configure();
  }

  @override
  void didUpdateWidget(covariant NetworkStatusPill oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.connectivity != widget.connectivity) _configure();
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<bool>(
      stream: _updates,
      initialData: widget.connectivity?.isOnline,
      builder: (context, snapshot) {
        final online = snapshot.hasError ? null : snapshot.data;
        final label = online == null ? 'Checking' : (online ? 'Online' : 'Offline');
        return Padding(
          padding: const EdgeInsets.symmetric(horizontal: 8),
          child: Center(
            child: Chip(
              visualDensity: VisualDensity.compact,
              avatar: Icon(
                online == null ? Icons.network_check :
                    (online ? Icons.wifi : Icons.wifi_off),
                size: 16,
              ),
              label: Text(label),
            ),
          ),
        );
      },
    );
  }
}

