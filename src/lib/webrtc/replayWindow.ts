/**
 * Bounded sliding-window replay bitmap guard for SFrame / WebRTC frame counters.
 *
 * Separates non-mutating pre-authentication checks (`canAccept`) from
 * post-authentication state updates (`accept`) so unauthenticated or tampered
 * packets can never advance `highestCounter` or poison the replay window.
 */

export const DEFAULT_REPLAY_WINDOW_SIZE = 128;
export const MAX_REPLAY_WINDOW_SIZE = 4096;
export const DEFAULT_MAX_FRAME_COUNTER = 0xffffffff;

export type ReplayCheckReasonCode =
  | 'INVALID_COUNTER'
  | 'REPLAY_WINDOW_EXCEEDED'
  | 'REPLAY_DETECTED';

export type ReplayCheckResult =
  | { ok: true }
  | {
      ok: false;
      reasonCode: ReplayCheckReasonCode;
      reason: string;
    };

export interface SlidingReplayWindowOptions {
  windowSize?: number;
  maxCounter?: number;
}

export class SlidingReplayWindow {
  private readonly windowSize: number;
  private readonly maxCounter: number;
  private readonly windowMask: bigint;
  private highestCounter = -1;
  private bitmap = 0n;

  constructor(options: SlidingReplayWindowOptions = {}) {
    const windowSize = options.windowSize ?? DEFAULT_REPLAY_WINDOW_SIZE;
    if (!Number.isInteger(windowSize) || windowSize < 1 || windowSize > MAX_REPLAY_WINDOW_SIZE) {
      throw new RangeError(
        `Replay window size must be an integer between 1 and ${MAX_REPLAY_WINDOW_SIZE}`,
      );
    }

    const maxCounter = options.maxCounter ?? DEFAULT_MAX_FRAME_COUNTER;
    if (!Number.isSafeInteger(maxCounter) || maxCounter < 0) {
      throw new RangeError('maxCounter must be a non-negative safe integer');
    }

    this.windowSize = windowSize;
    this.maxCounter = maxCounter;
    this.windowMask = (1n << BigInt(windowSize)) - 1n;
  }

  public getWindowSize(): number {
    return this.windowSize;
  }

  public getHighestCounter(): number {
    return this.highestCounter;
  }

  /**
   * Non-mutating check indicating whether `frameCounter` is eligible for
   * authenticated decryption under the current sliding window.
   */
  public canAccept(frameCounter: number): ReplayCheckResult {
    if (!Number.isSafeInteger(frameCounter) || frameCounter < 0 || frameCounter > this.maxCounter) {
      return {
        ok: false,
        reasonCode: 'INVALID_COUNTER',
        reason: `Frame counter ${frameCounter} is out of valid bounds [0, ${this.maxCounter}]`,
      };
    }

    if (this.highestCounter === -1 || frameCounter > this.highestCounter) {
      return { ok: true };
    }

    const delta = this.highestCounter - frameCounter;
    if (delta >= this.windowSize) {
      return {
        ok: false,
        reasonCode: 'REPLAY_WINDOW_EXCEEDED',
        reason: `Stale or replayed frame counter ${frameCounter} (outside replay window of ${this.windowSize} below ${this.highestCounter})`,
      };
    }

    const bit = (this.bitmap >> BigInt(delta)) & 1n;
    if (bit === 1n) {
      return {
        ok: false,
        reasonCode: 'REPLAY_DETECTED',
        reason: `Stale or replayed frame counter ${frameCounter} (already accepted within window)`,
      };
    }

    return { ok: true };
  }

  /**
   * Atomically commits `frameCounter` into the sliding window after AEAD
   * authentication succeeds. Re-checks the window so concurrent decryptions of
   * identical packets cannot both succeed.
   */
  public accept(frameCounter: number): ReplayCheckResult {
    const check = this.canAccept(frameCounter);
    if (!check.ok) {
      return check;
    }

    if (this.highestCounter === -1) {
      this.highestCounter = frameCounter;
      this.bitmap = 1n;
      return { ok: true };
    }

    if (frameCounter > this.highestCounter) {
      const shift = frameCounter - this.highestCounter;
      this.bitmap =
        shift >= this.windowSize
          ? 1n
          : ((this.bitmap << BigInt(shift)) | 1n) & this.windowMask;
      this.highestCounter = frameCounter;
      return { ok: true };
    }

    const delta = this.highestCounter - frameCounter;
    this.bitmap |= 1n << BigInt(delta);
    return { ok: true };
  }

  public reset(): void {
    this.highestCounter = -1;
    this.bitmap = 0n;
  }
}
