import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/reviews/domain/venue_reviews.dart';
import 'package:worksphere_app/features/reviews/presentation/venue_reviews_section.dart';

void main() {
  List<AmenityVoteSummary> initialVotes() => const [
        AmenityVoteSummary(
          amenity: AmenityKey.wifiQuality,
          upvotes: 10,
          downvotes: 2,
        ),
        AmenityVoteSummary(
          amenity: AmenityKey.outlets,
          upvotes: 6,
          downvotes: 1,
        ),
        AmenityVoteSummary(
          amenity: AmenityKey.quietness,
          upvotes: 8,
          downvotes: 3,
        ),
        AmenityVoteSummary(
          amenity: AmenityKey.petPolicy,
          upvotes: 4,
          downvotes: 0,
        ),
      ];

  final sampleReviews = [
    VenueReview(
      id: 'r1',
      authorName: 'Aarav',
      rating: 4.5,
      comment: 'Fast WiFi and plenty of charging spots.',
      createdAt: DateTime(2027, 1, 1),
    ),
  ];

  testWidgets('renders reviews and amenity vote rows', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: VenueReviewsSection(
              venueId: 'v1',
              reviews: sampleReviews,
              initialVotes: initialVotes(),
              isAuthenticated: true,
            ),
          ),
        ),
      ),
    );

    expect(find.text('Aarav'), findsOneWidget);
    expect(find.text('Fast WiFi and plenty of charging spots.'), findsOneWidget);
    expect(find.text('WiFi Quality'), findsOneWidget);
    expect(find.text('Outlets'), findsOneWidget);
    expect(find.text('Quietness'), findsOneWidget);
    expect(find.text('Pet Policy'), findsOneWidget);
  });

  testWidgets('applies optimistic upvote and rolls back on API failure',
      (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: VenueReviewsSection(
              venueId: 'v1',
              reviews: sampleReviews,
              initialVotes: initialVotes(),
              isAuthenticated: true,
              onSubmitVote: (_, __, ___) async {
                throw Exception('API failure');
              },
            ),
          ),
        ),
      ),
    );

    expect(find.text('10'), findsOneWidget);
    await tester.tap(find.byTooltip('Upvote WiFi Quality'));
    await tester.pumpAndSettle();

    // Rolled back to original count after API error
    expect(find.text('10'), findsOneWidget);
    expect(
      find.text('Failed to submit vote. Changes reverted.'),
      findsOneWidget,
    );
  });

  testWidgets('blocks voting when unauthenticated', (tester) async {
    var called = false;
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: SingleChildScrollView(
            child: VenueReviewsSection(
              venueId: 'v1',
              reviews: sampleReviews,
              initialVotes: initialVotes(),
              isAuthenticated: false,
              onSubmitVote: (_, __, ___) async {
                called = true;
              },
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.byTooltip('Upvote WiFi Quality'));
    await tester.pumpAndSettle();

    expect(called, isFalse);
    expect(find.text('Sign in to vote on venue amenities.'), findsOneWidget);
  });
}
