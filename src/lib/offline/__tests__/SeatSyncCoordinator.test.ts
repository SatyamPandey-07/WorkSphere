import { RedlockManager } from "../../redis/RedlockManager";
import { SeatSyncCoordinator } from "../SeatSyncCoordinator";

describe("SeatSyncCoordinator", () => {
  it("blocks stale tabs from committing or releasing after lease takeover", () => {
    let now = 10_000;
    const lockManager = new RedlockManager(() => now);
    const coordinator = new SeatSyncCoordinator(lockManager);

    const staleLease = coordinator.acquireSeatHold("desk-A1", "tab-1", 5_000)!;
    expect(staleLease.token).toBe(1);

    // tab-1 stalls past TTL and tab-2 acquires a newer lease
    now += 6_000;
    const freshLease = coordinator.acquireSeatHold("desk-A1", "tab-2", 5_000)!;
    expect(freshLease.token).toBe(2);

    // tab-1 cannot commit, extend, or release tab-2's lease
    expect(
      coordinator.commitSeatHold("desk-A1", "tab-1", staleLease.token),
    ).toEqual({
      ok: false,
      reason: "stale_token",
    });
    expect(
      coordinator.extendSeatHold("desk-A1", "tab-1", staleLease.token, 5_000),
    ).toBe(false);
    expect(
      coordinator.releaseSeatHold("desk-A1", "tab-1", staleLease.token),
    ).toBe(false);

    // tab-2 succeeds
    expect(
      coordinator.extendSeatHold("desk-A1", "tab-2", freshLease.token, 8_000),
    ).toBe(true);
    const commit = coordinator.commitSeatHold(
      "desk-A1",
      "tab-2",
      freshLease.token,
    );
    expect(commit.ok).toBe(true);
    expect(commit.lease?.token).toBe(2);
  });

  it("rejects commits when a hold has expired and no active lease exists", () => {
    let now = 10_000;
    const coordinator = new SeatSyncCoordinator(new RedlockManager(() => now));

    const lease = coordinator.acquireSeatHold("desk-B2", "tab-1", 2_000)!;
    now += 3_000;

    expect(coordinator.commitSeatHold("desk-B2", "tab-1", lease.token)).toEqual(
      {
        ok: false,
        reason: "expired_or_missing",
      },
    );
  });
});
