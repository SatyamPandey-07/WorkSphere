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

  describe("requireAuthenticatedSessionUser", () => {
    it("returns trimmed authenticated user and session IDs", async () => {
      mockedAuth.mockResolvedValue({
        userId: " user-123 ",
        sessionId: " session-123 ",
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).resolves.toEqual({
        userId: "user-123",
        sessionId: "session-123",
      });
    });

    it("rejects a null session", async () => {
      mockedAuth.mockResolvedValue(null as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).rejects.toThrow(
        UnauthenticatedSessionError,
      );
    });

    it("rejects a null user ID", async () => {
      mockedAuth.mockResolvedValue({
        userId: null,
        sessionId: "session-123",
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).rejects.toThrow(
        UnauthenticatedSessionError,
      );
    });

    it("rejects an empty user ID", async () => {
      mockedAuth.mockResolvedValue({
        userId: "",
        sessionId: "session-123",
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).rejects.toThrow(
        UnauthenticatedSessionError,
      );
    });

    it("rejects a whitespace-only user ID", async () => {
      mockedAuth.mockResolvedValue({
        userId: "   ",
        sessionId: "session-123",
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).rejects.toThrow(
        UnauthenticatedSessionError,
      );
    });

    it("uses an empty session ID when the session ID is null", async () => {
      mockedAuth.mockResolvedValue({
        userId: "user-123",
        sessionId: null,
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).resolves.toEqual({
        userId: "user-123",
        sessionId: "",
      });
    });

    it("preserves an empty trimmed session ID", async () => {
      mockedAuth.mockResolvedValue({
        userId: "user-123",
        sessionId: "   ",
      } as Awaited<ReturnType<typeof auth>>);

      await expect(requireAuthenticatedSessionUser()).resolves.toEqual({
        userId: "user-123",
        sessionId: "",
      });
    });
  });

  describe("assertBundleOwnership", () => {
    it("allows the matching resource owner", () => {
      expect(() => assertBundleOwnership("user-123", "user-123")).not.toThrow();
    });

    it("rejects a mismatched resource owner", () => {
      expect(() => assertBundleOwnership("user-456", "user-123")).toThrow(
        ForbiddenOwnershipError,
      );
    });

    it("rejects a null resource owner", () => {
      expect(() => assertBundleOwnership(null, "user-123")).toThrow(
        ForbiddenOwnershipError,
      );
    });

    it("rejects an undefined resource owner", () => {
      expect(() => assertBundleOwnership(undefined, "user-123")).toThrow(
        ForbiddenOwnershipError,
      );
    });

    it("rejects an empty resource owner", () => {
      expect(() => assertBundleOwnership("", "user-123")).toThrow(
        ForbiddenOwnershipError,
      );
    });
  });
});
