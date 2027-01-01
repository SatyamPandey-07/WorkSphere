import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom";
import { VenueCard, formatWifiLastTested } from "@/components/VenueCard";

jest.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: jest.fn(), push: jest.fn() }),
}));

jest.mock("@/context/CurrencyContext", () => ({
  useCurrency: () => ({ currency: "USD", setCurrency: jest.fn() }),
}));

jest.mock("@/components/ui/Toast", () => ({
  useToast: () => ({ toast: jest.fn() }),
  Toast: () => null,
}));

jest.mock("@/hooks/useSeatAvailability", () => ({
  useSeatAvailability: () => ({ availability: {} }),
}));

describe("formatWifiLastTested", () => {
  it("returns null for missing or invalid values", () => {
    expect(formatWifiLastTested(null)).toBeNull();
    expect(formatWifiLastTested(undefined)).toBeNull();
    expect(formatWifiLastTested("")).toBeNull();
    expect(formatWifiLastTested("not-a-valid-date")).toBeNull();
  });

  it("formats a valid ISO string and Date object", () => {
    const iso = "2026-11-15T14:30:00.000Z";
    const fromIso = formatWifiLastTested(iso);
    const fromDate = formatWifiLastTested(new Date(iso));

    expect(fromIso).toBeTruthy();
    expect(fromDate).toBe(fromIso);
  });
});

describe("VenueCard Verified WiFi Speed Tooltip (#11503)", () => {
  const testedAt = "2026-11-15T14:30:00.000Z";
  const expectedDateText = formatWifiLastTested(testedAt) as string;

  beforeEach(() => {
    global.fetch = jest.fn().mockImplementation((url: string) => {
      if (typeof url === "string" && url.includes("/api/venues/enrich")) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              found: true,
              amenities: { wifi: true },
            }),
        });
      }
      return Promise.resolve({
        ok: false,
        json: () => Promise.resolve({}),
      });
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it("shows speed and last-tested timestamp on mouse hover for the WiFi Verified badge", async () => {
    const venue = {
      id: "v-wifi-hover",
      name: "Signal Roasters",
      address: "10 Fiber Lane",
      wifiSpeed: 185,
      wifiLastTestedAt: testedAt,
      position: { lat: 12.9716, lng: 77.5946 },
    };

    render(<VenueCard venue={venue} />);

    const badge = await screen.findByTestId("wifi-verified-badge");
    expect(
      screen.queryByTestId("wifi-verified-tooltip"),
    ).not.toBeInTheDocument();

    fireEvent.mouseEnter(badge);

    const tooltip = screen.getByTestId("wifi-verified-tooltip");
    expect(tooltip).toBeInTheDocument();
    expect(tooltip).toHaveAttribute("role", "tooltip");
    expect(badge).toHaveAttribute("aria-describedby", tooltip.id);
    expect(tooltip).toHaveTextContent("185 Mbps");
    expect(tooltip).toHaveTextContent(expectedDateText);

    fireEvent.mouseLeave(badge);
    expect(
      screen.queryByTestId("wifi-verified-tooltip"),
    ).not.toBeInTheDocument();
    expect(badge).not.toHaveAttribute("aria-describedby");
  });

  it("shows tooltip on keyboard focus, hides on blur and Escape", async () => {
    const venue = {
      id: "v-wifi-kb",
      name: "Keyboard Lounge",
      address: "22 Tab St",
      position: { lat: 12.9716, lng: 77.5946 },
      amenities: {
        wifiSpeed: 95,
        wifiLastTestedAt: testedAt,
      },
    };

    render(<VenueCard venue={venue} />);

    const badge = await screen.findByTestId("wifi-verified-badge");
    expect(badge).toHaveAttribute("tabIndex", "0");

    fireEvent.focus(badge);
    const tooltip = screen.getByTestId("wifi-verified-tooltip");
    expect(tooltip).toBeInTheDocument();
    expect(tooltip).toHaveTextContent("95 Mbps");
    expect(tooltip).toHaveTextContent(expectedDateText);

    fireEvent.keyDown(badge, { key: "Escape" });
    expect(
      screen.queryByTestId("wifi-verified-tooltip"),
    ).not.toBeInTheDocument();

    fireEvent.focus(badge);
    expect(screen.getByTestId("wifi-verified-tooltip")).toBeInTheDocument();

    fireEvent.blur(badge);
    expect(
      screen.queryByTestId("wifi-verified-tooltip"),
    ).not.toBeInTheDocument();
  });

  it("handles missing speed and timestamp gracefully without inventing values", async () => {
    const venue = {
      id: "v-wifi-missing",
      name: "Unknown Speed Cafe",
      address: "1 Mystery Rd",
      position: { lat: 12.9716, lng: 77.5946 },
    };

    render(<VenueCard venue={venue} />);

    const badge = await screen.findByTestId("wifi-verified-badge");
    fireEvent.mouseEnter(badge);

    const tooltip = screen.getByTestId("wifi-verified-tooltip");
    expect(tooltip).toHaveTextContent("Speed unavailable");
    expect(tooltip).toHaveTextContent("Not available");
    expect(tooltip).not.toHaveTextContent(/\d+\s*Mbps/);
  });

  it("shows tooltip on the Gigabit Verified badge with exact speed and timestamp", async () => {
    const venue = {
      id: "v-gigabit-tooltip",
      name: "Fiber Hub",
      address: "99 Gigabit Blvd",
      wifiSpeed: 320,
      wifiLastTestedAt: testedAt,
      position: { lat: 12.9716, lng: 77.5946 },
    };

    render(<VenueCard venue={venue} />);

    await waitFor(() => {
      expect(screen.getByTestId("gigabit-verified-badge")).toBeInTheDocument();
    });

    const badge = screen.getByTestId("gigabit-verified-badge");
    expect(badge).toHaveAttribute("tabIndex", "0");

    fireEvent.focus(badge);
    const tooltip = screen.getByTestId("gigabit-verified-tooltip");
    expect(tooltip).toHaveAttribute("role", "tooltip");
    expect(badge).toHaveAttribute("aria-describedby", tooltip.id);
    expect(tooltip).toHaveTextContent("320 Mbps");
    expect(tooltip).toHaveTextContent(expectedDateText);
  });
});
