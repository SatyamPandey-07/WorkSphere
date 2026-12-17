# Release Checksum Verification

This guide documents SHA-256 verification for WorkSphere web releases.

## Web release checksum generation

The `.github/workflows/release-web.yml` workflow:

1. Builds the web application.
2. Packages it as `worksphere-web-<tag>.tar.gz`.
3. Generates `build-manifest.json`.
4. Creates `SHA256SUMS.txt` using GNU `sha256sum`.
5. Publishes the archive, manifest, and checksum file as release assets.

The checksum manifest covers the web archive and build manifest.

Download these assets from the same GitHub Release before verification.

## Linux

Run:

    sha256sum --check SHA256SUMS.txt

## macOS

Run:

    shasum -a 256 -c SHA256SUMS.txt

## Windows PowerShell

Run this from the directory containing the downloaded release assets:

    Get-Content .\SHA256SUMS.txt | ForEach-Object {
        if ($_ -notmatch '^([A-Fa-f0-9]{64})\s+\*?(.+)$') {
            throw "Invalid checksum entry: $_"
        }

        $expected = $Matches[1].ToUpperInvariant()
        $file = $Matches[2]

        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "Missing release file: $file"
        }

        $actual = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash

        if ($actual -ne $expected) {
            throw "Checksum verification FAILED: $file"
        }

        Write-Host "Checksum OK: $file"
    }

## Flutter release status

The current `.github/workflows/release-flutter.yml` builds Android APK/AAB
artifacts and uploads them to GitHub Releases.

It does not currently generate or publish a SHA256SUMS.txt file.
Flutter checksum generation and verification must be implemented in CI
before a published Flutter checksum manifest can be verified.
