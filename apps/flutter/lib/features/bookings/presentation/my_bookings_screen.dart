import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:worksphere_app/core/widgets/network_status_pill.dart';
import 'package:worksphere_app/features/bookings/data/booking_connectivity.dart';

enum BookingStatus { upcoming, activeHold, past, cancelled }

class BookingRecord {
  const BookingRecord({
    required this.id,
    required this.venueName,
    required this.startTime,
    required this.endTime,
    required this.status,
    this.seatLabel,
    this.holdExpiresAt,
  });

  final String id;
  final String venueName;
  final DateTime startTime;
  final DateTime endTime;
  final BookingStatus status;
  final String? seatLabel;
  final DateTime? holdExpiresAt;

  BookingRecord copyWith({BookingStatus? status}) {
    return BookingRecord(
      id: id,
      venueName: venueName,
      startTime: startTime,
      endTime: endTime,
      status: status ?? this.status,
      seatLabel: seatLabel,
      holdExpiresAt: holdExpiresAt,
    );
  }
}

String formatCountdown(Duration remaining) {
  if (remaining.isNegative || remaining == Duration.zero) {
    return 'Expired';
  }
  final minutes = remaining.inMinutes.remainder(60).toString().padLeft(2, '0');
  final seconds = remaining.inSeconds.remainder(60).toString().padLeft(2, '0');
  final hours = remaining.inHours;
  if (hours > 0) {
    return '${hours}h ${minutes}m ${seconds}s';
  }
  return '$minutes:$seconds';
}

class MyBookingsScreen extends StatefulWidget {
  const MyBookingsScreen({
    super.key,
    required this.bookings,
    this.onCancelBooking,
    this.nowProvider,
    this.connectivity,
    this.onFindWorkspace,
  });

  final List<BookingRecord> bookings;
  final Future<void> Function(String bookingId)? onCancelBooking;
  final DateTime Function()? nowProvider;
  final BookingConnectivity? connectivity;
  final VoidCallback? onFindWorkspace;

  @override
  State<MyBookingsScreen> createState() => _MyBookingsScreenState();
}

class _MyBookingsScreenState extends State<MyBookingsScreen> {
  late List<BookingRecord> _bookings;
  Timer? _ticker;
  DateTime _now = DateTime.now();

  @override
  void initState() {
    super.initState();
    _bookings = List<BookingRecord>.from(widget.bookings);
    _now = (widget.nowProvider ?? DateTime.now)();
    _ticker = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      setState(() {
        _now = (widget.nowProvider ?? DateTime.now)();
      });
    });
  }

  @override
  void dispose() {
    _ticker?.cancel();
    super.dispose();
  }

  Future<void> _confirmAndCancel(BookingRecord booking) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Cancel Booking'),
        content: Text(
          'Are you sure you want to cancel your booking at ${booking.venueName}?',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(context).pop(false),
            child: const Text('Keep'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text('Confirm Cancel'),
          ),
        ],
      ),
    );

    if (confirmed != true || !mounted) return;

    await widget.onCancelBooking?.call(booking.id);
    if (!mounted) return;
    setState(() {
      _bookings = _bookings
          .map(
            (item) => item.id == booking.id
                ? item.copyWith(status: BookingStatus.cancelled)
                : item,
          )
          .toList();
    });
  }

  List<BookingRecord> _byStatus(BookingStatus status) {
    return _bookings.where((b) => b.status == status).toList();
  }

  Future<void> _copyBookingId(String id) async {
    String message;
    try {
      await Clipboard.setData(ClipboardData(text: id));
      message = 'Booking ID copied';
    } catch (_) {
      message = 'Unable to copy booking ID';
    }
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..clearSnackBars()
      ..showSnackBar(SnackBar(content: Text(message)));
  }

  Widget _buildList(BookingStatus status, String emptyMessage) {
    final items = _byStatus(status);
    if (items.isEmpty) {
      if (_bookings.isEmpty && status == BookingStatus.upcoming) {
        return Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.event_available_outlined, size: 48),
                const SizedBox(height: 12),
                Text(
                  'No bookings yet',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 8),
                const Text(
                  'Discover a workspace and reserve a desk to get started.',
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 16),
                FilledButton.icon(
                  key: const Key('find-workspace'),
                  onPressed: widget.onFindWorkspace ??
                      () => Navigator.of(context).pushNamed('/discover'),
                  icon: const Icon(Icons.search),
                  label: const Text('Find a Workspace'),
                ),
              ],
            ),
          ),
        );
      }
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Text(emptyMessage),
        ),
      );
    }

    return ListView.separated(
      padding: const EdgeInsets.all(16),
      itemCount: items.length,
      separatorBuilder: (_, __) => const SizedBox(height: 12),
      itemBuilder: (context, index) {
        final booking = items[index];
        final canCancel = booking.status == BookingStatus.upcoming ||
            booking.status == BookingStatus.activeHold;
        final countdown = booking.holdExpiresAt != null
            ? formatCountdown(booking.holdExpiresAt!.difference(_now))
            : null;

        return Card(
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  booking.venueName,
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                Row(
                  children: [
                    Expanded(child: Text('Booking ID: ${booking.id}')),
                    IconButton(
                      key: ValueKey('copy-booking-id-${booking.id}'),
                      tooltip: 'Copy booking ID',
                      onPressed: () => _copyBookingId(booking.id),
                      icon: const Icon(Icons.copy_outlined),
                    ),
                  ],
                ),
                if (booking.seatLabel != null) ...[
                  const SizedBox(height: 4),
                  Text('Seat: ${booking.seatLabel}'),
                ],
                const SizedBox(height: 6),
                Text(
                  '${booking.startTime.toLocal()} - ${booking.endTime.toLocal()}',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                if (booking.status == BookingStatus.activeHold &&
                    countdown != null) ...[
                  const SizedBox(height: 8),
                  Chip(
                    avatar: const Icon(Icons.timer_outlined, size: 16),
                    label: Text('Hold expires in $countdown'),
                  ),
                ],
                if (canCancel) ...[
                  const SizedBox(height: 10),
                  Align(
                    alignment: Alignment.centerRight,
                    child: OutlinedButton.icon(
                      onPressed: () => _confirmAndCancel(booking),
                      icon: const Icon(Icons.cancel_outlined, size: 18),
                      label: const Text('Cancel'),
                    ),
                  ),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 4,
      child: Scaffold(
        appBar: AppBar(
          title: const Text('My Bookings'),
          actions: [NetworkStatusPill(connectivity: widget.connectivity)],
          bottom: const TabBar(
            isScrollable: true,
            tabs: [
              Tab(text: 'Upcoming'),
              Tab(text: 'Active Hold'),
              Tab(text: 'Past'),
              Tab(text: 'Cancelled'),
            ],
          ),
        ),
        body: TabBarView(
          children: [
            _buildList(BookingStatus.upcoming, 'No upcoming bookings.'),
            _buildList(BookingStatus.activeHold, 'No active holds.'),
            _buildList(BookingStatus.past, 'No past bookings.'),
            _buildList(BookingStatus.cancelled, 'No cancelled bookings.'),
          ],
        ),
      ),
    );
  }
}
