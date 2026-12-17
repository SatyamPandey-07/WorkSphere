# Session Ownership and Authorization Enforcement

## 1. Purpose and scope

This guide documents authentication, ownership, authorization, and CSRF protections across WorkSphere booking, Work-Hop bundle, and collaborative whiteboard APIs. It distinguishes implemented controls from identified security gaps.

## 2. Threat model

| Threat | Required protection |
|---|---|
| IDOR / BOLA | Scope resource access and mutations to the authenticated owner. |
| Forged identity | Derive identity from server-side Clerk authentication. |
| Unauthorized collaboration | Require authenticated room membership. |
| Privilege escalation | Enforce OWNER, EDITOR, and VIEWER permissions. |
| CSRF | Validate signed cookie and header tokens before state changes. |
| Pass misuse | Validate pass integrity and authorize the scanning venue. |

## 3. Clerk authentication

The Clerk integration is documented in [Clerk JWT Validation](../CLERK_JWT_VALIDATION.md). Protected server-side routes should derive identity from Clerk server-side authentication rather than client-supplied user IDs.

The inspected booking detail route calls `auth()` and rejects missing user IDs with HTTP 401.

## 4. Booking ownership

The booking detail PATCH and DELETE handlers authenticate through Clerk and scope booking lookups by both booking ID or confirmation ID and authenticated user ID.

PATCH also includes the authenticated user ID in its update filter and uses a Serializable transaction with a seat row lock.

DELETE uses an ownership-constrained update and cancels guest invitations in the same transaction.

These checks prevent a caller from modifying another user booking by changing the booking identifier.

## 5. Session ownership helper

Implementation: `src/lib/auth/sessionOwnership.ts`.

`requireAuthenticatedSessionUser()` obtains Clerk authentication, trims user and session IDs, and rejects a missing or blank user ID with HTTP 401. A missing session ID is returned as an empty string.

`assertBundleOwnership()` trims owner IDs and rejects missing, blank, or mismatched IDs with HTTP 403.

Important limitation: these helpers are defined and tested but are not called by the inspected application routes. Do not describe them as active enforcement in those routes.

## 6. Work-Hop bundle APIs

### Bundle listing

`GET /api/bookings/bundles` returns curated bundle definitions. The inspected implementation does not authenticate the caller. Its `userId` query parameter is read but does not affect the returned data.

### Bundle creation

`POST /api/bookings/bundles` currently accepts `userId` from the request body and defaults it to `user_guest_nomad`. It uses this value to create booking records and generate the Work-Hop pass token.

Security gap: the route does not derive the owner from Clerk authentication. It should authenticate first, reject unauthenticated callers, and ignore client-supplied ownership identifiers.

### Pass verification

`POST /api/bookings/bundles/verify` verifies the signed QR token and uses its user ID and bundle ID to find a booking. It can optionally filter by venue ID.

The inspected route does not authenticate the scanning caller, establish venue-operator authorization, or use the supplied `legIndex` in its booking lookup.

A valid signature establishes token integrity, not scanner authorization. Redemption should verify the authenticated venue operator, the correct venue and leg, and replay policy.

## 7. Whiteboard authorization

Implementation: `src/lib/whiteboard/whiteboardAuthorization.ts`.

`authorizeRoomOperation()` obtains the Clerk user ID, rejects missing authentication with HTTP 401, validates the room ID, resolves membership, and checks the requested operation.

| Role | Read | Write | Delete |
|---|---|---|---|
| OWNER | Allowed | Allowed | Allowed |
| EDITOR | Allowed | Allowed | Allowed |
| VIEWER | Allowed | Denied | Denied |
| Non-member | Denied | Denied | Denied |

Membership resolution checks folder membership and folder ownership through Prisma.

Custom-room limitation: when a room has no backing folder, the implementation has a fallback that treats a room ID containing the user ID as an owner room. This is a heuristic rather than database-backed membership and should be reviewed.

The inspected whiteboard route authorizes protected snapshot, delta, persistence, purge, clear, and deletion operations before storage access. Invalid input may be rejected before authorization.

Denied mutations emit `WHITEBOARD_MUTATION_DENIED` audit events.

## 8. CSRF protection

Implementation: `src/lib/security/csrf.ts` and `src/lib/middleware/handlers/csrfHandler.ts`.

