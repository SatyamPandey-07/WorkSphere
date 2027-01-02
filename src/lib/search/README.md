# Search Utilities (src/lib/search/)

TypeScript verification status checked against upstream/main:
- npx --quiet tsc --noEmit reports 0 type errors in src/lib/search/ (including hybridVenueSearch.ts and spatialVenueSearch.ts).

## Local Type Check

To verify this directory locally without full build output, run:

    npx --quiet tsc --noEmit | Select-String -Pattern "src[/\\]lib[/\\]search"

Expected output: no error lines.
