import React from "react";
import { render, screen, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom";
import { MultiCurrencyDeskCheckout } from "@/components/payments/MultiCurrencyDeskCheckout";

describe("Micro-payment checkout without a USDC receiving wallet (#11614)", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    delete process.env.NEXT_PUBLIC_MICROPAY_SOLANA_WALLET;
    delete process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET;
    jest.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  function runSessionAndSettle(rail: "usdc_base" | "usdc_solana") {
    render(<MultiCurrencyDeskCheckout initialRail={rail} />);
    fireEvent.click(screen.getByTestId("start-session-button"));
    act(() => {
      jest.advanceTimersByTime(60_000);
    });
    fireEvent.click(screen.getByTestId("settle-payment-button"));
  }

  it.each(["usdc_base", "usdc_solana"] as const)(
    "shows an error and no settled receipt on %s",
    (rail) => {
      runSessionAndSettle(rail);

      expect(screen.getByTestId("invoice-error")).toHaveTextContent(
        "USDC payments are unavailable on this network",
      );
      expect(screen.queryByText("SETTLED")).not.toBeInTheDocument();
      // The session is still open and can be settled another way
      expect(screen.getByTestId("settle-payment-button")).not.toBeDisabled();
    },
  );

  it("clears the error and settles after switching to Lightning", () => {
    runSessionAndSettle("usdc_solana");

    fireEvent.click(screen.getByText("Bitcoin Lightning"));
    expect(screen.queryByTestId("invoice-error")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("settle-payment-button"));
    expect(screen.getByText("SETTLED")).toBeInTheDocument();
  });

  it("settles on Base once a wallet is configured", () => {
    process.env.NEXT_PUBLIC_MICROPAY_BASE_WALLET =
      "0x1111111111111111111111111111111111111111";

    runSessionAndSettle("usdc_base");

    expect(screen.getByText("SETTLED")).toBeInTheDocument();
    expect(screen.queryByTestId("invoice-error")).not.toBeInTheDocument();
  });
});
