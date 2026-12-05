import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextRequest, NextResponse, type NextFetchEvent } from "next/server";
import type { MiddlewareContext } from "@/lib/middleware/types";
import { runMiddlewarePipeline } from "@/lib/middleware/chain";
import { generateCryptographicNonce, generateCsp } from "@/lib/security/csp";

export function generateCspNonce(): string {
  return generateCryptographicNonce();
}

export function buildContentSecurityPolicy(nonce: string): string {
  return generateCsp(nonce);
}

function addSecurityHeaders(
  response: NextResponse,
  nonce: string,
  cspHeader: string,
): NextResponse {
  response.headers.set("x-nonce", nonce);
  response.headers.set("x-csp-nonce", nonce);
  response.headers.set("Content-Security-Policy", cspHeader);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return response;
}

const clerkMiddlewareHandler = clerkMiddleware(async (auth, request) => {
  const nonce = request.headers.get("x-nonce") || generateCspNonce();
  const cspHeader =
    request.headers.get("Content-Security-Policy") ||
    buildContentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspHeader);

  const context: MiddlewareContext = {
    auth: async () => {
      const authState = await auth();
      return {
        userId: authState.userId ?? null,
        sessionClaims: authState.sessionClaims ?? null,
      };
    },
    protect: () => auth.protect(),
    nonce,
    csp: cspHeader,
    requestHeaders,
  };

  return await runMiddlewarePipeline(request, context);
});

function isClerkConfigurationError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const msg = error.message || "";
  return (
    msg.includes("Clerk:") ||
    msg.includes("Secret Key is invalid") ||
    msg.includes("Handshake token verification failed")
  );
}

export async function proxy(
  request: NextRequest,
  event: NextFetchEvent,
): Promise<NextResponse> {
  const nonce = generateCspNonce();
  const cspHeader = buildContentSecurityPolicy(nonce);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", cspHeader);

  const requestWithNonce = new NextRequest(request, {
    headers: requestHeaders,
  });
  const secretKey = process.env.CLERK_SECRET_KEY;
  const isDummySecret = Boolean(secretKey && secretKey.includes("dummy"));

  const runFallbackPipeline = () =>
    runMiddlewarePipeline(requestWithNonce, {
      auth: async () => ({ userId: null, sessionClaims: null }),
      protect: async () => ({ userId: null, sessionClaims: null }),
      nonce,
      csp: cspHeader,
      requestHeaders,
    });

  let response: NextResponse;
  if (isDummySecret) {
    response = await runFallbackPipeline();
  } else {
    try {
      response = await clerkMiddlewareHandler(requestWithNonce, event);
    } catch (error) {
      if (!isClerkConfigurationError(error)) {
        throw error;
      }
      response = await runFallbackPipeline();
    }
  }

  return addSecurityHeaders(response, nonce, cspHeader);
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpg|jpeg|gif|webp|svg|ico|woff2?|ttf|otf|eot|css|js|json|txt|xml|webmanifest|mp3|wav|ogg)|manifest\\.json|sw\\.js|service-worker\\.js|robots\\.txt).*)",
    "/(api|trpc)(.*)",
    "/__clerk/:path*",
  ],
};
