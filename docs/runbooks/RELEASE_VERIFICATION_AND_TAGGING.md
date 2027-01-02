# How Releases Are Verified and Tagged

This page describes what these files do:

- [`scripts/release-check.cjs`](../../scripts/release-check.cjs), a check run by hand before tagging
- [`.github/workflows/release-web.yml`](../../.github/workflows/release-web.yml)
- [`.github/workflows/release-flutter.yml`](../../.github/workflows/release-flutter.yml)

For version numbering and release titles, see the
[Release Guide](../RELEASE_GUIDE.md).

## Tagging

Neither the script nor any of these workflows creates a tag. A maintainer
creates and pushes it:

```bash
git tag -a v1.4.0 -m "Release v1.4.0"
git push origin v1.4.0
```

Pushing a `v*.*.*` tag starts both release workflows. It also starts
[`release.yml`](../../.github/workflows/release.yml), which creates a draft
release with generated notes (categories come from
[`.github/release.yml`](../../.github/release.yml)). All three write to the
release for the same tag and none waits for the others, so check the release's
title, draft, pre-release and latest settings after they finish.

No workflow runs `release-check.cjs`, and neither release workflow compares the
tag with the version in `package.json` or `pubspec.yaml`.

## `release-check.cjs`

```bash
npm run release:check              # full check
npm run release:check:dry-run      # same, without the clean-tree check
npm run release:check -- --json    # JSON report
```

Use the npm scripts. The script calls `tsc` and `next` by name, so running it
with plain `node` fails those steps unless both are on `PATH`.

It runs these in order:

| Step | What it runs |
| :--- | :--- |
| Clean tree | `git status --porcelain` must succeed and print nothing |
| `Lint` | `npm run lint` |
| `Typecheck` | `tsc --noEmit` |
| `Build` | `next build --webpack` |
| `package.json version parity` | `package.json` `version` equals both versions in `package-lock.json` |

A failed step does **not** stop the run. Every later step still runs, and all
failures are reported together. A dirty tree is reported as a message above the
result table rather than as a table row.

| Exit code | Meaning |
| :--- | :--- |
| `0` | Everything passed |
| `1` | The tree check or a validation failed |
| `2` | Unknown argument; nothing was run |

The only accepted arguments are `--dry-run` and `--json`.

### Dry run

`--dry-run` skips the `git status` step. Lint, typecheck, build and the version
check still run, so the build still writes its output. The script prints that
Git tags will not be created, modified or pushed, which is equally true without
the flag.

### JSON report

```json
{
  "results": [{ "name": "Lint", "passed": true }],
  "cleanTreeFailure": "Release check requires a clean working tree. ...",
  "exitCode": 1
}
```

`results` has one entry per validation (shortened here), with `detail` added to
failed ones. `cleanTreeFailure` is present only when the tree check fails. npm
prints its own header before the JSON; use `npm run --silent` if you parse it.

Tests are in [`scripts/release-check.test.js`](../../scripts/release-check.test.js).

## Web release (`release-web.yml`)

Trigger: push of a `v*.*.*` tag. There is no manual trigger and no dry run.

1. `npm ci` on Node 20.
2. `npm run build` with `NEXT_PUBLIC_APP_VERSION` set to the tag.
3. Start the build with `next start` and poll `/api/health` up to 30 times,
   2 seconds apart. Status 200 or 503 counts as a response.
4. Require the response's `version` to equal the tag exactly. A tag that is not
   valid SemVer fails here.
5. Package `.next`, `public`, `package.json` and, if present,
   `package-lock.json` and `next.config.*`.
6. Publish the GitHub Release. A tag containing `-` is marked as a pre-release.
7. Upload the assets.

It does not run lint, typecheck or tests.

| Asset | Content |
| :--- | :--- |
| `worksphere-web-<tag>.tar.gz` | The packaged build |
| `build-manifest.json` | Version, tag, commit, build time, archive size and SHA-256 |
| `SHA256SUMS.txt` | Checksums of the archive and the manifest |

See [Release Checksum Verification](./RELEASE_CHECKSUM_VERIFICATION.md) to check
a download.

Uploads are tried up to 5 times each on network errors and HTTP 408, 429, 500,
502, 503 and 504. On a rerun, an asset already uploaded with the same name and
size is skipped; a same-named asset with a different size or an incomplete
upload fails the job.

## Flutter release (`release-flutter.yml`)

Triggers: push of a `v*.*.*` tag, or a manual run. Flutter 3.50.4 (stable).

| Job | Directory | Steps | Blocks publishing |
| :--- | :--- | :--- | :--- |
| `quality-gate-apps-flutter` | `apps/flutter` | `pub get`, format check, `analyze`, `test` | **No** |
| `quality-gate` | `mobile` | `pub get`, format check, `analyze --fatal-infos`, `test --coverage` | Yes |
| `build-android-release` | `mobile` | Split-per-ABI APKs and an app bundle | Yes |
| `publish-release` | | Attach the APKs and AAB to the release | |

The released app is the one in `mobile/`. A failure in `apps/flutter` marks the
run as failed but does not stop the build or the release.

Things to know before relying on the output:

- **Version:** the workflow passes no version to the build, so the app's version
  comes from `mobile/pubspec.yaml`, not from the tag.
- **Signing:** the workflow configures no release keystore. `mobile/android` is
  not committed and is generated with `flutter create` during the run, and a
  freshly generated Flutter project signs release builds with the debug key.
- **Release settings:** a tag with a SemVer pre-release part (`v1.2.3-rc.1`) is
  published as a pre-release and not marked latest. Any other tag is marked
  latest. Build metadata is ignored, so `v1.2.3+build-5` counts as stable here,
  while `release-web.yml` marks it as a pre-release because it contains `-`.
- **No checksums** are published for the Android files, and there is no iOS
  build.

### Build without publishing

This is the closest thing to a dry run. `publish-release` only runs when the ref
starts with `refs/tags/v`, so a manual run **from a branch** tests and builds,
uploads the APK and AAB as workflow artifacts, and creates no release. A manual
run from a `v` tag does publish. The `release_version` input is required by the
form but is not read by any step.
