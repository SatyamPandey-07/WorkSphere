jest.mock('@clerk/nextjs/server', () => ({
    auth: jest.fn(),
}));

import { auth } from '@clerk/nextjs/server';
import {
    assertBundleOwnership,
    ForbiddenOwnershipError,
    requireAuthenticatedSessionUser,
    UnauthenticatedSessionError,
} from '@/lib/auth/sessionOwnership';

const mockAuth = auth as jest.MockedFunction<typeof auth>;

describe('sessionOwnership whitespace and empty userId handling', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('trims leading and trailing whitespace on userId and sessionId from Clerk session', async () => {
        mockAuth.mockResolvedValue({
            userId: '  user_abc123  ',
            sessionId: '  sess_xyz789 \n',
        } as any);

        await expect(requireAuthenticatedSessionUser()).resolves.toEqual({
            userId: 'user_abc123',
            sessionId: 'sess_xyz789',
        });
    });

    it('rejects empty or whitespace-only userId from Clerk session', async () => {
        mockAuth.mockResolvedValue({
            userId: '   \t\n  ',
            sessionId: 'sess_123',
        } as any);

        await expect(requireAuthenticatedSessionUser()).rejects.toThrow(
            UnauthenticatedSessionError
        );
    });

    it('trims whitespace when comparing recordOwnerId and sessionUserId', () => {
        expect(() =>
            assertBundleOwnership('  user_abc123 ', 'user_abc123')
        ).not.toThrow();
        expect(() =>
            assertBundleOwnership('user_abc123', '  user_abc123  ')
        ).not.toThrow();
    });

    it('rejects empty or whitespace-only userIds even when both arguments match', () => {
        expect(() => assertBundleOwnership('   ', '   ')).toThrow(
            ForbiddenOwnershipError
        );
        expect(() => assertBundleOwnership('', '')).toThrow(
            ForbiddenOwnershipError
        );
        expect(() => assertBundleOwnership('user_abc123', '   ')).toThrow(
            ForbiddenOwnershipError
        );
        expect(() => assertBundleOwnership(null, 'user_abc123')).toThrow(
            ForbiddenOwnershipError
        );
    });

    it('rejects mismatched trimmed userIds', () => {
        expect(() =>
            assertBundleOwnership(' user_abc123 ', ' user_other ')
        ).toThrow(ForbiddenOwnershipError);
    });
});
