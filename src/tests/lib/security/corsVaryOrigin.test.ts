import { describe, expect, it } from "vitest";
import {
  appendVaryOrigin,
  applyCorsHeadersWithVary,
} from "../../../lib/security/corsVaryOrigin";

describe("CORS Vary: Origin middleware helper (#11029)", () => {
  const allowedOrigins = [
    "https://app.worksphere.dev",
    "http://localhost:3000",
  ];

  it("sets Vary: Origin when echoing an allowed origin", () => {
    const headers = new Headers();
    applyCorsHeadersWithVary(
      headers,
      "https://app.worksphere.dev",
      allowedOrigins,
    );

    expect(headers.get("Access-Control-Allow-Origin")).toBe(
      "https://app.worksphere.dev",
    );
    expect(headers.get("Vary")).toBe("Origin");
  });

  it("appends Origin to existing Vary headers without duplication", () => {
    expect(appendVaryOrigin("Accept-Encoding")).toBe("Accept-Encoding, Origin");
    expect(appendVaryOrigin("Accept-Encoding, Origin")).toBe(
      "Accept-Encoding, Origin",
    );
    expect(appendVaryOrigin("origin")).toBe("origin");
  });

  it("does not echo disallowed origins", () => {
    const headers = new Headers();
    applyCorsHeadersWithVary(
      headers,
      "https://evil.example.com",
      allowedOrigins,
    );

    expect(headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(headers.get("Vary")).toBeNull();
  });
});
