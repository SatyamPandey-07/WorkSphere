import 'dart:async';

/// Strips control characters, HTML/script tags, collapses excess whitespace,
/// and enforces [maxLength] before messages are sent or rendered.
String sanitizeChatMessage(String raw, {int maxLength = 500}) {
  var cleaned = raw
      .replaceAll(RegExp(r'<script[^>]*>.*?</script>', caseSensitive: false, dotAll: true), '')
      .replaceAll(RegExp(r'<[^>]+>'), '')
      .replaceAll(RegExp(r'[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]'), '')
      .trim();

  if (cleaned.length > maxLength) {
    cleaned = cleaned.substring(0, maxLength).trim();
  }
  return cleaned;
}

class ChatMessage {
  const ChatMessage({
    required this.id,
    required this.roomId,
    required this.senderName,
    required this.body,
    required this.sentAt,
    this.isOwnMessage = false,
  });

  final String id;
  final String roomId;
  final String senderName;
  final String body;
  final DateTime sentAt;
  final bool isOwnMessage;

  factory ChatMessage.fromJson(Map<String, dynamic> json, {String? currentUser}) {
    final sender = (json['senderName'] ?? json['sender'] ?? 'Guest').toString();
    return ChatMessage(
      id: (json['id'] ?? '').toString(),
      roomId: (json['roomId'] ?? json['venueId'] ?? '').toString(),
      senderName: sender,
      body: sanitizeChatMessage((json['body'] ?? json['message'] ?? '').toString()),
      sentAt: DateTime.tryParse((json['sentAt'] ?? json['createdAt'] ?? '').toString()) ??
          DateTime.now(),
      isOwnMessage: currentUser != null && sender == currentUser,
    );
  }
}

sealed class ChatSseEvent {
  const ChatSseEvent();
}

class ChatMessageEvent extends ChatSseEvent {
  const ChatMessageEvent(this.message);
  final ChatMessage message;
}

class ChatTypingEvent extends ChatSseEvent {
  const ChatTypingEvent({required this.userName, required this.isTyping});
  final String userName;
  final bool isTyping;
}

/// Abstract client matching `/api/chat` and `SseClient` so tests can inject a mock stream.
abstract class VenueChatClient {
  Stream<ChatSseEvent> subscribe(String roomId);
  Future<void> sendMessage(String roomId, String sanitizedBody);
  Future<void> setTyping(String roomId, bool isTyping);
}

/// Lightweight in-memory/controller-backed implementation for local use and widget tests.
class LocalVenueChatClient implements VenueChatClient {
  LocalVenueChatClient({this.currentUser = 'You'});

  final String currentUser;
  final _controller = StreamController<ChatSseEvent>.broadcast();

  void emitEvent(ChatSseEvent event) {
    if (!_controller.isClosed) {
      _controller.add(event);
    }
  }

  @override
  Stream<ChatSseEvent> subscribe(String roomId) => _controller.stream;

  @override
  Future<void> sendMessage(String roomId, String sanitizedBody) async {
    emitEvent(
      ChatMessageEvent(
        ChatMessage(
          id: DateTime.now().microsecondsSinceEpoch.toString(),
          roomId: roomId,
          senderName: currentUser,
          body: sanitizedBody,
          sentAt: DateTime.now(),
          isOwnMessage: true,
        ),
      ),
    );
  }

  @override
  Future<void> setTyping(String roomId, bool isTyping) async {
    emitEvent(ChatTypingEvent(userName: currentUser, isTyping: isTyping));
  }

  void dispose() {
    _controller.close();
  }
}
