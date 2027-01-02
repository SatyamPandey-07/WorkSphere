import 'dart:async';

import 'package:flutter/material.dart';
import '../domain/venue_chat.dart';

class VenueChatScreen extends StatefulWidget {
  const VenueChatScreen({
    super.key,
    required this.roomId,
    required this.roomTitle,
    required this.client,
    this.initialMessages = const [],
  });

  final String roomId;
  final String roomTitle;
  final VenueChatClient client;
  final List<ChatMessage> initialMessages;

  @override
  State<VenueChatScreen> createState() => _VenueChatScreenState();
}

class _VenueChatScreenState extends State<VenueChatScreen> {
  final _controller = TextEditingController();
  final Set<String> _typingUsers = <String>{};
  late List<ChatMessage> _messages;
  StreamSubscription<ChatSseEvent>? _subscription;
  bool _sending = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _messages = List<ChatMessage>.from(widget.initialMessages);
    _subscription = widget.client.subscribe(widget.roomId).listen(
      (event) {
        if (!mounted) return;
        setState(() {
          if (event is ChatMessageEvent) {
            _messages.add(event.message);
            _typingUsers.remove(event.message.senderName);
          } else if (event is ChatTypingEvent) {
            if (event.isTyping) {
              _typingUsers.add(event.userName);
            } else {
              _typingUsers.remove(event.userName);
            }
          }
        });
      },
      onError: (_) {
        if (!mounted) return;
        setState(() {
          _error = 'Connection interrupted. Retrying...';
        });
      },
    );
  }

  @override
  void dispose() {
    _subscription?.cancel();
    _controller.dispose();
    super.dispose();
  }

  Future<void> _handleSend() async {
    final sanitized = sanitizeChatMessage(_controller.text);
    if (sanitized.isEmpty || _sending) return;

    setState(() {
      _sending = true;
      _error = null;
    });

    try {
      await widget.client.sendMessage(widget.roomId, sanitized);
      _controller.clear();
      await widget.client.setTyping(widget.roomId, false);
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _error = 'Failed to send message.';
      });
    } finally {
      if (mounted) {
        setState(() {
          _sending = false;
        });
      }
    }
  }

  String _typingText() {
    if (_typingUsers.isEmpty) return '';
    if (_typingUsers.length == 1) {
      return '${_typingUsers.first} is typing...';
    }
    return '${_typingUsers.join(', ')} are typing...';
  }

  @override
  Widget build(BuildContext context) {
    final typingLabel = _typingText();

    return Scaffold(
      appBar: AppBar(title: Text(widget.roomTitle)),
      body: Column(
        children: [
          if (_error != null)
            MaterialBanner(
              content: Text(_error!),
              actions: [
                TextButton(
                  onPressed: () => setState(() => _error = null),
                  child: const Text('Dismiss'),
                ),
              ],
            ),
          Expanded(
            child: _messages.isEmpty
                ? const Center(child: Text('No messages yet. Say hello!'))
                : ListView.builder(
                    padding: const EdgeInsets.all(12),
                    itemCount: _messages.length,
                    itemBuilder: (context, index) {
                      final msg = _messages[index];
                      return Align(
                        alignment: msg.isOwnMessage
                            ? Alignment.centerRight
                            : Alignment.centerLeft,
                        child: Card(
                          color: msg.isOwnMessage
                              ? Theme.of(context).colorScheme.primaryContainer
                              : null,
                          child: Padding(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 12,
                              vertical: 8,
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  msg.senderName,
                                  style: Theme.of(context).textTheme.labelSmall,
                                ),
                                const SizedBox(height: 2),
                                Text(msg.body),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  ),
          ),
          if (typingLabel.isNotEmpty)
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  typingLabel,
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                        fontStyle: FontStyle.italic,
                      ),
                ),
              ),
            ),
          SafeArea(
            top: false,
            child: Padding(
              padding: const EdgeInsets.all(8),
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _controller,
                      decoration: const InputDecoration(
                        hintText: 'Type a message...',
                        border: OutlineInputBorder(),
                        isDense: true,
                      ),
                      onChanged: (value) {
                        widget.client.setTyping(
                          widget.roomId,
                          value.trim().isNotEmpty,
                        );
                      },
                      onSubmitted: (_) => _handleSend(),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton.filled(
                    tooltip: 'Send message',
                    onPressed: _sending ? null : _handleSend,
                    icon: _sending
                        ? const SizedBox(
                            width: 16,
                            height: 16,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.send),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
