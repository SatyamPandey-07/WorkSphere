import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/venue_discovery/presentation/venue_share_sheet.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  const platform = MethodChannel('dev.fluttercommunity.plus/share');
  final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

  tearDown(() {
    messenger.setMockMethodCallHandler(platform, null);
  });

  testWidgets('shows venue name and canonical shortlink', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => showVenueShareSheet(
                context,
                venueId: 'venue-123',
                venueName: 'Quiet Desk Hub',
              ),
              child: const Text('Open Share'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open Share'));
    await tester.pumpAndSettle();

    expect(find.text('Share Venue'), findsOneWidget);
    expect(find.text('Quiet Desk Hub'), findsOneWidget);
    expect(
      find.text('https://work-sphere-one.vercel.app/venues/venue-123'),
      findsOneWidget,
    );
  });

  testWidgets('copies shortlink and shows confirmation', (tester) async {
    String? copiedText;

    messenger.setMockMethodCallHandler(
      SystemChannels.platform,
      (call) async {
        if (call.method == 'Clipboard.setData') {
          copiedText = (call.arguments as Map)['text'] as String?;
        }
        return null;
      },
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => showVenueShareSheet(
                context,
                venueId: 'venue-123',
                venueName: 'Quiet Desk Hub',
              ),
              child: const Text('Open Share'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open Share'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Copy Shortlink'));
    await tester.pumpAndSettle();

    expect(
      copiedText,
      'https://work-sphere-one.vercel.app/venues/venue-123',
    );
    expect(find.text('Copied to clipboard!'), findsOneWidget);
  });

  testWidgets('calls native share with venue details', (tester) async {
    MethodCall? receivedCall;

    messenger.setMockMethodCallHandler(
      platform,
      (call) async {
        receivedCall = call;
        return <String, dynamic>{'status': 'success'};
      },
    );

    await tester.pumpWidget(
      MaterialApp(
        home: Builder(
          builder: (context) => Scaffold(
            body: TextButton(
              onPressed: () => showVenueShareSheet(
                context,
                venueId: 'venue-123',
                venueName: 'Quiet Desk Hub',
              ),
              child: const Text('Open Share'),
            ),
          ),
        ),
      ),
    );

    await tester.tap(find.text('Open Share'));
    await tester.pumpAndSettle();

    await tester.tap(find.text('Share Venue'));
    await tester.pumpAndSettle();

    expect(receivedCall, isNotNull);
    expect(receivedCall!.method, 'share');
    expect(receivedCall!.arguments.toString(), contains('Quiet Desk Hub'));
    expect(
      receivedCall!.arguments.toString(),
      contains('https://work-sphere-one.vercel.app/venues/venue-123'),
    );
  });
}
