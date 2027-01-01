import { RedlockManager } from "../RedlockManager";

describe("RedlockManager", () => {
  it("assigns monotonically increasing fencing tokens across acquisitions", () => {
    let now = 1_000;
    const manager = new RedlockManager(() => now);

    const first = manager.acquireLock("seat:1", "tab-a", 5_000);
    expect(first).not.toBeNull();
    expect(first!.token).toBe(1);

    // Concurrent contender blocked while lease is active
    expect(manager.acquireLock("seat:1", "tab-b", 5_000)).toBeNull();

    // Advance past expiration
    now += 6_000;
    const second = manager.acquireLock("seat:1", "tab-b", 5_000);
    expect(second).not.toBeNull();
    expect(second!.token).toBe(2);
    expect(second!.token).toBeGreaterThan(first!.token);
  });

  it("prevents stale token holders from extending or releasing a newer lease", () => {
    let now = 1_000;
    const manager = new RedlockManager(() => now);

    const first = manager.acquireLock("seat:2", "tab-a", 5_000)!;
    now += 6_000;
    const second = manager.acquireLock("seat:2", "tab-b", 5_000)!;

    expect(manager.extendLock("seat:2", "tab-a", first.token, 10_000)).toBe(
      false,
    );
    expect(manager.releaseLock("seat:2", "tab-a", first.token)).toBe(false);

    // Active owner can extend and release
    expect(manager.extendLock("seat:2", "tab-b", second.token, 10_000)).toBe(
      true,
    );
    expect(manager.getActiveLease("seat:2")?.expiresAt).toBe(now + 10_000);
    expect(manager.releaseLock("seat:2", "tab-b", second.token)).toBe(true);
    expect(manager.getActiveLease("seat:2")).toBeNull();
  });

  it("rejects extendLock after a lease has expired", () => {
    let now = 1_000;
    const manager = new RedlockManager(() => now);

    const lease = manager.acquireLock("seat:3", "tab-a", 2_000)!;
    now += 2_500;

    expect(manager.extendLock("seat:3", "tab-a", lease.token, 5_000)).toBe(
      false,
    );
    expect(manager.validateToken("seat:3", lease.token)).toBe(false);
  });
});
