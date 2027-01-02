import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:worksphere_app/features/chat/domain/venue_chat.dart';
import 'package:worksphere_app/features/chat/presentation/venue_chat_screen.dart';

void main() {
  group('sanitizeChatMessage', () {
    test('strips HTML/script tags and control characters', () {
      expect(
        sanitizeChatMessage('  Hello <script>alert(1)</script><b>world</b>!\x00  '),
        'Hello world!',
      );
    });

    test('enforces maxLength', () {
      expect(sanitizeChatMessage('a' * 600, maxLength: 500).length, 500);
    });
  });

  testWidgets('displays messages, typing indicator, and sends sanitized input',
      (tester) async {
    final client = LocalVenueChatClient(currentUser: 'Soham');
    addTearDown(client.dispose);

    await tester.pumpWidget(
      MaterialApp(
        home: VenueChatScreen(
          roomId: 'room-1',
          roomTitle: 'Quiet Study Room',
          client: client,
          initialMessages: [
            ChatMessage(
              id: 'm1',
              roomId: 'room-1',
              senderName: 'Riya',
              body: 'Anyone sitting near the power strip?',
              sentAt: DateTime(2027, 1, 1, 10, 0),
            ),
          ],
        ),
      ),
    );

    expect(find.text('Quiet Study Room'), findsOneWidget);
    expect(find.text('Anyone sitting near the power strip?'), findsOneWidget);

    client.emitEvent(const ChatTypingEvent(userName: 'Riya', isTyping: true));
    await tester.pump();
    expect(find.text('Riya is typing...'), findsOneWidget);

    await tester.enterText(
      find.byType(TextField),
      '  Yes <script>x</script>row 2  ',
    );
    await tester.tap(find.byTooltip('Send message'));
    await tester.pumpAndSettle();

    expect(find.text('Yes row 2'), findsOneWidget);
  });
}
