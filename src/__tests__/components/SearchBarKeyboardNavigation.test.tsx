import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { SearchBar } from "@/components/venues/SearchBar";
import { saveVenueSearchQuery } from "@/lib/venueSearchHistory";

const VENUES = [
  { id: "a", name: "Blue Tokai" },
  { id: "b", name: "Third Wave" },
  { id: "c", name: "Subko" },
];

describe("SearchBar keyboard navigation (#11677)", () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    jest.useFakeTimers();
    window.localStorage.clear();
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ venues: VENUES }),
    });
  });

  afterEach(async () => {
    await act(async () => {
      jest.runOnlyPendingTimers();
    });
    jest.useRealTimers();
    global.fetch = originalFetch;
  });

  const input = () => screen.getByTestId("search-bar-input");
  const press = (key: string, init: Record<string, unknown> = {}) =>
    fireEvent.keyDown(input(), { key, ...init });

  // Each test passes its own query so the module-level result cache is not shared
  const type = async (value: string) => {
    fireEvent.focus(input());
    fireEvent.change(input(), { target: { value } });
    await act(async () => {
      await jest.advanceTimersByTimeAsync(1000);
    });
  };

  const expectActive = (index: number) => {
    const options = screen.getAllByRole("option");
    expect(input()).toHaveAttribute("aria-activedescendant", options[index].id);
    options.forEach((option, i) =>
      expect(option).toHaveAttribute("aria-selected", String(i === index)),
    );
  };

  it("moves through the results with ArrowDown and ArrowUp, wrapping around", async () => {
    render(<SearchBar />);
    await type("wrap");
    expect(input()).not.toHaveAttribute("aria-activedescendant");

    press("ArrowDown");
    expectActive(0);
    press("ArrowUp");
    expectActive(2);
    press("ArrowDown");
    expectActive(0);
  });

  it("selects the highlighted venue with Enter", async () => {
    const onSelect = jest.fn();
    render(<SearchBar onSelect={onSelect} />);
    await type("select");

    press("ArrowDown");
    press("ArrowDown");
    press("Enter");

    expect(onSelect).toHaveBeenCalledWith(VENUES[1]);
    expect(input()).toHaveValue("Third Wave");
    expect(input()).toHaveAttribute("aria-expanded", "false");
    expect(input()).not.toHaveAttribute("aria-activedescendant");
  });

  it("submits the typed query with Enter when nothing is highlighted", async () => {
    const onSelect = jest.fn();
    const onSearch = jest.fn();
    render(<SearchBar onSelect={onSelect} onSearch={onSearch} />);
    await type("plain");

    press("Enter");

    expect(onSearch).toHaveBeenCalledWith("plain");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("clears the highlight when the query changes", async () => {
    render(<SearchBar />);
    await type("before");
    press("ArrowDown");

    fireEvent.change(input(), { target: { value: "before2" } });

    expect(input()).not.toHaveAttribute("aria-activedescendant");
  });

  it("ignores arrow keys while an input method is composing", async () => {
    render(<SearchBar />);
    await type("compose");

    press("ArrowDown", { isComposing: true });

    expect(input()).not.toHaveAttribute("aria-activedescendant");
  });

  it("points aria-activedescendant at the highlighted recent search", () => {
    saveVenueSearchQuery("library");
    saveVenueSearchQuery("cafe");
    render(<SearchBar />);
    fireEvent.focus(input());

    press("ArrowDown");

    const [first] = screen.getAllByRole("gridcell");
    expect(first).toHaveTextContent("cafe");
    expect(first).toHaveAttribute("aria-selected", "true");
    expect(input()).toHaveAttribute("aria-activedescendant", first.id);

    press("Enter");

    expect(input()).toHaveValue("cafe");
    expect(input()).not.toHaveAttribute("aria-activedescendant");
  });
});
