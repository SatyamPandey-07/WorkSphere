import { formatAppVersion, getAppVersion } from "@/lib/appVersion";

describe("appVersion", () => {
  const originalEnv = process.env.NEXT_PUBLIC_APP_VERSION;

  afterEach(() => {
    jest.resetModules();
    if (originalEnv === undefined) {
      delete process.env.NEXT_PUBLIC_APP_VERSION;
    } else {
      process.env.NEXT_PUBLIC_APP_VERSION = originalEnv;
    }
  });

  it("returns null from formatAppVersion for empty, whitespace, or non-string inputs", () => {
    expect(formatAppVersion("")).toBeNull();
    expect(formatAppVersion("   \t\n ")).toBeNull();
    expect(formatAppVersion(undefined)).toBeNull();
    expect(formatAppVersion(null)).toBeNull();
    expect(formatAppVersion("not-a-version")).toBeNull();
  });

  it("formats valid semver strings with a single lowercase v prefix", () => {
    expect(formatAppVersion(" 1.2.3 ")).toBe("v1.2.3");
    expect(formatAppVersion("V2.0.0-beta.1")).toBe("v2.0.0-beta.1");
  });

  it("falls back to package.json version when NEXT_PUBLIC_APP_VERSION is whitespace-only", () => {
    process.env.NEXT_PUBLIC_APP_VERSION = "   \t  ";
    expect(getAppVersion()).toBe("v0.1.0");
  });

  it("falls back to v0.0.0 when NEXT_PUBLIC_APP_VERSION is whitespace-only and package.json version is empty", () => {
    jest.resetModules();
    jest.doMock("../../../package.json", () => ({ version: "   " }));
    process.env.NEXT_PUBLIC_APP_VERSION = "   ";

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getAppVersion: isolatedGetAppVersion } = require("@/lib/appVersion");
    expect(isolatedGetAppVersion()).toBe("v0.0.0");
  });

  it("falls back to v0.0.0 when package.json version is missing", () => {
    jest.resetModules();
    jest.doMock("../../../package.json", () => ({}));
    delete process.env.NEXT_PUBLIC_APP_VERSION;

    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getAppVersion: isolatedGetAppVersion } = require("@/lib/appVersion");
    expect(isolatedGetAppVersion()).toBe("v0.0.0");
  });
});
