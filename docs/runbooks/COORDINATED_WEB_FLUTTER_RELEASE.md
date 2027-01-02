# Coordinated Web and Flutter Release: Tagging, Checksum Audit, Dry Run and Rollback

How one `vX.Y.Z` Git tag drives the web and Flutter release workflows, what
`SHA256SUMS.txt` covers, how to rehearse a release, and how to roll one back.

This page was written against commit `85d58bf` of `main`. It describes what the
workflow files and scripts do. I have not run the release workflows, so the
behaviour that depends on several workflows touching one release is marked
where it is uncertain (see [Things to check](#things-to-check)).

**Source files**

- [`.github/workflows/release-web.yml`](../../.github/workflows/release-web.yml): web build, version check, packaging, checksums, asset upload
- [`.github/workflows/release-flutter.yml`](../../.github/workflows/release-flutter.yml): Flutter quality gates, Android build, release publish
- [`.github/workflows/release.yml`](../../.github/workflows/release.yml): draft release with generated notes
- [`scripts/release-check.cjs`](../../scripts/release-check.cjs): pre-tag validation (`npm run release:check`)

**Related guides** (not repeated here)

- [Release Process](../contributing/RELEASE_PROCESS.md): reviewing and publishing the draft
- [Release Checksum Verification](./RELEASE_CHECKSUM_VERIFICATION.md): verifying `SHA256SUMS.txt` on Linux, macOS and Windows
- [Release Guide](../RELEASE_GUIDE.md): SemVer tags, pre-release suffixes and the "latest" rules
- [Flutter Release Signing](../FLUTTER_RELEASE_SIGNING.md): Android signing secrets

## 1. What one tag triggers

Pushing a tag starts up to three workflows at once. They run on separate
runners and do not wait for each other.

| Workflow                                                | Tag filter                | What it produces                                                                                |
| ------------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------- |
| `Create Release Draft` (`release.yml`)                  | `v*`                      | A draft GitHub Release with generated notes (`prerelease: false`)                               |
| `Web Release` (`release-web.yml`)                       | `v*.*.*`                  | `worksphere-web-<tag>.tar.gz`, `build-manifest.json`, `SHA256SUMS.txt`, uploaded to the release |
| `Release Flutter Companion App` (`release-flutter.yml`) | `v*.*.*`, or a manual run | Android APK and AAB files attached to the release                                               |

A tag such as `v2.4.0` or `v2.4.0-rc.1` matches all three. A tag that starts
with `v` but has no two dots (for example `v2`) starts only `release.yml`.

The tag name is the only shared value between the workflows. It is read from
`GITHUB_REF_NAME` (web) and `github.ref_name` (Flutter).

### Web workflow, in order

1. Check out the tag, set up Node 20 and run `npm ci`.
2. Build with `NEXT_PUBLIC_APP_VERSION` set to the tag (including the `v`).
3. **Verify the compiled version.** Start the built app with `next start` on `127.0.0.1:3100`, request `/api/health` (up to 30 tries, 2 seconds apart; a `200` or `503` counts as ready), and fail unless the JSON `version` equals the tag exactly.
4. **Package.** Create `release/worksphere-web-<tag>.tar.gz` from `.next`, `public`, `package.json` and, when present, `package-lock.json` and the `next.config.*` file.
5. **Manifest and checksums.** Write `release/build-manifest.json`, then run `sha256sum` on the archive and the manifest to create `release/SHA256SUMS.txt`.
6. **Pre-release flag.** A tag that contains `-` is published as a pre-release; any other tag is not.
7. Publish the release with `softprops/action-gh-release@v3`, then upload the three files with a retry loop (see [Re-running a failed upload](#5-re-running-a-failed-web-upload)).

### Flutter workflow, in order

1. `quality-gate` (in `mobile/`): `dart format --output=none --set-exit-if-changed .`, `flutter analyze --fatal-infos`, `flutter test --reporter expanded --coverage`.
2. `build-android-release` (needs `quality-gate`): `flutter build apk --release --split-per-abi` and `flutter build appbundle --release`, uploaded as the `worksphere-android-release` workflow artifact.
3. `publish-release` (needs both jobs, and only when the ref starts with `refs/tags/v`): download that artifact and create the release with `dist/android/**/*` attached, `draft: false` and generated notes. A tag with a SemVer pre-release part is marked as a pre-release and not latest; any other tag is marked latest.

A second job, `quality-gate-apps-flutter`, runs format, analyze and test in
`apps/flutter/`. No other job lists it in `needs`.

## 2. What `SHA256SUMS.txt` covers

```text
SHA256SUMS.txt          two lines, made with `sha256sum` inside release/
  <sha256>  worksphere-web-<tag>.tar.gz
  <sha256>  build-manifest.json
```

`build-manifest.json` is itself covered, and it repeats the archive hash:

| Field          | Value                                                   |
| -------------- | ------------------------------------------------------- |
| `version`      | The tag without the leading `v`                         |
| `tag`          | The tag, for example `v2.4.0`                           |
| `commit`       | `github.sha` of the run                                 |
| `builtAt`      | UTC build time                                          |
| `artifacts[0]` | `name`, `path`, `sizeBytes` and `sha256` of the archive |

**Flutter files are not covered.** The Flutter workflow builds no checksum
file, so the APK and AAB assets have no published hash. The same limit is noted
in [Release Checksum Verification](./RELEASE_CHECKSUM_VERIFICATION.md).

## 3. Audit a published release

Run this after the web workflow finishes. It needs `gh`, and `jq` for step 4.

1. **List the assets.**
   ```bash
   gh release view vX.Y.Z --repo SatyamPandey-07/WorkSphere --json isDraft,isPrerelease,assets \
     --jq '{isDraft, isPrerelease, assets: [.assets[].name]}'
   ```
   Expect the web archive, `SHA256SUMS.txt` and `build-manifest.json`, plus the Android files once the Flutter workflow has finished.
2. **Download the web assets into an empty folder.**
   ```bash
   mkdir audit && gh release download vX.Y.Z --repo SatyamPandey-07/WorkSphere --dir audit \
     --pattern 'worksphere-web-*' --pattern SHA256SUMS.txt --pattern build-manifest.json
   ```
3. **Check the hashes.**
   ```bash
   cd audit && sha256sum --check SHA256SUMS.txt
   ```
   Both lines must print `OK`. On macOS or Windows use the commands in [Release Checksum Verification](./RELEASE_CHECKSUM_VERIFICATION.md).
4. **Cross-check the manifest.**
   ```bash
   jq -r '.tag, .commit, .artifacts[0].sha256, .artifacts[0].sizeBytes' build-manifest.json
   sha256sum worksphere-web-*.tar.gz
   stat -c '%s' worksphere-web-*.tar.gz
   git rev-list -n 1 vX.Y.Z
   ```
   The `tag` must be `vX.Y.Z`, `commit` must equal the `git rev-list` output (run that in a clone with the tag fetched), and the last two values must equal `sha256` and `sizeBytes`.
5. **Check the flags.** A tag without `-` should show `isPrerelease: false`; an `-rc` or `-beta` tag should show `true`. See [Things to check](#things-to-check) if this is wrong.

For the Flutter files, record their hashes yourself (`sha256sum *.apk *.aab`)
if you need an audit trail; there is nothing published to compare them with.

## 4. Dry run before tagging

Nothing here creates, moves or pushes a tag.

1. **Run the pre-tag validation without the clean-tree rule.**
   ```bash
   npm run release:check:dry-run
   ```
   It runs, in order: `npm run lint`, `tsc --noEmit`, `next build --webpack`, and a version check that `package.json` and both version fields in `package-lock.json` agree. It prints a PASS/FAIL table and exits with `1` if anything failed. Add `--json` for machine-readable output.
2. **Run the real check on a clean tree.**
   ```bash
   git status --porcelain   # must print nothing
   npm run release:check
   ```
   Without `--dry-run` the script also fails if `git status --porcelain` shows any change.
3. **Check the versions the scripts do not compare.** No workflow or script compares the tag with `package.json`, `apps/flutter/pubspec.yaml` or `mobile/pubspec.yaml`. Read all three and decide whether they should change for this release. At the time of writing `package.json` is `0.1.0` and both `pubspec.yaml` files are `1.1.0+2`.
4. **Run the Flutter gates locally** (the same commands as CI).
   ```bash
   cd mobile && dart format --output=none --set-exit-if-changed . && flutter analyze --fatal-infos && flutter test
   cd ../apps/flutter && dart format --output=none --set-exit-if-changed . && flutter analyze && flutter test
   ```
5. **Decide the tag.** It must be `vMAJOR.MINOR.PATCH`, with an optional `-alpha`, `-beta.N` or `-rc.N` suffix (see the [Release Guide](../RELEASE_GUIDE.md)). Confirm CI is green on the commit you will tag.
6. **Tag and push.**
   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z" <commit-sha>
   git push upstream vX.Y.Z
   ```
   The push is the release: all three workflows start. A release tag cannot be rehearsed on the official repository. To watch the workflows run without touching it, push the tag to your own fork with GitHub Actions enabled there.

## 5. Re-running a failed web upload

The upload step is safe to run again. For each of the three files it:

- skips the file if an asset with the same name, the state `uploaded` and the same size already exists;
- stops with an error if an asset with that name exists but has a different size or is incomplete;
- otherwise uploads, retrying up to 5 times with an exponential delay capped at 30 seconds, on network errors and HTTP 408, 429, 500, 502, 503 and 504 (any other status fails at once).

To recover from a "conflict" error, remove the bad asset and re-run the job from
the Actions tab (**Re-run failed jobs**):

```bash
gh release delete-asset vX.Y.Z <asset-name> --repo SatyamPandey-07/WorkSphere --yes
```

## 6. Rollback

Do not delete or move a published tag; people and pipelines may already have
used it. Demote the release and ship a new patch tag instead.

1. **Assess.** Note the bad tag (`vX.Y.Z`) and the last good one (`vX.Y.(Z-1)`).
   ```bash
   gh release list --repo SatyamPandey-07/WorkSphere --limit 10
   ```
2. **Stop the release being offered as latest.** Make the last good release the latest one:
   ```bash
   gh release edit vX.Y.(Z-1) --repo SatyamPandey-07/WorkSphere --latest
   ```
3. **Mark the bad release as a pre-release** so it is no longer presented as stable:
   ```bash
   gh release edit vX.Y.Z --repo SatyamPandey-07/WorkSphere --prerelease
   ```
   Add a short note to its description saying it is withdrawn and which tag replaces it.
4. **Roll back the deployment** to the last good build. These workflows only publish release files; they do not deploy. Use your normal deployment process with the `vX.Y.(Z-1)` archive, and verify it as in [section 3](#3-audit-a-published-release).
5. **Fix forward.** Fix the problem on `main`, then repeat the dry run in [section 4](#4-dry-run-before-tagging) and push a new tag `vX.Y.(Z+1)`. Never reuse `vX.Y.Z`.
6. **Confirm the new release.** Run the audit in [section 3](#3-audit-a-published-release) on `vX.Y.(Z+1)` and check that it is the one shown as **Latest**.

If a release is still a draft when the problem is found, nothing has been
offered to users: fix the issue, then delete the draft and its tag only if the
tag was never fetched by anyone else, or leave the draft and tag a new patch
version.

## Things to check

These come from reading the workflow files. I did not run them, so treat them
as questions for a maintainer, not as confirmed faults.

- **Three workflows edit one release.** All three act on the same tag. `release.yml` creates a draft with `prerelease: false`, `release-web.yml` publishes without a draft and sets `prerelease` from the tag, and `release-flutter.yml` publishes without a draft and sets `prerelease` and `make_latest` from the tag. The final draft, pre-release and latest flags may depend on which finishes last.
- **The two release workflows read build metadata differently.** `release-web.yml` treats any tag containing `-` as a pre-release, while `release-flutter.yml` ignores everything after `+`. A tag such as `v1.2.3+build-5` gets a different pre-release flag from each.
- **Manual Flutter runs do not publish from a branch.** `workflow_dispatch` declares a `release_version` input that no step reads, and `publish-release` needs a ref starting with `refs/tags/v`.
- **`quality-gate-apps-flutter` does not gate anything.** No job lists it in `needs`, so a failure there does not stop the build or the publish.
- **No tag-to-version check.** See step 3 of the dry run.
- **Signing secrets are not read by the workflow.** [Flutter Release Signing](../FLUTTER_RELEASE_SIGNING.md) names `ANDROID_KEYSTORE_BASE64` and `KEY_PROPERTIES`, but `release-flutter.yml` does not reference any secret.
- **`docs/RELEASE_GUIDE.md` is garbled.** It joins several documents, has stray branch names between them, and its rollback runbook stops after the first `gh` command. Section 6 above is complete on its own.
