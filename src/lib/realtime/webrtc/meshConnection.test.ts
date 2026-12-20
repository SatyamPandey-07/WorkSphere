import {
  calculateReconnectBackoffDelay,
  getMeshPeerReconnectState,
  INITIAL_RECONNECT_DELAY_MS,
  MeshPeerConnection,
  registerMeshPeerDataChannel,
  resetMeshPeerReconnect,
  scheduleMeshPeerReconnect,
} from './meshConnection';

class MockPeer {
  iceConnectionState: RTCIceConnectionState = 'new';
  onicecandidate: ((event: { candidate: { toJSON: () => RTCIceCandidateInit } | null }) => void) | null = null;
  oniceconnectionstatechange: (() => void) | null = null;
  restartIce = jest.fn();
  setLocalDescription = jest.fn().mockResolvedValue(undefined);
  close = jest.fn();
  offer = { type: 'offer' as const, sdp: 'v=0' };
  createOffer = jest.fn().mockResolvedValue(this.offer);
  constructor(public readonly configuration: RTCConfiguration) {}
}

class MockChannel {
  readyState: RTCDataChannelState = 'open';
  handlers = new Map<string, Set<EventListenerOrEventListenerObject>>();
  addEventListener = jest.fn((type: string, listener: EventListenerOrEventListenerObject) => {
    const set = this.handlers.get(type) ?? new Set();
    set.add(listener);
    this.handlers.set(type, set);
  });
  removeEventListener = jest.fn((type: string, listener: EventListenerOrEventListenerObject) => {
    this.handlers.get(type)?.delete(listener);
  });
  send = jest.fn();
  onmessage = null;
  onerror = null;
  onclose = null;
  onopen = null;
}

