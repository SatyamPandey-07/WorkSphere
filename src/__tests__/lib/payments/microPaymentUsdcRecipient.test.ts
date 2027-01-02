/**
 * USDC rails of MicroPaymentEngine.createMicroInvoice must pay a configured
 * receiving wallet, never the token mint/contract (#11614).
 */

import {
  MicroPaymentEngine,
  MicroPaymentConfigError,
  InvalidPaymentAmountError,
} from "@/lib/payments/microPaymentEngine";
import {
  DEFAULT_TREASURY_SOLANA_ADDRESS,
  SOLANA_USDC_MINT_MAINNET,
} from "@/lib/payments/solanaPay";

const SOLANA_WALLET = "US517G5965aydkZ46HS38QLi7UQiSojurfbQfKCELFx";
const BASE_WALLET = "0x1111111111111111111111111111111111111111";
// Mixed-case sample address from the EIP-55 specification
const CHECKSUMMED_WALLET = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";

const invoiceFor = (rail: "usdc_base" | "usdc_solana", amount = 3.5) =>
  MicroPaymentEngine.createMicroInvoice("sess-usdc", amount, rail);

beforeEach(() => {
  process.env.NEXT_PUBLIC_MICROPAY_SOLANA_WALLET = SOLANA_WALLET;
  process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET = BASE_WALLET;
});

afterEach(() => {
  delete process.env.NEXT_PUBLIC_MICROPAY_SOLANA_WALLET;
  delete process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET;
  jest.restoreAllMocks();
});

describe("USDC invoice payloads", () => {
  it("asks for an SPL USDC transfer to the configured Solana wallet", () => {
    const invoice = invoiceFor("usdc_solana");

    expect(invoice.qrPayload).toBe(
      `solana:${SOLANA_WALLET}?amount=3.50&spl-token=${SOLANA_USDC_MINT_MAINNET}&label=WorkSphere+Desk+Session`,
    );
    expect(invoice.cryptoAddressOrInvoice).toBe(SOLANA_WALLET);
    expect(invoice.amountCrypto).toBe("3.50 USDC (Solana)");
  });

  it("calls transfer() on the Base USDC contract with the configured wallet", () => {
    const invoice = invoiceFor("usdc_base");

    expect(invoice.qrPayload).toBe(
      `ethereum:${USDC_BASE}@8453/transfer?address=${BASE_WALLET}&uint256=3500000`,
    );
    expect(invoice.cryptoAddressOrInvoice).toBe(BASE_WALLET);
    expect(invoice.amountCrypto).toBe("3.50 USDC (Base)");
  });

  it.each([
    [3.5, "3.50", "3500000"],
    [0.1, "0.10", "100000"],
    [19.99, "19.99", "19990000"],
    [0.0125, "0.0125", "12500"],
    [0.000001, "0.000001", "1"],
    [0.1 + 0.2, "0.30", "300000"],
    [100, "100.00", "100000000"],
  ])("encodes %p USDC exactly on both rails", (amount, decimal, baseUnits) => {
    expect(invoiceFor("usdc_solana", amount).qrPayload).toContain(
      `?amount=${decimal}&`,
    );
    expect(
      invoiceFor("usdc_base", amount).qrPayload.split("&uint256=")[1],
    ).toBe(baseUnits);
  });

  it.each([0, -1, NaN, Infinity, -Infinity, 0.0000001, 1e21])(
    "rejects the amount %p on both rails",
    (amount) => {
      expect(() => invoiceFor("usdc_solana", amount)).toThrow(
        InvalidPaymentAmountError,
      );
      expect(() => invoiceFor("usdc_base", amount)).toThrow(
        InvalidPaymentAmountError,
      );
    },
  );

  it("accepts a correctly checksummed or all-uppercase Base address", () => {
    for (const wallet of [
      CHECKSUMMED_WALLET,
      `0x${CHECKSUMMED_WALLET.slice(2).toUpperCase()}`,
      `  ${CHECKSUMMED_WALLET}  `,
    ]) {
      process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET = wallet;
      expect(invoiceFor("usdc_base").cryptoAddressOrInvoice).toBe(
        wallet.trim(),
      );
    }
  });
});