The implementation generates a cryptographically random token with at least 32 bytes of entropy, signs the raw token with HMAC-SHA256, and stores `raw.signature` in the `csrf_token` cookie. The request header is `x-csrf-token`.

Verification checks token entropy, signature validity, and equality between the cookie raw value and header token using timing-safe comparisons.

Protected methods are POST, PUT, PATCH, and DELETE. The handler checks API routes and documented CSRF exemptions.

Issued cookies use `httpOnly`, `sameSite: lax`, root path, and `secure` in production.

The secret is selected from `CSRF_SECRET` or `CLERK_SECRET_KEY`, with fallback values. Production deployments should explicitly configure a strong private `CSRF_SECRET`.

### Middleware ordering gap

The inspected middleware currently calls `next()` before `applyCsrfProtection()`. If `next()` executes the route handler, state-changing work may occur before CSRF validation rejects the response.

Security gap: validate the request before invoking the route handler. Add a regression test proving invalid CSRF requests do not invoke the handler or cause side effects.

## 9. HTTP status codes

| Status | Meaning |
|---|---|
| 400 | Invalid or missing request input |
| 401 | Missing authentication or invalid pass token |
| 403 | Forbidden operation or failed CSRF validation |
| 404 | No matching booking for the authenticated owner |
| 409 | Booking conflict or concurrent state change |
| 500 | Unexpected server error |

## 10. Regression test checklist

### Session ownership

- [ ] Missing, empty, and whitespace-only user IDs are rejected.
- [ ] Session ID normalization is tested.
- [ ] Matching owner IDs are accepted.
- [ ] Missing, blank, or mismatched owner IDs are rejected.

Tests:
- `src/__tests__/lib/auth/sessionOwnership.test.ts`
- `src/__tests__/auth/sessionOwnershipWhitespace.test.ts`

### Booking ownership

- [ ] Unauthenticated booking mutations return 401.
- [ ] Users can only modify their own bookings.
- [ ] Confirmation IDs cannot bypass ownership checks.
- [ ] Database update filters retain the authenticated user ID.

Tests:
- `src/__tests__/api/bookings.test.ts`
- `src/__tests__/api/bookingConfirm.test.ts`
- `src/__tests__/lib/bookingCancellation.test.ts`

### Work-Hop bundles

- [ ] Bundle creation requires authenticated identity.
- [ ] Body-supplied user IDs cannot override Clerk identity.
- [ ] Invalid pass tokens are rejected.
- [ ] Venue operator authorization is enforced before redemption.
- [ ] Venue and leg are bound to the booking being redeemed.

Tests:
- `src/__tests__/api/bundleAvailabilityCache.test.ts`
- `src/__tests__/api/bundleVerifyAvailabilityCache.test.ts`
- `src/__tests__/security/bookingConfirmPasscardIntegration.test.ts`

### Whiteboard

- [ ] Unauthenticated requests return 401.
- [ ] Non-members cannot access rooms.
- [ ] VIEWER cannot write or delete.
- [ ] OWNER and EDITOR permissions are enforced.
- [ ] Custom-room fallback behavior is tested.
- [ ] Denied mutations emit audit events.

Tests:
- `src/__tests__/api/whiteboardAuthorization.test.ts`
- `src/__tests__/api/whiteboardSnapshot.test.ts`
- `src/__tests__/lib/whiteboard/whiteboardAuthorization.test.ts`

### CSRF

- [ ] Valid signed cookie/header pairs are accepted.
- [ ] Missing, mismatched, and tampered tokens are rejected.
- [ ] All protected methods require validation.
- [ ] Exempt routes retain intended behavior.
- [ ] Invalid requests do not invoke route handlers.
- [ ] Production has an explicitly configured CSRF secret.

Tests:
- `src/__tests__/lib/csrf.test.ts`
- `src/__tests__/lib/middleware/csrfHandler.test.ts`
- `src/__tests__/lib/csrfSseExemption.test.ts`
- `src/__tests__/api/csrfLifecycle.test.ts`

## 11. Maintenance requirements

1. Derive user identity from server-side authentication.
2. Never trust client-supplied user IDs for ownership.
3. Scope resource lookups and writes by authenticated ownership.
4. Enforce membership and role permissions before protected storage operations.
5. Validate CSRF before executing state-changing handlers.
6. Test unauthenticated, foreign-owner, non-member, and insufficient-role cases.
7. Treat signed tokens as proof of integrity, not caller authorization.
8. Update this guide when enforcement behavior or exemptions change.
