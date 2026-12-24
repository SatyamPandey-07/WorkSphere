import 'package:flutter/foundation.dart';

/// Represents a booking reservation draft queued while offline.
class BookingDraft {
  const BookingDraft({
    required this.id,
    required this.venueId,
    required this.createdAt,
  });

  final String id;
  final String venueId;
  final DateTime createdAt;
}

/// Reactive store for offline booking drafts awaiting sync.
///
/// Exposes [pendingCount] and [pendingCountListenable] so navigation chrome
/// and badges can update reactively whenever drafts are added or synced.
class BookingDraftStore extends ChangeNotifier {
  final List<BookingDraft> _pendingDrafts = <BookingDraft>[];
  final ValueNotifier<int> _pendingCountNotifier = ValueNotifier<int>(0);

  /// Unmodifiable snapshot of drafts currently awaiting sync.
  List<BookingDraft> get pendingDrafts =>
      List<BookingDraft>.unmodifiable(_pendingDrafts);

  /// Current number of offline booking drafts awaiting sync.
  int get pendingCount => _pendingDrafts.length;

  /// Reactive listenable emitting the latest [pendingCount].
  ValueListenable<int> get pendingCountListenable => _pendingCountNotifier;

  /// Queues a new offline booking draft and notifies listeners.
  void addDraft(BookingDraft draft) {
    _pendingDrafts.add(draft);
    _syncCount();
  }

  /// Marks a draft as synced and removes it from the pending queue.
  bool markSynced(String draftId) {
    final before = _pendingDrafts.length;
    _pendingDrafts.removeWhere((draft) => draft.id == draftId);
    final removed = _pendingDrafts.length != before;
    if (removed) {
      _syncCount();
    }
    return removed;
  }

  /// Clears all pending drafts after a bulk sync.
  void clearAll() {
    if (_pendingDrafts.isEmpty) return;
    _pendingDrafts.clear();
    _syncCount();
  }

  void _syncCount() {
    _pendingCountNotifier.value = _pendingDrafts.length;
    notifyListeners();
  }

  @override
  void dispose() {
    _pendingCountNotifier.dispose();
    super.dispose();
  }
}
