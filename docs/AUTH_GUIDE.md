# Clerk Authentication Guide

## 1. Overview

WorkSphere uses [Clerk](https://clerk.com) for user identity, session management, and authentication across the platform.

Authentication enforcement is centralized in Next.js middleware ([src/middleware.ts](../src/middleware.ts)). WorkSphere follows a **protect-by-default (deny-by-default)** security model:

- Every route intercepted by the middleware requires an authenticated Clerk user session by default.
- Only routes explicitly defined in the public routes allowlist bypass authentication.
- Requests to protected routes without a valid session are intercepted before executing page components or API route handlers.

---

## 2. Clerk Middleware Configuration

### Middleware Location & Scope

The authentication middleware is configured in:

- **[src/middleware.ts](../src/middleware.ts)**

The middleware executes on every incoming request matching the `config.matcher` pattern, before the request reaches Next.js pages, layouts, or route handlers.

### How the Middleware Works

1. **Request Interception**: The Next.js `config.matcher` directs requests through `middleware()`, while ignoring static assets (images, fonts, stylesheets, service workers).
2. **Public Route Evaluation**: `createRouteMatcher` evaluates whether the incoming request URL matches any pattern in `isPublicRoute`.
3. **Session Enforcement (`auth.protect()`)**:
   - If the route **is not public**, the middleware executes `await auth.protect()`.
   - If the request has a valid Clerk session, execution continues.
   - If the request lacks a valid session:
     - **Web Pages**: The user is automatically redirected to `/sign-in` with a `redirect_url` parameter to return them after authentication.
     - **API Routes**: Clerk returns its non-document unauthenticated response; in the installed Clerk middleware version this is a not-found response rather than a sign-in redirect.
4. **Admin Route Authorization (`isAdminRoute`)**: For routes starting with `/admin` or `/api/admin`, the middleware checks whether the authenticated user has an administrative role (`admin`, `super_admin`, `superadmin` in `sessionClaims.metadata.role`) or matches `ADMIN_EMAILS`. Unauthorized requests receive a `403 Forbidden` (for APIs) or are redirected to `/` (for pages).
5. **Security & Context Headers**: Injects Content Security Policy (CSP) headers with a unique cryptographic nonce, tracks request pathnames via `x-pathname`, and validates CSRF tokens on mutating API calls.

> **Security architecture:** Rate limiting, CSP nonces and CSRF validation run in the same middleware pipeline as authentication. See the [Security Architecture Overview](./security/SECURITY_OVERVIEW.md) for the handler order, sequence diagrams and the exact rules for each layer.

### Middleware Execution Flow

The Next.js entry point in [src/middleware.ts](../src/middleware.ts) initializes Clerk with `clerkMiddleware` and invokes the centralized `runMiddlewarePipeline` from [src/lib/middleware/chain.ts](../src/lib/middleware/chain.ts). Clerk's `auth()` and `auth.protect()` are passed into the pipeline context; protected routes are enforced once, while public routes in the `ROUTE_PERMISSIONS` manifest continue without authentication.

The handlers execute in this order:

1. **Rate limiting** applies configured API tiers. Sensitive routes use the authenticated user ID when available and otherwise use the client IP.
2. **Authentication and authorization** allow routes explicitly marked public, require a Clerk session for other matched routes, and apply the existing admin role/email policy to `/admin` and `/api/admin`.
3. **Security headers** reuse the entry point's per-request CSP nonce and policy, propagate `x-csp-nonce` and `x-pathname` to the downstream request, and attach the CSP to the response.
4. **CSRF protection** verifies cookie/header pairs for non-exempt state-changing API requests and issues a token cookie on eligible safe requests. Exemptions are defined in the same route-permission manifest.

const isAdminRoute = createRouteMatcher(["/admin(._)", "/api/admin(._)"]);

// 2. Protect routes inside the clerkMiddleware handler
export default function middleware(request: any, event: any) {
const clerkMw = clerkMiddleware(async (auth, req) => {
// Protect all routes by default unless matched by isPublicRoute
if (!isPublicRoute(req)) {
await auth.protect();
}

    // Role-based access control for administrative paths
    if (isAdminRoute(req)) {
      const authObj = await auth();
      const role = (
        authObj.sessionClaims?.metadata?.role as string | undefined
      )?.toLowerCase();
      const isAdminRole =
        role === "admin" || role === "super_admin" || role === "superadmin";

      const adminEmails = (
        process.env.ADMIN_EMAILS ||
        process.env.ADMIN_EMAIL ||
        ""
      )
        .split(",")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean);

      const isEnvAdmin = adminEmails.length > 0 && Boolean(authObj.userId);

      if (!isAdminRole && !isEnvAdmin) {
        return req.nextUrl.pathname.startsWith("/api")
          ? NextResponse.json({ error: "Forbidden: Admin access required" }, { status: 403 })
          : NextResponse.redirect(new URL("/", req.url));
      }
    }

});

return clerkMw(request, event);
}

````

---

## 3. Middleware Execution Sequence & Security Pipeline

WorkSphere structures request processing as a deterministic, multi-layer defense-in-depth pipeline. Understanding the exact execution order of **`authHandler`**, **`csrfHandler`**, and **`securityHeadersHandler`** is essential for maintaining secure route behaviors, exemptions, and error response guarantees.

