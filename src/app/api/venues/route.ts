import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { prisma } from "@/lib/prisma";
import {
  venueSearchSchema,
  venueCreateSchema,
  validateRequest,
  parsePaginationParams,
  type VenueSearch,
} from "@/lib/validations";
import { analyzeVenueImage } from "@/lib/agents/VisionAgent";
import { rateLimit, getRateLimitInfo } from "@/lib/rateLimit";
import { ensureUserExists } from "@/lib/auth";
import { emitWebhookEvent } from "@/lib/webhooks/deliver";
import {
  normalizeSearchQuery,
  sanitizeSearchQuery,
  splitSearchList,
} from "@/lib/searchSanitizer";
import { trackEvent } from "@/lib/analytics";
import { getFuzzyThreshold, isFuzzyMatch } from "@/lib/search/fuzzySearch";
import {
  indexVenueSearchEmbedding,
  scheduleTrendingVenueSearchPrefetch,
  searchVenuesWithRrf,
  labelFuzzySuggestions,
} from "@/lib/search/hybridVenueSearch";
import { dataAgent } from "@/lib/ai/chatAgents";

// Search/autocomplete is expected to fire on every keystroke (debounced client-side
// to ~250-300ms), which can mean several requests per second while someone types a
// long query. A tight per-minute cap (like the 3-5/min used on auth routes) blocks
// that legitimate traffic almost immediately, so this endpoint uses a much higher,
// burst-tolerant ceiling — generous enough for fast typing, still low enough to stop
// scripted abuse. See #717.
const VENUE_SEARCH_RATE_LIMIT = 60;

const VENUE_INCLUDE = {
  _count: { select: { favorites: true, ratings: true } },
  foodValidations: true,
  wifiTelemetry: {
    select: { timestamp: true },
    orderBy: { timestamp: "desc" as const },
    take: 1,
  },
};

function attachWifiLastTestedAt<
  T extends { wifiTelemetry?: Array<{ timestamp?: Date | string | null }> },
>(venue: T) {
  const { wifiTelemetry, ...rest } = venue;
  const latestTimestamp = wifiTelemetry?.[0]?.timestamp ?? null;
  const wifiLastTestedAt =
    latestTimestamp instanceof Date
      ? latestTimestamp.toISOString()
      : typeof latestTimestamp === "string"
        ? latestTimestamp
        : null;
  return {
    ...rest,
    wifiLastTestedAt,
  };
}

function suggestVenueQuery(
  query: string,
  venueNames: string[],
): string | undefined {
  const trimmedQuery = query.trim();
  const threshold = getFuzzyThreshold(trimmedQuery.length);
  if (!trimmedQuery || threshold === 0) return undefined;

  let suggestion: string | undefined;
  let closestDistance = threshold + 1;

  for (const name of venueNames) {
    const match = isFuzzyMatch(trimmedQuery, name, threshold);
    if (
      match.matched &&
      match.distance > 0 &&
      match.distance < closestDistance
    ) {
      suggestion = name;
      closestDistance = match.distance;
    }
  }

  return suggestion;
}

function makeSearchResponse(
  req: NextRequest,
  userId: string | null,
  query: string,
  body: unknown,
): NextResponse {
  const searchParams = req.nextUrl.searchParams;
  const hasLocationFilter = [
    "lat",
    "lng",
    "radius",
    "minLat",
    "maxLat",
    "minLng",
    "maxLng",
  ].some((key) => searchParams.has(key));
  const isPublicSearch =
    Boolean(normalizeSearchQuery(query)) &&
    !userId &&
    !req.headers.has("authorization") &&
    !hasLocationFilter &&
    !req.headers.has("cookie");

  const response = NextResponse.json(body);
  response.headers.set(
    "Cache-Control",
    isPublicSearch
      ? "public, s-maxage=300"
      : "private, no-store, max-age=0, must-revalidate",
  );
  return response;
}

function recordVenueSearch(query: string): void {
  const normalizedQuery = normalizeSearchQuery(query).slice(0, 256);
  if (!normalizedQuery) return;

  trackEvent("search_performed", { query: normalizedQuery });
  scheduleTrendingVenueSearchPrefetch();
}

function isEnabledSearchParam(
  searchParams: URLSearchParams,
  key: string,
): boolean {
  const value = searchParams.get(key);
  return value === "true" || value === "1";
}

