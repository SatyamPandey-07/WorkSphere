import React from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom";
import { VenueSearchInput } from "@/components/search/VenueSearchInput";
import {
  escapeRegExp,
  createSafeSearchRegex,
  splitHighlightSegments,
} from "@/lib/search/venueSearchSanitizer";

const ALL_REGEX_METACHARACTERS = [
  ".",
  "*",
  "+",
  "?",
  "^",
  "$",
  "{",
  "}",
  "(",
  ")",
  "|",
  "[",
  "]",
  "\\",
];

describe("VenueSearchInput & venueSearchSanitizer regex escaping (#9730)", () => {
  it("escapes every ECMAScript regex metacharacter without throwing", () => {
    for (const ch of ALL_REGEX_METACHARACTERS) {
      const escaped = escapeRegExp(ch);
      expect(escaped).toBe(`\\${ch}`);
      expect(() => new RegExp(escaped)).not.toThrow();
      const regex = createSafeSearchRegex(ch);
      expect(regex).toBeInstanceOf(RegExp);
      expect(`prefix ${ch} suffix`.match(regex!)).toEqual([ch]);
    }
  });

  it("handles non-string and empty inputs safely in escapeRegExp and createSafeSearchRegex", () => {
    expect(escapeRegExp(null)).toBe("");
    expect(escapeRegExp(undefined)).toBe("");
    expect(escapeRegExp("")).toBe("");
    expect(createSafeSearchRegex("")).toBeNull();
    expect(createSafeSearchRegex("   ")).toBeNull();
    expect(createSafeSearchRegex(123)).toBeNull();
  });

  it("highlights prefix, middle, and metacharacter matches accurately via splitHighlightSegments", () => {
    const prefixSegments = splitHighlightSegments("cafe (quiet)", "cafe (");
    expect(prefixSegments).toEqual([
      { text: "cafe (", isMatch: true },
      { text: "quiet)", isMatch: false },
    ]);

    const middleSegments = splitHighlightSegments(
      "Coworking [24*7] + Fiber",
      "[24*7]",
    );
    expect(middleSegments).toEqual([
      { text: "Coworking ", isMatch: false },
      { text: "[24*7]", isMatch: true },
      { text: " + Fiber", isMatch: false },
    ]);
  });

  it("renders VenueSearchInput dropdown and highlights matches when typing special regex characters", () => {
    const onChange = jest.fn();
    const { container } = render(
      <VenueSearchInput
        value="cafe ("
        onChange={onChange}
        historyItems={["cafe (quiet)", "espresso [24*7] + wifi"]}
      />,
    );

    const input = screen.getByTestId("venue-search-input");
    fireEvent.focus(input);

    const dropdown = screen.getByTestId("venue-search-history-dropdown");
    expect(dropdown).toBeInTheDocument();

    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveTextContent("cafe (");

    // Typing additional metacharacters should not throw
    for (const query of ["[", "*", "+", "(", "\\", "^$?{}|"]) {
      fireEvent.change(input, { target: { value: query } });
      expect(onChange).toHaveBeenCalledWith(query);
    }
  });
});
