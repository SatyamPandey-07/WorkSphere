/**
 * SFrame-compatible WebRTC Audio Frame Authenticated Encryption Engine.
 *
 * Uses Web Crypto HKDF-SHA256 for per-(epoch, keyId) key & nonce-salt
 * derivation, AES-256-GCM for authenticated encryption with header AAD,
 * bounded sliding-window replay protection, counter-exhaustion guards,
 * and bounded epoch/key-ring lifecycle management.
 */

import type { MeshEpochKeyRing } from '@/lib/realtime/meshKeyEpochFrames';
import {
  DEFAULT_MAX_FRAME_COUNTER,
  DEFAULT_REPLAY_WINDOW_SIZE,
  SlidingReplayWindow,
  type ReplayCheckReasonCode,
} from './replayWindow';

export interface SframeKeyMaterial {
  keyId: number;
  epoch: number;
  keyMaterial: Uint8Array | ArrayBuffer;
}

export interface SframeHeaderMetadata {
  keyId: number;
  epoch: number;
  frameCounter: number;
}

export type SframeDecryptErrorCode =
  | 'INVALID_HEADER'
  | 'EPOCH_RETIRED'
  | 'UNKNOWN_KEY'
  | 'AUTH_TAG_MISMATCH'
  | 'DECRYPT_FAILED'
  | ReplayCheckReasonCode;

export interface SframeDecryptResult {
  ok: boolean;
  payload?: Uint8Array;
  metadata?: SframeHeaderMetadata;
  errorCode?: SframeDecryptErrorCode;
  reason?: string;
}

export interface SframeEncryptorOptions {
  maxFrameCounter?: number;
}

export interface SframeDecryptorOptions {
  windowSize?: number;
  maxRetainedEpochs?: number;
  maxFrameCounter?: number;
  now?: () => number;
}

export interface RegisterKeyOptions {
  createdAtMs?: number;
  overlapExpiresAtMs?: number;
}

export class SframeCounterExhaustedError extends Error {
  constructor(epoch: number, keyId: number, maxFrameCounter: number) {
    super(
      `SFrame frame counter exhausted for epoch ${epoch}, keyId ${keyId} (max ${maxFrameCounter}); ratchetKey() required`,
    );
    this.name = 'SframeCounterExhaustedError';
  }
}

export const FRAME_MAGIC = [0x53, 0x46, 0x30, 0x32] as const; // "SF02"
export const HEADER_SIZE = 14;
export const IV_SIZE = 12;
export const TAG_SIZE = 16;
export const MIN_KEY_MATERIAL_BYTES = 16;
export const DEFAULT_MAX_RETAINED_EPOCHS = 16;

const MAX_RETIRED_EPOCH_HISTORY = 256;
const MAX_UINT32 = 0xffffffff;
const MAX_UINT16 = 0xffff;
const HKDF_INFO = new TextEncoder().encode('WorkSphere-SFrame-AES-GCM-256-v2');
const HKDF_SALT_PREFIX = new TextEncoder().encode('WSSFrame2');

interface DerivedSframeKey {
  aesKey: CryptoKey;
  nonceSalt: Uint8Array;
}

interface DecryptorKeyEntry {
  slotKey: string;
  epoch: number;
  keyId: number;
  createdAtMs: number;
  overlapExpiresAtMs?: number;
  replayWindow: SlidingReplayWindow;
  ready: Promise<DerivedSframeKey>;
  derived?: DerivedSframeKey;
}

async function resolveSubtleCrypto(): Promise<SubtleCrypto> {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto.subtle;
  }
  const nodeCrypto = await import('crypto');
  if (nodeCrypto.webcrypto?.subtle) {
    return nodeCrypto.webcrypto.subtle as unknown as SubtleCrypto;
  }
  throw new Error('Web Crypto (crypto.subtle) is unavailable in the current runtime');
}

function cloneBytes(input: Uint8Array | ArrayBuffer): Uint8Array<ArrayBuffer> {
  const source = input instanceof Uint8Array ? input : new Uint8Array(input);
  const copy = new Uint8Array(new ArrayBuffer(source.byteLength));
  copy.set(source);
  return copy;
}