interface VenueSearchData {
  lat: number;
  lng: number;
  radius: number;
  minLat?: number;
  maxLat?: number;
  minLng?: number;
  maxLng?: number;
  category?: string;
  wifi?: boolean;
  outlets?: boolean;
  quiet?: boolean;
  ergonomic?: boolean;
  standingDesk?: boolean;
  externalMonitor?: boolean;
  outletDensity?: string;
  wifiSpeedBand?: string;
  hasPhoneBooths?: boolean;
  hasNoMusic?: boolean;
  hasQuietZone?: boolean;
  hasAncHeadsetRental?: boolean;
  lighting?: string;
  petsAllowedIndoors?: boolean;
  patioOnly?: boolean;
  waterBowlsProvided?: boolean;
  dogFriendly?: boolean;
  catsAllowed?: boolean;
  singleOriginBeans?: boolean;
  specialtyEspresso?: boolean;
  oatAlmondMilk?: boolean;
  pourOverAvailable?: boolean;
  musicStyle?: string;
}

// GET /api/venues - Search venues
export async function GET(req: NextRequest) {
  try {
    // Identify the caller (signed-in user, else IP) and rate limit before touching
    // the DB. Keyed separately from other routes so it doesn't share a budget with
    // auth/chat rate limits.
    let userId: string | null = null;
    try {
      const authState = await auth();
      userId = authState?.userId ?? null;
    } catch {
      userId = null;
    }
    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ??
      req.headers.get("x-real-ip") ??
      "anonymous";
    const identifier = `venues-search:${userId || ip}`;

    const allowed = await rateLimit(identifier, VENUE_SEARCH_RATE_LIMIT);
    if (!allowed) {
      const info = await getRateLimitInfo(identifier, VENUE_SEARCH_RATE_LIMIT);
      const retryAfter = info?.resetTime
        ? Math.ceil((info.resetTime - Date.now()) / 1000)
        : 60;

      return NextResponse.json(
        {
          error: "Too many search requests. Please slow down and try again.",
          retryAfter,
        },
        { status: 429, headers: { "Retry-After": String(retryAfter) } },
      );
    }

    const searchParams = req.nextUrl.searchParams;

    const pageParam = searchParams.get("page");
    const limitParam = searchParams.get("limit");

    const paginationResult = parsePaginationParams(pageParam, limitParam);
    if (!paginationResult.success) {
      return NextResponse.json(
        { error: paginationResult.error },
        { status: 400 },
      );
    }
    const { page, limit, skip } = paginationResult.data;

    // Fallback: If no coordinates are provided, return all venues (or filtered by cities/query)
    if (!searchParams.get("lat") || !searchParams.get("lng")) {
      const citiesParam = searchParams.get("cities");
      // Trim before the value is used for filtering, ranking or suggestions. A
      // blank `query` must not shadow a real `q`, and a whitespace-only value
      // means "no text query" rather than a search for nothing (#7727).
      const queryParam =
        [searchParams.get("query"), searchParams.get("q")]
          .map((value) => value?.trim() ?? "")
          .find((value) => value !== "") || null;
      if (queryParam) recordVenueSearch(queryParam);
      const minLatParam = searchParams.get("minLat");
      const maxLatParam = searchParams.get("maxLat");
      const minLngParam = searchParams.get("minLng");
      const maxLngParam = searchParams.get("maxLng");
      const where: any = {};
      const andConditions: any[] = [];
      const _selectedAmenities = new Set(
        (searchParams.get("amenities") ?? searchParams.get("filters") ?? "")
          .split(",")
          .map((amenity) => amenity.trim().toLowerCase())
          .filter(Boolean),
      );
      const _isEnabled = (key: string) =>
        searchParams.get(key) === "true" || searchParams.get(key) === "1";

      if (
        minLatParam !== null &&
        !isNaN(Number(minLatParam)) &&
        maxLatParam !== null &&
        !isNaN(Number(maxLatParam))
      ) {
        andConditions.push({
          latitude: {
            gte: parseFloat(minLatParam),
            lte: parseFloat(maxLatParam),
          },
        });
      } else {
        if (minLatParam !== null && !isNaN(Number(minLatParam))) {
          andConditions.push({ latitude: { gte: parseFloat(minLatParam) } });
        }
        if (maxLatParam !== null && !isNaN(Number(maxLatParam))) {
          andConditions.push({ latitude: { lte: parseFloat(maxLatParam) } });
        }
      }

      if (
        minLngParam !== null &&
        !isNaN(Number(minLngParam)) &&
        maxLngParam !== null &&
        !isNaN(Number(maxLngParam))
      ) {
        andConditions.push({
          longitude: {
            gte: parseFloat(minLngParam),
            lte: parseFloat(maxLngParam),
          },
        });
      } else {
        if (minLngParam !== null && !isNaN(Number(minLngParam))) {
          andConditions.push({ longitude: { gte: parseFloat(minLngParam) } });
        }
        if (maxLngParam !== null && !isNaN(Number(maxLngParam))) {
          andConditions.push({ longitude: { lte: parseFloat(maxLngParam) } });
        }
      }

      if (citiesParam) {
        const cityList = splitSearchList(citiesParam);
        if (cityList.length > 0) {
          andConditions.push({
            OR: cityList.map((city) => ({
              address: { contains: city, mode: "insensitive" },
            })),
          });
        }
      }

      if (isEnabledSearchParam(searchParams, "ergonomic")) {
        andConditions.push({ hasErgonomic: true });
      }
      if (isEnabledSearchParam(searchParams, "standingDesk")) {
        andConditions.push({ hasStandingDesk: true });
      }
      if (isEnabledSearchParam(searchParams, "externalMonitor")) {
        andConditions.push({ hasExternalMonitor: true });
      }

      const suggestionWhere =
        andConditions.length === 1
          ? andConditions[0]
          : andConditions.length > 1
            ? { AND: [...andConditions] }
            : {};
      if (queryParam) {
        andConditions.push({
          OR: [
            { name: { contains: queryParam, mode: "insensitive" } },
            { address: { contains: queryParam, mode: "insensitive" } },
          ],
        });
      }

      if (andConditions.length === 1) {
        Object.assign(where, andConditions[0]);
      } else if (andConditions.length > 1) {
        where.AND = andConditions;
      }

      if (queryParam) {
        const semanticWeightParam = searchParams.get("semanticWeight");
        const fullTextWeightParam = searchParams.get("fullTextWeight");
        const ranked = await searchVenuesWithRrf(queryParam, {
          minLat:
            minLatParam !== null && Number.isFinite(Number(minLatParam))
              ? Number(minLatParam)
              : undefined,
          maxLat:
            maxLatParam !== null && Number.isFinite(Number(maxLatParam))
              ? Number(maxLatParam)
              : undefined,
          minLng:
            minLngParam !== null && Number.isFinite(Number(minLngParam))
              ? Number(minLngParam)
              : undefined,
          maxLng:
            maxLngParam !== null && Number.isFinite(Number(maxLngParam))
              ? Number(maxLngParam)
              : undefined,
          cities: citiesParam ? splitSearchList(citiesParam) : undefined,
          semanticWeight:
            semanticWeightParam !== null &&
            Number.isFinite(Number(semanticWeightParam))
              ? Number(semanticWeightParam)
              : undefined,
          fullTextWeight:
            fullTextWeightParam !== null &&
            Number.isFinite(Number(fullTextWeightParam))
              ? Number(fullTextWeightParam)
              : undefined,
        });
        const rankedIds = ranked.map(({ id }) => id);
        // The ranking already matched the query (full-text, semantic or
        // fuzzy); re-applying the literal name/address filter would drop
        // every result that is not an exact substring match.
        const matchingVenues = rankedIds.length
          ? await prisma.venue.findMany({
              where: { ...suggestionWhere, id: { in: rankedIds } },
              include: VENUE_INCLUDE,
            })
          : [];
        const venueMap = new Map(
          matchingVenues.map((venue) => [venue.id, venue]),
        );
        const orderedVenues = rankedIds
          .map((id) => venueMap.get(id))
          .filter((venue): venue is (typeof matchingVenues)[number] =>
            Boolean(venue),
          );
        const venues = labelFuzzySuggestions(
          orderedVenues.slice(skip, skip + limit).map(attachWifiLastTestedAt),
          ranked,
        );
        const total = orderedVenues.length;

        return makeSearchResponse(req, userId, queryParam, {
          venues,
          pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
            hasNextPage: skip + venues.length < total,
          },
          fuzzyMatched: Boolean(ranked.fuzzyMatched),
          ...(ranked.lowConfidenceFallback && { lowConfidenceFallback: true }),
          ...(ranked.suggestedQuery
            ? {
                suggestedQuery: ranked.suggestedQuery,
                notice: `Showing results for ${ranked.suggestedQuery}`,
              }
            : {}),
        });
      }

      const hasWhere = Object.keys(where).length > 0;
      const total = hasWhere
        ? await prisma.venue.count({ where })
        : await prisma.venue.count();
      const venues = (
        await prisma.venue.findMany({
          ...(hasWhere && { where }),
          skip,
          take: limit,
          include: VENUE_INCLUDE,
        })
      ).map(attachWifiLastTestedAt);
      const suggestedQuery =
        venues.length === 0 && queryParam && typeof queryParam === "string"
          ? suggestVenueQuery(
              queryParam,
              (
                await prisma.venue.findMany({
                  where: suggestionWhere,
                  select: { name: true },
                  orderBy: { rating: "desc" },
                  take: 500,
                })
              ).map((venue) => venue.name),
            )
          : undefined;
      const responseBody = {
        venues,
        ...(suggestedQuery && { suggestedQuery }),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNextPage: skip + venues.length < total,
        },
      };
      return queryParam
        ? makeSearchResponse(req, userId, queryParam, responseBody)
        : NextResponse.json(responseBody);
    }

    // Validate search params with Zod
    const rawData: any = {};
    const keys = [
      "lat",
      "lng",
      "radius",
      "category",
      "wifi",
      "outlets",
      "quiet",
      "ergonomic",
      "standingDesk",
      "externalMonitor",
      "outletDensity",
      "wifiSpeedBand",
      "hasPhoneBooths",
      "hasNoMusic",
      "hasQuietZone",
      "hasAncHeadsetRental",
      "lighting",
      "petsAllowedIndoors",
      "patioOnly",
      "waterBowlsProvided",
      "dogFriendly",
      "catsAllowed",
      "singleOriginBeans",
      "specialtyEspresso",
      "oatAlmondMilk",
      "pourOverAvailable",
      "musicStyle",
      "cities",
      "query",
      "q",
      "minLat",
      "maxLat",
      "minLng",
      "maxLng",
      "semanticWeight",
      "fullTextWeight",
      "minWifiSpeed",
    ];
    for (const key of keys) {
      const val = searchParams.get(key);
      if (val !== null) {
        rawData[key] = sanitizeSearchQuery(val);
      }
    }
    if (
      rawData.standingDesk === undefined &&
      (searchParams.get("amenities") ?? searchParams.get("filters"))
        ?.split(",")
        .some((amenity) => amenity.trim().toLowerCase() === "standing_desk")
    ) {
      rawData.standingDesk = "true";
    }
    const selectedAmenities = new Set(
      (searchParams.get("amenities") ?? searchParams.get("filters") ?? "")
        .split(",")
        .map((amenity) => amenity.trim().toLowerCase())
        .filter(Boolean),
    );
    const amenityParameterAliases: Record<string, string> = {
      wifi: "wifi",
      outlets: "outlets",
      quiet: "quiet",
      ergonomic: "ergonomic",
      phonebooths: "hasPhoneBooths",
    };
    for (const [amenity, parameter] of Object.entries(
      amenityParameterAliases,
    )) {
      if (rawData[parameter] === undefined && selectedAmenities.has(amenity)) {
        rawData[parameter] = "true";
      }
    }
    const validation = validateRequest<VenueSearch>(venueSearchSchema, rawData);

    if (!validation.success) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const {
      lat,
      lng,
      radius,
      minLat,
      maxLat,
      minLng,
      maxLng,
      category,
      wifi,
      outlets,
      quiet,
      ergonomic,
      standingDesk,
      externalMonitor,
      outletDensity,
      wifiSpeedBand,
      hasPhoneBooths,
      hasNoMusic,
      hasQuietZone,
      hasAncHeadsetRental,
      lighting,
      petsAllowedIndoors,
      patioOnly,
      waterBowlsProvided,
      dogFriendly,
      catsAllowed,
      singleOriginBeans,
      specialtyEspresso,
      oatAlmondMilk,
      pourOverAvailable,
      musicStyle,
    } = validation.data as unknown as VenueSearchData;

    // Simple bounding box search (for PostgreSQL without PostGIS)
    // Approximate: 1 degree ≈ 111km
    const latDelta = radius / 1000 / 111;
    const lngDelta = radius / 1000 / (111 * Math.cos((lat * Math.PI) / 180));

    const where: any = {
      latitude: {
        gte: minLat !== undefined ? minLat : lat - latDelta,
        lte: maxLat !== undefined ? maxLat : lat + latDelta,
      },
      longitude: {
        gte: minLng !== undefined ? minLng : lng - lngDelta,
        lte: maxLng !== undefined ? maxLng : lng + lngDelta,
      },
    };

    if (category && category !== "all") {
      where.category = category;
    }

    if (wifi) {
      where.wifiQuality = { gte: 3 };
    }

    if (outlets) {
      where.hasOutlets = true;
    }

    if (quiet) {
      where.noiseLevel = "quiet";
    }

    if (ergonomic) {
      where.hasErgonomic = true;
    }
    if (standingDesk) {
      where.hasStandingDesk = true;
    }
    if (externalMonitor) {
      where.hasExternalMonitor = true;
    }

    if (standingDesk) {
      where.validations = {
        some: {
          amenity: { equals: "standing_desk", mode: "insensitive" },
          upvotes: { gt: 0 },
        },
      };
    }

    if (outletDensity && outletDensity !== "none") {
      if (outletDensity === "every_table") {
        where.outletDensity = "every_table";
      } else if (outletDensity === "some_tables") {
        where.outletDensity = { in: ["every_table", "some_tables"] };
      } else if (outletDensity === "wall_seats") {
        where.outletDensity = {
          in: ["every_table", "some_tables", "wall_seats"],
        };
      }
    }

    if (wifiSpeedBand && wifiSpeedBand !== "all") {
      if (wifiSpeedBand === "basic") {
        where.wifiSpeed = { gte: 10 };
      } else if (wifiSpeedBand === "fast") {
        where.wifiSpeed = { gte: 50 };
      } else if (wifiSpeedBand === "ultra") {
        where.wifiSpeed = { gte: 100 };
      }
    }

    const minWifiSpeed = searchParams.get("minWifiSpeed");
    if (minWifiSpeed !== null && !isNaN(Number(minWifiSpeed))) {
      where.wifiSpeed = { gte: parseFloat(minWifiSpeed) };
    }

    if (hasPhoneBooths) {
      where.hasPhoneBooths = true;
    }

    if (hasNoMusic) {
      where.hasNoMusic = true;
    }

    if (hasQuietZone) {
      where.hasQuietZone = true;
    }

    if (hasAncHeadsetRental) {
      where.hasAncHeadsetRental = true;
    }
    if (musicStyle && musicStyle !== "all") {
      if (musicStyle === "no_music") {
        where.OR = [{ musicStyle: "no_music" }, { hasNoMusic: true }];
      } else {
        where.musicStyle = musicStyle;
      }
    }
    if (singleOriginBeans) {
      where.singleOriginBeans = true;
    }

    if (specialtyEspresso) {
      where.specialtyEspresso = true;
    }

    if (oatAlmondMilk) {
      where.oatAlmondMilk = true;
    }

    if (pourOverAvailable) {
      where.pourOverAvailable = true;
    }
    if (petsAllowedIndoors) {
      where.petsAllowedIndoors = true;
    }

    if (patioOnly) {
      where.patioOnly = true;
    }

    if (waterBowlsProvided) {
      where.waterBowlsProvided = true;
    }

    if (dogFriendly) {
      where.dogFriendly = true;
    }

    if (catsAllowed) {
      where.catsAllowed = true;
    }

    if (lighting) {
      where.lighting = lighting;
    }

    if (rawData.cities) {
      const cityList = splitSearchList(String(rawData.cities));
      if (cityList.length > 0) {
        const cityConditions = cityList.map((city: string) => ({
          address: { contains: city, mode: "insensitive" },
        }));
        if (where.OR) {
          where.AND = [{ OR: where.OR }, { OR: cityConditions }];
          delete where.OR;
        } else {
          where.OR = cityConditions;
        }
      }
    }

    const querySearch = rawData.query || rawData.q;
    if (querySearch) recordVenueSearch(querySearch);
    let total: number;
    let venues: any[];
    let fuzzyMatched = false;
    let lowConfidenceFallback = false;
    let suggestedQuery: string | undefined;

    if (querySearch) {
      const ranked = await searchVenuesWithRrf(querySearch, {
        minLat: where.latitude?.gte,
        maxLat: where.latitude?.lte,
        minLng: where.longitude?.gte,
        maxLng: where.longitude?.lte,
        category: where.category,
        cities: rawData.cities
          ? splitSearchList(String(rawData.cities))
          : undefined,
        semanticWeight:
          rawData.semanticWeight !== undefined &&
          Number.isFinite(Number(rawData.semanticWeight))
            ? Number(rawData.semanticWeight)
            : undefined,
        fullTextWeight:
          rawData.fullTextWeight !== undefined &&
          Number.isFinite(Number(rawData.fullTextWeight))
            ? Number(rawData.fullTextWeight)
            : undefined,
      });
      fuzzyMatched = Boolean(ranked.fuzzyMatched);
      lowConfidenceFallback = Boolean(ranked.lowConfidenceFallback);
      suggestedQuery = ranked.suggestedQuery;
      const rankedIds = ranked.map(({ id }) => id);
      const matchingVenues = rankedIds.length
        ? await prisma.venue.findMany({
            where: { AND: [where, { id: { in: rankedIds } }] },
            include: VENUE_INCLUDE,
          })
        : [];
      const venueMap = new Map(
        matchingVenues.map((venue) => [venue.id, venue]),
      );
      const orderedVenues = rankedIds
        .map((id) => venueMap.get(id))
        .filter((venue): venue is (typeof matchingVenues)[number] =>
          Boolean(venue),
        );
      total = orderedVenues.length;
      venues = labelFuzzySuggestions(
        orderedVenues.slice(skip, skip + limit).map(attachWifiLastTestedAt),
        ranked,
      );
    } else {
      total = await prisma.venue.count({ where });
      venues = (
        await prisma.venue.findMany({
          where,
          include: VENUE_INCLUDE,
          skip,
          take: limit,
        })
      ).map(attachWifiLastTestedAt);
    }

    // ── Fuzzy typo-tolerant search fallback (#3958) ─────────────────────────
    // If strict substring search returned 0 results and a text query was provided,
    // fetch candidate venues and apply Levenshtein / Damerau-Levenshtein distance.
    if (
      venues.length === 0 &&
      querySearch &&
      typeof querySearch === "string" &&
      querySearch.trim().length >= 3
    ) {
      const { fuzzyFilterVenues } = await import("@/lib/search/fuzzySearch");

      // Build fallback query without the strict text query condition
      const fallbackWhere = { ...where };
      if (fallbackWhere.AND) {
        fallbackWhere.AND = fallbackWhere.AND.filter((cond: any) => {
          if (!cond.OR || !Array.isArray(cond.OR)) return true;
          const isQueryCond = cond.OR.some(
            (c: any) =>
              c.name?.contains === querySearch ||
              c.address?.contains === querySearch,
          );
          return !isQueryCond;
        });
        if (fallbackWhere.AND.length === 0) delete fallbackWhere.AND;
      } else {
        delete fallbackWhere.OR;
      }

      const allCandidates = await prisma.venue.findMany({
        where: fallbackWhere,
        select: {
          id: true,
          name: true,
          address: true,
        },
        take: 500,
      });

      const matchedFuzzy = fuzzyFilterVenues(allCandidates, querySearch);
      if (matchedFuzzy.length > 0) {
        fuzzyMatched = true;
        suggestedQuery = matchedFuzzy[0]?.name;
        total = matchedFuzzy.length;
        const pageItems = matchedFuzzy.slice(skip, skip + limit);
        const pageIds = pageItems.map((v) => v.id);

        if (pageIds.length > 0) {
          const detailedVenues = await prisma.venue.findMany({
            where: { id: { in: pageIds } },
            include: VENUE_INCLUDE,
          });

          const venueMap = new Map(detailedVenues.map((v) => [v.id, v]));
          venues = pageIds
            .map((id) => venueMap.get(id))
            .filter(Boolean)
            .map((v) =>
              attachWifiLastTestedAt(v as (typeof detailedVenues)[number]),
            );
        } else {
          venues = [];
        }
      } else {
        suggestedQuery = suggestVenueQuery(
          querySearch,
          allCandidates.map((venue) => venue.name),
        );
      }
    }

    const body = {
      venues,
      ...(suggestedQuery && { suggestedQuery }),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: skip + venues.length < total,
      },
      fuzzyMatched: Boolean(fuzzyMatched),
      ...(lowConfidenceFallback && { lowConfidenceFallback: true }),
      ...(suggestedQuery
        ? {
            suggestedQuery,
            notice: `Showing results for ${suggestedQuery}`,
          }
        : {}),
    };
    return querySearch
      ? makeSearchResponse(req, userId, querySearch, body)
      : NextResponse.json(body);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: string })?.code;
    const isDbUnavailable =
      code === "P1001" ||
      code === "P1000" ||
      code === "ECONNREFUSED" ||
      msg.includes("ECONNREFUSED") ||
      msg.includes("Can't reach database server");

    if (isDbUnavailable) {
      const sp = req.nextUrl.searchParams;
      const lat = Number(sp.get("lat"));
      const lng = Number(sp.get("lng"));
      const radius = Number(sp.get("radius")) || 5000;
      const category = sp.get("category") || undefined;
      const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

      let fallbackVenues: unknown[] = [];
      if (hasCoords) {
        try {
          const result = await dataAgent({
            location: { lat, lng },
            radius,
            category: category as any,
          });
          fallbackVenues = result.venues.map((v) => ({
            ...v,
            latitude: v.lat,
            longitude: v.lng,
          }));
        } catch {
          fallbackVenues = [];
        }
      }

      return NextResponse.json({
        venues: fallbackVenues,
        pagination: {
          page: 1,
          limit: 20,
          total: fallbackVenues.length,
          totalPages: fallbackVenues.length > 0 ? 1 : 0,
        },
        fallback: "openstreetmap",
      });
    }

    console.error("GET /api/venues error:", error);
    return NextResponse.json(
      { error: "Failed to fetch venues" },
      { status: 500 },
    );
  }
}

