import { renderHook, act } from "@testing-library/react";
import { useVenueFilterParams } from "@/hooks/useVenueFilterParams";

const mockPush = jest.fn();
const mockReplace = jest.fn();
let mockSearchParams = new URLSearchParams("q=Third+Wave&view=map");

jest.mock("next/navigation", () => ({
  useSearchParams: () => mockSearchParams,
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
  }),
  usePathname: () => "/venues",
}));

describe("useVenueFilterParams hook", () => {
  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockSearchParams = new URLSearchParams("q=Third+Wave&view=map");
  });

  test("composes rapid consecutive updates without stale searchParams closures (#9961)", () => {
    const { result } = renderHook(() => useVenueFilterParams());

    act(() => {
      result.current.updateFilters({ category: "cafe" });
      result.current.updateFilters({ noiseLevel: "quiet", wifi: true });
      result.current.updateFilters((prev) => ({
        amenities: [...prev.amenities, "coffee"],
      }));
      result.current.updateFilters((prev) => ({
        amenities: [...prev.amenities, "ergonomic"],
      }));
    });

    const lastTargetUrl = mockPush.mock.calls.at(-1)?.[0] as string;
    const finalParams = new URLSearchParams(lastTargetUrl.split("?")[1] ?? "");

    expect(finalParams.get("q")).toBe("Third Wave");
    expect(finalParams.get("view")).toBe("map");
    expect(finalParams.get("category")).toBe("cafe");
    expect(finalParams.get("wifi")).toBe("true");
    expect(finalParams.get("noise")).toBe("quiet");
    expect(finalParams.get("amenities")).toBe("wifi,quiet,coffee,ergonomic");
  });

  test("clearFilters preserves view mode via functional state read (#9961)", () => {
    const { result } = renderHook(() => useVenueFilterParams());

    act(() => {
      result.current.updateFilters({ view: "card" });
      result.current.clearFilters();
    });

    const lastTargetUrl = mockPush.mock.calls.at(-1)?.[0] as string;
    const finalParams = new URLSearchParams(lastTargetUrl.split("?")[1] ?? "");

    expect(finalParams.get("view")).toBe("card");
    expect(finalParams.has("q")).toBe(false);
    expect(finalParams.has("category")).toBe(false);
  });
});
