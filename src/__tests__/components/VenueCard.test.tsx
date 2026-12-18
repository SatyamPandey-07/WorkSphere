import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { VenueCard } from "@/components/venue/VenueCard";

describe("VenueCard accessibility and actions", () => {
  const mockVenue = {
    id: "v-101",
    name: "CoWork Space Bandra",
    description: "Quiet workspace with high-speed internet.",
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it("renders accessible bookmark, favorite, and share actions", () => {
    render(<VenueCard venue={mockVenue} />);
    expect(screen.getByRole("button", { name: `Bookmark ${mockVenue.name}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Favorite ${mockVenue.name}` })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: `Share ${mockVenue.name}` })).toBeInTheDocument();
  });

  it("applies visible keyboard focus styles", () => {
    render(<VenueCard venue={mockVenue} />);
    const bookmark = screen.getByRole("button", { name: `Bookmark ${mockVenue.name}` });
    expect(bookmark).toHaveClass("focus-visible:ring-blue-500");
    expect(bookmark).toHaveClass("focus-visible:ring-offset-zinc-900");
  });

  it("calls the bookmark handler with the venue id", async () => {
    const onBookmark = jest.fn();
    render(<VenueCard venue={mockVenue} onBookmark={onBookmark} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: `Bookmark ${mockVenue.name}` }));
    });
    expect(onBookmark).toHaveBeenCalledWith(mockVenue.id);
  });

  it("renders and invokes the booking action only when a handler is provided", () => {
    const { rerender } = render(<VenueCard venue={mockVenue} />);
    const bookingName = `Instant booking for ${mockVenue.name}`;
    expect(screen.queryByRole("button", { name: bookingName })).not.toBeInTheDocument();
    const onBook = jest.fn();
    rerender(<VenueCard venue={mockVenue} onBook={onBook} />);
    fireEvent.click(screen.getByRole("button", { name: bookingName }));
    expect(onBook).toHaveBeenCalledWith(mockVenue.id);
  });

  it("shows the booking tooltip on keyboard focus", () => {
    jest.useFakeTimers();
    render(<VenueCard venue={mockVenue} onBook={jest.fn()} />);
    const booking = screen.getByRole("button", { name: `Instant booking for ${mockVenue.name}` });
    expect(booking).toHaveAttribute("aria-keyshortcuts", "B");
    act(() => booking.focus());
    act(() => jest.advanceTimersByTime(200));
    expect(screen.getByRole("tooltip")).toHaveTextContent("Instant booking");
    act(() => booking.blur());
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("supports disabling the booking hotkey hint", () => {
    render(<VenueCard venue={mockVenue} onBook={jest.fn()} bookingHotkey={null} />);
    expect(screen.getByRole("button", { name: `Instant booking for ${mockVenue.name}` })).not.toHaveAttribute("aria-keyshortcuts");
  });
});
