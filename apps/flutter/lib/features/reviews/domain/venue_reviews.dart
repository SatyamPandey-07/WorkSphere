enum AmenityKey {
  wifiQuality('wifi_quality', 'WiFi Quality'),
  outlets('outlets', 'Outlets'),
  quietness('quietness', 'Quietness'),
  petPolicy('pet_policy', 'Pet Policy');

  const AmenityKey(this.apiKey, this.label);
  final String apiKey;
  final String label;
}

enum VoteDirection { up, down }

class AmenityVoteSummary {
  const AmenityVoteSummary({
    required this.amenity,
    required this.upvotes,
    required this.downvotes,
    this.userVote,
  });

  final AmenityKey amenity;
  final int upvotes;
  final int downvotes;
  final VoteDirection? userVote;

  AmenityVoteSummary applyOptimisticVote(VoteDirection direction) {
    var nextUp = upvotes;
    var nextDown = downvotes;
    VoteDirection? nextVote = direction;

    if (userVote == direction) {
      // Toggle off existing vote
      if (direction == VoteDirection.up) nextUp -= 1;
      if (direction == VoteDirection.down) nextDown -= 1;
      nextVote = null;
    } else {
      // Switch or cast new vote
      if (userVote == VoteDirection.up) nextUp -= 1;
      if (userVote == VoteDirection.down) nextDown -= 1;
      if (direction == VoteDirection.up) nextUp += 1;
      if (direction == VoteDirection.down) nextDown += 1;
    }

    return AmenityVoteSummary(
      amenity: amenity,
      upvotes: nextUp < 0 ? 0 : nextUp,
      downvotes: nextDown < 0 ? 0 : nextDown,
      userVote: nextVote,
    );
  }
}

class VenueReview {
  const VenueReview({
    required this.id,
    required this.authorName,
    required this.rating,
    required this.comment,
    required this.createdAt,
  });

  final String id;
  final String authorName;
  final double rating;
  final String comment;
  final DateTime createdAt;
}
