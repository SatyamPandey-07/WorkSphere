# Venue Components (src/components/venues/)

TypeScript verification status checked against upstream/main:
- npx --quiet tsc --noEmit reports 0 type errors in src/components/venues/ and src/app/venues/.

## Local Type Check

To verify these directories locally without full build output, run:

    npx --quiet tsc --noEmit | Select-String -Pattern "src[/\\](components|app)[/\\]venues"

Expected output: no error lines.
