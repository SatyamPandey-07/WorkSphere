import packageJson from "../../package.json";

const SEMVER_PATTERN =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function formatAppVersion(version: string): string | null {
  const normalized = version.trim().replace(/^v/i, "");
  return SEMVER_PATTERN.test(normalized) ? `v${normalized}` : null;
}

export function getAppVersion(): string {
  const configuredVersion = process.env.NEXT_PUBLIC_APP_VERSION;
  return (
    (configuredVersion ? formatAppVersion(configuredVersion) : null) ??
    formatAppVersion(packageJson.version) ??
    "v0.0.0"
  );
}
