import packageJson from "../../package.json";

const SEMVER_PATTERN =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function formatAppVersion(
  version: string | null | undefined,
): string | null {
  if (typeof version !== "string") {
    return null;
  }
  const normalized = version.trim().replace(/^v/i, "");
  if (!normalized) {
    return null;
  }
  return SEMVER_PATTERN.test(normalized) ? `v${normalized}` : null;
}

export function getAppVersion(): string {
  const configuredVersion = process.env.NEXT_PUBLIC_APP_VERSION?.trim();
  return (
    (configuredVersion ? formatAppVersion(configuredVersion) : null) ??
    formatAppVersion((packageJson as { version?: string | null }).version) ??
    "v0.0.0"
  );
}