```mermaid
sequenceDiagram
    autonumber
    participant Client as Browser / API Client
    participant Auth as 1. authHandler (Clerk / RBAC)
    participant Sec as 2. securityHeadersHandler (CSP / Nonce)
    participant Csrf as 3. csrfHandler (Double-Submit Token)
    participant Next as Next.js Route / Page Handler

    Client->>Auth: Incoming HTTP Request
    Note over Auth: Evaluates route exemption (isPublicRoute, static assets)
    alt Unauthenticated & Protected Route
        Auth-->>Client: 401 Unauthorized (API) OR 307 Redirect to /sign-in (Web)
        Note over Auth: Pipeline terminates; downstream handlers DO NOT execute
    else Admin Route & Non-Admin User
        Auth-->>Client: 403 Forbidden (API) OR 307 Redirect to / (Web)
        Note over Auth: Pipeline terminates; downstream handlers DO NOT execute
    else Authenticated OR Public Route
        Auth->>Sec: next()
    end

    Note over Sec: Generates fresh CSP nonce (16 random bytes)<br/>Constructs strict CSP policy<br/>Stamps x-csp-nonce & x-pathname on request headers
    Sec->>Csrf: next()

    Note over Csrf: Forwards request to downstream handler first
    Csrf->>Next: forward request
    Next-->>Csrf: response generated

    alt Mutating Request (POST/PUT/PATCH/DELETE) on /api/* (Not Exempt)
        Note over Csrf: Validates raw token against HMAC signature in cookie
        alt Validation Fails (Mismatched, Missing, or Corrupted)
            Csrf-->>Client: 403 Forbidden ("CSRF validation failed")
            Note over Csrf: Discards downstream response
        else Validation Passes
            Csrf-->>Sec: response
        end
    else Safe Request (GET/HEAD) Without csrf_token Cookie (Not Exempt)
        Note over Csrf: Issues new CSRF token & sets httpOnly cookie on response
        Csrf-->>Sec: response + Set-Cookie (csrf_token)
    else Route is CSRF Exempt
        Csrf-->>Sec: response (unchanged)
    end

    Note over Sec: Injects Content-Security-Policy & security headers into response
    Sec-->>Client: Outgoing HTTP Response (with CSP & Security Headers)
````

### 3.1 Ordered Pipeline Checklist

1. **Step 1: `authHandler` (Authentication & Authorization)**
   - **Responsibility**: Intercepts requests entering the application, validates session state via Clerk's `auth.protect()`, and checks role-based access control for administrative endpoints (`isAdminRoute`).
   - **Execution Point**: Runs **first** in the core pipeline before any cryptographic operations, nonce assembly, or CSRF inspections take place.
   - **Failure Behavior**:
     - For protected API routes: immediately returns an HTTP `401 Unauthorized` JSON response (`{ error: "Unauthorized" }`).
     - For protected page views: immediately issues an HTTP `307 Temporary Redirect` to `/sign-in?redirect_url=...`.
     - For admin routes where the caller lacks admin privileges: immediately returns HTTP `403 Forbidden` for APIs or redirects to `/` for web pages.
     - **Critical Invariant**: If authentication or admin authorization fails, **the request pipeline terminates immediately**. Downstream handlers (`securityHeadersHandler`, `csrfHandler`, and Next.js route handlers) **never execute**.

2. **Step 2: `securityHeadersHandler` (Request Nonce & CSP Generation)**
   - **Responsibility**: Generates a high-entropy, per-request cryptographic nonce (16 random bytes, base64-encoded via Web Crypto API), constructs the strict Content Security Policy (`generateCsp`), and propagates `x-csp-nonce`, `x-pathname`, and request-level `Content-Security-Policy` headers to downstream server components.
   - **Execution Point**: Executes after `authHandler` succeeds.
   - **Downstream Call & Response Transformation**: Calls `next()` to pass control to `csrfHandler` and the route handler, then intercepts the returning response to inject the authoritative `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy` headers.
   - **Timing**: Headers are attached to the outgoing response on the way back out, ensuring that even dynamically generated or mutated responses carry strict security headers.

3. **Step 3: `csrfHandler` (Double-Submit HMAC Cookie Protection)**
   - **Responsibility**: Defends against cross-site request forgery on state-changing API requests using an HMAC-SHA256 signed double-submit cookie architecture.
   - **Execution Point**: Runs innermost in the middleware wrapper around the downstream Next.js page or route execution.
   - **Downstream Precedence**: `csrfHandler` forwards the request down to Next.js (`await next()`) and inspects/enforces CSRF rules on the response:
     - **Mutating Requests (`POST`, `PUT`, `PATCH`, `DELETE`)**: Inspects the incoming `x-csrf-token` header and the `csrf_token` cookie (`raw.signature`). If validation fails (or either value is missing/tampered), the downstream response is discarded, and an HTTP `403 Forbidden` response is returned immediately:
       ```json
       {
         "error": "CSRF validation failed. Please refresh and try again."
       }
       ```
     - **Safe Requests (`GET`, `HEAD`, `OPTIONS`)**: If the client does not yet hold a `csrf_token` cookie, `csrfHandler` mints a fresh token and sets the signed `csrf_token` cookie on the outgoing response.
     - **Exempt Routes**: Bypasses token verification and cookie modification.

---

## 4. Route Exemptions and Bypass Conditions

To prevent breaking external integrations, public access, and specialized communication protocols, each handler defines clear exemption conditions:

### 4.1 `authHandler` Route Exemptions

The following request types bypass Clerk `auth.protect()`:

- **Static Assets**: Paths matching Next.js internal bundles (`/_next/static`, `/_next/image`), browser assets (`favicon.ico`, `robots.txt`, `sitemap.xml`, `sw.js`), and public media (`/icons/*`, `/images/*`).
- **Public Web Pages**: Landing page (`/`), authentication views (`/sign-in(.*)`, `/sign-up(.*)`), terms and privacy pages (`/terms(.*)`, `/privacy(.*)`), and public venue directories (`/venues(.*)`).
- **Public API Endpoints**: Read-only public collections (`/api/collections/public(.*)`), public map data (`/api/map/(.*)`), and public venue listings (`/api/venues(.*)`).
- **OTP & Password Reset Flows**: Auth utility endpoints (`/api/auth/resend-otp`, `/api/auth/verify-otp`, `/api/auth/forgot-password`, `/api/auth/reset-password`, `/api/auth/webauthn/verify`).
- **External Webhooks**: Endpoints called by external third parties lacking browser session cookies (`/api/webhook(.*)`, `/api/webhooks/worker`). Webhooks rely on provider-specific HMAC signatures (e.g., Svix or Stripe signatures) rather than Clerk user sessions.
- **CSRF Token Minting Endpoint**: `/api/auth/csrf-token`.

### 4.2 `csrfHandler` Route Exemptions

CSRF protection is specifically targeted at browser-initiated state-changing operations. The following are exempt:

- **Safe HTTP Methods**: `GET`, `HEAD`, and `OPTIONS` (CORS preflight requests) are never blocked by CSRF checks.
- **Non-API Requests**: Page navigation requests (HTML document loads) do not require `x-csrf-token`.
- **External Webhooks & Workers (`/api/webhook(.*)`, `/api/webhooks/worker`, `/api/cron/(.*)`)**: Webhook callers and cron runners authenticate via request signatures or gateway tokens, not browser cookies, and do not carry CSRF tokens.
- **CSRF Issuance Endpoint (`/api/auth/csrf-token`)**: Public endpoint used by clients to fetch initial tokens.
- **Identity Provider Callbacks (`/api/auth/sso/saml`)**: SAML POST bindings originated by external IdPs.
- **Server-Sent Events Streams (`/api/venues/updates`)**: Persistent streaming connections where setting or rewriting cookies disrupts connection state.

### 4.3 `securityHeadersHandler` Exemptions

- **Static File Bypass**: Next.js static chunks and public file assets bypass dynamic nonce generation to enable edge caching.
- **Universal Response Coverage**: All dynamic application pages, server-rendered views, and API responses processed by middleware receive Content Security Policy and defensive headers.

---

## 5. Security Failure Behaviors & Error Handling

| Scenario                                        | Failing Handler |           HTTP Status            | Response / Redirection                                               | Downstream Execution                          |
| :---------------------------------------------- | :-------------- | :------------------------------: | :------------------------------------------------------------------- | :-------------------------------------------- |
| **Unauthenticated API call**                    | `authHandler`   |        `401 Unauthorized`        | `{"error": "Unauthorized"}`                                          | **Aborted** (Next.js route never runs)        |
| **Unauthenticated page view**                   | `authHandler`   |     `307 Temporary Redirect`     | Redirects to `/sign-in?redirect_url=<path>`                          | **Aborted** (Page component never renders)    |
| **Non-admin user accessing `/admin`**           | `authHandler`   | `403 Forbidden` / `307 Redirect` | `{"error": "Forbidden: Admin access required"}` or redirects to `/`  | **Aborted** (Admin handler never runs)        |
| **Missing/invalid CSRF token on `POST /api/*`** | `csrfHandler`   |         `403 Forbidden`          | `{"error": "CSRF validation failed. Please refresh and try again."}` | **Discarded** (Downstream response discarded) |
| **Rate limit exceeded (token bucket)**          | Rate Limiter    |     `429 Too Many Requests`      | `{"error": "Too many requests"}` + `Retry-After`                     | **Aborted** (Auth and route handlers skipped) |

### 5.1 Security Implications

1. **Deny-by-Default Protection**: Because `authHandler` executes before downstream handlers and route controllers, unauthenticated callers cannot trigger route side effects, expensive database transactions, or business logic.
2. **Double-Submit Invalidation**: When CSRF validation fails on mutating calls, any tentative downstream response generated by Next.js is dropped, preventing sensitive state from leaking back to an untrusted cross-origin requester.
3. **Nonce Single-Use Guarantee**: A fresh base64 nonce is generated per request in `securityHeadersHandler`, eliminating script re-use vulnerabilities and neutralizing DOM-based XSS injection.
   if (req.nextUrl.pathname.startsWith("/api")) {
   return NextResponse.json(
   { error: "Forbidden: Admin access required" },
   { status: 403 },
   );
   }
   return NextResponse.redirect(new URL("/", req.url));
   }
   }

   // Security headers and CSRF verification follow...
   });

Public-route exceptions, CSRF exemptions, and admin-only rules are maintained in [src/lib/middleware/routes.ts](../src/lib/middleware/routes.ts); do not duplicate or broaden those rules in the entry point.

---

## 3. Public vs Protected Routes

WorkSphere distinguishes between **Public** routes (accessible to guests without signing in) and **Protected** routes (requiring an authenticated Clerk session). Admin routes additionally require an administrative role.

### Route Classification Table

| Route/Pattern                 | Access            | Purpose                                                                                        |
| ----------------------------- | ----------------- | ---------------------------------------------------------------------------------------------- |
| `/`                           | Public            | Landing and home page with featured venues and search                                          |
| `/sign-in(.*)`                | Public            | Clerk user authentication sign-in flow                                                         |
| `/sign-up(.*)`                | Public            | Clerk user registration and onboarding flow                                                    |
| `/venues(.*)`                 | Public            | Public venue listings, venue detail views, and navigation                                      |
| `/collections/public(.*)`     | Public            | View shared public venue collections via share tokens                                          |
| `/collections/join(.*)`       | Public            | Landing page to accept collaborative collection invitations                                    |
| `/privacy(.*)`                | Public            | Privacy policy and data handling documentation                                                 |
| `/terms(.*)`                  | Public            | Terms of service and user agreements                                                           |
| `/api/venues(.*)`             | Public            | Venue search, details, reviews, photos, amenities, and noise telemetry                         |
| `/api/map/(.*)`               | Public            | Geospatial map tiles, seating heatmaps, and noise forecast data                                |
| `/api/collections/public(.*)` | Public            | Public collection retrieval, sharing, and upvote endpoints                                     |
| `/api/webhook(.*)`            | Public            | External incoming webhooks (e.g., Clerk user sync, Stripe events; verified by Svix/signatures) |
| `/api/auth/csrf-token`        | Public            | Generates and issues CSRF protection tokens                                                    |
| `/api/auth/resend-otp`        | Retired (410)     | Retired legacy endpoint (HTTP 410 Gone). Password reset codes are resent via Clerk.            |
| `/api/auth/verify-otp`        | Retired (410)     | Retired legacy endpoint (HTTP 410 Gone). Verification codes are verified via Clerk.            |
| `/api/auth/forgot-password`   | Public            | Initiates account password recovery requests                                                   |
| `/api/auth/reset-password`    | Public            | Finalizes password reset operations                                                            |
| `/api/auth/webauthn/verify`   | Public            | WebAuthn passkey assertion verification during sign-in                                         |
| `/dashboard`                  | Protected         | Personal user dashboard, recent activity, and shortcuts                                        |
| `/dashboard/webhooks`         | Protected         | Developer webhook management and endpoint monitoring                                           |
| `/saved`                      | Protected         | User's bookmarked and favorite venues                                                          |
| `/collections`                | Protected         | User collections management (private and collaborative)                                        |
| `/collections/[id]`           | Protected         | View and manage a specific private or shared collection                                        |
| `/reserve/[venueId]`          | Protected         | Venue desk and space reservation booking workflow                                              |
| `/workspace`                  | Protected         | Virtual workspace, real-time collaboration, and canvas                                         |
| `/settings`                   | Protected         | User account, preferences, and privacy settings                                                |
| `/user-profile(.*)`           | Protected         | Account profile management via Clerk UserProfile component                                     |
| `/sessions/[slug]`            | Protected         | Live collaborative study and co-working session rooms                                          |
| `/social`                     | Protected         | Community feed, member directory, and study groups                                             |
| `/analytics`                  | Protected         | Personal productivity and work session analytics                                               |
| `/ai`                         | Protected         | AI study assistant and workspace recommendations                                               |
| `/compare`                    | Protected         | Side-by-side venue comparison matrix                                                           |
| `/venue-admin`                | Protected         | Venue owner management and verification portal                                                 |
| `/test-student-zkp`           | Protected         | Zero-knowledge student verification testing portal                                             |
| `/admin(.*)`                  | Protected (Admin) | Admin console (analytics, feedback, system health, partition management)                       |
| `/api/admin(.*)`              | Protected (Admin) | Admin API endpoints (system metrics, telemetry exports, partition management)                  |
| `/api/favorites(.*)`          | Protected         | Manage user favorites, tags, notes, and favorite sync                                          |
| `/api/bookings(.*)`           | Protected         | Create, confirm, export, and manage venue bookings                                             |
| `/api/reservations(.*)`       | Protected         | Desk reservation booking, availability checks, and recurring reservations                      |
| `/api/folders(.*)`            | Protected         | Collaborative folders, team invites, and folder short links                                    |
| `/api/conversations(.*)`      | Protected         | Direct messages, chat channels, and conversation threads                                       |
| `/api/chat`                   | Protected         | AI assistant streaming chat responses                                                          |
| `/api/user(.*)`               | Protected         | User profiles, notification preferences, streaks, badges, and student verification             |
| `/api/social(.*)`             | Protected         | Social study sessions, RSVPs, and presence status broadcasting                                 |
| `/api/push(.*)`               | Protected         | Web Push notification subscription management and keys                                         |
| `/api/receipts(.*)`           | Protected         | Booking receipt downloads and invoice records                                                  |
| `/api/partykit/auth`          | Protected         | PartyKit real-time websocket room authentication tokens                                        |
| `/api/ar(.*)`                 | Protected         | Augmented Reality spatial anchor storage and retrieval                                         |
| `/api/auth/passkey(.*)`       | Protected         | Passkey credential management, registration options, and key rotation                          |
| `/api/auth/sso(.*)`           | Protected         | Enterprise Single Sign-On (SSO) SAML and PKCE metadata                                         |
| `/api/availability/delta`     | Protected         | Real-time seat inventory availability diffs                                                    |
| `/api/cron/reminders`         | Protected         | Background reservation reminder scheduler                                                      |
| `/api/jobs(.*)`               | Protected         | Asynchronous background job status tracking                                                    |
| `/api/location`               | Protected         | User reverse geolocation lookup                                                                |
| `/api/memory(.*)`             | Protected         | AI user context and memory extraction                                                          |
| `/api/menu-translate`         | Protected         | Menu image OCR and translation service                                                         |
| `/api/newsletter`             | Protected         | Newsletter subscription management                                                             |
| `/api/sync`                   | Protected         | Offline IndexedDB data synchronization                                                         |
| `/api/translate`              | Protected         | Text translation service                                                                       |
| `/api/upload`                 | Protected         | File and image uploads to Cloudinary/storage                                                   |
| `/s/[shortCode]`              | Protected         | Short link resolver and redirect handler                                                       |

---

## 4. How to Protect a New Route

Because WorkSphere uses a **protect-by-default** model, protecting a new route requires zero middleware edits. Any new page or API route created in `src/app` is automatically protected unless it is added to `isPublicRoute`.

### Step-by-Step Guide

#### Step 1: Create the Route File

Create your new route under `src/app`:

- For a page: `src/app/my-feature/page.tsx`
- For an API route: `src/app/api/my-feature/route.ts`

#### Step 2: Ensure Route is Omitted from `isPublicRoute`

Leave [src/middleware.ts](../src/middleware.ts) unchanged. Because your route is not listed in `isPublicRoute`, the middleware automatically intercepts it and executes `await auth.protect()`.

#### Step 3: Access Authenticated User Context in Your Code

##### In an API Route Handler (`route.ts`):

Call `auth()` from `@clerk/nextjs/server` to access the verified user ID:

```typescript
// src/app/api/my-feature/route.ts
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

export async function GET() {
  const { userId } = await auth();

  // Defensive check (middleware already guarantees authentication)
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json({
    message: "Authenticated access granted",
    userId,
  });
}
```

##### In a Server Component (`page.tsx`):

```tsx
// src/app/my-feature/page.tsx
import { auth, currentUser } from "@clerk/nextjs/server";

export default async function MyFeaturePage() {
  const { userId } = await auth();
  const user = await currentUser();

  return (
    <main className="p-8">
      <h1 className="text-2xl font-bold">My Protected Feature</h1>
      <p>Logged in as: {user?.firstName ?? userId}</p>
    </main>
  );
}
```

##### In a Client Component:

```tsx
"use client";

import { useUser } from "@clerk/nextjs";

export default function MyClientComponent() {
  const { isLoaded, isSignedIn, user } = useUser();

  if (!isLoaded) {
    return <div>Loading user profile...</div>;
  }

  if (!isSignedIn) {
    return <div>Not signed in</div>;
  }

  return <div>Hello, {user.fullName}!</div>;
}
```

#### Step 4: Verify Route Protection

1. **Unauthenticated Access**:
   - **Page Route (`/my-feature`)**: Visiting the URL in an unauthenticated or incognito browser window automatically redirects to:
     ```text
     /sign-in?redirect_url=http%3A%2F%2Flocalhost%3A3000%2Fmy-feature
     ```
   - **API Route (`/api/my-feature`)**: Sending a request without a session cookie returns an HTTP `401 Unauthorized` status:
     ```bash
     curl -i http://localhost:3000/api/my-feature
     # HTTP/1.1 401 Unauthorized
     ```
2. **Authenticated Access**:
   - Signing in via `/sign-in` completes authentication and redirects to `/my-feature`.
   - The route handler receives the verified `userId`.

---

## 5. How to Add a Public Route

When creating a route that should be publicly accessible without authentication (such as a marketing page, terms document, public lookup endpoint, or third-party webhook), you must explicitly register it in the public allowlist.

### Step-by-Step Guide

1. Open **[src/middleware.ts](../src/middleware.ts)**.
2. Locate the `isPublicRoute` array defined inside `createRouteMatcher([ ... ])`.
3. Add your route pattern to the array:
   - For an exact page match: `"/about"`
   - For nested subpaths or dynamic segments: `"/about(.*)"` or `"/api/public-catalog(.*)"`

```typescript
const isPublicRoute = createRouteMatcher([
  "/",
  "/sign-in(.*)",
  "/sign-up(.*)",
  "/venues(.*)",
  "/collections/public(.*)",
  "/collections/join(.*)",
  "/api/venues(.*)",
  "/api/map/(.*)",
  "/api/collections/public(.*)",
  "/api/webhook(.*)",
  "/api/auth/csrf-token",
  "/api/auth/resend-otp",
  "/api/auth/verify-otp",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/webauthn/verify",
  "/privacy(.*)",
  "/terms(.*)",
  // Added public route:
  "/about(.*)",
  "/api/public-catalog(.*)",
]);
```

4. **CSRF Exemption for Mutating Webhook Endpoints**:
   If the new route is a mutating API endpoint (`POST`, `PUT`, `DELETE`, `PATCH`) called by external third-party services that do not hold a browser CSRF cookie (e.g., payment gateways or third-party webhooks), also add it to `isCsrfExemptMatcher` in [src/middleware.ts](../src/middleware.ts):

```typescript
const isCsrfExemptMatcher = createRouteMatcher([
  "/api/webhook(.*)",
  "/api/auth/csrf-token",
  "/api/custom-webhook(.*)", // Exempt external webhooks from CSRF checks
]);
```

5. Save the file and verify both unauthenticated and authenticated requests reach the route without redirection.

---

## 6. Testing Authentication

### 1. Verifying Public Routes Work Without Login

To verify a route is public:

- **Browser**: Open a private/incognito window (no active Clerk session cookies) and navigate to the route (e.g., `http://localhost:3000/venues`).
- **Terminal (cURL)**:
  ```bash
  curl -i http://localhost:3000/api/venues
  ```
- **Expected Result**: The endpoint returns HTTP `200 OK` (or appropriate response data) without redirecting to `/sign-in`.

### 2. Verifying Protected Routes Require Authentication

To verify that protection is working:

- **Browser**: In a private/incognito window, navigate to a protected page (e.g., `http://localhost:3000/dashboard` or `http://localhost:3000/saved`).
- **Expected Result**: The browser is immediately redirected to:
  ```text
  http://localhost:3000/sign-in?redirect_url=...
  ```
- **Terminal (cURL)**:
  ```bash
  curl -i http://localhost:3000/api/favorites
  ```
- **Expected Result**: HTTP `401 Unauthorized` is returned.

### 3. Verifying Authenticated User Access

- Sign in through `http://localhost:3000/sign-in` using test credentials.
- Navigate to the protected page (e.g., `/dashboard` or `/saved`).
- **Expected Result**: The page renders successfully and displays user-specific data.
- API requests sent from the browser session include the Clerk session cookie and resolve with HTTP `200 OK`.

### 4. Unit Testing with Mocks (Jest)

When writing Jest tests for components or route handlers that interact with Clerk, mock `@clerk/nextjs` or `@clerk/nextjs/server` as documented in [CONTRIBUTING.md](../CONTRIBUTING.md):

```typescript
// Mocking Clerk in API route tests
jest.mock("@clerk/nextjs/server", () => ({
  auth: jest.fn().mockResolvedValue({
    userId: "test-user-id",
    sessionId: "test-session-id",
  }),
  currentUser: jest.fn().mockResolvedValue({
    id: "test-user-id",
    firstName: "Test",
    lastName: "User",
    emailAddresses: [{ emailAddress: "test@example.com" }],
  }),
}));
```

To test unauthenticated scenarios, configure the mock to return `null`:

```typescript
(auth as jest.Mock).mockResolvedValueOnce({ userId: null, sessionId: null });
```

---

## 7. Common Mistakes

### 1. Assuming New Routes Are Public by Default

- **Mistake**: Creating a new route intended for public or guest use and expecting it to work without updating [src/middleware.ts](../src/middleware.ts).
- **Result**: WorkSphere's protect-by-default architecture blocks unauthenticated visitors and redirects them to `/sign-in`.
- **Solution**: Explicitly add the path pattern to `isPublicRoute`.

### 2. Accidentally Exposing Private Endpoints with Overly Broad Wildcards

- **Mistake**: Using generic patterns like `"/api(.*)"` or `"/user(.*)"` in `isPublicRoute`.
- **Result**: Completely disables authentication on sensitive API endpoints (e.g., `/api/user/settings`, `/api/bookings`).
- **Solution**: Target specific subpaths (e.g., `"/api/venues(.*)"` instead of `"/api/(.*)"`).

### 3. Protecting External Webhook Endpoints

- **Mistake**: Forgetting to add webhook endpoints to `isPublicRoute`.
- **Result**: Incoming webhook events from Clerk, Stripe, or other providers are rejected with HTTP 401 because external webhook callers do not have a browser session.
- **Solution**: Ensure all webhook paths match `"/api/webhook(.*)"` or are explicitly added to `isPublicRoute`. Webhook security must be handled via signature verification (e.g., Svix), not session cookies.

### 4. Forgetting CSRF Exemptions for Mutating Webhook Routes

- **Mistake**: Adding a webhook endpoint to `isPublicRoute`, but forgetting to add it to `isCsrfExemptMatcher`.
- **Result**: The middleware's CSRF protection blocks incoming `POST` webhook requests with `403 Forbidden: CSRF validation failed`.
- **Solution**: Add webhook routes to both `isPublicRoute` and `isCsrfExemptMatcher`.

### 5. Using Incorrect Route Matcher Pattern Syntax

- **Mistake**: Using standard glob asterisks like `"/venues/*"` or omitting the leading slash (`"venues(.*)"`).
- **Result**: Clerk's `createRouteMatcher` will not match the requested path properly, causing public routes to remain blocked or behaving unpredictably.
- **Solution**: Always include a leading slash and use `(.*)` for subpaths (e.g., `"/venues(.*)"`).

### 6. Misconfiguring `config.matcher` in Middleware

- **Mistake**: Altering the negative lookahead regex in `config.matcher`.
- **Result**: Can cause static assets (images, CSS, web manifest) to trigger authentication checks, degrading performance and breaking public asset loading.
- **Solution**: Keep route inclusion/exclusion logic inside `isPublicRoute` rather than altering the root `config.matcher`.

### 7. Expecting Standard Users to Access Admin Routes

- **Mistake**: Testing protected admin routes (`/admin/*` or `/api/admin/*`) with a standard authenticated user.
- **Result**: Requests are denied with HTTP `403 Forbidden` or redirected to `/` because admin routes enforce role checks beyond basic authentication.
- **Solution**: Set the user's Clerk metadata role to `admin` or add their email to the `ADMIN_EMAILS` environment variable.

---

## 8. Password Recovery & Verification Architecture

WorkSphere relies exclusively on Clerk for native password reset and verification code lifecycle.

- **Forgot Password**: The forgot password page (`/forgot-password`) initiates code dispatch via:
  ```typescript
  await signIn.create({
    strategy: "reset_password_email_code",
    identifier: cleanEmail,
  });
  ```
- **Reset Password & Verification**: The reset password page (`/reset-password`) authoritatively attempts verification and updates the password via:
  ```typescript
  await signIn.attemptFirstFactor({
    strategy: "reset_password_email_code",
    code: cleanCode,
    password,
  });
  ```
- **Legacy Endpoints Retired**: The legacy standalone endpoints `POST /api/auth/verify-otp` and `POST /api/auth/resend-otp` have been retired and return `HTTP 410 Gone` with `{ code: "ENDPOINT_RETIRED" }`. No standalone OTP generation, verification, or unauthenticated token validation is accepted outside of Clerk's native authentication pipeline.

## 9. Clerk `user.updated` Email Handling

`POST /api/webhooks/clerk` resolves a profile email from a Clerk `user.updated`
payload using the primary email address ID when it matches an entry in
`email_addresses`. If there is no usable match, the resolver falls back to the
first entry's `email_address`. An empty, missing, or null `email_addresses`
array resolves to `null`; if the primary entry and first entry have no usable
email, the result is also `null`. No placeholder email is generated.
The fallback checks the first array entry only; it does not continue searching
later entries if that first entry has no email. The resolver uses JavaScript
truthiness and does not trim or validate the email format.

When the resolver returns `null`, the webhook does **not** treat the missing
email as a replacement value. The `user.upsert` update data omits the `email`
field, so an existing user's stored email is left unchanged while other profile
fields can still be updated. For a newly created user with no usable email, the
create data sets `email: null`.

For example, a `user.updated` event with
`primary_email_address_id: null` and `email_addresses: []` still updates the
user's name and image, but leaves an existing database email intact. If the
user does not yet exist, the created record has a null email instead.

### Webhook processing record

When Clerk supplies an `svix-id`, the in-memory webhook inbox records the event ID,
event type, subject user ID, event timestamp, SHA-256 hash of the raw payload,
receive/update timestamps, attempt count, processing status, and result. A
successful user update is marked `PROCESSED` with the result
`{ action: "updated", userId }`. The raw payload and email address are not
stored in this inbox record. This metadata supports duplicate-delivery
handling and lifecycle ordering; the committed event timestamp is also tracked
so older user updates do not overwrite newer profile data. No special
null-email audit action or substitute email value is recorded, and this inbox
metadata is not a durable database audit log.

### Relevant webhook tests

The scenarios are covered in
[`src/__tests__/api/clerkWebhook.test.ts`](../src/__tests__/api/clerkWebhook.test.ts):

- **`Clerk webhook user.updated null email handling (#9267)`** verifies a
  `user.updated` event with an empty `email_addresses` array and null primary
  email ID returns HTTP 200, updates profile fields, and omits `email` from the
  database update while using `email: null` for creation.
- **`12. handles missing primary email safely (fallback to first or null)`**
  verifies fallback to the first email when the primary ID is unmatched and a
  null email for an empty email list.

---

## 10. Session Ownership & Work-Hop Bundle Authorization (`sessionOwnership.ts`)

WorkSphere's Work-Hop bundle endpoints and user-scoped resource handlers must derive resource ownership **strictly from the authenticated server-side Clerk session** rather than trusting client-supplied `userId` values in query parameters or JSON request bodies.

This invariant is centralized in [`src/lib/auth/sessionOwnership.ts`](../src/lib/auth/sessionOwnership.ts).

### 10.1 Helper API & Error Contracts

| Export                                                | Behavior                                                                                                                                                                                             | Error / Status                                                                                                       |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `requireAuthenticatedSessionUser()`                   | Calls Clerk's server-side `auth()`, trims `userId` and `sessionId`, and returns `{ userId, sessionId }`. Rejects missing, `null`, empty, or whitespace-only `userId`.                                | Throws `UnauthenticatedSessionError` (`statusCode = 401`, `"Authentication required"`)                               |
| `assertBundleOwnership(recordOwnerId, sessionUserId)` | Trims both `recordOwnerId` and `sessionUserId`, rejects `null`, `undefined`, empty, or whitespace-only values, and requires strict equality (`normalizedRecordOwnerId === normalizedSessionUserId`). | Throws `ForbiddenOwnershipError` (`statusCode = 403`, `"You do not have permission to access this Work-Hop bundle"`) |

### 10.2 API Security Notes for Work-Hop Bundle Endpoints

1. **Derive Caller Identity on the Server**: Always call `const { userId } = await requireAuthenticatedSessionUser();` at the start of any Work-Hop bundle handler (`POST /api/bookings/bundles`, bundle retrieval, or leg redemption).
2. **Ignore Client-Provided `userId` Overrides**: Never trust `req.json().userId` or `searchParams.get("userId")` for authorization or record creation. Even if a client sends `{ "userId": "user_bob" }`, the endpoint must bind new bundle records to the session's `userId` and verify existing records against it.
3. **Whitespace & Null Normalization**: Both `requireAuthenticatedSessionUser()` and `assertBundleOwnership()` trim leading/trailing whitespace before validation so `"   "` is never treated as a valid user ID and `" user-123 "` matches `"user-123"` consistently.

### 10.3 Example: Unauthorized vs. Authorized Request Flow

```mermaid
sequenceDiagram
    autonumber
    participant Client as API Client
    participant Route as Work-Hop Bundle Route
    participant Guard as sessionOwnership.ts
    participant Clerk as Clerk auth()
    participant DB as Prisma (Booking / Bundle)

    Note over Client,Route: Case 1: Unauthenticated Request (401)
    Client->>Route: POST /api/bookings/bundles (no valid Clerk session)
    Route->>Guard: requireAuthenticatedSessionUser()
    Guard->>Clerk: auth()
    Clerk-->>Guard: { userId: null } (or whitespace-only)
    Guard-->>Route: throws UnauthenticatedSessionError (401)
    Route-->>Client: 401 Unauthorized {"error": "Authentication required"}

    Note over Client,Route: Case 2: Spoofed / Cross-User Access (403)
    Client->>Route: GET/PATCH bundle_99 (authenticated as user_alice, payload/target belongs to user_bob)
    Route->>Guard: requireAuthenticatedSessionUser()
    Guard->>Clerk: auth()
    Clerk-->>Guard: { userId: "user_alice", sessionId: "sess_1" }
    Route->>DB: Lookup bundle_99 -> ownerId = "user_bob"
    Route->>Guard: assertBundleOwnership("user_bob", "user_alice")
    Guard-->>Route: throws ForbiddenOwnershipError (403)
    Route-->>Client: 403 Forbidden {"error": "You do not have permission to access this Work-Hop bundle"}

    Note over Client,Route: Case 3: Authorized Owner Request (200 / 201)
    Client->>Route: POST /api/bookings/bundles (authenticated as user_alice)
    Route->>Guard: requireAuthenticatedSessionUser()
    Clerk-->>Guard: { userId: "user_alice", sessionId: "sess_1" }
    Route->>DB: Create/read bundle scoped to userId = "user_alice"
    Route->>Guard: assertBundleOwnership("user_alice", "user_alice")
    Guard-->>Route: void (ownership verified)
    Route-->>Client: 200 OK / 201 Created
```

#### Handler Pattern

```typescript
import { NextResponse } from "next/server";
import {
  assertBundleOwnership,
  ForbiddenOwnershipError,
  requireAuthenticatedSessionUser,
  UnauthenticatedSessionError,
} from "@/lib/auth/sessionOwnership";
import { prisma } from "@/lib/prisma";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ bundleId: string }> },
) {
  try {
    const { userId } = await requireAuthenticatedSessionUser();
    const { bundleId } = await params;

    const bundle = await prisma.booking.findUnique({
      where: { id: bundleId },
    });
    if (!bundle) {
      return NextResponse.json({ error: "Bundle not found" }, { status: 404 });
    }

    assertBundleOwnership(bundle.userId, userId);

    return NextResponse.json({ success: true, bundle });
  } catch (error) {
    if (
      error instanceof UnauthenticatedSessionError ||
      error instanceof ForbiddenOwnershipError
    ) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
```

### 10.4 Relevant Tests

- [`src/__tests__/lib/auth/sessionOwnership.test.ts`](../src/__tests__/lib/auth/sessionOwnership.test.ts): Covers `requireAuthenticatedSessionUser()` (trimmed IDs, `null`/empty/whitespace `userId`, `null`/whitespace `sessionId`) and `assertBundleOwnership()` (matching owner, mismatched owner, `null`/`undefined`/empty owner).
- [`src/__tests__/auth/sessionOwnershipWhitespace.test.ts`](../src/__tests__/auth/sessionOwnershipWhitespace.test.ts): Verifies whitespace normalization and rejection edge cases.

## Flutter: Authentication Redirects and Deep-Link Preservation

The Flutter app uses `buildRedirectLocation` in `apps/flutter/lib/app/router.dart` to preserve incoming deep links during authentication redirects.

### Redirect behavior

- Unauthenticated users are redirected to `/sign-in` with their original destination in the `redirect` query parameter.
- The original path, complete query string, repeated query keys, and URL fragment are preserved.
- Users already on `/sign-in` are not redirected again.
- Authenticated users on `/sign-in` are redirected to a validated relative path. Missing or invalid destinations fall back to `/`.
- Authenticated users on other routes receive no authentication redirect.

Redirect targets must begin with a single `/`. Targets with a URI scheme, authority, or protocol-relative prefix (`//`) are rejected to prevent external redirects.

`createAppRouter` uses GoRouter's `refreshListenable` to reevaluate redirects when authentication state changes.

### Example

The deep link `/venues?category=quiet&amenity=wifi&amenity=power#map` is preserved through sign-in and restored after authentication, including both `amenity` values and the `#map` fragment.

### Deep-link test matrix

These cases correspond to tests in `apps/flutter/test/app/router_deep_link_test.dart`.

| Scenario | Expected behavior | Test coverage |
| --- | --- | --- |
| Signed-out user opens a venue URL | Redirect to sign-in with original destination | `preserves query parameters when redirecting unauthenticated user` |
| Authenticated user returns to sign-in with a valid redirect | Restore original path and query | `restores original path and query parameters after authentication` |
| Deep link has repeated query keys and a fragment | Preserve both amenity values and `#map` | `preserves multi-value query parameters and fragment across auth redirect` |
| Authenticated user opens another route | Return no redirect | `does not strip query parameters when already authenticated` |
| Redirect target is external or starts with `//` | Reject and fall back to `/` | `rejects external or protocol-relative redirect targets` |
| Authentication changes from signed out to signed in | Restore original venue destination | `preserves /venues?category=quiet across auth state change` |

### Relevant implementation and tests

- Redirect validation: `_sanitizeRelativeRedirect` in `apps/flutter/lib/app/router.dart`.
- Redirect construction: `buildRedirectLocation` in the same file.
- Authentication refresh: `createAppRouter` in the same file.
- Regression tests: `apps/flutter/test/app/router_deep_link_test.dart`.

