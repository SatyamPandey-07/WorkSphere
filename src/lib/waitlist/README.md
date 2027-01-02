# Waitlist Service (src/lib/waitlist/)

TypeScript verification status checked against upstream/main:
- npx --quiet tsc --noEmit reports 0 type errors in src/lib/waitlist/waitlistService.ts.
- Passing waitlist suites: waitlistClaimRoute.test.ts, waitlistBatching.test.ts, waitlistService.test.ts, waitlistCancellationGuard.test.ts, waitlistPromotionConcurrency.test.ts, SessionWaitlistPosition.test.tsx.
- Pre-existing failing suites (separate from waitlistService.ts types): waitlistClaim.test.ts and VenueSeatWaitlistModal.doubleClick.test.tsx.

## Local Verification

Check types:

    npx --quiet tsc --noEmit | Select-String -Pattern "waitlistService\.ts"

Run waitlistService unit tests:

    npm test -- --testPathPatterns="waitlistService\.test\.ts"
