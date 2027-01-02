import 'package:flutter/material.dart';
import '../domain/venue_reviews.dart';

typedef SubmitAmenityVote = Future<void> Function(
  String venueId,
  AmenityKey amenity,
  VoteDirection direction,
);

class VenueReviewsSection extends StatefulWidget {
  const VenueReviewsSection({
    super.key,
    required this.venueId,
    required this.reviews,
    required this.initialVotes,
    required this.isAuthenticated,
    this.onSubmitVote,
  });

  final String venueId;
  final List<VenueReview> reviews;
  final List<AmenityVoteSummary> initialVotes;
  final bool isAuthenticated;
  final SubmitAmenityVote? onSubmitVote;

  @override
  State<VenueReviewsSection> createState() => _VenueReviewsSectionState();
}

class _VenueReviewsSectionState extends State<VenueReviewsSection> {
  late Map<AmenityKey, AmenityVoteSummary> _votes;

  @override
  void initState() {
    super.initState();
    _votes = {for (final v in widget.initialVotes) v.amenity: v};
  }

  Future<void> _handleVote(AmenityKey amenity, VoteDirection direction) async {
    if (!widget.isAuthenticated) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Sign in to vote on venue amenities.')),
      );
      return;
    }

    final previous = _votes[amenity];
    if (previous == null) return;

    // Optimistic UI update
    setState(() {
      _votes[amenity] = previous.applyOptimisticVote(direction);
    });

    try {
      await widget.onSubmitVote?.call(widget.venueId, amenity, direction);
    } catch (_) {
      if (!mounted) return;
      // Rollback on API failure
      setState(() {
        _votes[amenity] = previous;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Failed to submit vote. Changes reverted.'),
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'Amenity Verification',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        ...AmenityKey.values.map((key) {
          final summary = _votes[key];
          if (summary == null) return const SizedBox.shrink();
          return Card(
            margin: const EdgeInsets.only(bottom: 8),
            child: ListTile(
              title: Text(key.label),
              trailing: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  IconButton(
                    tooltip: 'Upvote ${key.label}',
                    onPressed: () => _handleVote(key, VoteDirection.up),
                    icon: Icon(
                      summary.userVote == VoteDirection.up
                          ? Icons.thumb_up
                          : Icons.thumb_up_outlined,
                    ),
                  ),
                  Text('${summary.upvotes}'),
                  const SizedBox(width: 8),
                  IconButton(
                    tooltip: 'Downvote ${key.label}',
                    onPressed: () => _handleVote(key, VoteDirection.down),
                    icon: Icon(
                      summary.userVote == VoteDirection.down
                          ? Icons.thumb_down
                          : Icons.thumb_down_outlined,
                    ),
                  ),
                  Text('${summary.downvotes}'),
                ],
              ),
            ),
          );
        }),
        const SizedBox(height: 16),
        Text(
          'Reviews',
          style: Theme.of(context).textTheme.titleMedium,
        ),
        const SizedBox(height: 8),
        if (widget.reviews.isEmpty)
          const Text('No reviews yet.')
        else
          ...widget.reviews.map(
            (review) => Card(
              margin: const EdgeInsets.only(bottom: 8),
              child: ListTile(
                title: Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    Text(review.authorName),
                    Text('${review.rating.toStringAsFixed(1)} ★'),
                  ],
                ),
                subtitle: Text(review.comment),
              ),
            ),
          ),
      ],
    );
  }
}
