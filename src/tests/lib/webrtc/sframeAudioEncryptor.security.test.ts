import { MeshEpochKeyRing } from '@/lib/realtime/meshKeyEpochFrames';
import { SlidingReplayWindow } from '@/lib/webrtc/replayWindow';
import {
  HEADER_SIZE,
  SframeAudioDecryptor,
  SframeAudioEncryptor,
  SframeCounterExhaustedError,
  TAG_SIZE,
} from '@/lib/webrtc/sframeAudioEncryptor';

function makeKey(seed: number, epoch = 1, keyId = 1, length = 32) {
  const keyMaterial = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    keyMaterial[i] = (seed + i * 17) & 0xff;
  }
  return { epoch, keyId, keyMaterial };
}

describe('SlidingReplayWindow', () => {
  it('supports out-of-order acceptance within window and rejects duplicates or stale frames', () => {
    const win = new SlidingReplayWindow({ windowSize: 4 });

    expect(win.accept(10).ok).toBe(true);
    // Out-of-order within [7..9]
    expect(win.accept(8).ok).toBe(true);
    expect(win.accept(7).ok).toBe(true);
    // Duplicate within window
    const dup = win.accept(8);
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.reasonCode).toBe('REPLAY_DETECTED');
    // Outside window (10 - 6 = 4 >= windowSize 4)
    const stale = win.accept(6);
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.reasonCode).toBe('REPLAY_WINDOW_EXCEEDED');
    // Remaining valid slot 9
    expect(win.accept(9).ok).toBe(true);
  });

  it('does not mutate state during canAccept()', () => {
    const win = new SlidingReplayWindow({ windowSize: 8 });
    expect(win.accept(5).ok).toBe(true);
    expect(win.canAccept(1000).ok).toBe(true);
    expect(win.getHighestCounter()).toBe(5);
    expect(win.canAccept(3).ok).toBe(true);
    expect(win.accept(3).ok).toBe(true);
  });
});

