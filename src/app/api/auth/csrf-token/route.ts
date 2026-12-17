import { NextRequest, NextResponse } from "next/server";
import { CSRF_COOKIE_NAME, issueCsrfToken, verifyCsrfToken } from "@/lib/csrf";

/**
 * Issues a signed CSRF token cookie (or reuses an existing valid cookie so
 * concurrent client calls on page load do not overwrite each other).
 */
export async function GET(req?: NextRequest) {
  const existingCookie = req?.cookies?.get(CSRF_COOKIE_NAME)?.value;
  if (existingCookie) {
    const sep = existingCookie.lastIndexOf(".");
    if (sep > 0) {
      const existingRaw = existingCookie.slice(0, sep);
      if (await verifyCsrfToken(existingCookie, existingRaw)) {
        return NextResponse.json({ csrfToken: existingRaw });
      }
    }
  }

  const { cookieValue, raw } = await issueCsrfToken();

  const response = NextResponse.json({ csrfToken: raw });
  response.cookies.set(CSRF_COOKIE_NAME, cookieValue, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
  });

  return response;
}