function validateKeyMaterial(key: SframeKeyMaterial): {
  epoch: number;
  keyId: number;
  rawMaterial: Uint8Array<ArrayBuffer>;
} {
  if (!key || typeof key !== 'object') {
    throw new TypeError('SFrame key configuration must be an object');
  }
  if (!Number.isInteger(key.epoch) || key.epoch < 0 || key.epoch > MAX_UINT32) {
    throw new RangeError(`epoch must be an integer in [0, ${MAX_UINT32}]`);
  }
  if (!Number.isInteger(key.keyId) || key.keyId < 0 || key.keyId > MAX_UINT16) {
    throw new RangeError(`keyId must be an integer in [0, ${MAX_UINT16}]`);
  }
  if (!(key.keyMaterial instanceof Uint8Array) && !(key.keyMaterial instanceof ArrayBuffer)) {
    throw new TypeError('keyMaterial must be a Uint8Array or ArrayBuffer');
  }

  const rawMaterial = cloneBytes(key.keyMaterial);
  if (rawMaterial.byteLength < MIN_KEY_MATERIAL_BYTES) {
    rawMaterial.fill(0);
    throw new RangeError(
      `keyMaterial must be at least ${MIN_KEY_MATERIAL_BYTES} bytes (received ${rawMaterial.byteLength})`,
    );
  }

  return {
    epoch: key.epoch,
    keyId: key.keyId,
    rawMaterial,
  };
}

function buildHkdfSalt(epoch: number, keyId: number): Uint8Array<ArrayBuffer> {
  const salt = new Uint8Array(new ArrayBuffer(HKDF_SALT_PREFIX.byteLength + 6));
  salt.set(HKDF_SALT_PREFIX, 0);
  const view = new DataView(salt.buffer);
  view.setUint32(HKDF_SALT_PREFIX.byteLength, epoch >>> 0, false);
  view.setUint16(HKDF_SALT_PREFIX.byteLength + 4, keyId & MAX_UINT16, false);
  return salt;
}

async function deriveSframeKeySlot(
  rawMaterial: Uint8Array<ArrayBuffer>,
  epoch: number,
  keyId: number,
  usage: 'encrypt' | 'decrypt',
): Promise<DerivedSframeKey> {
  let derivedBytes: Uint8Array<ArrayBuffer> | null = null;
  let aesKeyBytes: Uint8Array<ArrayBuffer> | null = null;

  try {
    const subtle = await resolveSubtleCrypto();
    const baseKey = await subtle.importKey('raw', rawMaterial, 'HKDF', false, ['deriveBits']);
    const salt = buildHkdfSalt(epoch, keyId);
    const bits = await subtle.deriveBits(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt,
        info: HKDF_INFO,
      },
      baseKey,
      44 * 8,
    );

    const bitView = new Uint8Array(bits);
    derivedBytes = new Uint8Array(new ArrayBuffer(bitView.byteLength));
    derivedBytes.set(bitView);
    bitView.fill(0);

    aesKeyBytes = new Uint8Array(new ArrayBuffer(32));
    aesKeyBytes.set(derivedBytes.subarray(0, 32));

    const nonceSalt = new Uint8Array(new ArrayBuffer(12));
    nonceSalt.set(derivedBytes.subarray(32, 44));

    const aesKey = await subtle.importKey(
      'raw',
      aesKeyBytes,
      { name: 'AES-GCM', length: 256 },
      false,
      [usage],
    );

    return { aesKey, nonceSalt };
  } finally {
    rawMaterial.fill(0);
    derivedBytes?.fill(0);
    aesKeyBytes?.fill(0);
  }
}

function buildAesGcmIv(
  epoch: number,
  keyId: number,
  frameCounter: number,
  nonceSalt: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const iv = new Uint8Array(new ArrayBuffer(IV_SIZE));
  const view = new DataView(iv.buffer);
  view.setUint32(0, epoch >>> 0, false);
  view.setUint16(4, keyId & MAX_UINT16, false);
  view.setUint16(6, 0, false);
  view.setUint32(8, frameCounter >>> 0, false);

  for (let i = 0; i < IV_SIZE; i += 1) {
    iv[i] ^= nonceSalt[i];
  }
  return iv;
}

