import React from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { useMeshDataChannels, type MeshSocketLike } from '@/hooks/useMeshDataChannels';

interface HarnessProps {
  onCreateSocket: (generation: number) => MeshSocketLike;
  debounceMs?: number;
  onReady?: (api: ReturnType<typeof useMeshDataChannels>) => void;
}

const HookHarness: React.FC<HarnessProps> = ({ onCreateSocket, debounceMs = 150, onReady }) => {
  const api = useMeshDataChannels({ roomId: 'room-mesh-1', peerId: 'peer-a', debounceMs, createSocket: ({ generationId }) => onCreateSocket(generationId) });
  React.useEffect(() => { onReady?.(api); }, [api, onReady]);
  return null;
};

describe('useMeshDataChannels unmount cleanup and reconnect guard', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  it('removes listeners and clears pending reconnect timers on unmount', () => {
    const createdGenerations: number[] = [];
    const createSocket = jest.fn((generation: number): MeshSocketLike => { createdGenerations.push(generation); return { close: jest.fn() }; });
    let latestApi: ReturnType<typeof useMeshDataChannels> | null = null;
    const { unmount } = render(React.createElement(HookHarness, { onCreateSocket: createSocket, debounceMs: 200, onReady: (api) => { latestApi = api; } }));
    act(() => latestApi?.scheduleReconnect('manual'));
    expect(createSocket).not.toHaveBeenCalled();
    unmount();
    act(() => jest.advanceTimersByTime(5_000));
    act(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      fireEvent(window, new Event('online'));
      jest.advanceTimersByTime(5_000);
    });
    expect(createSocket).not.toHaveBeenCalled();
    expect(createdGenerations).toEqual([]);
  });
});