import { auth } from "@clerk/nextjs/server";
import {
  assertBundleOwnership,
  ForbiddenOwnershipError,
  requireAuthenticatedSessionUser,
  UnauthenticatedSessionError,
} from "@/lib/auth/sessionOwnership";

jest.mock("@clerk/nextjs/server", () => ({
  auth: jest.fn(),
}));

const mockedAuth = jest.mocked(auth);

describe("sessionOwnership", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe("assertBundleOwnership", () => {
    it("allows the bundle owner", () => {
      expect(() => assertBundleOwnership("user-123", "user-123")).not.toThrow();
    });

    it("rejects a different user", () => {
      expect(() => assertBundleOwnership("user-456", "user-123")).toThrow(
        ForbiddenOwnershipError,
      );
    });

    it("rejects a missing owner", () => {
      expect(() => assertBundleOwnership(null, "user-123")).toThrow(
        ForbiddenOwnershipError,
      );
    });
  });

  describe("requireAuthenticatedSessionUser", () => {
    it("returns the authenticated user and session", async () => {
      mockedAuth.mockResolvedValue({
        userId: "user-123",
        sessionId: "session-123",
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).resolves.toEqual({
        userId: "user-123",
        sessionId: "session-123",
      });
    });

    it("rejects unauthenticated requests", async () => {
      mockedAuth.mockResolvedValue({
        userId: null,
        sessionId: null,
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).rejects.toThrow(
        UnauthenticatedSessionError,
      );
    });
  });
});