function encodeHeader(meta: SframeHeaderMetadata): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(new ArrayBuffer(HEADER_SIZE));
  header[0] = FRAME_MAGIC[0];
  header[1] = FRAME_MAGIC[1];
  header[2] = FRAME_MAGIC[2];
  header[3] = FRAME_MAGIC[3];
  const view = new DataView(header.buffer);
  view.setUint32(4, meta.epoch >>> 0, false);
  view.setUint16(8, meta.keyId & MAX_UINT16, false);
  view.setUint32(10, meta.frameCounter >>> 0, false);
  return header;
}

function decodeHeader(packet: Uint8Array): SframeHeaderMetadata | null {
  if (
    packet.length < HEADER_SIZE + TAG_SIZE ||
    packet[0] !== FRAME_MAGIC[0] ||
    packet[1] !== FRAME_MAGIC[1] ||
    packet[2] !== FRAME_MAGIC[2] ||
    packet[3] !== FRAME_MAGIC[3]
  ) {
    return null;
  }

  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  return {
    epoch: view.getUint32(4, false),
    keyId: view.getUint16(8, false),
    frameCounter: view.getUint32(10, false),
  };
}

function slotKeyFor(epoch: number, keyId: number): string {
  return `${epoch >>> 0}:${keyId & MAX_UINT16}`;
}

export class SframeAudioEncryptor {
  private keyId: number;
  private epoch: number;
  private frameCounter = 0;
  private readonly maxFrameCounter: number;
  private slotPromise: Promise<DerivedSframeKey>;
  private activeSlot?: DerivedSframeKey;
  private disposed = false;

  constructor(initialKey: SframeKeyMaterial, options: SframeEncryptorOptions = {}) {
    const maxCounter = options.maxFrameCounter ?? DEFAULT_MAX_FRAME_COUNTER;
    if (!Number.isInteger(maxCounter) || maxCounter < 0 || maxCounter > DEFAULT_MAX_FRAME_COUNTER) {
      throw new RangeError(
        `maxFrameCounter must be an integer in [0, ${DEFAULT_MAX_FRAME_COUNTER}]`,
      );
    }

    this.maxFrameCounter = maxCounter;
    const validated = validateKeyMaterial(initialKey);
    this.epoch = validated.epoch;
    this.keyId = validated.keyId;
    this.slotPromise = deriveSframeKeySlot(
      validated.rawMaterial,
      this.epoch,
      this.keyId,
      'encrypt',
    ).then((slot) => {
      if (this.disposed) {
        slot.nonceSalt.fill(0);
      } else {
        this.activeSlot = slot;
      }
      return slot;
    });
  }

  public ratchetKey(nextKey: SframeKeyMaterial, resetCounter = false): void {
    if (this.disposed) {
      throw new Error('Cannot ratchet a disposed SframeAudioEncryptor');
    }

    const validated = validateKeyMaterial(nextKey);
    this.epoch = validated.epoch;
    this.keyId = validated.keyId;
    if (resetCounter) {
      this.frameCounter = 0;
    }

    const previousSlot = this.activeSlot;
    this.activeSlot = undefined;
    const nextPromise = deriveSframeKeySlot(
      validated.rawMaterial,
      this.epoch,
      this.keyId,
      'encrypt',
    ).then((slot) => {
      if (this.disposed || this.slotPromise !== nextPromise) {
        slot.nonceSalt.fill(0);
      } else {
        this.activeSlot = slot;
      }
      return slot;
    });

    this.slotPromise = nextPromise;
    previousSlot?.nonceSalt.fill(0);
  }

  public getState(): SframeHeaderMetadata {
    return {
      keyId: this.keyId,
      epoch: this.epoch,
      frameCounter: this.frameCounter,
    };
  }

