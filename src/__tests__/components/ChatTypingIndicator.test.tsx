import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom";
import { ChatInput } from "@/components/chat/ChatInput";
import {
  useMeshDataChannels,
  type MeshSocketLike,
  type UseMeshDataChannelsResult,
} from "@/hooks/useMeshDataChannels";

jest.mock("framer-motion", () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));

jest.mock("@/hooks/useRateLimit", () => ({
  useRateLimit: () => 0,
}));

jest.mock("@/hooks/useSpeechRecognition", () => ({
  useSpeechRecognition: () => ({
    isSupported: true,
    status: "idle",
    errorMessage: null,
    startListening: jest.fn(),
    stopListening: jest.fn(),
  }),
}));

jest.mock("@/lib/chat/unreadTracker", () => ({
  markRoomAsRead: jest.fn(),
}));

interface MockSocket extends MeshSocketLike {
  sent: string[];
  emit: (type: "open" | "message" | "error" | "close", event?: unknown) => void;
}

function createMockSocket(): MockSocket {
  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  const sent: string[] = [];
  return {
    readyState: 1,
    sent,
    send: (data) => {
      sent.push(String(data));
    },
    close: jest.fn(),
    addEventListener: (type, listener) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
    emit: (type, event) => {
      listeners.get(type)?.forEach((fn) => fn(event));
    },
  };
}

function MeshTypingHarness({
  createSocket,
  onReady,
}: {
  createSocket: () => MeshSocketLike;
  onReady: (api: UseMeshDataChannelsResult) => void;
}) {
  const api = useMeshDataChannels({
    roomId: "nomad-room-1",
    peerId: "peer-self",
    createSocket,
  });
  React.useEffect(() => {
    onReady(api);
  }, [api, onReady]);
  return null;
}

describe("Collaborative chat typing indicator (#9723)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    localStorage.clear();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("debounces typing broadcasts (300ms), caps network updates to 1 per 2s, and stops after 3s idle", () => {
    const onSendTyping = jest.fn();
    const onInputChange = jest.fn();
    const onSubmit = jest.fn((e: React.FormEvent) => e.preventDefault());

    render(
      <ChatInput
        input=""
        isLoading={false}
        onInputChange={onInputChange}
        onSubmit={onSubmit}
        userId="peer-self"
        userName="Updesh"
        onSendTyping={onSendTyping}
      />,
    );

    const inputEl = screen.getByPlaceholderText(
      "Where's the focus mode hotspot?",
    );

    // Rapid typing should not broadcast before 300ms debounce
    fireEvent.change(inputEl, { target: { value: "H" } });
    fireEvent.change(inputEl, { target: { value: "He" } });
    fireEvent.change(inputEl, { target: { value: "Hey" } });
    expect(onSendTyping).not.toHaveBeenCalled();

    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(onSendTyping).toHaveBeenCalledTimes(1);
    expect(onSendTyping).toHaveBeenLastCalledWith({
      isTyping: true,
      displayName: "Updesh",
      avatarUrl: null,
    });

    // Further typing within 2s window must not send a second isTyping: true broadcast
    act(() => {
      jest.advanceTimersByTime(500);
    });
    fireEvent.change(inputEl, { target: { value: "Hey team" } });
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(onSendTyping).toHaveBeenCalledTimes(1);

    // Once >= 2s have elapsed since last broadcast, another keystroke may broadcast
    act(() => {
      jest.advanceTimersByTime(1300);
    });
    fireEvent.change(inputEl, { target: { value: "Hey team!" } });
    act(() => {
      jest.advanceTimersByTime(300);
    });
    expect(onSendTyping).toHaveBeenCalledTimes(2);

    // After 3 seconds of inactivity, sends isTyping: false
    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(onSendTyping).toHaveBeenCalledTimes(3);
    expect(onSendTyping).toHaveBeenLastCalledWith({
      isTyping: false,
      displayName: "Updesh",
      avatarUrl: null,
    });
  });

  it("renders animated typing bubbles with active peer avatars above ChatInput", () => {
    render(
      <ChatInput
        input=""
        isLoading={false}
        onInputChange={jest.fn()}
        onSubmit={jest.fn((e) => e.preventDefault())}
        userId="peer-self"
        typingPeers={[
          {
            peerId: "peer-sarah",
            displayName: "Sarah",
            avatarUrl: "https://example.com/sarah.png",
            isTyping: true,
            updatedAt: Date.now(),
          },
          {
            peerId: "peer-self",
            displayName: "Self",
            isTyping: true,
            updatedAt: Date.now(),
          },
        ]}
      />,
    );

    const indicator = screen.getByTestId("chat-typing-indicator");
    expect(indicator).toBeInTheDocument();
    expect(screen.getByText("Sarah is typing...")).toBeInTheDocument();
    const avatar = screen.getByAltText("Sarah");
    expect(avatar).toHaveAttribute("src", "https://example.com/sarah.png");
  });

  it("broadcasts throttled USER_TYPING over WebRTC DataChannel and fades peer out after 3s", () => {
    const socket = createMockSocket();
    let latestApi: UseMeshDataChannelsResult | null = null;

    render(
      <MeshTypingHarness
        createSocket={() => socket}
        onReady={(api) => {
          latestApi = api;
        }}
      />,
    );

    act(() => {
      latestApi?.connect();
      socket.emit("open");
    });

    // Outgoing USER_TYPING capped at max 1 update per 2 seconds
    act(() => {
      expect(
        latestApi?.sendTypingStatus({
          isTyping: true,
          displayName: "Updesh",
        }),
      ).toBe(true);
      expect(
        latestApi?.sendTypingStatus({
          isTyping: true,
          displayName: "Updesh",
        }),
      ).toBe(false);
    });
    expect(socket.sent).toHaveLength(1);
    expect(JSON.parse(socket.sent[0])).toMatchObject({
      type: "USER_TYPING",
      roomId: "nomad-room-1",
      peerId: "peer-self",
      displayName: "Updesh",
      isTyping: true,
    });

    act(() => {
      jest.advanceTimersByTime(2000);
      expect(
        latestApi?.sendTypingStatus({
          isTyping: true,
          displayName: "Updesh",
        }),
      ).toBe(true);
    });
    expect(socket.sent).toHaveLength(2);

    // Incoming USER_TYPING from peer appears and auto-expires after 3 seconds
    act(() => {
      socket.emit("message", {
        data: JSON.stringify({
          type: "USER_TYPING",
          roomId: "nomad-room-1",
          peerId: "peer-sarah",
          displayName: "Sarah",
          isTyping: true,
          ts: Date.now(),
        }),
      });
    });

    expect(latestApi?.typingPeers).toHaveLength(1);
    expect(latestApi?.typingPeers[0].displayName).toBe("Sarah");

    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(latestApi?.typingPeers).toHaveLength(0);
  });
});
