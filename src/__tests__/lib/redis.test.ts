import { EventEmitter } from "events";
import type { Redis } from "@upstash/redis";
import {
  attachRedisPingLifecycleListeners,
  getRedisPingLatency,
  pingRedis,
  resetRedisPingLatency,
} from "@/lib/redis";

class MockEventedRedisClient extends EventEmitter {
  ping = jest.fn(async () => "PONG");
}

describe("Redis cached ping latency lifecycle (#10636)", () => {
  beforeEach(() => {
    resetRedisPingLatency();
    jest.clearAllMocks();
  });

  afterEach(() => {
    resetRedisPingLatency();
  });

  it("caches ping latency after a successful ping and clears lastPingMs on error event", async () => {
    const client = new MockEventedRedisClient();
    attachRedisPingLifecycleListeners(client as unknown as Redis);

    expect(getRedisPingLatency()).toBeNull();

    const latency = await pingRedis(client as unknown as Redis);
    expect(typeof latency).toBe("number");
    expect(getRedisPingLatency()).toBe(latency);

    // Emit 'error' -> cached lastPingMs must be reset to null
    client.emit("error", new Error("ECONNRESET"));
    expect(getRedisPingLatency()).toBeNull();
  });

  it("clears cached lastPingMs when Redis client emits reconnecting event", async () => {
    const client = new MockEventedRedisClient();
    attachRedisPingLifecycleListeners(client as unknown as Redis);

    const latency = await pingRedis(client as unknown as Redis);
    expect(getRedisPingLatency()).toBe(latency);

    // Emit 'reconnecting' -> stale ping latency must not persist
    client.emit("reconnecting");
    expect(getRedisPingLatency()).toBeNull();

    // Subsequent diagnostic poll repopulates fresh latency
    const refreshedLatency = await pingRedis(client as unknown as Redis);
    expect(getRedisPingLatency()).toBe(refreshedLatency);
  });
});