  public async encryptFrame(rawFrame: Uint8Array | ArrayBuffer): Promise<Uint8Array> {
    if (this.disposed) {
      throw new Error('Cannot encrypt with a disposed SframeAudioEncryptor');
    }

    if (this.frameCounter > this.maxFrameCounter) {
      throw new SframeCounterExhaustedError(this.epoch, this.keyId, this.maxFrameCounter);
    }

    // Reserve counter and snapshot epoch/key synchronously before awaiting Web Crypto
    // so concurrent encryptFrame() calls or mid-flight ratchetKey() never collide.
    const counter = this.frameCounter;
    const epoch = this.epoch;
    const keyId = this.keyId;
    const slotPromise = this.slotPromise;
    this.frameCounter += 1;

    const plaintext = cloneBytes(rawFrame);
    const slot = await slotPromise;
    const header = encodeHeader({ keyId, epoch, frameCounter: counter });
    const iv = buildAesGcmIv(epoch, keyId, counter, slot.nonceSalt);
    const subtle = await resolveSubtleCrypto();

    const encrypted = await subtle.encrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: header,
        tagLength: TAG_SIZE * 8,
      },
      slot.aesKey,
      plaintext,
    );

    const encryptedBytes = new Uint8Array(encrypted);
    const sealed = new Uint8Array(HEADER_SIZE + encryptedBytes.byteLength);
    sealed.set(header, 0);
    sealed.set(encryptedBytes, HEADER_SIZE);
    return sealed;
  }

  public dispose(): void {
    this.disposed = true;
    this.activeSlot?.nonceSalt.fill(0);
    this.activeSlot = undefined;
  }
}

export class SframeAudioDecryptor {
  private readonly keyRing = new Map<string, DecryptorKeyEntry>();
  private readonly retiredEpochs = new Set<number>();
  private readonly windowSize: number;
  private readonly maxRetainedEpochs: number;
  private readonly maxFrameCounter: number;
  private readonly nowClock: () => number;

  constructor(
    keys: readonly SframeKeyMaterial[] = [],
    options: SframeDecryptorOptions = {},
  ) {
    this.windowSize = options.windowSize ?? DEFAULT_REPLAY_WINDOW_SIZE;
    // Validate windowSize eagerly via SlidingReplayWindow construction.
    new SlidingReplayWindow({ windowSize: this.windowSize });

    const maxRetained = options.maxRetainedEpochs ?? DEFAULT_MAX_RETAINED_EPOCHS;
    if (!Number.isInteger(maxRetained) || maxRetained < 1) {
      throw new RangeError('maxRetainedEpochs must be a positive integer');
    }

    const maxCounter = options.maxFrameCounter ?? DEFAULT_MAX_FRAME_COUNTER;
    if (!Number.isInteger(maxCounter) || maxCounter < 0 || maxCounter > DEFAULT_MAX_FRAME_COUNTER) {
      throw new RangeError(
        `maxFrameCounter must be an integer in [0, ${DEFAULT_MAX_FRAME_COUNTER}]`,
      );
    }

    this.maxRetainedEpochs = maxRetained;
    this.maxFrameCounter = maxCounter;
    this.nowClock = options.now ?? (() => Date.now());

    for (const k of keys) {
      this.registerKey(k);
    }
  }

  private markEpochRetired(epoch: number): void {
    if (this.retiredEpochs.has(epoch)) {
      this.retiredEpochs.delete(epoch);
    }
    this.retiredEpochs.add(epoch);
    if (this.retiredEpochs.size > MAX_RETIRED_EPOCH_HISTORY) {
      const oldest = this.retiredEpochs.values().next().value;
      if (oldest !== undefined) {
        this.retiredEpochs.delete(oldest);
      }
    }
  }

  private evictEntry(entry: DecryptorKeyEntry, markRetired: boolean): void {
    this.keyRing.delete(entry.slotKey);
    entry.replayWindow.reset();
    entry.derived?.nonceSalt.fill(0);
    entry.derived = undefined;
    if (markRetired) {
      this.markEpochRetired(entry.epoch);
    }
  }