describe("USDC receiving wallet validation", () => {
  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["blank", "   "],
    ["not base58", "not-a-wallet"],
    ["an EVM address", BASE_WALLET],
    ["too short", "1111111111111111111111111111111"],
    ["the all-zero key", "11111111111111111111111111111111"],
    ["the placeholder treasury", DEFAULT_TREASURY_SOLANA_ADDRESS],
    ["the USDC mint", SOLANA_USDC_MINT_MAINNET],
  ])("refuses a Solana invoice when the wallet is %s", (_label, wallet) => {
    if (wallet === undefined) {
      delete process.env.NEXT_PUBLIC_MICROPAY_SOLANA_WALLET;
    } else {
      process.env.NEXT_PUBLIC_MICROPAY_SOLANA_WALLET = wallet;
    }

    expect(() => invoiceFor("usdc_solana")).toThrow(MicroPaymentConfigError);
    expect(() => invoiceFor("usdc_solana")).toThrow(
      "NEXT_PUBLIC_MICROPAY_SOLANA_WALLET",
    );
  });

  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["the old placeholder", "0xWorkSphereVault777"],
    ["a Solana address", SOLANA_WALLET],
    ["too short", "0x1234"],
    ["missing the 0x prefix", BASE_WALLET.slice(2)],
    ["the zero address", `0x${"0".repeat(40)}`],
    ["the USDC contract", USDC_BASE],
    ["the USDC contract in lowercase", USDC_BASE.toLowerCase()],
    ["a bad checksum", "0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"],
  ])("refuses a Base invoice when the wallet is %s", (_label, wallet) => {
    if (wallet === undefined) {
      delete process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET;
    } else {
      process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET = wallet;
    }

    expect(() => invoiceFor("usdc_base")).toThrow(MicroPaymentConfigError);
    expect(() => invoiceFor("usdc_base")).toThrow(
      "NEXT_PUBLIC_MICROPAY_BASE_WALLET",
    );
  });
});

describe("Lightning and Stripe invoices need no USDC wallet", () => {
  const NOW = 1_700_000_000_000;

  beforeEach(() => {
    delete process.env.NEXT_PUBLIC_MICROPAY_SOLANA_WALLET;
    delete process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET;
    jest.spyOn(Date, "now").mockReturnValue(NOW);
    jest.spyOn(Math, "random").mockReturnValue(0.5);
  });

  const common = {
    invoiceId: `inv-${NOW}-i`,
    sessionId: "sess-usdc",
    amountUsd: 5,
    expiresAt: NOW + 15 * 60 * 1000,
    isSettled: false,
  };

  it("keeps the Lightning invoice unchanged", () => {
    const bolt11 = `lnbc73000n1p3inv${NOW}iworkspheredeski`;

    expect(
      MicroPaymentEngine.createMicroInvoice("sess-usdc", 5, "lightning"),
    ).toEqual({
      ...common,
      paymentRail: "lightning",
      amountCrypto: "7,300 Sats",
      cryptoAddressOrInvoice: bolt11,
      qrPayload: `lightning:${bolt11}`,
    });
  });

  it("keeps the Stripe invoice unchanged", () => {
    expect(
      MicroPaymentEngine.createMicroInvoice("sess-usdc", 5, "fiat_stripe"),
    ).toEqual({
      ...common,
      paymentRail: "fiat_stripe",
      amountCrypto: "$5.00 USD",
      cryptoAddressOrInvoice: `stripe_pi_inv-${NOW}-i`,
      qrPayload: "https://pay.worksphere.io/session/sess-usdc",
    });
  });
});
