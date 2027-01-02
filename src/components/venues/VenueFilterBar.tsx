"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  ArrowUpDown,
  Monitor,
  Coffee,
  LayoutGrid,
  Building2,
  BookOpen,
  Armchair,
  PawPrint,
  Clock,
} from "lucide-react";

import { buildVenueSearchParams } from "@/lib/venues/searchQuery";
import {
  ALLOWED_RADIUS_OPTIONS,
  useSearchPreferences,
} from "@/hooks/useSearchPreferences";

// ---------------------------------------------------------------------------
// Types & Defaults
// ---------------------------------------------------------------------------

export interface VenueCategoryItem {
  id: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export const DEFAULT_VENUE_CATEGORIES: VenueCategoryItem[] = [
  { id: "all", label: "All", icon: LayoutGrid },
  { id: "cafe", label: "Cafes", icon: Coffee },
  { id: "coworking", label: "Coworking", icon: Building2 },
  { id: "library", label: "Libraries", icon: BookOpen },
];

export interface VenueFilterOption {
  id: string;
  label: string;
  paramKey: string;
  icon?: React.ComponentType<{ className?: string }>;
}

export interface VenueFilterBarProps {
  filters?: VenueFilterOption[];
  selectedIds?: string[];
  selectedFilters?: string[];
  onToggleFilter?: (id: string, nextActive: boolean) => void;
  selectedCategory?: string;
  onSelectCategory?: (category: string) => void;
  syncWithUrl?: boolean;
  searchQuery?: string;
  onSearch?: (query: string) => void;
  existingSearchParams?: string;
  resultCount?: number;
  announcementDebounceMs?: number;
  onQueryParamsChange?: (queryString: string) => void;
  className?: string;
  /**
   * Search radius in km. If omitted, radius preference is restored from localStorage (#9890).
   */
  radius?: number;
  /**
   * Callback fired when search radius is changed.
   */
  onRadiusChange?: (radius: number) => void;
  /**
   * Whether to display the radius filter select dropdown. Default: true.
   */
  showRadiusFilter?: boolean;
}

export const DEFAULT_VENUE_AMENITY_FILTERS: VenueFilterOption[] = [
  { id: "dogFriendly", label: "Pet Friendly", paramKey: "dogFriendly" },
  {
    id: "petsAllowed",
    label: "Pets Allowed",
    paramKey: "petsAllowed",
    icon: PawPrint,
  },
  {
    id: "open24Hours",
    label: "Open 24 Hours",
    paramKey: "open24Hours",
    icon: Clock,
  },
  { id: "veganOptions", label: "Vegan Options", paramKey: "veganOptions" },
  { id: "outdoorPatio", label: "Outdoor Seating", paramKey: "outdoorPatio" },
  { id: "lightning_wifi", label: "⚡ 100+ Mbps", paramKey: "minWifiSpeed" },
  {
    id: "standing_desks",
    label: "Standing Desk",
    paramKey: "standing_desks",
    icon: ArrowUpDown,
  },
  {
    id: "external_monitors",
    label: "External Monitor (4K/USB-C)",
    paramKey: "external_monitors",
    icon: Monitor,
  },
  {
    id: "ergonomic",
    label: "Ergonomic Chair",
    paramKey: "ergonomic",
    icon: Armchair,
  },
  {
    id: "coffee",
    label: "Specialty Coffee",
    paramKey: "coffee",
    icon: Coffee,
  },
];

export const VenueFilterBar: React.FC<VenueFilterBarProps> = ({
  filters = DEFAULT_VENUE_AMENITY_FILTERS,
  selectedIds,
  selectedFilters,
  onToggleFilter,
  selectedCategory,
  onSelectCategory,
  syncWithUrl = true,
  searchQuery,
  onSearch,
  existingSearchParams = "",
  resultCount,
  announcementDebounceMs = 200,
  onQueryParamsChange,
  className = "",
  radius: propRadius,
  onRadiusChange,
  showRadiusFilter = true,
}) => {
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searchRef.current) searchRef.current.value = searchQuery ?? "";
  }, [searchQuery]);

  useEffect(() => {
    if (!onSearch) return;
    const focusSearch = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        event.shiftKey ||
        (event.target instanceof HTMLElement &&
          (event.target.isContentEditable ||
            event.target.closest(
              'input, textarea, select, [role="textbox"], [contenteditable="true"]',
            )))
      )
        return;
      event.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener("keydown", focusSearch);
    return () => window.removeEventListener("keydown", focusSearch);
  }, [onSearch]);

  const clearSearch = () => {
    if (!searchRef.current) return;
    searchRef.current.value = "";
    searchRef.current.focus();
    onSearch?.("");
  };

  const controlledSelectedIds = selectedFilters ?? selectedIds;
  const { radius: preferenceRadius, setRadius } = useSearchPreferences({
    initialRadius: propRadius,
    onRadiusChange,
  });

  const activeRadius = propRadius !== undefined ? propRadius : preferenceRadius;
  const [internalCategory, setInternalCategory] = useState(() => {
    const category = new URLSearchParams(existingSearchParams).get("category");
    return (
      DEFAULT_VENUE_CATEGORIES.find((item) => item.id === category)?.id ?? "all"
    );
  });
  const activeCategory = selectedCategory ?? internalCategory;
  const [internalSelected, setInternalSelected] = useState<Set<string>>(() => {
    const initial = new Set<string>(controlledSelectedIds ?? []);
    const params = new URLSearchParams(existingSearchParams);
    filters.forEach((f) => {
      const val = params.get(f.paramKey);
      if (
        val === "true" ||
        val === "1" ||
        (f.paramKey === "minWifiSpeed" && (val === "100" || Number(val) >= 100))
      ) {
        initial.add(f.id);
      }
    });
    const amenitiesParam = params.get("amenities");
    if (amenitiesParam) {
      amenitiesParam
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((a) => initial.add(a));
    }
    return initial;
  });

  const activeSet = useMemo(() => {
    return controlledSelectedIds !== undefined
      ? new Set(controlledSelectedIds)
      : internalSelected;
  }, [controlledSelectedIds, internalSelected]);

  const activeCategoryRef = useRef(activeCategory);
  activeCategoryRef.current = activeCategory;

  const activeSetRef = useRef(activeSet);
  activeSetRef.current = activeSet;

  const latestExistingParamsRef = useRef(existingSearchParams);
  useEffect(() => {
    latestExistingParamsRef.current = existingSearchParams;
  }, [existingSearchParams]);

  const searchQueryRef = useRef(searchQuery);
  searchQueryRef.current = searchQuery;

  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const handleSelectCategory = useCallback(
    (category: string) => {
      activeCategoryRef.current = category;
      if (selectedCategory === undefined) {
        setInternalCategory(category);
      }
      onSelectCategory?.(category);

      if (syncWithUrl && onQueryParamsChange) {
        const currentSet = activeSetRef.current;
        const currentFilters = filtersRef.current;
        const liveQuery = searchRef.current
          ? searchRef.current.value
          : searchQueryRef.current;
        const params = buildVenueSearchParams(
          {
            q: liveQuery?.trim() ? liveQuery : undefined,
            category,
            amenities: Array.from(currentSet),
          },
          latestExistingParamsRef.current,
        );
        currentFilters.forEach((filter) => {
          if (currentSet.has(filter.id)) {
            if (filter.paramKey === "minWifiSpeed") {
              params.set(filter.paramKey, "100");
            } else {
              params.set(filter.paramKey, "true");
            }
          } else {
            params.delete(filter.paramKey);
          }
        });
        const nextQueryString = params.toString();
        onQueryParamsChange(nextQueryString);
      }
    },
    [selectedCategory, onSelectCategory, syncWithUrl, onQueryParamsChange],
  );

  const hasMountedRef = useRef(false);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }

    const timer = window.setTimeout(
      () => {
        if (typeof resultCount === "number" && Number.isFinite(resultCount)) {
          setAnnouncement(
            resultCount === 0
              ? "No venues match the selected filters."
              : `${resultCount} venues match the selected filters.`,
          );
          return;
        }

        setAnnouncement(
          activeSet.size === 0
            ? "All amenity filters cleared."
            : `${activeSet.size} amenity filter${activeSet.size === 1 ? "" : "s"} active.`,
        );
      },
      Math.max(0, announcementDebounceMs),
    );

    return () => window.clearTimeout(timer);
  }, [activeSet, searchQuery, resultCount, announcementDebounceMs]);

  const handleToggle = useCallback(
    (item: VenueFilterOption) => {
      const currentSet = activeSetRef.current;
      const currentFilters = filtersRef.current;
      const nextActive = !currentSet.has(item.id);
      const nextSet = new Set(currentSet);
      if (nextActive) {
        nextSet.add(item.id);
      } else {
        nextSet.delete(item.id);
      }

      activeSetRef.current = nextSet;
      if (controlledSelectedIds === undefined) {
        setInternalSelected(nextSet);
      }

      onToggleFilter?.(item.id, nextActive);

      const isLightningWifiActive =
        nextSet.has("lightning_wifi") ||
        nextSet.has("minWifiSpeed") ||
        currentFilters.some(
          (f) => f.paramKey === "minWifiSpeed" && nextSet.has(f.id),
        );

      const liveQuery = searchRef.current
        ? searchRef.current.value
        : searchQueryRef.current;

      const params = buildVenueSearchParams(
        {
          q: liveQuery?.trim() ? liveQuery : undefined,
          category: activeCategoryRef.current,
          amenities: Array.from(nextSet),
          minWifiSpeed: isLightningWifiActive ? 100 : undefined,
        },
        latestExistingParamsRef.current,
      );

      currentFilters.forEach((f) => {
        if (nextSet.has(f.id)) {
          if (f.paramKey === "minWifiSpeed") {
            params.set("minWifiSpeed", "100");
          } else {
            params.set(f.paramKey, "true");
          }
        } else {
          params.delete(f.paramKey);
        }
      });

      const nextQueryString = params.toString();

      if (syncWithUrl) {
        onQueryParamsChange?.(nextQueryString);
      }
    },
    [controlledSelectedIds, onToggleFilter, onQueryParamsChange, syncWithUrl],
  );

  return (
    <div
      role="group"
      aria-label="Venue amenity filters"
      data-testid="venue-filter-bar"
      className={`flex flex-wrap items-center gap-2 ${className}`.trim()}
    >
      {onSearch && (
        <form
          role="search"
          aria-label="Venue search"
          className="flex w-full items-center gap-2 text-sm text-slate-100"
          onSubmit={(event) => {
            event.preventDefault();
            onSearch(searchRef.current?.value.trim() ?? "");
          }}
        >
          <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-600 px-3 py-2 focus-within:ring-2 focus-within:ring-sky-400">
            <input
              ref={searchRef}
              type="text"
              role="searchbox"
              aria-label="Search venues"
              aria-keyshortcuts="/"
              placeholder="Search venues"
              defaultValue={searchQuery}
              className="min-w-0 flex-1 bg-transparent outline-none"
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  clearSearch();
                }
              }}
            />
            <kbd
              aria-hidden="true"
              className="rounded border border-slate-600 px-1.5 text-xs text-slate-300"
            >
              /
            </kbd>
          </label>
          <button type="submit" className="p-2">
            Search
          </button>
          <button
            type="button"
            aria-label="Clear venue search"
            aria-keyshortcuts="Escape"
            onClick={clearSearch}
            className="flex items-center gap-1.5 p-2"
          >
            Clear
            <kbd
              aria-hidden="true"
              className="rounded border border-slate-600 px-1.5 text-xs text-slate-300"
            >
              Esc
            </kbd>
          </button>
        </form>
      )}
      <span
        role="status"
        aria-live="polite"
        data-testid="venue-filter-live-region"
        className="sr-only"
      >
        {announcement}
      </span>

      <div
        role="group"
        aria-label="Venue categories"
        className="inline-flex flex-wrap gap-2"
      >
        {DEFAULT_VENUE_CATEGORIES.map((category) => {
          const Icon = category.icon;
          const isActive = activeCategory === category.id;
          return (
            <button
              key={category.id}
              type="button"
              aria-pressed={isActive}
              data-testid={`venue-category-chip-${category.id}`}
              onClick={() => handleSelectCategory(category.id)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
                isActive
                  ? "border-indigo-600 bg-indigo-600 text-white shadow-xs"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              }`}
            >
              {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
              <span>{category.label}</span>
            </button>
          );
        })}
      </div>

      {filters.map((item) => {
        const isActive = activeSet.has(item.id);
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            aria-pressed={isActive}
            data-testid={`venue-filter-chip-${item.id}`}
            onClick={() => handleToggle(item)}
            onKeyDown={(e) => {
              if (e.key === " " || e.key === "Enter") {
                e.preventDefault();
                handleToggle(item);
              }
            }}
            className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              isActive
                ? "border-indigo-600 bg-indigo-600 text-white shadow-xs"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            }`}
          >
            {Icon && <Icon className="w-3.5 h-3.5 shrink-0" />}
            <span>{item.label}</span>
          </button>
        );
      })}

      {showRadiusFilter && (
        <div className="inline-flex items-center gap-1.5 ml-auto text-xs font-semibold text-slate-600 dark:text-slate-300">
          <label htmlFor="venue-filter-radius-select" className="text-xs">
            Radius:
          </label>
          <select
            id="venue-filter-radius-select"
            data-testid="venue-filter-radius-select"
            aria-label="Filter radius"
            value={activeRadius}
            onChange={(e) => {
              const val = Number(e.target.value);
              setRadius(val);
            }}
            className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 shadow-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
          >
            {ALLOWED_RADIUS_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                {opt === 0
                  ? "Any distance"
                  : opt < 1
                    ? `${opt * 1000}m`
                    : `${opt}km`}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
};

export default VenueFilterBar;