describe('SframeAudioEncryptor & SframeAudioDecryptor Security Suite', () => {
  it('rejects weak/malformed key material and invalid epoch/keyId parameters', () => {
    expect(
      () => new SframeAudioEncryptor({ epoch: 1, keyId: 1, keyMaterial: new Uint8Array(15) }),
    ).toThrow(/at least 16 bytes/);
    expect(
      () => new SframeAudioEncryptor({ epoch: -1, keyId: 1, keyMaterial: new Uint8Array(16) }),
    ).toThrow();
    expect(
      () => new SframeAudioEncryptor({ epoch: 1, keyId: 70000, keyMaterial: new Uint8Array(16) }),
    ).toThrow();
    expect(
      () => new SframeAudioDecryptor([{ epoch: 1, keyId: 1, keyMaterial: new Uint8Array(0) }]),
    ).toThrow(/at least 16 bytes/);
  });

  it('clones caller key material defensively and produces distinct ciphertexts per frame', async () => {
    const shared = makeKey(0x31, 4, 2, 32);
    const encryptor = new SframeAudioEncryptor(shared);
    const decryptor = new SframeAudioDecryptor([makeKey(0x31, 4, 2, 32)]);

    // Mutate caller buffer immediately after construction
    shared.keyMaterial.fill(0);

    const payload = new Uint8Array(960).fill(0x7e);
    const p0 = await encryptor.encryptFrame(payload);
    const p1 = await encryptor.encryptFrame(payload);
    expect(p0.slice(HEADER_SIZE)).not.toEqual(p1.slice(HEADER_SIZE));

    const empty = await encryptor.encryptFrame(new Uint8Array(0));
    expect(empty.byteLength).toBe(HEADER_SIZE + TAG_SIZE);

    const large = new Uint8Array(4096);
    for (let i = 0; i < large.length; i += 1) large[i] = i & 0xff;
    const pLarge = await encryptor.encryptFrame(large);

    expect((await decryptor.decryptFrame(p0)).payload).toEqual(payload);
    expect((await decryptor.decryptFrame(p1)).payload).toEqual(payload);
    expect((await decryptor.decryptFrame(empty)).payload).toEqual(new Uint8Array(0));
    expect((await decryptor.decryptFrame(pLarge)).payload).toEqual(large);

    encryptor.dispose();
  });

  it('fails GCM AAD verification on every header, ciphertext, and tag byte without mutating replay state', async () => {
    const key = makeKey(0x42, 7, 9);
    const encryptor = new SframeAudioEncryptor(key);
    const decryptor = new SframeAudioDecryptor([key], { windowSize: 16 });

    const frame0 = await encryptor.encryptFrame(new Uint8Array([1, 2, 3, 4, 5]));
    const frame1 = await encryptor.encryptFrame(new Uint8Array([6, 7, 8, 9, 10]));

    expect((await decryptor.decryptFrame(frame0)).ok).toBe(true);

    // Forge a packet claiming frameCounter = 999_999 by mutating header counter bytes (10..13)
    const forgedHighCounter = new Uint8Array(frame1);
    const forgedView = new DataView(forgedHighCounter.buffer);
    forgedView.setUint32(10, 999_999, false);
    const forgedRes = await decryptor.decryptFrame(forgedHighCounter);
    expect(forgedRes.ok).toBe(false);
    expect(forgedRes.errorCode).toBe('AUTH_TAG_MISMATCH');

    // Legitimate frame1 (counter 1) must STILL decrypt cleanly (window was not poisoned!)
    const valid1 = await decryptor.decryptFrame(frame1);
    expect(valid1.ok).toBe(true);
    expect(valid1.payload).toEqual(new Uint8Array([6, 7, 8, 9, 10]));

    // Bit-flip every byte across a fresh sealed frame and verify rejection
    const frame2 = await encryptor.encryptFrame(new Uint8Array([11, 22, 33, 44]));
    for (let idx = 0; idx < frame2.length; idx += 1) {
      const copy = new Uint8Array(frame2);
      copy[idx] ^= 0x01;
      const res = await decryptor.decryptFrame(copy);
      expect(res.ok).toBe(false);
    }
    // Original frame2 still accepted because none of the tampered attempts mutated replay state
    expect((await decryptor.decryptFrame(frame2)).ok).toBe(true);

    // Legacy SF01 magic is rejected
    const legacy = new Uint8Array(frame2);
    legacy[3] = 0x31;
    const legacyRes = await decryptor.decryptFrame(legacy);
    expect(legacyRes.ok).toBe(false);
    expect(legacyRes.errorCode).toBe('INVALID_HEADER');

    encryptor.dispose();
  });

  it('handles out-of-order UDP/WebRTC jitter within sliding window and rejects replays', async () => {
    const key = makeKey(0x11, 2, 5);
    const encryptor = new SframeAudioEncryptor(key);
    const decryptor = new SframeAudioDecryptor([key], { windowSize: 8 });

    const packets: Uint8Array[] = [];
    for (let i = 0; i < 6; i += 1) {
      packets.push(await encryptor.encryptFrame(new Uint8Array([i, i + 10])));
    }

    // Deliver in jittered order: 0, 5, 2, 4, 1, 3
    for (const idx of [0, 5, 2, 4, 1, 3]) {
      const res = await decryptor.decryptFrame(packets[idx]);
      expect(res.ok).toBe(true);
      expect(res.metadata?.frameCounter).toBe(idx);
      expect(res.payload).toEqual(new Uint8Array([idx, idx + 10]));
    }

    // Any replay must be rejected
    for (const idx of [0, 2, 5]) {
      const replay = await decryptor.decryptFrame(packets[idx]);
      expect(replay.ok).toBe(false);
      expect(replay.errorCode).toBe('REPLAY_DETECTED');
    }

    encryptor.dispose();
  });

  it('prevents counter wraparound by throwing SframeCounterExhaustedError and enforces concurrency safety', async () => {
    const key1 = makeKey(0x22, 1, 1);
    const key2 = makeKey(0x23, 2, 1);
    const encryptor = new SframeAudioEncryptor(key1, { maxFrameCounter: 4 });
    const decryptor = new SframeAudioDecryptor([key1, key2]);

    // Concurrent encryptions receive strictly unique monotonic counters 0..4
    const concurrentPackets = await Promise.all(
      [0, 1, 2, 3, 4].map((n) => encryptor.encryptFrame(new Uint8Array([n]))),
    );
    const counters = new Set<number>();
    for (const pkt of concurrentPackets) {
      const dec = await decryptor.decryptFrame(pkt);
      expect(dec.ok).toBe(true);
      counters.add(dec.metadata!.frameCounter);
    }
    expect(Array.from(counters).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);

    // 6th frame must fail closed instead of wrapping
    await expect(encryptor.encryptFrame(new Uint8Array([99]))).rejects.toThrow(
      SframeCounterExhaustedError,
    );

    // Concurrent duplicate decryption: only 1 succeeds
    const freshKey = makeKey(0x77, 9, 1);
    const enc2 = new SframeAudioEncryptor(freshKey);
    const dec2 = new SframeAudioDecryptor([freshKey]);
    const pkt = await enc2.encryptFrame(new Uint8Array([42]));
    const raceResults = await Promise.all([
      dec2.decryptFrame(pkt),
      dec2.decryptFrame(pkt),
      dec2.decryptFrame(pkt),
    ]);
    expect(raceResults.filter((r) => r.ok)).toHaveLength(1);
    expect(raceResults.filter((r) => !r.ok)).toHaveLength(2);

    // Ratcheting key resets counter cleanly
    encryptor.ratchetKey(key2, true);
    const afterRatchet = await encryptor.encryptFrame(new Uint8Array([88]));
    const decAfter = await decryptor.decryptFrame(afterRatchet);
    expect(decAfter.ok).toBe(true);
    expect(decAfter.metadata).toEqual({ epoch: 2, keyId: 1, frameCounter: 0 });

    encryptor.dispose();
    enc2.dispose();
  });

  it('enforces bounded epoch retention, overlap pruning, and MeshEpochKeyRing synchronization', async () => {
    let nowMs = 1_700_000_000_000;
    const k1 = makeKey(1, 1, 0);
    const k2 = makeKey(2, 2, 0);
    const k3 = makeKey(3, 3, 0);

    const enc1 = new SframeAudioEncryptor(k1);
    const enc2 = new SframeAudioEncryptor(k2);
    const enc3 = new SframeAudioEncryptor(k3);

    const pkt1 = await enc1.encryptFrame(new Uint8Array([1]));
    const pkt2 = await enc2.encryptFrame(new Uint8Array([2]));
    const pkt3 = await enc3.encryptFrame(new Uint8Array([3]));

    const decryptor = new SframeAudioDecryptor([], {
      maxRetainedEpochs: 2,
      now: () => nowMs,
    });

    const ring = new MeshEpochKeyRing({
      keyEpoch: 1,
      keyMaterial: k1.keyMaterial,
      createdAtMs: nowMs,
    });
    decryptor.syncFromMeshKeyRing(ring, 0, nowMs);
    expect(decryptor.getRetainedSlotCount()).toBe(1);

    // Rotate to epoch 2 with 5000ms overlap
    ring.rotateKeyEpoch({
      nextKeyEpoch: 2,
      nextKeyMaterial: k2.keyMaterial,
      nowMs: nowMs + 1000,
      overlapWindowMs: 5000,
    });
    decryptor.syncFromMeshKeyRing(ring, 0, nowMs + 1000);
    expect(decryptor.getRetainedSlotCount()).toBe(2);

    // Within overlap window, epoch 1 frame still decrypts
    nowMs += 3000;
    expect((await decryptor.decryptFrame(pkt1)).ok).toBe(true);
    expect((await decryptor.decryptFrame(pkt2)).ok).toBe(true);

    // Advance past overlap expiry -> epoch 1 retired
    nowMs += 4000;
    const pkt1Late = await enc1.encryptFrame(new Uint8Array([9]));
    const retiredRes = await decryptor.decryptFrame(pkt1Late);
    expect(retiredRes.ok).toBe(false);
    expect(retiredRes.errorCode).toBe('EPOCH_RETIRED');

    // Bounded retention eviction when adding epoch 3 and 4
    decryptor.registerKey(k3);
    decryptor.registerKey(makeKey(4, 4, 0));
    expect(decryptor.getRetainedSlotCount()).toBe(2);
    expect((await decryptor.decryptFrame(pkt3)).ok).toBe(true);

    enc1.dispose();
    enc2.dispose();
    enc3.dispose();
  });
});
