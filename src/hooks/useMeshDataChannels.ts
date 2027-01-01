import { useCallback, useEffect, useRef, useState } from "react";

export type MeshConnectionPhase =
  "IDLE" | "CONNECTING" | "OPEN" | "BACKOFF_WAITING" | "CLOSED";

export const TYPING_BROADCAST_THROTTLE_MS = 2_000;
export const TYPING_INDICATOR_TIMEOUT_MS = 3_000;

export interface TypingPeer {
  peerId: string;
  displayName: string;
  avatarUrl?: string | null;
  isTyping: boolean;
  updatedAt: number;
}

export interface UserTypingEvent {
  type: "USER_TYPING";
  roomId: string;
  peerId: string;
  displayName: string;
  avatarUrl?: string | null;
  isTyping: boolean;
  ts: number;
}

export interface SendTypingStatusOptions {
  isTyping: boolean;
  displayName?: string;
  avatarUrl?: string | null;
}

export interface MeshSocketLike {
  readyState?: number;
  close?: (code?: number, reason?: string) => void;
  send?: (data: string | ArrayBufferLike | Blob | ArrayBufferView) => void;
  addEventListener?: (
    type: "open" | "message" | "error" | "close",
    listener: (event?: unknown) => void,
  ) => void;
  removeEventListener?: (
    type: "open" | "message" | "error" | "close",
    listener: (event?: unknown) => void,
  ) => void;
  onopen?: ((event?: unknown) => void) | null;
  onmessage?: ((event?: unknown) => void) | null;
  onclose?: ((event?: unknown) => void) | null;
  onerror?: ((event?: unknown) => void) | null;
}

export interface UseMeshDataChannelsOptions {
  roomId: string;
  peerId: string;
  createSocket: (params: {
    roomId: string;
    peerId: string;
    generationId: number;
  }) => MeshSocketLike;
  baseDelayMs?: number;
  maxDelayMs?: number;
  debounceMs?: number;
  typingThrottleMs?: number;
  typingTimeoutMs?: number;
}

export interface UseMeshDataChannelsResult {
  phase: MeshConnectionPhase;
  attempt: number;
  generationId: number;
  typingPeers: TypingPeer[];
  connect: () => void;
  disconnect: () => void;
  scheduleReconnect: (reason?: string) => void;
  sendTypingStatus: (options: SendTypingStatusOptions) => boolean;
}

export function computeReconnectBackoffMs(
  attempt: number,
  baseDelayMs = 250,
  maxDelayMs = 15_000,
): number {
  const safeBase = Math.max(50, Math.floor(baseDelayMs));
  const safeMax = Math.max(safeBase, Math.floor(maxDelayMs));
  const exponent = Math.max(0, Math.floor(attempt));
  return Math.min(safeMax, safeBase * 2 ** exponent);
}

function parseUserTypingEvent(rawEvent: unknown): UserTypingEvent | null {
  try {
    const rawData =
      rawEvent && typeof rawEvent === "object" && "data" in rawEvent
        ? (rawEvent as { data?: unknown }).data
        : rawEvent;
    if (typeof rawData !== "string") return null;
    const parsed = JSON.parse(rawData) as Partial<UserTypingEvent>;
    if (
      !parsed ||
      parsed.type !== "USER_TYPING" ||
      typeof parsed.peerId !== "string" ||
      !parsed.peerId
    ) {
      return null;
    }
    return {
      type: "USER_TYPING",
      roomId: typeof parsed.roomId === "string" ? parsed.roomId : "",
      peerId: parsed.peerId,
      displayName:
        typeof parsed.displayName === "string" && parsed.displayName.trim()
          ? parsed.displayName
          : parsed.peerId,
      avatarUrl:
        typeof parsed.avatarUrl === "string" ? parsed.avatarUrl : undefined,
      isTyping: Boolean(parsed.isTyping),
      ts: typeof parsed.ts === "number" ? parsed.ts : Date.now(),
    };
  } catch {
    return null;
  }
}