describe('mesh ICE reconnect scheduling', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetMeshPeerReconnect('test-peer');
  });

  afterEach(() => {
    delete (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection;
    resetMeshPeerReconnect('test-peer');
    jest.useRealTimers();
  });

  it('deduplicates concurrent and repeated ICE restart events', async () => {
    const peers: MockPeer[] = [];
    (globalThis as unknown as { RTCPeerConnection: typeof MockPeer }).RTCPeerConnection = class extends MockPeer {
      constructor(configuration: RTCConfiguration) { super(configuration); peers.push(this); }
    } as typeof MockPeer;
    const onSendOffer = jest.fn();
    const connection = new MeshPeerConnection({ peerId: 'test-peer', onSendOffer });
    const peer = peers[0];
    peer.iceConnectionState = 'failed';
    await Promise.all([connection.handleIceConnectionStateChange(peer), connection.handleIceConnectionStateChange(peer)]);
    await jest.advanceTimersByTimeAsync(INITIAL_RECONNECT_DELAY_MS);
    expect(peer.restartIce).toHaveBeenCalledTimes(1);
    expect(peer.createOffer).toHaveBeenCalledTimes(1);
    expect(peer.setLocalDescription).toHaveBeenCalledWith(peer.offer);
    expect(onSendOffer).toHaveBeenCalledTimes(1);
    expect(onSendOffer).toHaveBeenCalledWith('test-peer', peer.offer, { forceRelay: false });
    expect(peer.restartIce.mock.invocationCallOrder[0]).toBeLessThan(peer.createOffer.mock.invocationCallOrder[0]);
    expect(peer.createOffer.mock.invocationCallOrder[0]).toBeLessThan(peer.setLocalDescription.mock.invocationCallOrder[0]);
    expect(peer.setLocalDescription.mock.invocationCallOrder[0]).toBeLessThan(onSendOffer.mock.invocationCallOrder[0]);
    connection.close();
  });

  it('ignores superseded peers and offers completing after closure', async () => {
    const peers: MockPeer[] = [];
    (globalThis as unknown as { RTCPeerConnection: typeof MockPeer }).RTCPeerConnection = class extends MockPeer {
      constructor(configuration: RTCConfiguration) { super(configuration); peers.push(this); }
    } as typeof MockPeer;
    let resolveOffer!: (offer: RTCSessionDescriptionInit) => void;
    const onSendOffer = jest.fn();
    const connection = new MeshPeerConnection({ peerId: 'test-peer', onSendOffer });
    const oldPeer = peers[0];
    oldPeer.createOffer.mockImplementation(() => new Promise((resolve) => { resolveOffer = resolve; }));
    const restart = connection.triggerIceRestart(oldPeer);
    connection.close();
    resolveOffer(oldPeer.offer);
    await restart;
    expect(onSendOffer).not.toHaveBeenCalled();
  });

  it('ignores state and candidate callbacks from a superseded peer', async () => {
    const peers: MockPeer[] = [];
    (globalThis as unknown as { RTCPeerConnection: typeof MockPeer }).RTCPeerConnection = class extends MockPeer {
      constructor(configuration: RTCConfiguration) { super(configuration); peers.push(this); }
    } as typeof MockPeer;
    const connection = new MeshPeerConnection({ peerId: 'test-peer' });
    const oldPeer = peers[0];
    await connection.fallbackToTurnRelay();
    const currentPeer = peers[1];
    oldPeer.iceConnectionState = 'failed';
    oldPeer.oniceconnectionstatechange?.();
    oldPeer.onicecandidate?.({ candidate: { toJSON: () => ({ candidate: 'stale' }) } });
    jest.advanceTimersByTime(30_000);
    expect(oldPeer.restartIce).not.toHaveBeenCalled();
    expect(currentPeer.restartIce).not.toHaveBeenCalled();
    connection.close();
  });

  it('does not race TURN fallback with an active restart and cleans peer listeners', async () => {
    const peers: MockPeer[] = [];
    (globalThis as unknown as { RTCPeerConnection: typeof MockPeer }).RTCPeerConnection = class extends MockPeer {
      constructor(configuration: RTCConfiguration) { super(configuration); peers.push(this); }
    } as typeof MockPeer;
    let resolveOffer!: (offer: RTCSessionDescriptionInit) => void;
    const connection = new MeshPeerConnection({ peerId: 'test-peer' });
    const peer = peers[0];
    peer.createOffer.mockImplementation(() => new Promise((resolve) => { resolveOffer = resolve; }));
    const restart = connection.triggerIceRestart(peer);
    await connection.fallbackToTurnRelay();
    expect(peers).toHaveLength(1);
    resolveOffer(peer.offer);
    await restart;
    const channel = new MockChannel();
    registerMeshPeerDataChannel(connection, channel as unknown as RTCDataChannel);
    connection.close();
    expect(peer.onicecandidate).toBeNull();
    expect(peer.oniceconnectionstatechange).toBeNull();
    expect(channel.removeEventListener).toHaveBeenCalled();
  });

  it('allows TURN fallback after a restart settles and creates one replacement peer', async () => {
    const peers: MockPeer[] = [];
    (globalThis as unknown as { RTCPeerConnection: typeof MockPeer }).RTCPeerConnection = class extends MockPeer {
      constructor(configuration: RTCConfiguration) { super(configuration); peers.push(this); }
    } as typeof MockPeer;
    const connection = new MeshPeerConnection({ peerId: 'test-peer' });
    const firstPeer = peers[0];
    await connection.triggerIceRestart(firstPeer);
    await connection.fallbackToTurnRelay();
    expect(peers).toHaveLength(2);
    expect(peers[1].createOffer).toHaveBeenCalledWith({ iceRestart: true });
    connection.close();
  });

  it('allows TURN fallback after a restart fails', async () => {
    const peers: MockPeer[] = [];
    (globalThis as unknown as { RTCPeerConnection: typeof MockPeer }).RTCPeerConnection = class extends MockPeer {
      constructor(configuration: RTCConfiguration) { super(configuration); peers.push(this); }
    } as typeof MockPeer;
    const connection = new MeshPeerConnection({ peerId: 'test-peer' });
    const firstPeer = peers[0];
    const failure = new Error('offer failed');
    firstPeer.createOffer.mockRejectedValueOnce(failure);
    // triggerIceRestart preserves the underlying rejection; consume it explicitly
    // so the test can inspect the settled lifecycle without an unhandled rejection.
    const restartResult = await connection.triggerIceRestart(firstPeer).then(
      () => null,
      (error) => error,
    );
    expect(restartResult).toBe(failure);
    await connection.fallbackToTurnRelay();
    expect(peers).toHaveLength(2);
    expect(peers[1].createOffer).toHaveBeenCalledWith({ iceRestart: true });
    connection.close();
  });

  it('uses bounded exponential backoff and deduplicates a pending retry', () => {
    expect(calculateReconnectBackoffDelay(0, { initialDelay: 100, maxDelay: 500, randomJitter: 0 })).toBe(100);
    expect(calculateReconnectBackoffDelay(4, { initialDelay: 100, maxDelay: 500, randomJitter: 0 })).toBe(500);
    expect(scheduleMeshPeerReconnect('test-peer', jest.fn(), { initialDelay: 100, maxDelay: 500, randomJitter: 0 })).toBe(100);
    expect(scheduleMeshPeerReconnect('test-peer', jest.fn(), { initialDelay: 100, maxDelay: 500, randomJitter: 0 })).toBeNull();
    expect(getMeshPeerReconnectState('test-peer')).toEqual({ attempts: 1, hasActiveTimer: true });
  });

  it('enforces the retry limit and resets after explicit success', () => {
    const callback = jest.fn();
    for (let i = 0; i < 3; i++) {
      expect(scheduleMeshPeerReconnect('test-peer', callback, { initialDelay: 10, maxDelay: 10, randomJitter: 0, maxAttempts: 3 })).toBe(10);
      jest.advanceTimersByTime(10);
    }
    expect(scheduleMeshPeerReconnect('test-peer', callback, { maxAttempts: 3 })).toBeNull();
    resetMeshPeerReconnect('test-peer');
    expect(getMeshPeerReconnectState('test-peer')).toEqual({ attempts: 0, hasActiveTimer: false });
  });
});
