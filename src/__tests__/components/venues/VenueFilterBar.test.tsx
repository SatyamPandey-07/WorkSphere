import React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { VenueFilterBar } from "@/components/venues/VenueFilterBar";

describe("VenueFilterBar", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("advertises shortcuts, focuses search and clears the query", () => {
    const onSearch = jest.fn();
    render(<VenueFilterBar onSearch={onSearch} searchQuery="Downtown" />);
    const input = screen.getByRole("searchbox", { name: "Search venues" });
    const clear = screen.getByRole("button", { name: "Clear venue search" });
    expect(input).toHaveAttribute("aria-keyshortcuts", "/");
    expect(clear).toHaveAttribute("aria-keyshortcuts", "Escape");
    expect(screen.getByText("/")).toBeVisible();
    expect(screen.getByText("Esc")).toBeVisible();
    fireEvent.keyDown(document, { key: "/" });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input).toHaveValue("");
    expect(onSearch).toHaveBeenCalledWith("");
    fireEvent.change(input, { target: { value: " Market Street " } });
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    expect(onSearch).toHaveBeenLastCalledWith("Market Street");
    fireEvent.click(clear);
    expect(onSearch).toHaveBeenLastCalledWith("");
    expect(input).toHaveFocus();
  });

  it("leaves editing, modified shortcuts and composition alone", () => {
    const { unmount } = render(
      <>
        <textarea />
        <VenueFilterBar onSearch={jest.fn()} />
      </>,
    );
    const editor = screen.getByRole("textbox");
    editor.focus();
    fireEvent.keyDown(editor, { key: "/" });
    fireEvent.keyDown(document, { key: "/", ctrlKey: true });
    fireEvent.keyDown(document, { key: "/", isComposing: true });
    expect(editor).toHaveFocus();
    unmount();
    expect(fireEvent.keyDown(document, { key: "/" })).toBe(true);
  });

  it("switches between all supported venue categories", () => {
    const onSelectCategory = jest.fn();
    const onQueryParamsChange = jest.fn();
    const { rerender } = render(
      <VenueFilterBar
        selectedCategory="all"
        onSelectCategory={onSelectCategory}
        existingSearchParams="q=workspace"
        onQueryParamsChange={onQueryParamsChange}
        showRadiusFilter={false}
      />,
    );

    const categories = [
      { id: "all", label: "All" },
      { id: "cafe", label: "Cafes" },
      { id: "coworking", label: "Coworking" },
      { id: "library", label: "Libraries" },
    ];
    for (const { id, label } of categories) {
      const categoryChip = screen.getByRole("button", { name: label });
      fireEvent.click(categoryChip);

      expect(onSelectCategory).toHaveBeenLastCalledWith(id);
      expect(onQueryParamsChange).toHaveBeenLastCalledWith(
        id === "all" ? "q=workspace" : `q=workspace&category=${id}`,
      );

      rerender(
        <VenueFilterBar
          selectedCategory={id}
          onSelectCategory={onSelectCategory}
          existingSearchParams="q=workspace"
          onQueryParamsChange={onQueryParamsChange}
          showRadiusFilter={false}
        />,
      );
      expect(screen.getByRole("button", { name: label })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    }

    expect(onSelectCategory.mock.calls).toEqual(
      categories.map(({ id }) => [id]),
    );
  });

  it("reports amenity activation and deactivation through the callback", () => {
    const onToggleFilter = jest.fn();
    render(<VenueFilterBar onToggleFilter={onToggleFilter} />);

    const petFriendlyChip = screen.getByRole("button", {
      name: "Pet Friendly",
    });
    fireEvent.click(petFriendlyChip);
    fireEvent.click(petFriendlyChip);

    expect(onToggleFilter.mock.calls).toEqual([
      ["dogFriendly", true],
      ["dogFriendly", false],
    ]);
  });

  it("restores category selection from the query when uncontrolled", () => {
    render(
      <VenueFilterBar
        existingSearchParams="category=cafe"
        showRadiusFilter={false}
      />,
    );

    expect(screen.getByRole("button", { name: "Cafes" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("preserves amenity selection when changing category", () => {
    const onQueryParamsChange = jest.fn();
    const { rerender } = render(
      <VenueFilterBar
        existingSearchParams="q=workspace"
        onQueryParamsChange={onQueryParamsChange}
        showRadiusFilter={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Pet Friendly" }));
    const params = onQueryParamsChange.mock.lastCall?.[0];
    rerender(
      <VenueFilterBar
        existingSearchParams={params}
        onQueryParamsChange={onQueryParamsChange}
        showRadiusFilter={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Cafes" }));

    const updatedParams = new URLSearchParams(
      onQueryParamsChange.mock.lastCall?.[0],
    );
    expect(updatedParams.get("q")).toBe("workspace");
    expect(updatedParams.get("amenities")).toBe("dogFriendly");
    expect(updatedParams.get("category")).toBe("cafe");
    expect(updatedParams.get("dogFriendly")).toBe("true");
  });

  it("preserves category selection when toggling an amenity", () => {
    const onQueryParamsChange = jest.fn();
    const { rerender } = render(
      <VenueFilterBar
        existingSearchParams="q=workspace"
        onQueryParamsChange={onQueryParamsChange}
        showRadiusFilter={false}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Cafes" }));
    const params = onQueryParamsChange.mock.lastCall?.[0];
    rerender(
      <VenueFilterBar
        existingSearchParams={params}
        onQueryParamsChange={onQueryParamsChange}
        showRadiusFilter={false}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Pet Friendly" }));

    const updatedParams = new URLSearchParams(
      onQueryParamsChange.mock.lastCall?.[0],
    );
    expect(updatedParams.get("q")).toBe("workspace");
    expect(updatedParams.get("amenities")).toBe("dogFriendly");
    expect(updatedParams.get("category")).toBe("cafe");
    expect(updatedParams.get("dogFriendly")).toBe("true");
  });

  it("announces the result count after the debounce interval", () => {
    const { rerender } = render(
      <VenueFilterBar resultCount={3} announcementDebounceMs={100} />,
    );

    rerender(
      <VenueFilterBar
        resultCount={3}
        announcementDebounceMs={100}
        searchQuery="cafe"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("");

    act(() => {
      jest.advanceTimersByTime(100);
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "3 venues match the selected filters.",
    );
  });

  it("announces when no venues match", () => {
    const { rerender } = render(<VenueFilterBar resultCount={1} />);
    rerender(<VenueFilterBar resultCount={0} />);

    act(() => {
      jest.advanceTimersByTime(200);
    });

    expect(screen.getByRole("status")).toHaveTextContent(
      "No venues match the selected filters.",
    );
  });

  it("toggles amenity chips, updates aria-pressed, and preserves existing query params", () => {
    const onQueryParamsChange = jest.fn();
    render(
      <VenueFilterBar
        existingSearchParams="q=Bandra&sort=rating"
        onQueryParamsChange={onQueryParamsChange}
      />,
    );

    const petChip = screen.getByTestId("venue-filter-chip-dogFriendly");
    expect(petChip).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(petChip);
    expect(petChip).toHaveAttribute("aria-pressed", "true");
    expect(onQueryParamsChange).toHaveBeenCalledWith(
      "q=Bandra&sort=rating&amenities=dogFriendly&dogFriendly=true",
    );

    act(() => {
      jest.advanceTimersByTime(250);
    });

    expect(screen.getByTestId("venue-filter-live-region").textContent).toBe(
      "1 amenity filter active.",
    );
  });

  it("renders standing desks and external monitors filter chips (#9759)", () => {
    const onQueryParamsChange = jest.fn();
    render(
      <VenueFilterBar
        existingSearchParams="q=Pune"
        onQueryParamsChange={onQueryParamsChange}
      />,
    );

    const standingDeskChip = screen.getByTestId(
      "venue-filter-chip-standing_desks",
    );
    expect(standingDeskChip).toBeInTheDocument();
    expect(standingDeskChip).toHaveTextContent("Standing Desk");
    expect(standingDeskChip).toHaveAttribute("aria-pressed", "false");

    const monitorChip = screen.getByTestId(
      "venue-filter-chip-external_monitors",
    );
    expect(monitorChip).toBeInTheDocument();
    expect(monitorChip).toHaveTextContent("External Monitor (4K/USB-C)");
    expect(monitorChip).toHaveAttribute("aria-pressed", "false");

    // Toggle standing desks
    fireEvent.click(standingDeskChip);
    expect(standingDeskChip).toHaveAttribute("aria-pressed", "true");
    expect(onQueryParamsChange).toHaveBeenCalledWith(
      "q=Pune&amenities=standing_desks&standing_desks=true",
    );

    // Toggle external monitors
    fireEvent.click(monitorChip);
    expect(monitorChip).toHaveAttribute("aria-pressed", "true");
    expect(onQueryParamsChange).toHaveBeenCalledWith(
      "q=Pune&amenities=standing_desks%2Cexternal_monitors&standing_desks=true&external_monitors=true",
    );
  });

  it("renders and toggles vegan options and pet friendly amenity chips with keyboard support (#9882)", () => {
    const onQueryParamsChange = jest.fn();
    render(
      <VenueFilterBar
        existingSearchParams="q=Goa"
        onQueryParamsChange={onQueryParamsChange}
      />,
    );

    const veganChip = screen.getByTestId("venue-filter-chip-veganOptions");
    expect(veganChip).toBeInTheDocument();
    expect(veganChip).toHaveTextContent("Vegan Options");
    expect(veganChip).toHaveAttribute("aria-pressed", "false");

    const petChip = screen.getByTestId("venue-filter-chip-dogFriendly");
    expect(petChip).toBeInTheDocument();
    expect(petChip).toHaveTextContent("Pet Friendly");
    expect(petChip).toHaveAttribute("aria-pressed", "false");

    // Toggle Vegan Options with Space key
    fireEvent.keyDown(veganChip, { key: " " });
    expect(veganChip).toHaveAttribute("aria-pressed", "true");
    expect(onQueryParamsChange).toHaveBeenCalledWith(
      "q=Goa&amenities=veganOptions&veganOptions=true",
    );

    // Toggle Pet Friendly with Enter key
    fireEvent.keyDown(petChip, { key: "Enter" });
    expect(petChip).toHaveAttribute("aria-pressed", "true");
    expect(onQueryParamsChange).toHaveBeenCalledWith(
      "q=Goa&amenities=veganOptions%2CdogFriendly&dogFriendly=true&veganOptions=true",
    );
  });

  it("renders radius dropdown with default 5km and updates localStorage and callbacks on selection (#9890)", () => {
    localStorage.clear();
    const onRadiusChange = jest.fn();

    render(<VenueFilterBar onRadiusChange={onRadiusChange} />);

    const select = screen.getByTestId(
      "venue-filter-radius-select",
    ) as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe("5");

    fireEvent.change(select, { target: { value: "10" } });
    expect(select.value).toBe("10");
    expect(localStorage.getItem("worksphere_search_radius")).toBe("10");
    expect(onRadiusChange).toHaveBeenCalledWith(10);
  });

  it("restores valid saved radius preference from localStorage on mount (#9890)", () => {
    localStorage.setItem("worksphere_search_radius", "25");

    render(<VenueFilterBar />);

    const select = screen.getByTestId(
      "venue-filter-radius-select",
    ) as HTMLSelectElement;
    expect(select.value).toBe("25");
  });

  it('renders "ÃƒÂ¢Ã…Â¡Ã‚Â¡ 100+ Mbps" toggle chip and applies minWifiSpeed=100 query parameter (#9893)', () => {
    const onQueryParamsChange = jest.fn();
    render(
      <VenueFilterBar
        existingSearchParams="q=Mumbai"
        onQueryParamsChange={onQueryParamsChange}
      />,
    );

    const wifiChip = screen.getByTestId("venue-filter-chip-lightning_wifi");
    expect(wifiChip).toBeInTheDocument();
    expect(wifiChip).toHaveTextContent("100+ Mbps");
    expect(wifiChip).toHaveAttribute("aria-pressed", "false");

    // Toggle on
    fireEvent.click(wifiChip);
    expect(wifiChip).toHaveAttribute("aria-pressed", "true");
    expect(onQueryParamsChange).toHaveBeenCalledWith(
      "q=Mumbai&amenities=lightning_wifi&minWifiSpeed=100",
    );

    // Toggle off
    fireEvent.click(wifiChip);
    expect(wifiChip).toHaveAttribute("aria-pressed", "false");
    expect(onQueryParamsChange).toHaveBeenCalledWith("q=Mumbai");
  });

  it('initializes "ÃƒÂ¢Ã…Â¡Ã‚Â¡ 100+ Mbps" chip as active when minWifiSpeed=100 is present in search params (#9893)', () => {
    render(<VenueFilterBar existingSearchParams="minWifiSpeed=100" />);

    const wifiChip = screen.getByTestId("venue-filter-chip-lightning_wifi");
    expect(wifiChip).toBeInTheDocument();
    expect(wifiChip).toHaveAttribute("aria-pressed", "true");
  });

  it("renders unique amenity filter chips without duplicate Standing Desk or External Monitor pills", () => {
    render(<VenueFilterBar />);

    const standingDeskButtons = screen.getAllByText(/^Standing Desk$/i);
    expect(standingDeskButtons).toHaveLength(1);

    const monitorButtons = screen.getAllByText(/External Monitor/i);
    expect(monitorButtons).toHaveLength(1);
  });

  it("preserves existing or unsynced search query when toggling filter chips before searchQuery prop catches up (#9961)", () => {
    const onQueryParamsChange = jest.fn();
    render(
      <VenueFilterBar
        searchQuery=""
        existingSearchParams="q=Third+Wave"
        onQueryParamsChange={onQueryParamsChange}
        showRadiusFilter={false}
      />,
    );

    fireEvent.click(screen.getByTestId("venue-filter-chip-dogFriendly"));

    const paramsAfterChip = new URLSearchParams(
      onQueryParamsChange.mock.lastCall?.[0],
    );
    expect(paramsAfterChip.get("q")).toBe("Third Wave");
    expect(paramsAfterChip.get("amenities")).toBe("dogFriendly");
    expect(paramsAfterChip.get("dogFriendly")).toBe("true");
  });

  it("preserves typed search input before debounce finishes and composes rapid chip toggles (#9961)", () => {
    const onQueryParamsChange = jest.fn();
    render(
      <VenueFilterBar
        searchQuery=""
        onSearch={jest.fn()}
        onQueryParamsChange={onQueryParamsChange}
        showRadiusFilter={false}
      />,
    );

    const searchInput = screen.getByRole("searchbox", {
      name: "Search venues",
    }) as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: "Third Wave" } });

    fireEvent.click(screen.getByTestId("venue-filter-chip-dogFriendly"));
    fireEvent.click(screen.getByTestId("venue-category-chip-cafe"));

    const params = new URLSearchParams(onQueryParamsChange.mock.lastCall?.[0]);
    expect(params.get("q")).toBe("Third Wave");
    expect(params.get("category")).toBe("cafe");
    expect(params.get("amenities")).toBe("dogFriendly");
    expect(params.get("dogFriendly")).toBe("true");
  });
});