  private enforceRetentionLimit(): void {
    while (this.keyRing.size > this.maxRetainedEpochs) {
      const oldest = this.keyRing.values().next().value;
      if (!oldest) break;
      this.evictEntry(oldest, true);
    }
  }

  public registerKey(key: SframeKeyMaterial, options: RegisterKeyOptions = {}): void {
    const validated = validateKeyMaterial(key);
    const slotKey = slotKeyFor(validated.epoch, validated.keyId);
    const nowMs = options.createdAtMs ?? this.nowClock();

    const existing = this.keyRing.get(slotKey);
    if (existing) {
      this.evictEntry(existing, false);
    }
    this.retiredEpochs.delete(validated.epoch);

    const replayWindow = new SlidingReplayWindow({
      windowSize: this.windowSize,
      maxCounter: this.maxFrameCounter,
    });

    const entry: DecryptorKeyEntry = {
      slotKey,
      epoch: validated.epoch,
      keyId: validated.keyId,
      createdAtMs: nowMs,
      overlapExpiresAtMs: options.overlapExpiresAtMs,
      replayWindow,
      ready: Promise.resolve({} as DerivedSframeKey),
    };

    entry.ready = deriveSframeKeySlot(
      validated.rawMaterial,
      validated.epoch,
      validated.keyId,
      'decrypt',
    ).then((derived) => {
      if (this.keyRing.get(slotKey) !== entry) {
        derived.nonceSalt.fill(0);
      } else {
        entry.derived = derived;
      }
      return derived;
    });

    this.keyRing.set(slotKey, entry);
    this.enforceRetentionLimit();
  }

  /**
   * Marks all keys for `epoch` as retiring after `overlapWindowMs`.
   * When `overlapWindowMs <= 0`, keys for `epoch` are evicted immediately.
   */
  public retireEpoch(epoch: number, overlapWindowMs = 0, nowMs = this.nowClock()): number {
    if (!Number.isInteger(epoch) || epoch < 0 || epoch > MAX_UINT32) {
      throw new RangeError(`epoch must be an integer in [0, ${MAX_UINT32}]`);
    }

    let affected = 0;
    for (const entry of [...this.keyRing.values()]) {
      if (entry.epoch !== epoch) continue;
      affected += 1;
      if (!Number.isFinite(overlapWindowMs) || overlapWindowMs <= 0) {
        this.evictEntry(entry, true);
      } else {
        entry.overlapExpiresAtMs = nowMs + Math.floor(overlapWindowMs);
      }
    }
    return affected;
  }

  /**
   * Prunes keys whose overlap grace window has expired.
   */
  public pruneExpiredKeys(nowMs = this.nowClock()): number {
    let pruned = 0;
    for (const entry of [...this.keyRing.values()]) {
      if (
        typeof entry.overlapExpiresAtMs === 'number' &&
        nowMs > entry.overlapExpiresAtMs
      ) {
        this.evictEntry(entry, true);
        pruned += 1;
      }
    }
    return pruned;
  }

  /**
   * Synchronizes binary epoch key entries from a `MeshEpochKeyRing` instance
   * and prunes any expired overlap epochs.
   */
  public syncFromMeshKeyRing(
    meshKeyRing: MeshEpochKeyRing,
    keyId = 0,
    nowMs = this.nowClock(),
  ): { registered: number; pruned: number } {
    const pruned = meshKeyRing.pruneExpiredOverlapKeys(nowMs);
    const retainedEpochs =
      typeof meshKeyRing.getRetainedEpochs === 'function'
        ? meshKeyRing.getRetainedEpochs()
        : [meshKeyRing.getActiveEpoch()];
    let registered = 0;

    for (const epoch of retainedEpochs) {
      const entry = meshKeyRing.getKeyEntry(epoch);
      if (!entry) continue;
      if (
        !(entry.keyMaterial instanceof Uint8Array) &&
        !(entry.keyMaterial instanceof ArrayBuffer)
      ) {
        continue;
      }

      const existing = this.keyRing.get(slotKeyFor(entry.keyEpoch, keyId));
      if (existing) {
        if (entry.overlapExpiresAtMs !== undefined) {
          existing.overlapExpiresAtMs = entry.overlapExpiresAtMs;
        }
        continue;
      }

      this.registerKey(
        {
          epoch: entry.keyEpoch,
          keyId,
          keyMaterial: entry.keyMaterial,
        },
        {
          createdAtMs: entry.createdAtMs,
          overlapExpiresAtMs: entry.overlapExpiresAtMs,
        },
      );
      registered += 1;
    }

    const localPruned = this.pruneExpiredKeys(nowMs);
    return { registered, pruned: pruned + localPruned };
  }

