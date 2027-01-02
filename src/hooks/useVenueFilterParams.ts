"use client";

import { useSearchParams, useRouter, usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef } from "react";

export type ViewMode = "map" | "list" | "card" | "chat";

export type VenueFilterUpdater =
  | Partial<VenueFilterState>
  | ((prev: VenueFilterState) => Partial<VenueFilterState>);

export interface VenueFilterState {
  query: string;
  category: string;
  wifi: boolean;
  wifiSpeedBand?: "basic" | "fast" | "ultra" | "all";
  noiseLevel: "quiet" | "moderate" | "loud" | "all";
  quietHours: boolean;
  outlets: boolean;
  standingDesk: boolean;
  petsAllowed: boolean;
  open24Hours: boolean;
  priceRange: "$" | "$$" | "$$$" | "all";
  amenities: string[];
  maxDistance: number;
  view: ViewMode;
  sortBy?:
    "default" | "capacity_asc" | "capacity_desc" | "rating_desc" | "rating_asc";
}

export const DEFAULT_FILTER_STATE: VenueFilterState = {
  query: "",
  category: "all",
  wifi: false,
  wifiSpeedBand: "all",
  noiseLevel: "all",
  quietHours: false,
  outlets: false,
  standingDesk: false,
  petsAllowed: false,
  open24Hours: false,
  priceRange: "all",
  amenities: [],
  maxDistance: 0,
  view: "list",
  sortBy: "default",
};

// Boolean filters that also appear as camelCase ids in `amenities`.
const FLAG_FILTERS = ["petsAllowed", "open24Hours"] as const;

/**
 * Parses venue discovery filters from Next.js URLSearchParams.
 */
export function parseFiltersFromSearchParams(
  params: URLSearchParams | null,
): VenueFilterState {
  if (!params) return { ...DEFAULT_FILTER_STATE };

  // Trim so "?q=%20cafe%20" and "?q=cafe" are the same search state, and a
  // blank "q" falls back to the "query" alias instead of hiding it (#7727).
  const query =
    [params.get("q"), params.get("query")]
      .map((value) => value?.trim() ?? "")
      .find((value) => value !== "") ?? "";
  const category = params.get("category") ?? params.get("type") ?? "all";
  const wifi =
    params.get("wifi") === "true" || params.get("hasWifi") === "true";
  const rawBand =
    params.get("wifiSpeedBand") ?? params.get("wifiSpeed") ?? "all";
  const wifiSpeedBand = (["basic", "fast", "ultra", "all"] as const).includes(
    rawBand as "basic",
  )
    ? (rawBand as VenueFilterState["wifiSpeedBand"])
    : "all";
  const rawNoise =
    params.get("noise") ??
    params.get("noiseLevel") ??
    (params.get("quiet") === "true" ? "quiet" : "all");
  const noiseLevel = (["quiet", "moderate", "loud", "all"] as const).includes(
    rawNoise as "quiet",
  )
    ? (rawNoise as VenueFilterState["noiseLevel"])
    : "all";
  const quietHours = params.get("quietHours") === "true";
  const outlets =
    params.get("outlets") === "true" ||
    params.get("hasOutlets") === "true" ||
    params.get("power") === "true";
  const standingDeskParam =
    params.get("standingDesk") === "true" || params.get("standingDesk") === "1";
  const rawPrice = params.get("price") ?? params.get("priceRange") ?? "all";
  const priceRange = (["$", "$$", "$$$", "all"] as const).includes(
    rawPrice as "$",
  )
    ? (rawPrice as VenueFilterState["priceRange"])
    : "all";
  const rawDistance = Number(
    params.get("distance") ?? params.get("maxDistance") ?? 0,
  );
  const maxDistance =
    Number.isFinite(rawDistance) && rawDistance > 0 ? rawDistance : 0;

  let amenities: string[] = [];
  const rawAmenities = params.get("amenities") ?? params.get("filters");
  if (rawAmenities) {
    amenities = rawAmenities
      .split(",")
      .map((a) => a.trim().toLowerCase())
      .filter(Boolean);
  }
  const standingDesk = standingDeskParam || amenities.includes("standing_desk");
  if (wifi && !amenities.includes("wifi")) amenities.push("wifi");
  if (outlets && !amenities.includes("outlets")) amenities.push("outlets");
  if (noiseLevel === "quiet" && !amenities.includes("quiet"))
    amenities.push("quiet");
  if (standingDesk && !amenities.includes("standing_desk"))
    amenities.push("standing_desk");

  const flags = { petsAllowed: false, open24Hours: false };
  for (const key of FLAG_FILTERS) {
    const id = key.toLowerCase();
    const value = params.get(key);
    flags[key] = value === "true" || value === "1" || amenities.includes(id);
    if (flags[key]) {
      amenities = amenities.filter((amenity) => amenity !== id);
      amenities.push(key);
    }
  }

  const rawView = params.get("view")?.toLowerCase();
  const view: ViewMode =
    rawView === "map" ||
    rawView === "list" ||
    rawView === "card" ||
    rawView === "chat"
      ? rawView
      : "list";

  const rawSort = params.get("sortBy") ?? params.get("sort");
  const sortBy =
    rawSort === "capacity_asc" ||
    rawSort === "capacity_desc" ||
    rawSort === "rating_desc" ||
    rawSort === "rating_asc"
      ? rawSort
      : "default";

  return {
    query,
    category,
    wifi,
    wifiSpeedBand,
    noiseLevel,
    quietHours,
    outlets,
    standingDesk,
    ...flags,
    priceRange,
    amenities: Array.from(new Set(amenities)),
    maxDistance,
    view,
    sortBy,
  };
}

