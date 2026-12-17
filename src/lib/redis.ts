import { Redis } from "@upstash/redis";

type RedisEventCapableClient = Redis & {
  on?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  off?: (event: string, listener: (...args: unknown[]) => void) => unknown;
  removeListener?: (
    event: string,
    listener: (...args: unknown[]) => void,
  ) => unknown;
};

type RedisGlobal = typeof globalThis & {
  __workSphereRedis?: Redis;
  __workSphereRedisUrl?: string;
};

const globalForRedis = globalThis as RedisGlobal;
let redisInstance: Redis | null = null;
let redisInstanceUrl: string | null = null;

let lastPingMs: number | null = null;
const attachedLifecycleClients = new WeakSet<object>();

export function resetRedisPingLatency(): void {
  lastPingMs = null;
}

export function attachRedisPingLifecycleListeners(
  client: Redis | null | undefined,
): void {
  if (!client || typeof client !== "object") return;
  if (attachedLifecycleClients.has(client)) return;

  const eventClient = client as RedisEventCapableClient;
  if (typeof eventClient.on === "function") {
    attachedLifecycleClients.add(client);
    const handleDropOrReconnect = () => {
      resetRedisPingLatency();
    };
    eventClient.on("error", handleDropOrReconnect);
    eventClient.on("reconnecting", handleDropOrReconnect);
  }
}

export function getRedis(): Redis | null {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    return null;
  }

  if (process.env.NODE_ENV !== "production") {
    if (
      !globalForRedis.__workSphereRedis ||
      globalForRedis.__workSphereRedisUrl !== url
    ) {
      resetRedisPingLatency();
      const client = new Redis({
        url,
        token,
      });
      attachRedisPingLifecycleListeners(client);
      globalForRedis.__workSphereRedis = client;
      globalForRedis.__workSphereRedisUrl = url;
    } else {
      attachRedisPingLifecycleListeners(globalForRedis.__workSphereRedis);
    }

    return globalForRedis.__workSphereRedis;
  }

  if (!redisInstance || redisInstanceUrl !== url) {
    resetRedisPingLatency();
    const client = new Redis({
      url,
      token,
    });
    attachRedisPingLifecycleListeners(client);
    redisInstance = client;
    redisInstanceUrl = url;
  } else {
    attachRedisPingLifecycleListeners(redisInstance);
  }

  return redisInstance;
}

export const redis = getRedis();
if (redis) {
  attachRedisPingLifecycleListeners(redis);
}

export async function pingRedis(
  clientOverride?: Redis | null,
): Promise<number | null> {
  const activeClient =
    clientOverride !== undefined ? clientOverride : (redis ?? getRedis());

  if (!activeClient || typeof activeClient.ping !== "function") {
    resetRedisPingLatency();
    return null;
  }

  attachRedisPingLifecycleListeners(activeClient);

  const startTime = performance.now();
  try {
    await activeClient.ping();
    const pingMs = Math.round(performance.now() - startTime);
    lastPingMs = Number.isFinite(pingMs) && pingMs >= 0 ? pingMs : null;
    return lastPingMs;
  } catch {
    resetRedisPingLatency();
    throw new Error("Redis ping failed");
  }
}

export function getRedisPingLatency(): number | null {
  return Number.isFinite(lastPingMs) && lastPingMs !== null && lastPingMs >= 0
    ? lastPingMs
    : null;
}