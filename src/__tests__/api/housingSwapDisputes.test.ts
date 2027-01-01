/**
 * @jest-environment node
 */
import { NextRequest } from "next/server";
import { POST } from "@/app/api/housing/swap/route";

function disputesRequest(body: string) {
  return new NextRequest("https://app.test/api/housing/swap/disputes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
  });
}

describe("POST /api/housing/swap/disputes", () => {
  let consoleError: jest.SpyInstance;

  beforeEach(() => {
    consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    consoleError.mockRestore();
  });

  it("returns an empty disputedIds list for a valid JSON body", async () => {
    const res = await POST(disputesRequest(JSON.stringify({ swapIds: ["a", "b"] })));

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ disputedIds: [] });
  });

  it("still rejects a malformed body with the existing 500 response", async () => {
    const res = await POST(disputesRequest("{not json"));

    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toEqual(expect.any(String));
    expect(body).not.toHaveProperty("disputedIds");
  });
});
