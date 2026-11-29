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
    const userId = typeof session?.userId === 'string' ? session.userId.trim() : '';
    const sessionId =
        typeof session?.sessionId === 'string' ? session.sessionId.trim() : '';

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
 * Trims leading/trailing whitespace and rejects empty/whitespace-only user IDs.
 * Throws `ForbiddenOwnershipError` (HTTP 403) if ownership cannot be established.
 */
export function assertBundleOwnership(
    recordOwnerId: string | null | undefined,
    sessionUserId: string
): void {
    const normalizedRecordOwnerId =
        typeof recordOwnerId === 'string' ? recordOwnerId.trim() : '';
    const normalizedSessionUserId =
        typeof sessionUserId === 'string' ? sessionUserId.trim() : '';

    if (
        !normalizedRecordOwnerId ||
        !normalizedSessionUserId ||
        normalizedRecordOwnerId !== normalizedSessionUserId
    ) {
        throw new ForbiddenOwnershipError();
    }
}