/**
 * Builds a query string representation of filter state without losing other query parameters.
 */
export function buildQueryStringWithFilters(
  currentParams: URLSearchParams | null,
  updates: Partial<VenueFilterState>,
): string {
  const params = new URLSearchParams(currentParams?.toString() ?? "");

  // Update or delete query
  if (updates.query !== undefined) {
    if (updates.query.trim()) {
      params.set("q", updates.query.trim());
      params.delete("query");
    } else {
      params.delete("q");
      params.delete("query");
    }
  }

  // Update or delete category
  if (updates.category !== undefined) {
    if (updates.category && updates.category !== "all") {
      params.set("category", updates.category);
    } else {
      params.delete("category");
      params.delete("type");
    }
  }

  // Update or delete wifi
  if (updates.wifi !== undefined) {
    if (updates.wifi) {
      params.set("wifi", "true");
    } else {
      params.delete("wifi");
      params.delete("hasWifi");
    }
  }

  // Update or delete wifi speed band
  if (updates.wifiSpeedBand !== undefined) {
    if (updates.wifiSpeedBand && updates.wifiSpeedBand !== "all") {
      params.set("wifiSpeedBand", updates.wifiSpeedBand);
    } else {
      params.delete("wifiSpeedBand");
      params.delete("wifiSpeed");
    }
  }

  // Update or delete noise level
  if (updates.noiseLevel !== undefined) {
    if (updates.noiseLevel && updates.noiseLevel !== "all") {
      params.set("noise", updates.noiseLevel);
    } else {
      params.delete("noise");
      params.delete("noiseLevel");
      params.delete("quiet");
    }
  }

  // Update or delete quiet hours
  if (updates.quietHours !== undefined) {
    if (updates.quietHours) {
      params.set("quietHours", "true");
    } else {
      params.delete("quietHours");
    }
  }

  // Update or delete outlets
  if (updates.outlets !== undefined) {
    if (updates.outlets) {
      params.set("outlets", "true");
    } else {
      params.delete("outlets");
      params.delete("hasOutlets");
      params.delete("power");
    }
  }

  // Update or delete price range
  if (updates.priceRange !== undefined) {
    if (updates.priceRange && updates.priceRange !== "all") {
      params.set("price", updates.priceRange);
    } else {
      params.delete("price");
      params.delete("priceRange");
    }
  }

  // Update or delete amenities
  if (updates.amenities !== undefined) {
    const valid = Array.from(new Set(updates.amenities.filter(Boolean)));
    const standingDesk = valid.includes("standing_desk");
    const dedicated = ["standing_desk", ...FLAG_FILTERS].map((id) =>
      id.toLowerCase(),
    );
    const generalAmenities = valid.filter(
      (amenity) => !dedicated.includes(amenity.toLowerCase()),
    );
    for (const key of FLAG_FILTERS) {
      if (valid.some((a) => a.toLowerCase() === key.toLowerCase())) {
        params.set(key, "true");
      } else {
        params.delete(key);
      }
    }
    if (generalAmenities.length > 0) {
      params.set("amenities", generalAmenities.join(","));
      params.delete("filters");
    } else {
      params.delete("amenities");
      params.delete("filters");
    }
    if (standingDesk) {
      params.set("standingDesk", "true");
    } else {
      params.delete("standingDesk");
    }
  }

  if (updates.standingDesk !== undefined) {
    const amenities = (params.get("amenities") ?? params.get("filters") ?? "")
      .split(",")
      .map((amenity) => amenity.trim())
      .filter((amenity) => amenity && amenity !== "standing_desk");
    if (amenities.length > 0) {
      params.set("amenities", amenities.join(","));
      params.delete("filters");
    } else {
      params.delete("amenities");
      params.delete("filters");
    }

    if (updates.standingDesk) {
      params.set("standingDesk", "true");
    } else {
      params.delete("standingDesk");
    }
  }

  // Update or delete pets allowed / open 24 hours
  for (const key of FLAG_FILTERS) {
    const value = updates[key];
    if (value === undefined) continue;

    const amenities = (params.get("amenities") ?? params.get("filters") ?? "")
      .split(",")
      .map((amenity) => amenity.trim())
      .filter((a) => a && a.toLowerCase() !== key.toLowerCase());
    if (amenities.length > 0) {
      params.set("amenities", amenities.join(","));
    } else {
      params.delete("amenities");
    }
    params.delete("filters");

    if (value) {
      params.set(key, "true");
    } else {
      params.delete(key);
    }
  }

  // Update or delete max distance
  if (updates.maxDistance !== undefined) {
    if (updates.maxDistance > 0) {
      params.set("distance", updates.maxDistance.toString());
    } else {
      params.delete("distance");
      params.delete("maxDistance");
    }
  }

  // Update view mode
  if (updates.view !== undefined) {
    if (updates.view && updates.view !== "list") {
      params.set("view", updates.view);
    } else {
      params.delete("view");
    }
  }

  // Update or delete sortBy
  if (updates.sortBy !== undefined) {
    if (updates.sortBy && updates.sortBy !== "default") {
      params.set("sortBy", updates.sortBy);
    } else {
      params.delete("sortBy");
      params.delete("sort");
    }
  }

  const result = params.toString();
  return result ? `?${result}` : "";
}

