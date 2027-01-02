import {
  buildQueryStringWithFilters,
  parseFiltersFromSearchParams,
} from "@/hooks/useVenueFilterParams";

const parse = (query: string) =>
  parseFiltersFromSearchParams(new URLSearchParams(query));
const build = (
  query: string,
  updates: Parameters<typeof buildQueryStringWithFilters>[1],
) =>
  new URLSearchParams(
    buildQueryStringWithFilters(new URLSearchParams(query), updates),
  );

describe.each(["petsAllowed", "open24Hours"] as const)("%s filter", (key) => {
  it.each([`${key}=true`, `${key}=1`, `amenities=${key}`])(
    "is read from ?%s",
    (query) => {
      expect(parse(query)[key]).toBe(true);
      expect(parse(query).amenities).toEqual([key]);
    },
  );

  it("is off by default", () => {
    expect(parse("")[key]).toBe(false);
    expect(parse(`${key}=false`)[key]).toBe(false);
  });

  it("is written and removed by a boolean update", () => {
    const on = build("q=cafe", { [key]: true });
    expect(on.get(key)).toBe("true");
    expect(on.get("q")).toBe("cafe");

    const off = build(`q=cafe&${key}=true&amenities=${key},wifi`, {
      [key]: false,
    });
    expect(off.has(key)).toBe(false);
    expect(off.get("amenities")).toBe("wifi");
  });

  it("is written and removed by an amenities update", () => {
    const on = build("", { amenities: ["wifi", key] });
    expect(on.get(key)).toBe("true");
    expect(on.get("amenities")).toBe("wifi");

    const off = build(on.toString(), { amenities: ["wifi"] });
    expect(off.has(key)).toBe(false);
  });
});
