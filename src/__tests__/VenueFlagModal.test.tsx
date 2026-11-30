import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import {
  VenueFlagModal,
  FLAG_DETAILS_MAX_LENGTH,
  FLAG_DETAILS_WARN_THRESHOLD,
} from "@/lib/venues/VenueFlagModal";

describe("VenueFlagModal", () => {
  const defaultProps = {
    isOpen: true,
    onClose: jest.fn(),
    venueId: "venue-123",
    venueName: "Focus Hub",
    onSubmit: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("renders initial live character counter at 0 / 500 with neutral styling", () => {
    render(<VenueFlagModal {...defaultProps} />);

    const textarea = screen.getByTestId("venue-flag-details");
    const counter = screen.getByTestId("venue-flag-char-counter");
    const announcement = screen.getByTestId("venue-flag-limit-announcement");

    expect(textarea).toHaveAttribute(
      "aria-describedby",
      "venue-flag-char-counter",
    );
    expect(counter).toHaveTextContent(`0 / ${FLAG_DETAILS_MAX_LENGTH}`);
    expect(counter).toHaveClass("text-zinc-400");
    expect(counter).not.toHaveClass("text-amber-600");
    expect(announcement).toHaveAttribute("aria-live", "polite");
    expect(announcement).toHaveTextContent("");
  });

  it("updates character counter live as the user types", () => {
    render(<VenueFlagModal {...defaultProps} />);

    const textarea = screen.getByTestId("venue-flag-details");
    const counter = screen.getByTestId("venue-flag-char-counter");

    const sampleText = "a".repeat(120);
    fireEvent.change(textarea, { target: { value: sampleText } });

    expect(counter).toHaveTextContent(`120 / ${FLAG_DETAILS_MAX_LENGTH}`);
    expect(counter).toHaveClass("text-zinc-400");
  });

  it("turns character counter amber when approaching the 500-character limit", () => {
    render(<VenueFlagModal {...defaultProps} />);

    const textarea = screen.getByTestId("venue-flag-details");
    const counter = screen.getByTestId("venue-flag-char-counter");
    const announcement = screen.getByTestId("venue-flag-limit-announcement");

    const nearLimitText = "x".repeat(FLAG_DETAILS_WARN_THRESHOLD);
    fireEvent.change(textarea, { target: { value: nearLimitText } });

    expect(counter).toHaveTextContent(
      `${FLAG_DETAILS_WARN_THRESHOLD} / ${FLAG_DETAILS_MAX_LENGTH}`,
    );
    expect(counter).toHaveClass("text-amber-600", "dark:text-amber-400");
    expect(announcement).toHaveTextContent("");
  });

  it("announces via aria-live='polite' when the 500-character limit is reached", () => {
    render(<VenueFlagModal {...defaultProps} />);

    const textarea = screen.getByTestId("venue-flag-details");
    const counter = screen.getByTestId("venue-flag-char-counter");
    const announcement = screen.getByTestId("venue-flag-limit-announcement");

    const maxText = "m".repeat(FLAG_DETAILS_MAX_LENGTH);
    fireEvent.change(textarea, { target: { value: maxText } });

    expect(counter).toHaveTextContent(
      `${FLAG_DETAILS_MAX_LENGTH} / ${FLAG_DETAILS_MAX_LENGTH}`,
    );
    expect(counter).toHaveClass("text-amber-600");
    expect(announcement).toHaveAttribute("aria-live", "polite");
    expect(announcement).toHaveTextContent(
      `Maximum character limit of ${FLAG_DETAILS_MAX_LENGTH} characters reached.`,
    );
  });

  it("turns counter red, shows error, and announces exceeded limit when over 500 characters", () => {
    render(<VenueFlagModal {...defaultProps} />);

    const textarea = screen.getByTestId("venue-flag-details");
    const counter = screen.getByTestId("venue-flag-char-counter");
    const announcement = screen.getByTestId("venue-flag-limit-announcement");
    const submitBtn = screen.getByTestId("venue-flag-submit");

    const overLimitText = "z".repeat(FLAG_DETAILS_MAX_LENGTH + 5);
    fireEvent.change(textarea, { target: { value: overLimitText } });

    expect(counter).toHaveTextContent(
      `${FLAG_DETAILS_MAX_LENGTH + 5} / ${FLAG_DETAILS_MAX_LENGTH}`,
    );
    expect(counter).toHaveClass("text-red-500");
    expect(announcement).toHaveTextContent(
      `Maximum character limit of ${FLAG_DETAILS_MAX_LENGTH} characters exceeded.`,
    );
    expect(screen.getByTestId("venue-flag-error")).toHaveTextContent(
      "Details cannot exceed 500 characters.",
    );
    expect(submitBtn).toBeDisabled();
  });

  it("submits sanitized flag details when length is valid", async () => {
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(<VenueFlagModal {...defaultProps} onSubmit={onSubmit} />);

    const textarea = screen.getByTestId("venue-flag-details");
    const submitBtn = screen.getByTestId("venue-flag-submit");

    fireEvent.change(textarea, {
      target: { value: "WiFi router has been offline all morning." },
    });

    expect(submitBtn).toBeEnabled();
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        venueId: "venue-123",
        reason: "incorrect_info",
        details: "WiFi router has been offline all morning.",
      });
    });
  });
});