/**
 * Custom hook to synchronize and preserve venue filters and search state across Map and List views.
 */
export function useVenueFilterParams() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const latestSearchParamsRef = useRef<URLSearchParams>(
    new URLSearchParams(searchParams?.toString() ?? ""),
  );

  useEffect(() => {
    latestSearchParamsRef.current = new URLSearchParams(
      searchParams?.toString() ?? "",
    );
  }, [searchParams]);

  const filters = useMemo(
    () => parseFiltersFromSearchParams(searchParams),
    [searchParams],
  );

  const updateFilters = useCallback(
    (
      updates: VenueFilterUpdater,
      options: { replace?: boolean } = { replace: false },
    ) => {
      const currentParams = latestSearchParamsRef.current;
      const resolvedUpdates =
        typeof updates === "function"
          ? updates(parseFiltersFromSearchParams(currentParams))
          : updates;
      const queryString = buildQueryStringWithFilters(
        currentParams,
        resolvedUpdates,
      );
      latestSearchParamsRef.current = new URLSearchParams(
        queryString.replace(/^\?/, ""),
      );
      const targetUrl = `${pathname || ""}${queryString}`;

      if (options.replace) {
        router.replace(targetUrl, { scroll: false });
      } else {
        router.push(targetUrl, { scroll: false });
      }
    },
    [pathname, router],
  );

  /**
   * Switches view between 'map' and 'list' while strictly preserving all active query parameters.
   */
  const switchView = useCallback(
    (targetView: ViewMode) => {
      updateFilters({ view: targetView }, { replace: false });
    },
    [updateFilters],
  );

  /**
   * Generates a navigation href string for a target view mode preserving current filters.
   */
  const getViewHref = useCallback(
    (targetView: ViewMode): string => {
      const queryString = buildQueryStringWithFilters(searchParams, {
        view: targetView,
      });
      return `${pathname || ""}${queryString}`;
    },
    [searchParams, pathname],
  );

  const clearFilters = useCallback(() => {
    // Reset all filters but preserve current viewMode
    updateFilters(
      (prev) => ({
        query: "",
        category: "all",
        wifi: false,
        wifiSpeedBand: "all",
        noiseLevel: "all",
        quietHours: false,
        outlets: false,
        standingDesk: false,
        petsAllowed: false,
        open24Hours: false,
        priceRange: "all",
        amenities: [],
        maxDistance: 0,
        view: prev.view,
        sortBy: "default",
      }),
      { replace: false },
    );
  }, [updateFilters]);

  return {
    filters,
    viewMode: filters.view,
    updateFilters,
    switchView,
    getViewHref,
    clearFilters,
    hasActiveFilters:
      filters.query.trim() !== "" ||
      filters.category !== "all" ||
      filters.wifi ||
      (filters.wifiSpeedBand !== "all" && Boolean(filters.wifiSpeedBand)) ||
      filters.noiseLevel !== "all" ||
      filters.quietHours ||
      filters.outlets ||
      filters.standingDesk ||
      filters.petsAllowed ||
      filters.open24Hours ||
      filters.priceRange !== "all" ||
      filters.amenities.length > 0 ||
      filters.maxDistance > 0 ||
      (filters.sortBy !== undefined && filters.sortBy !== "default"),
  };
}
