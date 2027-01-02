# Gamification Overview: Stamps, Streaks, Badges and Leaderboard Scoring

This is a contributor-facing map of how WorkSphere's gamification features work in the code: how a user earns a streak, a badge or a Nomad Passport stamp, and how the XP leaderboard ranks people. It was written from the source, so where an older doc and the code disagree, this guide follows the code and lists the differences in [section 8](#8-things-to-verify-when-changing-this-area).

Verified against the source at commit `b90637e`.

Related docs, for detail this guide does not repeat:

- [Nomad Passport](../features/nomad-passport.md): stamp metadata, SVG rendering, sharing and the zero-knowledge proof design.
- [Badge catalog](../badges/BADGE_CATALOG.md): the analytics badges and the badge visual components.
- [Gamification and XP guide](../badges/GAMIFICATION_XP_GUIDE.md): the profile XP formula.
- [Willpower Battery](./WILLPOWER_BATTERY_SYSTEM.md): the battery visual tiers for streaks.

## 1. What can be earned

| Thing                             | Earned by                                                                                             | Stored as                                                          | Shown in                                     |
| :-------------------------------- | :---------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------- | :------------------------------------------- |
| Daily streak                      | A check-in on consecutive calendar days ([section 2](#2-streaks))                                     | `User.currentStreak`, `longestStreak`, `lastCheckInDate`           | Header streak badge, dashboard `StreakCard`  |
| Streak milestones (5/10/30)       | Reaching that streak length                                                                           | Not stored. Derived from the streak numbers on each request        | `StreakCard` milestone chips                 |
| Accurate vote credit              | An amenity vote that matches the settled community consensus                                          | `UserBadge` row `accurate_<validationId>` and `User.accurateVotes` | Leaderboard XP, Verified Explorer progress   |
| Verified Explorer                 | 10 accurate votes                                                                                     | `UserBadge` row `verified_explorer`, and computed live             | Analytics badges, `VerifiedExplorerBadge`    |
| WiFi Scout, Cafe Nomad, Night Owl | Rules in the analytics route ([section 4](#4-profile-xp-level-and-analytics-badges))                  | Not stored. Computed on each request                               | Analytics dashboard                          |
| Profile XP and level              | Reviews, venues added, speed tests                                                                    | Not stored. Computed on each request                               | Analytics dashboard                          |
| Nomad Passport stamp              | A verified zero-knowledge proof of streak and deep-work hours ([section 5](#5-nomad-passport-stamps)) | `UserBadge` row `NOMAD_100_HOURS` or `STREAK_30_DAYS`              | Passport gallery at `/user-profile/passport` |

Two different numbers are both called "XP". **Leaderboard XP** is `User.accurateVotes`. **Profile XP** is the weighted total in [section 4](#4-profile-xp-level-and-analytics-badges). They are unrelated.

## 2. Streaks

Source: `src/lib/streak.ts` (pure logic), `src/lib/checkIn.ts`, `src/app/api/user/streak/route.ts`.

### Rules (`calculateStreak`)

The function compares the user's `lastCheckInDate` with today's calendar date **in the user's own timezone** (`User.timezone`, falling back to `UTC`). Dates are compared as whole calendar days, so daylight-saving changes and leap days do not break a streak.

| Situation                                                     | Result                          |
| :------------------------------------------------------------ | :------------------------------ |
| First check-in ever, or the stored date is missing or invalid | Streak becomes 1                |
| Already checked in today                                      | No change, `incremented: false` |
| Last check-in date is in the future (clock skew, travel west) | No change, `incremented: false` |
| Last check-in was yesterday                                   | Streak + 1                      |
| A gap of more than one day                                    | Streak resets to 1              |

`longestStreak` never decreases. The database is written only when `incremented` is `true`.

### Milestones

`STREAK_MILESTONES` is `[5, 10, 30]`.

- `getUnlockedMilestones(streak)` returns every milestone at or below the **current** streak. The API and UI use it to draw the chips, so a broken streak makes the chips lock again.
- `newMilestones` in a check-in result lists milestones the user has **never reached before** (`longestStreak` was below the milestone and the new streak is at or above it). Use it for one-time celebrations.

### What advances a streak

Streaks advance when any of these records a check-in:

| Entry point                           | How                                                                   |
| :------------------------------------ | :-------------------------------------------------------------------- |
| `POST /api/user/streak`               | The dashboard "Check In Today" button. Safe to repeat on the same day |
| `POST /api/venues/[venueId]/check-in` | `recordCheckIn()`                                                     |
| `POST /api/venues/check-in/iot`       | `recordCheckIn()`                                                     |
| `POST /api/checkin`                   | `recordCheckIn()` with the request's `timestamp` as the clock         |
| `POST /api/sync`                      | `recordCheckIn()` for queued offline check-ins                        |

`recordCheckIn()` runs in one transaction. It upserts a single `CheckIn` row per user and venue, with an expiry `CHECK_IN_TTL_MS` (4 hours) after the check-in time, then runs `calculateStreak` and saves the result. Afterwards it invalidates the XP leaderboard cache.

`GET /api/user/streak` returns `currentStreak`, `longestStreak`, `lastCheckInDate`, `timezone` and `unlockedMilestones`.

### UI

- `src/components/gamification/StreakBadge.tsx`: the flame badge. The header re-exports it from `src/components/Header/StreakBadge.tsx`. A `willpower-battery` variant maps the streak to charge levels: 1 to 3 days 25%, 4 to 7 days 50%, 8 to 14 days 75%, 15 or more 100% ("Emerald Overdrive").
- `src/components/dashboard/StreakCard.tsx`: current and longest streak, a progress bar to the next milestone, the "Check In Today" button and the three milestone chips ("5 Day Streak", "10 Day Streak", "30 Day Streak").

## 3. Accurate votes, Verified Explorer and the XP leaderboard

### Earning credit

Amenity votes are settled by `trackAccurateContributions(validationId)` in `src/lib/amenityVotes/settlementService.ts`.

1. Disputes are evaluated first. A deferred settlement stays provisional and credits nobody.
2. If the vote is not yet eligible, or the consensus is `inconclusive`, nobody is credited.
3. Otherwise every voter whose vote matches the consensus direction, and who has no `accurate_<validationId>` badge row yet, gets one. That row makes crediting idempotent.
4. The same user's `accurateVotes` is incremented by 1.
5. At `VERIFIED_EXPLORER_THRESHOLD` (10) or more, the `verified_explorer` badge row is upserted.
6. The leaderboard cache is invalidated.

### Scoring (`src/lib/leaderboards/xpLeaderboard.ts`)

- **XP is `accurateVotes`.** Nothing else adds to it.
- The query takes the top 50 users ordered by `accurateVotes` (highest first), then `createdAt` (oldest account first). That set is then sorted in memory by XP, then `badgeCount` (all `UserBadge` rows), then `verifiedCheckIns` (the user's `CheckIn` rows).
- Tiers from XP: `legend` at 100 or more, `expert` at 50, `explorer` at 10, otherwise `newcomer`.
- `GET /api/leaderboards/xp` returns `{ success, leaderboard, stale }`. Each entry has `userId`, `name` (first and last name, or "Anonymous"), `xp`, `tier`, `badgeCount` and `verifiedCheckIns`.

### Caching

When Redis is configured, the result is cached under `cache:leaderboard:xp:top50`. It is fresh for 60 seconds, then served stale for up to 300 more seconds while one request refreshes it in the background (guarded by a 30-second lock key). Without Redis, every request queries the database. `invalidateXpLeaderboard()` deletes the key and is called after settlement, after a check-in and after a Nomad stamp is minted.

## 4. Profile XP, level and analytics badges

Source: `src/app/api/analytics/route.ts`. Everything here is recalculated on each `GET /api/analytics` call.

**Profile XP** is `reviews x 50 + venues added x 100 + speed tests x 100`, where a speed test is a venue rating with `wifiSpeed > 0`. The route returns the total, the per-source breakdown, and level data from `calculateLevel`.

| Badge (`id`)        | Earned when                                                                          | Target |
| :------------------ | :----------------------------------------------------------------------------------- | :----- |
| `wifi_scout`        | 3 or more ratings with `wifiSpeed > 0`                                               | 3      |
| `cafe_nomad`        | Confirmed bookings at 5 different venues in the `cafe` category                      | 5      |
| `night_owl`         | One or more reviews created at or after 21:00 or before 05:00 in the user's timezone | 1      |
| `verified_explorer` | `accurateVotes` of 10 or more                                                        | 10     |

The Night Owl hour test is `isNightOwlReview()` in the same file. It falls back to UTC when the saved timezone is missing or invalid, and `src/__tests__/api/analyticsNightOwlBadge.test.ts` covers it. The badge visuals and their unlock notes are in the [badge catalog](../badges/BADGE_CATALOG.md).

## 5. Nomad Passport stamps

Sources: `src/lib/zkp/nomadProofShared.ts`, `src/lib/zkp/nomadProofVerification.ts`, `src/app/api/auth/zkp/nomad-proof/route.ts`, `src/components/profile/NomadPassportGallery.tsx`.

### Which stamps can be claimed

| `badgeType`       | Title                            | Needs a current streak of | Needs deep-work time of |
| :---------------- | :------------------------------- | :------------------------ | :---------------------- |
| `NOMAD_100_HOURS` | 100-Hour Deep Work Focus Master  | 14 days or more           | 100 hours or more       |
| `STREAK_30_DAYS`  | 30-Day Workspace Streak Champion | 30 days or more           | 60 hours or more        |

These two entries in `NOMAD_BADGE_POLICIES` are the only claimable types. `NOMAD_50_HOURS` and `MULTI_CITY_EXPLORER` exist in the `NomadBadgeType` union, but they have no policy, so the statement builder rejects them.

### Claim flow

`POST /api/auth/zkp/nomad-proof` takes an `action`:

1. The route loads `currentStreak` and `totalDeepWorkMinutes` from the database. Client-supplied counters are never used.
2. `action: "challenge"` checks eligibility and returns a proof challenge for the chosen `badgeType`.
3. `action: "verify"` verifies the Groth16 proof against the same database values. Only after it passes does the route upsert the `UserBadge` row, refresh its `awardedAt` if it already existed, invalidate the leaderboard cache and return the stamp.

| Failure code            | HTTP | Meaning                                                 |
| :---------------------- | :--- | :------------------------------------------------------ |
| `INVALID_REQUEST`       | 400  | Unknown `badgeType`, malformed body or invalid counters |
| `INSUFFICIENT_ACTIVITY` | 403  | Streak or deep-work minutes below the policy thresholds |
| `VERIFIER_UNAVAILABLE`  | 503  | The proof verifier could not run                        |

An unauthenticated call gets `401`. `GET /api/auth/zkp/nomad-proof` returns `{ success, verified }`, where `verified` is true if the user holds either claimable badge.

### Where the inputs come from

- **Streak:** the same `User.currentStreak` as [section 2](#2-streaks). Eligibility uses the **current** streak, not the longest.
- **Deep-work minutes:** `User.totalDeepWorkMinutes`, increased by `POST /api/zkp/deepwork` each time a deep-work credential is minted.

### The gallery component

`/user-profile/passport` renders `NomadPassportGallery`. It lets the user pick one of the two statements, runs the proof in the browser and posts it to the route above. A newly minted stamp is added to the shelf with a chime (the preference is kept in `localStorage["worksphere_poap_sound_enabled"]`). The shelf also offers SVG and PNG download and a QR link to `/verify/nomad-passport`. Details of the stamp schema and SVG are in [Nomad Passport](../features/nomad-passport.md).

## 6. Changing things safely

- **Add a streak milestone.** Add the number to `STREAK_MILESTONES`. `MILESTONE_CONFIG` in `StreakCard.tsx` is typed `Record<StreakMilestone, ...>`, so TypeScript will point to the style entry you must add. Update the tests for `src/lib/streak.ts`.
- **Add an analytics badge.** Add an entry to the `badges` array in `src/app/api/analytics/route.ts` and update the [badge catalog](../badges/BADGE_CATALOG.md) in the same change.
- **Change leaderboard scoring.** Edit `queryXpLeaderboard()` and keep the tier thresholds, the cache key and every `invalidateXpLeaderboard()` call site in mind.
- **Add a Nomad stamp.** Add a policy to `NOMAD_BADGE_POLICIES`. The proof design in [Nomad Passport](../features/nomad-passport.md) describes the circuit inputs that the thresholds feed into.

## 7. Source map

| Area               | Files                                                                                                                                         |
| :----------------- | :-------------------------------------------------------------------------------------------------------------------------------------------- |
| Streak logic       | `src/lib/streak.ts`, `src/lib/checkIn.ts`, `src/app/api/user/streak/route.ts`                                                                 |
| Streak UI          | `src/components/gamification/StreakBadge.tsx`, `src/components/Header/StreakBadge.tsx`, `src/components/dashboard/StreakCard.tsx`             |
| Badge visuals      | `src/components/badges/TestPilotWingBadge.tsx`, `src/components/badges/VerifiedExplorerBadge.tsx`                                             |
| Accurate votes     | `src/lib/amenityVotes/settlementService.ts`, `consensusEngine.ts`, `disputeEscalation.ts`                                                     |
| Leaderboard        | `src/lib/leaderboards/xpLeaderboard.ts`, `src/app/api/leaderboards/xp/route.ts`                                                               |
| Profile XP, badges | `src/app/api/analytics/route.ts`, `src/app/api/user/badges/route.ts`                                                                          |
| Nomad Passport     | `src/lib/zkp/`, `src/app/api/auth/zkp/nomad-proof/route.ts`, `src/app/api/zkp/deepwork/route.ts`, `src/components/profile/NomadPassport*.tsx` |
| Schema             | `User` and `UserBadge` in `prisma/schema.prisma`                                                                                              |

## 8. Things to verify when changing this area

These are observations from reading the code while writing this guide. They are not confirmed bugs, and each is worth a quick check before you rely on it.

1. **Older docs that disagree with the code.**
   - `GAMIFICATION_XP_GUIDE.md` gives the Night Owl window as 21:00 to 04:00. The code uses 21:00 to before 05:00.
   - Its "Total XP" is profile XP, not the leaderboard score ([section 1](#1-what-can-be-earned)).
   - `features/nomad-passport.md` lists five badge types. Only two are claimable ([section 5](#5-nomad-passport-stamps)).
   - `WILLPOWER_BATTERY_SYSTEM.md` describes a `UserWillpowerStreak` model. No model with that name is in `prisma/schema.prisma`. The streak is stored on `User`.
   - The comment in `schema.prisma` says `lastCheckInDate` is a UTC date. The code writes the date in the user's timezone.
2. **The passport shelf starts with sample stamps.** `NomadPassportGallery` initialises its state from a hard-coded list (Portugal, Japan and `NOMAD_50_HOURS`) when no `initialStamps` prop is given, and the passport page passes none. The component does not load the user's stored stamps from `UserBadge`. The proof step in `handleGenerateAndVerifyProof` also uses fixed demo values for the identity secret, streak (32) and hours (124).
3. **Deep-work minutes.** In `POST /api/zkp/deepwork`, the proof check is commented as simulated (it only checks the shape of the proof), and the minutes added to `totalDeepWorkMinutes` come from the request body. Nomad stamp eligibility reads that counter. Confirm the intended trust model.
4. **`/api/checkin` identity and clock.** This route reads `userId` and `timestamp` from the request body, while the other check-in routes use the signed-in session and the server clock. The timestamp becomes the clock for `calculateStreak`. Check how the route is protected.
5. **`badgeCount` in the leaderboard** counts every `UserBadge` row, and each accurate vote adds its own `accurate_<validationId>` row. The tie-breaker therefore mostly reflects accurate votes, not distinct badges.
6. **Tie-breaks near rank 50.** The top 50 is chosen by XP and account age, and the badge and check-in tie-breakers only reorder users inside that set.
7. **Milestone chips are not persistent.** They are derived from `currentStreak`, so they lock again after a reset, even though `newMilestones` treats `longestStreak` as the record.
8. **Leaderboard cache churn.** Every check-in invalidates the leaderboard cache, although check-ins only affect the last tie-breaker.
9. **Stale route comment.** `src/app/api/user/streak/route.ts` labels its `POST` handler `/api/user/streak/checkin`. The handler is `POST /api/user/streak`.
