import { InMemorySwrStore, SwrCache } from "../swrCache";

describe("SwrCache", () => {
  it("coalesces 50 concurrent cache misses for the same key into 1 loader invocation", async () => {
    const now = 1_000;
    const store = new InMemorySwrStore();
    const cache = new SwrCache(store, () => now);

    let loaderCalls = 0;
    const loader = jest.fn(async () => {
      loaderCalls += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { venueId: "v-101", name: "Bandra Work Hub" };
    });

    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        cache.getOrLoad("venue:v-101", loader, {
          ttlMs: 10_000,
          staleIfErrorMs: 30_000,
        }),
      ),
    );

    expect(loaderCalls).toBe(1);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(cache.getInFlightCount()).toBe(0);
    for (const result of results) {
      expect(result).toEqual({ venueId: "v-101", name: "Bandra Work Hub" });
    }
  });

  it("serves bounded stale-if-error value when loader throws after ttlMs but within staleIfErrorMs", async () => {
    let now = 1_000;
    const store = new InMemorySwrStore();
    const cache = new SwrCache(store, () => now);

    // Prime the cache
    const initial = await cache.getOrLoad(
      "venue:v-202",
      async () => ({ name: "Initial Venue" }),
      { ttlMs: 5_000, staleIfErrorMs: 15_000 },
    );
    expect(initial).toEqual({ name: "Initial Venue" });

    // Advance past ttlMs, still inside staleIfErrorMs window
    now = 10_000;
    const fallback = await cache.getOrLoad(
      "venue:v-202",
      async () => {
        throw new Error("Upstream timeout");
      },
      { ttlMs: 5_000, staleIfErrorMs: 15_000 },
    );

    expect(fallback).toEqual({ name: "Initial Venue" });
    expect(cache.getInFlightCount()).toBe(0);
  });

  it("rethrows loader error once staleIfErrorMs window has expired", async () => {
    let now = 1_000;
    const store = new InMemorySwrStore();
    const cache = new SwrCache(store, () => now);

    await cache.getOrLoad(
      "venue:v-303",
      async () => ({ name: "Expired Venue" }),
      { ttlMs: 5_000, staleIfErrorMs: 10_000 },
    );

    // Past ttlMs (5s) + staleIfErrorMs (10s)
    now = 20_000;
    await expect(
      cache.getOrLoad(
        "venue:v-303",
        async () => {
          throw new Error("Database unavailable");
        },
        { ttlMs: 5_000, staleIfErrorMs: 10_000 },
      ),
    ).rejects.toThrow("Database unavailable");
    expect(cache.getInFlightCount()).toBe(0);
  });

  it("falls back to origin loader if store read or write throws transiently", async () => {
    const flakyStore = {
      get: jest.fn(async () => {
        throw new Error("Redis read error");
      }),
      set: jest.fn(async () => {
        throw new Error("Redis write error");
      }),
    };
    const cache = new SwrCache(flakyStore);

    const value = await cache.getOrLoad(
      "venue:v-404",
      async () => ({ ok: true }),
      { ttlMs: 5_000, staleIfErrorMs: 10_000 },
    );

    expect(value).toEqual({ ok: true });
    expect(cache.getInFlightCount()).toBe(0);
  });
});
