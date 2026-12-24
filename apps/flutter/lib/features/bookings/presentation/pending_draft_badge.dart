import 'package:flutter/material.dart';
import '../data/booking_draft_store.dart';

/// Compact navigation badge displaying the number of offline booking drafts
/// awaiting sync. Automatically hides when [BookingDraftStore.pendingCount] is 0.
class PendingDraftBadge extends StatelessWidget {
  const PendingDraftBadge({
    super.key,
    required this.store,
  });

  final BookingDraftStore store;

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<int>(
      valueListenable: store.pendingCountListenable,
      builder: (context, count, _) {
        if (count <= 0) {
          return const SizedBox.shrink();
        }
        return Container(
          key: const Key('pending-draft-badge'),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
          constraints: const BoxConstraints(minWidth: 18, minHeight: 18),
          decoration: BoxDecoration(
            color: Colors.redAccent,
            borderRadius: BorderRadius.circular(10),
          ),
          child: Text(
            '$count',
            key: const Key('pending-draft-badge-count'),
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 11,
              fontWeight: FontWeight.w600,
              height: 1.2,
            ),
          ),
        );
      },
    );
  }
}