  public getRetainedSlotCount(): number {
    return this.keyRing.size;
  }

  public async decryptFrame(packet: Uint8Array | ArrayBuffer): Promise<SframeDecryptResult> {
    try {
      const bytes = cloneBytes(packet);
      const meta = decodeHeader(bytes);
      if (!meta) {
        return {
          ok: false,
          errorCode: 'INVALID_HEADER',
          reason: 'Invalid or truncated SFrame header',
        };
      }

      const nowMs = this.nowClock();
      const slot = slotKeyFor(meta.epoch, meta.keyId);
      const entry = this.keyRing.get(slot);

      if (!entry) {
        if (this.retiredEpochs.has(meta.epoch)) {
          return {
            ok: false,
            metadata: meta,
            errorCode: 'EPOCH_RETIRED',
            reason: `Key material for epoch ${meta.epoch} has been retired`,
          };
        }
        return {
          ok: false,
          metadata: meta,
          errorCode: 'UNKNOWN_KEY',
          reason: `Unknown key material for epoch ${meta.epoch} and keyId ${meta.keyId}`,
        };
      }

      if (
        typeof entry.overlapExpiresAtMs === 'number' &&
        nowMs > entry.overlapExpiresAtMs
      ) {
        this.evictEntry(entry, true);
        return {
          ok: false,
          metadata: meta,
          errorCode: 'EPOCH_RETIRED',
          reason: `Key material for epoch ${meta.epoch} expired past overlap window`,
        };
      }

      // Pre-check replay window WITHOUT mutating replay state so tampered or forged
      // frames cannot advance highestCounter or set replay bits.
      const preCheck = entry.replayWindow.canAccept(meta.frameCounter);
      if (!preCheck.ok) {
        return {
          ok: false,
          metadata: meta,
          errorCode: preCheck.reasonCode,
          reason: preCheck.reason,
        };
      }

      const derived = await entry.ready;
      const header = bytes.subarray(0, HEADER_SIZE);
      const ciphertextWithTag = bytes.subarray(HEADER_SIZE);
      const iv = buildAesGcmIv(meta.epoch, meta.keyId, meta.frameCounter, derived.nonceSalt);
      const subtle = await resolveSubtleCrypto();

      let plaintextBuffer: ArrayBuffer;
      try {
        plaintextBuffer = await subtle.decrypt(
          {
            name: 'AES-GCM',
            iv,
            additionalData: header,
            tagLength: TAG_SIZE * 8,
          },
          derived.aesKey,
          ciphertextWithTag,
        );
      } catch {
        return {
          ok: false,
          metadata: meta,
          errorCode: 'AUTH_TAG_MISMATCH',
          reason: 'Authentication tag mismatch: frame payload or header tampered',
        };
      }

      // Commit counter only after AEAD authentication succeeds.
      const commit = entry.replayWindow.accept(meta.frameCounter);
      if (!commit.ok) {
        return {
          ok: false,
          metadata: meta,
          errorCode: commit.reasonCode,
          reason: commit.reason,
        };
      }

      return {
        ok: true,
        payload: new Uint8Array(plaintextBuffer),
        metadata: meta,
      };
    } catch (err) {
      return {
        ok: false,
        errorCode: 'DECRYPT_FAILED',
        reason: err instanceof Error ? err.message : 'Frame decryption failed',
      };
    }
  }
}

export default SframeAudioEncryptor;
