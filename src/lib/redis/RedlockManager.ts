export interface LockLease {
  resource: string;
  ownerId: string;
  token: number;
  expiresAt: number;
}

export class RedlockManager {
  private readonly leases = new Map<string, LockLease>();
  private readonly highestTokenByResource = new Map<string, number>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  private isExpired(lease: LockLease): boolean {
    return lease.expiresAt <= this.now();
  }

  private nextToken(resource: string): number {
    const next = (this.highestTokenByResource.get(resource) ?? 0) + 1;
    this.highestTokenByResource.set(resource, next);
    return next;
  }

  acquireLock(
    resource: string,
    ownerId: string,
    ttlMs: number,
  ): LockLease | null {
    if (ttlMs <= 0) {
      throw new Error("ttlMs must be greater than 0");
    }

    const existing = this.leases.get(resource);
    if (existing && !this.isExpired(existing) && existing.ownerId !== ownerId) {
      return null;
    }

    const lease: LockLease = {
      resource,
      ownerId,
      token: this.nextToken(resource),
      expiresAt: this.now() + ttlMs,
    };
    this.leases.set(resource, lease);
    return { ...lease };
  }

  extendLock(
    resource: string,
    ownerId: string,
    token: number,
    ttlMs: number,
  ): boolean {
    if (ttlMs <= 0) {
      return false;
    }

    const existing = this.leases.get(resource);
    if (!existing || this.isExpired(existing)) {
      return false;
    }

    if (existing.ownerId !== ownerId || existing.token !== token) {
      return false;
    }

    existing.expiresAt = this.now() + ttlMs;
    return true;
  }

  releaseLock(resource: string, ownerId: string, token: number): boolean {
    const existing = this.leases.get(resource);
    if (!existing) {
      return false;
    }

    if (existing.ownerId !== ownerId || existing.token !== token) {
      return false;
    }

    return this.leases.delete(resource);
  }

  validateToken(resource: string, token: number): boolean {
    const existing = this.leases.get(resource);
    if (!existing || this.isExpired(existing)) {
      return false;
    }
    const highest = this.highestTokenByResource.get(resource) ?? 0;
    return existing.token === token && token >= highest;
  }

  getActiveLease(resource: string): LockLease | null {
    const existing = this.leases.get(resource);
    if (!existing || this.isExpired(existing)) {
      return null;
    }
    return { ...existing };
  }
}
