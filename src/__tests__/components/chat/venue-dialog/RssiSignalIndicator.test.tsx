import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import {
  RssiSignalIndicator,
  classifyRssiSignal,
} from "@/components/chat/venue-dialog/VenueNoiseSection";

jest.mock("next/dynamic", () => () => {
  const DynamicMock = () => <div />;
  DynamicMock.displayName = "DynamicMock";
  return DynamicMock;
});
jest.mock("@/components/chat/RatingDistribution", () => ({
  RatingDistribution: () => <div />,
}));
jest.mock("@/components/noise/NoiseReportingWidget", () => ({
  NoiseReportingWidget: () => <div />,
}));
jest.mock("@/components/noise/AmbientNoiseSpectrumVisualizer", () => ({
  AmbientNoiseSpectrumVisualizer: () => <div />,
}));
jest.mock("@/components/audio/AudioEqualizer", () => ({
  AudioEqualizer: () => <div />,
}));
jest.mock("@/components/noise/AmbientNoiseTrendGraph", () => ({
  AmbientNoiseTrendGraph: () => <div />,
}));
jest.mock("@/components/venues/HourlyCrowdForecast", () => ({
  HourlyCrowdForecast: () => <div />,
}));
jest.mock("@/components/audio/NoiseSpectrogram", () => ({
  NoiseSpectrogram: () => <div />,
}));

describe("RssiSignalIndicator (#9724)", () => {
  it("categorizes Excellent (> -55 dBm), Good (-68..-55), Fair (-80..-69), and Poor (< -80) tiers accurately", () => {
    expect(classifyRssiSignal(-48).tier).toBe("Excellent");
    expect(classifyRssiSignal(-48).bars).toBe(4);
    expect(classifyRssiSignal(-48).barColorClass).toContain("emerald");

    expect(classifyRssiSignal(-62).tier).toBe("Good");
    expect(classifyRssiSignal(-62).bars).toBe(3);
    expect(classifyRssiSignal(-62).barColorClass).toContain("lime");

    expect(classifyRssiSignal(-70).tier).toBe("Fair");
    expect(classifyRssiSignal(-70).bars).toBe(2);
    expect(classifyRssiSignal(-70).barColorClass).toContain("amber");

    expect(classifyRssiSignal(-85).tier).toBe("Poor");
    expect(classifyRssiSignal(-85).bars).toBe(1);
    expect(classifyRssiSignal(-85).barColorClass).toContain("red");
  });

  it("handles missing, NaN, Infinity, and extreme dBm values safely", () => {
    expect(classifyRssiSignal(null)).toMatchObject({
      tier: "Unavailable",
      clampedDbm: null,
      bars: 0,
    });
    expect(classifyRssiSignal(undefined)).toMatchObject({
      tier: "Unavailable",
      clampedDbm: null,
      bars: 0,
    });
    expect(classifyRssiSignal(Number.NaN)).toMatchObject({
      tier: "Unavailable",
      clampedDbm: null,
      bars: 0,
    });
    expect(classifyRssiSignal(Number.POSITIVE_INFINITY)).toMatchObject({
      tier: "Unavailable",
      clampedDbm: null,
      bars: 0,
    });

    // Extreme low clamps to -100 dBm (Poor, 1 bar)
    expect(classifyRssiSignal(-180)).toMatchObject({
      tier: "Poor",
      clampedDbm: -100,
      bars: 1,
    });

    // Extreme high clamps to -30 dBm (Excellent, 4 bars)
    expect(classifyRssiSignal(10)).toMatchObject({
      tier: "Excellent",
      clampedDbm: -30,
      bars: 4,
    });
  });

  it("renders accessible aria-labels, visual bars, and throughput tooltip for video calls and code compilation", () => {
    render(<RssiSignalIndicator rssiDbm={-50} />);

    expect(screen.getByTestId("rssi-tier-badge")).toHaveTextContent(
      "Excellent",
    );
    expect(screen.getByTestId("rssi-dbm-readout")).toHaveTextContent(
      "-50 dBm measured coverage",
    );

    const bars = screen.getByTestId("rssi-signal-bars");
    expect(bars).toHaveAttribute("role", "img");
    expect(bars).toHaveAttribute(
      "aria-label",
      "WiFi signal strength: Excellent (-50 dBm, 4 of 4 bars)",
    );
    expect(screen.getByTestId("rssi-bar-4")).toHaveAttribute(
      "data-active",
      "true",
    );

    const trigger = screen.getByTestId("rssi-tooltip-trigger");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const tooltip = screen.getByTestId("rssi-throughput-tooltip");
    expect(tooltip).toHaveAttribute("role", "tooltip");
    expect(tooltip).toHaveTextContent(/Video Calls:/i);
    expect(tooltip).toHaveTextContent(/Code Compilation & Sync:/i);
  });

  it("renders Unavailable fallback cleanly when rssiDbm is missing", () => {
    render(<RssiSignalIndicator rssiDbm={null} />);

    expect(screen.getByTestId("rssi-tier-badge")).toHaveTextContent(
      "Unavailable",
    );
    expect(screen.getByTestId("rssi-signal-bars")).toHaveAttribute(
      "aria-label",
      "WiFi signal strength: Unavailable",
    );
    expect(screen.getByTestId("rssi-bar-1")).toHaveAttribute(
      "data-active",
      "false",
    );
  });
});