// POST /api/venues - Add crowdsourced venue
export async function POST(req: NextRequest) {
  try {
    let userId: string | null = null;
    try {
      const authState = await auth();
      userId = authState?.userId ?? null;
    } catch {
      userId = null;
    }

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (!(await rateLimit(`venue-create:${userId}`, 10))) {
      return NextResponse.json(
        { error: "Too many submissions. Please wait a minute." },
        { status: 429 },
      );
    }

    await ensureUserExists(userId);

    const body = await req.json();

    // Validate request body with Zod
    const validation = validateRequest(venueCreateSchema, body);
    if (!validation.success) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }
    const {
      name,
      latitude,
      longitude,
      category,
      address,
      wifiQuality,
      hasOutlets,
      noiseLevel,
      hasErgonomic,
      hasStandingDesk,
      hasExternalMonitor,
      outletDensity,
      wifiSpeed,
      hasPhoneBooths,
      hasNoMusic,
      hasQuietZone,
      hasAncHeadsetRental,
      lighting,
      petsAllowedIndoors,
      patioOnly,
      waterBowlsProvided,
      dogFriendly,
      catsAllowed,
      singleOriginBeans,
      specialtyEspresso,
      oatAlmondMilk,
      pourOverAvailable,
      musicStyle,
      placeId,
      rating,
      imageUrl,
    } = validation.data;

    // Validate placeId (required for upsert)
    if (!placeId) {
      return NextResponse.json(
        { error: "placeId is required" },
        { status: 400 },
      );
    }

    const cleanImageUrl =
      imageUrl && imageUrl.trim() !== "" ? imageUrl.trim() : null;

    const existing = await prisma.venue.findUnique({
      where: { placeId },
      select: { isClaimed: true, ownerId: true },
    });
    if (existing?.isClaimed && existing.ownerId !== userId) {
      return NextResponse.json(
        {
          error:
            "This venue is managed by its owner. Rate it instead to share your experience.",
        },
        { status: 403 },
      );
    }

    let requiresReview = false;

    // Run Vision Validation if an image was provided
    if (cleanImageUrl) {
      const visionResult = await analyzeVenueImage(cleanImageUrl, {
        hasOutlets,
        category,
      });

      // Flag for review if it's not a workspace or if outlets are claimed but not visible (and model is fairly confident)
      if (
        !visionResult.isWorkspace ||
        (hasOutlets &&
          !visionResult.visibleOutlets &&
          visionResult.confidenceScore > 60)
      ) {
        requiresReview = true;
      }
    }

    // Upsert venue (update if exists, create if not)
    const venue = await prisma.venue.upsert({
      where: { placeId },
      update: {
        wifiQuality,
        hasOutlets,
        noiseLevel,
        hasErgonomic,
        hasStandingDesk,
        hasExternalMonitor,
        outletDensity,
        wifiSpeed,
        hasPhoneBooths,
        hasAncHeadsetRental,
        hasNoMusic,
        hasQuietZone,
        lighting,
        petsAllowedIndoors,
        patioOnly,
        waterBowlsProvided,
        dogFriendly,
        catsAllowed,
        singleOriginBeans,
        specialtyEspresso,
        oatAlmondMilk,
        pourOverAvailable,
        musicStyle,
        crowdsourced: true,
        requiresReview,
        ...(cleanImageUrl && { imageUrl: cleanImageUrl }),
      },
      create: {
        placeId,
        name,
        latitude,
        longitude,
        category,
        address,
        rating: rating ?? null,
        wifiQuality,
        hasOutlets: hasOutlets || false,
        noiseLevel,
        hasErgonomic: hasErgonomic || false,
        hasStandingDesk: hasStandingDesk || false,
        hasExternalMonitor: hasExternalMonitor || false,
        outletDensity: outletDensity || "none",
        wifiSpeed: wifiSpeed || null,
        hasPhoneBooths: hasPhoneBooths || false,
        hasNoMusic: hasNoMusic || false,
        hasQuietZone: hasQuietZone || false,
        hasAncHeadsetRental: hasAncHeadsetRental || false,
        lighting,
        petsAllowedIndoors: petsAllowedIndoors || false,
        patioOnly: patioOnly || false,
        waterBowlsProvided: waterBowlsProvided || false,
        dogFriendly: dogFriendly || false,
        catsAllowed: catsAllowed || false,
        singleOriginBeans: singleOriginBeans || false,
        specialtyEspresso: specialtyEspresso || false,
        oatAlmondMilk: oatAlmondMilk || false,
        pourOverAvailable: pourOverAvailable || false,
        musicStyle,
        crowdsourced: true,
        requiresReview,
        imageUrl: cleanImageUrl,
        creatorId: userId,
      },
    });

    void indexVenueSearchEmbedding(
      venue.id,
      [
        venue.name,
        venue.category,
        venue.address,
        ...(venue.foodTags ?? []),
        ...(venue.powerTypes ?? []),
        venue.noiseLevel,
        venue.lighting,
        venue.musicStyle,
        venue.wifiQuality !== null ? "wifi wireless internet" : null,
        venue.wifiSpeed !== null ? `${venue.wifiSpeed} mbps fast wifi` : null,
        venue.hasOutlets ? "power outlets charging" : null,
        venue.hasErgonomic ? "ergonomic seating chair" : null,
        venue.hasPhoneBooths ? "phone booth private calls" : null,
        venue.hasQuietZone || venue.noiseLevel === "quiet"
          ? "quiet focus concentration"
          : null,
        venue.hasNoMusic ? "no music silent" : null,
        venue.dogFriendly || venue.petsAllowedIndoors
          ? "dog pet friendly"
          : null,
        venue.hasAncHeadsetRental ? "noise cancelling headset" : null,
      ]
        .filter(Boolean)
        .join(" "),
    );

    if (venue.creatorId === userId) {
      emitWebhookEvent(userId, "VENUE_CREATED", {
        venueId: venue.id,
        name: venue.name,
        category: venue.category,
        address: venue.address,
        latitude: venue.latitude,
        longitude: venue.longitude,
        requiresReview: venue.requiresReview,
      });
    }

    return NextResponse.json({ venue }, { status: 201 });
  } catch (error) {
    console.error("POST /api/venues error:", error);
    return NextResponse.json(
      { error: "Failed to create venue" },
      { status: 500 },
    );
  }
}
