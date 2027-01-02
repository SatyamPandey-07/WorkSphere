/**
 * API responses when a USDC invoice cannot be created (#11614).
 */

import { NextRequest } from "next/server";
import { POST as invoicePOST } from "@/app/api/payments/micropay/invoice/route";
import { POST as sessionPOST } from "@/app/api/payments/micropay/session/route";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/prisma", () => {
  const store = new Map<string, any>();

  return {
    prisma: {
      microBillingSessionRecord: {
        store,
        findUnique: jest.fn(
          async ({ where }: any) => store.get(where.sessionId) || null,
        ),
        create: jest.fn(async ({ data }: any) => {
          const record = {
            ...data,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
          store.set(data.sessionId, record);
          return record;
        }),
        updateMany: jest.fn(async ({ where, data }: any) => {
          Object.assign(store.get(where.sessionId), data);
          return { count: 1 };
        }),
      },
    },
  };
});

const mockStore = (prisma.microBillingSessionRecord as any).store as Map<
  string,
  any
>;

const UNAVAILABLE = {
  error: "USDC payments are currently unavailable on this network",
};

function post(path: "invoice" | "session", body: Record<string, unknown>) {
  const handler = path === "invoice" ? invoicePOST : sessionPOST;
  return handler(
    new NextRequest(`http://localhost:3000/api/payments/micropay/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

async function settle(rail: string, secondsElapsed: number) {
  await post("session", {
    action: "start",
    sessionId: "sess-settle",
    paymentRail: rail,
  });
  mockStore.get("sess-settle").startTime = new Date(
    Date.now() - secondsElapsed * 1000,
  );
  return post("session", {
    action: "settle",
    sessionId: "sess-settle",
    generateInvoice: true,
  });
}

beforeEach(() => {
  mockStore.clear();
  delete process.env.NEXT_PUBLIC_MICROPAY_SOLANA_WALLET;
  delete process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET;
  jest.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET;
  jest.restoreAllMocks();
});

describe.each(["usdc_base", "usdc_solana"])(
  "%s without a receiving wallet",
  (paymentRail) => {
    it.each([
      ["invoice", { paymentRail, amountUsd: 3.5 }],
      ["session", { action: "invoice", paymentRail, amountUsd: 3.5 }],
      ["session", { action: "start", paymentRail, generateInvoice: true }],
    ] as const)("answers 503 from the %s route for %o", async (path, body) => {
      const res = await post(path, body);

      expect(res.status).toBe(503);
      expect(await res.json()).toEqual(UNAVAILABLE);
    });

    it("answers 503 when settling with generateInvoice", async () => {
      const res = await settle(paymentRail, 300);

      expect(res.status).toBe(503);
      expect(await res.json()).toEqual(UNAVAILABLE);
    });
  },
);

describe("USDC amounts that cannot be paid", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET =
      "0x1111111111111111111111111111111111111111";
  });

  it.each([
    ["invoice", { paymentRail: "usdc_base", amountUsd: "Infinity" }],
    [
      "session",
      { action: "invoice", paymentRail: "usdc_base", amountUsd: 1e-7 },
    ],
  ] as const)("answers 400 from the %s route for %o", async (path, body) => {
    const res = await post(path, body);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/USDC payment amount/);
  });

  it("answers 400 when nothing has accrued at settlement", async () => {
    const res = await settle("usdc_base", 0);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/greater than zero/);
  });
});
