import { auth } from '@clerk/nextjs/server';

export class UnauthenticatedSessionError extends Error {
    public readonly statusCode = 401;

    constructor(message = 'Authentication required') {
        super(message);
        this.name = 'UnauthenticatedSessionError';
    }
}

export class ForbiddenOwnershipError extends Error {
    public readonly statusCode = 403;

    constructor(message = 'You do not have permission to access this Work-Hop bundle') {
        super(message);
        this.name = 'ForbiddenOwnershipError';
    }
}

export interface AuthenticatedSessionIdentity {
    userId: string;
    sessionId: string;
}

/**
 * Resolves the authenticated user ID strictly from the server-side Clerk session.
 * Throws `UnauthenticatedSessionError` (HTTP 401) if no valid session exists.
 */
export async function requireAuthenticatedSessionUser(): Promise<AuthenticatedSessionIdentity> {
    const session = await auth();
    const userId = session?.userId?.trim();
    const sessionId = session?.sessionId?.trim() ?? '';

    if (!userId) {
        throw new UnauthenticatedSessionError();
    }

    return {
        userId,
        sessionId,
    };
}

/**
 * Verifies that an existing Work-Hop bundle record belongs to the authenticated session user.
 * Throws `ForbiddenOwnershipError` (HTTP 403) if `recordOwnerId !== sessionUserId`.
 */
export function assertBundleOwnership(
    recordOwnerId: string | null | undefined,
    sessionUserId: string
): void {
    if (!recordOwnerId || recordOwnerId !== sessionUserId) {
        throw new ForbiddenOwnershipError();
    }
}