import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import DynamicErgonomicCoach from "@/components/wellness/DynamicErgonomicCoach";

jest.mock("@/lib/audio/ErgonomicChimeSynthesizer", () => ({
  ErgonomicChimeSynthesizer: jest.fn().mockImplementation(() => ({
    playChime: jest.fn().mockResolvedValue(undefined),
    playGentleChime: jest.fn().mockResolvedValue(undefined),
    prepare: jest.fn().mockResolvedValue(undefined),
    dispose: jest.fn().mockResolvedValue(undefined),
  })),
}));

describe("DynamicErgonomicCoach rendering (#7901)", () => {
  it("renders the default coach tab with the live sit-stand ratio", () => {
    render(<DynamicErgonomicCoach />);
    expect(screen.getByText("Sit-Stand Ratio:")).toBeInTheDocument();
  });

  it("opens the sit/stand ratio analytics tab", () => {
    render(<DynamicErgonomicCoach />);

    fireEvent.click(screen.getByText("Open Weekly Summary Analytics"));

    expect(screen.getByTestId("sit-stand-ratio-analytics")).toBeInTheDocument();
  });
});

describe("DynamicErgonomicCoach focus interval presets (#11430)", () => {
  it("renders the 25m Pomodoro, 50m Deep Work, and 90m Ultradian preset buttons", () => {
    render(<DynamicErgonomicCoach />);

    expect(
      screen.getByRole("button", { name: /25m\s*Pomodoro/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /50m\s*Deep Work/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /90m\s*Ultradian/i }),
    ).toBeInTheDocument();
  });

  it.each([
    ["Pomodoro", 25],
    ["Deep Work", 50],
    ["Ultradian", 90],
  ])(
    "applies the %s preset (%im) to the focus duration and countdown",
    (label, minutes) => {
      render(<DynamicErgonomicCoach />);

      const presetButton = screen.getByRole("button", {
        name: new RegExp(`${minutes}m\\s*${label}`, "i"),
      });
      fireEvent.click(presetButton);

      expect(presetButton).toHaveAttribute("aria-pressed", "true");
      expect(screen.getByLabelText("Focus duration in minutes")).toHaveValue(
        String(minutes),
      );
      expect(
        screen.getByText(`${minutes}:00`, { selector: "[role='timer']" }),
      ).toBeInTheDocument();
    },
  );

  it("marks the current focus interval preset as pressed by default", () => {
    render(<DynamicErgonomicCoach />);

    expect(
      screen.getByRole("button", { name: /25m\s*Pomodoro/i }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByRole("button", { name: /50m\s*Deep Work/i }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("disables preset buttons while the focus timer is running", () => {
    render(<DynamicErgonomicCoach />);

    fireEvent.click(screen.getByRole("button", { name: /start timer/i }));

    expect(
      screen.getByRole("button", { name: /25m\s*Pomodoro/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /50m\s*Deep Work/i }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: /90m\s*Ultradian/i }),
    ).toBeDisabled();
  });
});