export function useMeshDataChannels(
  options: UseMeshDataChannelsOptions,
): UseMeshDataChannelsResult {
  const {
    roomId,
    peerId,
    createSocket,
    baseDelayMs = 250,
    maxDelayMs = 15_000,
    debounceMs = 100,
    typingThrottleMs = TYPING_BROADCAST_THROTTLE_MS,
    typingTimeoutMs = TYPING_INDICATOR_TIMEOUT_MS,
  } = options;

  const [phase, setPhase] = useState<MeshConnectionPhase>("IDLE");
  const [attempt, setAttempt] = useState<number>(0);
  const [generationId, setGenerationId] = useState<number>(0);
  const [typingPeers, setTypingPeers] = useState<TypingPeer[]>([]);

  const mountedRef = useRef<boolean>(true);
  const generationRef = useRef<number>(0);
  const attemptRef = useRef<number>(0);
  const handshakeInFlightRef = useRef<boolean>(false);
  const activeSocketRef = useRef<MeshSocketLike | null>(null);
  const socketListenersRef = useRef<Array<{
    socket: MeshSocketLike;
    type: "open" | "message" | "close" | "error";
    listener: (event?: unknown) => void;
  }>>([]);
  const terminalGenerationRef = useRef<number | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingPeersMapRef = useRef<Map<string, TypingPeer>>(new Map());
  const typingTimersMapRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(
    new Map(),
  );
  const lastTypingBroadcastAtRef = useRef<number>(0);
  const attemptConnectRef = useRef<() => void>(() => {});

  const clearTypingState = useCallback(() => {
    for (const timer of typingTimersMapRef.current.values()) {
      clearTimeout(timer);
    }
    typingTimersMapRef.current.clear();
    typingPeersMapRef.current.clear();
    lastTypingBroadcastAtRef.current = 0;
    if (mountedRef.current) {
      setTypingPeers([]);
    }
  }, []);

  const clearScheduledTimers = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const teardownActiveSocket = useCallback(() => {
    const sock = activeSocketRef.current;
    activeSocketRef.current = null;
    handshakeInFlightRef.current = false;
    for (const registration of socketListenersRef.current) {
      try {
        registration.socket.removeEventListener?.(registration.type, registration.listener);
      } catch {
        /* ignore teardown errors */
      }
    }
    socketListenersRef.current = [];
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onclose = null;
      sock.onerror = null;
      try {
        sock.close?.(1000, "client_teardown");
      } catch {
        /* ignore */
      }
    }
  }, []);

  const syncTypingPeersState = useCallback(() => {
    if (!mountedRef.current) return;
    setTypingPeers(Array.from(typingPeersMapRef.current.values()));
  }, []);

  const handleIncomingTyping = useCallback(
    (event: UserTypingEvent) => {
      if (!mountedRef.current || event.peerId === peerId) return;

      const existingTimer = typingTimersMapRef.current.get(event.peerId);
      if (existingTimer !== undefined) {
        clearTimeout(existingTimer);
        typingTimersMapRef.current.delete(event.peerId);
      }

      if (!event.isTyping) {
        if (typingPeersMapRef.current.delete(event.peerId)) {
          syncTypingPeersState();
        }
        return;
      }

      typingPeersMapRef.current.set(event.peerId, {
        peerId: event.peerId,
        displayName: event.displayName,
        avatarUrl: event.avatarUrl ?? null,
        isTyping: true,
        updatedAt: Date.now(),
      });
      syncTypingPeersState();

      const expiryTimer = setTimeout(() => {
        typingTimersMapRef.current.delete(event.peerId);
        if (typingPeersMapRef.current.delete(event.peerId)) {
          syncTypingPeersState();
        }
      }, typingTimeoutMs);
      typingTimersMapRef.current.set(event.peerId, expiryTimer);
    },
    [peerId, syncTypingPeersState, typingTimeoutMs],
  );

  const attemptConnect = useCallback(() => {
    if (!mountedRef.current || handshakeInFlightRef.current) return;
    clearScheduledTimers();
    teardownActiveSocket();

    const nextGen = generationRef.current + 1;
    generationRef.current = nextGen;
    handshakeInFlightRef.current = true;
    setGenerationId(nextGen);
    setPhase("CONNECTING");

    const socket = createSocket({ roomId, peerId, generationId: nextGen });
    activeSocketRef.current = socket;

    const handleOpen = () => {
      if (!mountedRef.current || generationRef.current !== nextGen) return;
      terminalGenerationRef.current = null;
      handshakeInFlightRef.current = false;
      attemptRef.current = 0;
      lastTypingBroadcastAtRef.current = 0;
      setAttempt(0);
      setPhase("OPEN");
    };

    const handleMessage = (rawEvent?: unknown) => {
      if (!mountedRef.current || generationRef.current !== nextGen) return;
      const typingEvent = parseUserTypingEvent(rawEvent);
      if (typingEvent) {
        handleIncomingTyping(typingEvent);
      }
    };

    const handleCloseOrError = () => {
      if (!mountedRef.current || generationRef.current !== nextGen) return;
      if (terminalGenerationRef.current === nextGen) return;
      terminalGenerationRef.current = nextGen;
      handshakeInFlightRef.current = false;
      activeSocketRef.current = null;
      const currentAttempt = attemptRef.current;
      attemptRef.current = currentAttempt + 1;
      setAttempt(currentAttempt + 1);
      setPhase("BACKOFF_WAITING");

      const delay = computeReconnectBackoffMs(
        currentAttempt,
        baseDelayMs,
        maxDelayMs,
      );
      if (reconnectTimerRef.current !== null) {
        clearTimeout(reconnectTimerRef.current);
      }
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (!mountedRef.current || generationRef.current !== nextGen) return;
        attemptConnectRef.current();
      }, delay);
    };

    if (typeof socket.addEventListener === "function") {
      const registrations = [
        ["open", handleOpen],
        ["message", handleMessage],
        ["close", handleCloseOrError],
        ["error", handleCloseOrError],
      ] as const;
      for (const [type, listener] of registrations) {
        socket.addEventListener(type, listener);
        socketListenersRef.current.push({ socket, type, listener });
      }
    } else {
      socket.onopen = handleOpen;
      socket.onmessage = handleMessage;
      socket.onclose = handleCloseOrError;
      socket.onerror = handleCloseOrError;
    }
  }, [
    baseDelayMs,
    clearScheduledTimers,
    createSocket,
    handleIncomingTyping,
    maxDelayMs,
    peerId,
    roomId,
    teardownActiveSocket,
  ]);

  useEffect(() => {
    attemptConnectRef.current = attemptConnect;
  }, [attemptConnect]);

  const scheduleReconnect = useCallback(() => {
    if (!mountedRef.current) return;
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const waitMs = Math.max(0, Math.floor(debounceMs));
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      if (!mountedRef.current) return;
      attemptConnect();
    }, waitMs);
  }, [attemptConnect, debounceMs]);

  const connect = useCallback(() => {
    if (!mountedRef.current) return;
    attemptConnect();
  }, [attemptConnect]);

  const disconnect = useCallback(() => {
    generationRef.current += 1;
    clearScheduledTimers();
    clearTypingState();
    teardownActiveSocket();
    if (mountedRef.current) setPhase("CLOSED");
  }, [clearScheduledTimers, clearTypingState, teardownActiveSocket]);

  const sendTypingStatus = useCallback(
    ({
      isTyping,
      displayName,
      avatarUrl,
    }: SendTypingStatusOptions): boolean => {
      const sock = activeSocketRef.current;
      if (!sock || typeof sock.send !== "function") return false;
      if (sock.readyState !== undefined && sock.readyState !== 1) return false;

      const now = Date.now();
      if (
        isTyping &&
        lastTypingBroadcastAtRef.current > 0 &&
        now - lastTypingBroadcastAtRef.current < typingThrottleMs
      ) {
        return false;
      }

      const payload: UserTypingEvent = {
        type: "USER_TYPING",
        roomId,
        peerId,
        displayName: displayName?.trim() || peerId,
        avatarUrl: avatarUrl ?? null,
        isTyping,
        ts: now,
      };

      try {
        sock.send(JSON.stringify(payload));
        lastTypingBroadcastAtRef.current = isTyping ? now : 0;
        return true;
      } catch {
        return false;
      }
    },
    [peerId, roomId, typingThrottleMs],
  );

  useEffect(() => {
    mountedRef.current = true;
    const handleVisibilityChange = () => {
      if (!mountedRef.current) return;
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible"
      ) {
        scheduleReconnect();
      }
    };
    const handleOnline = () => {
      if (!mountedRef.current) return;
      scheduleReconnect();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", handleOnline);
    }
    return () => {
      mountedRef.current = false;
      generationRef.current += 1;
      clearScheduledTimers();
      clearTypingState();
      teardownActiveSocket();
      if (typeof document !== "undefined") {
        document.removeEventListener(
          "visibilitychange",
          handleVisibilityChange,
        );
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", handleOnline);
      }
    };
  }, [
    clearScheduledTimers,
    clearTypingState,
    scheduleReconnect,
    teardownActiveSocket,
  ]);

  useEffect(() => {
    attemptConnectRef.current = attemptConnect;
  }, [attemptConnect]);

  return {
    phase,
    attempt,
    generationId,
    typingPeers,
    connect,
    disconnect,
    scheduleReconnect,
    sendTypingStatus,
  };
}

export default useMeshDataChannels;
