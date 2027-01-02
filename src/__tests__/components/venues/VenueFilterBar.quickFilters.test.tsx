import { fireEvent, render, screen } from "@testing-library/react";
import { VenueFilterBar } from "@/components/venues/VenueFilterBar";

describe.each([
  ["Pets Allowed", "petsAllowed"],
  ["Open 24 Hours", "open24Hours"],
])("%s pill", (name, key) => {
  it("restores its state from the URL and removes it when toggled off", () => {
    const onChange = jest.fn();
    render(
      <VenueFilterBar
        existingSearchParams={`${key}=true`}
        onQueryParamsChange={onChange}
        showRadiusFilter={false}
      />,
    );
    const pill = screen.getByRole("button", { name });
    expect(pill).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(pill);

    expect(pill).toHaveAttribute("aria-pressed", "false");
    expect(new URLSearchParams(onChange.mock.lastCall?.[0]).has(key)).toBe(
      false,
    );
  });

  it("reports toggles to the parent", () => {
    const onToggle = jest.fn();
    render(<VenueFilterBar onToggleFilter={onToggle} />);

    fireEvent.click(screen.getByRole("button", { name }));

    expect(onToggle).toHaveBeenCalledWith(key, true);
  });
});
