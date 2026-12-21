import { act, renderHook } from '@testing-library/react';
import { useMeshDataChannels, MeshSocketLike } from '../useMeshDataChannels';

class MockSocket implements MeshSocketLike {
  readyState = 1;
  listeners = new Map<string, Set<(event?: unknown) => void>>();
  addEventListener = jest.fn((type: string, listener: (event?: unknown) => void) => {
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  });
  removeEventListener = jest.fn((type: string, listener: (event?: unknown) => void) => {
    this.listeners.get(type)?.delete(listener);
  });
  close = jest.fn();
}

describe('useMeshDataChannels lifecycle', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('removes addEventListener registrations and deduplicates error/close reconnects', () => {
    const sockets: MockSocket[] = [];
    const { unmount } = renderHook(() => useMeshDataChannels({
      roomId: 'room',
      peerId: 'peer',
      createSocket: () => {
        const socket = new MockSocket();
        sockets.push(socket);
        return socket;
      },
      baseDelayMs: 100,
      maxDelayMs: 100,
    }));

    const socket = sockets[0];
    act(() => {
      socket.listeners.get('error')?.forEach((listener) => listener());
      socket.listeners.get('close')?.forEach((listener) => listener());
    });
    act(() => jest.advanceTimersByTime(100));
    expect(sockets).toHaveLength(2);

    unmount();
    expect(socket.removeEventListener).toHaveBeenCalledTimes(4);
  });

  it('does not reconnect after unmount', () => {
    const createSocket = jest.fn(() => new MockSocket());
    const { unmount } = renderHook(() => useMeshDataChannels({
      roomId: 'room', peerId: 'peer', createSocket, baseDelayMs: 100,
    }));
    unmount();
    act(() => jest.advanceTimersByTime(1000));
    expect(createSocket).toHaveBeenCalledTimes(1);
  });

  it('observes debounce behavior and independently clears all timers on unmount', async () => {
    const baseDelayMs = 100;
    const debounceMs = 100;
    const typingTimeoutMs = 1000;
    const sockets: MockSocket[] = [];
    const createSocket = () => {
      const socket = new MockSocket();
      sockets.push(socket);
      return socket;
    };
    const { result, unmount } = renderHook(() => useMeshDataChannels({
      roomId: 'room',
      peerId: 'peer',
      createSocket,
      baseDelayMs,
      debounceMs,
      typingTimeoutMs,
    }));
    const socket = sockets[0];
    act(() => {
      socket.listeners.get('message')?.forEach((listener) => listener({
        data: JSON.stringify({ type: 'USER_TYPING', peerId: 'other', isTyping: true }),
      }));
      result.current.scheduleReconnect();
    });
    expect(result.current.typingPeers).toHaveLength(1);
    expect(jest.getTimerCount()).toBe(2);
    expect(sockets).toHaveLength(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(debounceMs - 1);
    });
    expect(sockets).toHaveLength(1);
    expect(result.current.typingPeers).toHaveLength(1);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(debounceMs - (debounceMs - 1));
    });
    expect(sockets).toHaveLength(2);
    expect(result.current.typingPeers).toHaveLength(1);

    const activeSocket = sockets[1];
    act(() => {
      activeSocket.listeners.get('error')?.forEach((listener) => listener());
    });
    expect(result.current.phase).toBe('BACKOFF_WAITING');
    expect(jest.getTimerCount()).toBe(2);

    await act(async () => {
      await jest.advanceTimersByTimeAsync(typingTimeoutMs - baseDelayMs - 1);
    });
    expect(result.current.typingPeers).toHaveLength(1);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1);
    });
    expect(result.current.typingPeers).toEqual([]);
    expect(sockets).toHaveLength(3);

    unmount();
    expect(jest.getTimerCount()).toBe(0);
    act(() => {
      socket.listeners.get('message')?.forEach((listener) => listener({
        data: JSON.stringify({ type: 'USER_TYPING', peerId: 'late', isTyping: true }),
      }));
    });
    expect(sockets).toHaveLength(3);
    expect(result.current.typingPeers).toEqual([]);
  });
});
