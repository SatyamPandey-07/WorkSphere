import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/profile/domain/nomad_passport.dart';
import 'package:worksphere_app/features/profile/presentation/nomad_passport_gallery.dart';

void main() {
  testWidgets('renders loading skeleton when isLoading is true', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: NomadPassportGallery(isLoading: true),
        ),
      ),
    );

    expect(
      find.byKey(const Key('nomad_passport_loading_skeleton')),
      findsOneWidget,
    );
  });

  testWidgets('renders empty state when no stamps, streaks, or badges exist',
      (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: NomadPassportGallery(),
        ),
      ),
    );

    expect(find.text('No passport stamps or badges yet.'), findsOneWidget);
  });

  testWidgets('renders country stamps, streak credentials, and badges',
      (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: NomadPassportGallery(
            stamps: [
              CountryStamp(
                countryCode: 'IN',
                countryName: 'India',
                city: 'Mumbai',
                earnedAt: DateTime(2027, 1, 1),
              ),
            ],
            streaks: const [
              StreakCredential(
                id: 's1',
                title: 'Weekly Focus Streak',
                days: 14,
                isActive: true,
              ),
            ],
            badges: const [
              AchievementBadge(
                id: 'b1',
                name: 'Early Bird',
                description: 'Checked in before 8 AM five times.',
              ),
            ],
          ),
        ),
      ),
    );

    expect(find.text('IN'), findsOneWidget);
    expect(find.text('India • Mumbai'), findsOneWidget);
    expect(find.text('Weekly Focus Streak'), findsOneWidget);
    expect(find.text('14 days'), findsOneWidget);
    expect(find.text('Early Bird'), findsOneWidget);
    expect(find.text('Checked in before 8 AM five times.'), findsOneWidget);
  });
}
