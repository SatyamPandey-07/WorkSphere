# Database Utilities (src/lib/db/)

TypeScript verification status checked against upstream/main (72c81b41):

- npx --quiet tsc --noEmit reports 0 type errors under src/lib/db/.

## Local Type Check

To verify this directory locally without full build output, run:

    npx --quiet tsc --noEmit | Select-String -Pattern "src[/\\]lib[/\\]db"

Expected output: no error lines.
