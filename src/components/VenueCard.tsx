"use client";
import { VenueShareButton } from "@/components/social/VenueShareButton";
import { MapMarker } from "@/types/map";
import {
  Star,
  Wifi,
  Zap,
  Navigation,
  Heart,
  Headphones,
  MessageSquare,
  Clock,
  ExternalLink,
  Loader2,
  TreePine,
  Accessibility,
  AlertTriangle,
  Sun,
  VolumeX,
  Calendar,
  Printer,
  Plug,
  Smartphone,
  BatteryCharging,
  Car,
  CircleDollarSign,
  Copy,
  Bike,
  Shield,
  PawPrint,
  BadgeCheck,
  Music,
  Sunset,
  Monitor,
  ArrowUpDown,
} from "lucide-react";
import { useState, useEffect, useId } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { getVenueCoverTransitionName } from "@/lib/viewTransitions";
import dynamic from "next/dynamic";

const NoiseTimeChart = dynamic(
  () => import("@/components/noise/NoiseTimeChart"),
  {
    ssr: false,
    loading: () => <div className="h-16 animate-pulse bg-muted rounded" />,
  },
);

const AmbientSoundPlayer = dynamic(
  () => import("@/components/noise/AmbientSoundPlayer"),
  {
    ssr: false,
  },
);
import { AddToFolderModal } from "@/components/collections/AddToFolderModal";
import { FolderPlus } from "lucide-react";
import { MachSpeedBadge } from "@/components/ui/NoiseLevelBadge";
import { VenueSoundBadge } from "@/components/venue/VenueSoundBadge";
import { useCurrency } from "@/context/CurrencyContext";
import { useHoverPredictor } from "@/hooks/useHoverPredictor";
import { getVenueHoursStatus } from "@/lib/venueHours";
import { MUSIC_GENRE_EMOJI, type MusicGenre } from "@/hooks/useLiveVenueData";
import { HighlightedText } from "@/components/ui/HighlightedText";
import { useSeatAvailability } from "@/hooks/useSeatAvailability";
import { formatWalkingTimeBadge, haversineKm } from "@/lib/distance";
import { generateBlurSvgDataUri } from "@/lib/image/blurPlaceholder";
import {
  calculateVenueSolarPhase,
  supportsCircadianLighting,
} from "@/lib/geo/circadianLighting";
import { useDataSaver } from "@/hooks/useDataSaver";

interface VenueEnrichData {
  found: boolean;
  venueId?: string;
  fsqId?: string;
  rating?: number;
  price?: number;
  photos?: string[];
  tips?: Array<{ text: string; createdAt: string }>;
  hours?: { open_now?: boolean; display?: string };
  opening_hours?: string;
  website?: string;
  amenities?: {
    wifi?: boolean;
    outdoor_seating?: boolean;
    wheelchair?: boolean;
  };
  categories?: string[];
}

/**
 * Formats latitude and longitude coordinates into military aviation waypoint format:
 * WP-<hash> // <lat>°N/S <lng>°E/W
 */
export function formatTacticalWaypoint(
  lat: number,
  lng: number,
): {
  waypointCode: string;
  gridCoordinate: string;
  formatted: string;
  fullDecimal: string;
} {
  // Deterministic 4-digit aviation waypoint hash
  const latFactor = Math.abs(Math.round(lat * 1000));
  const lngFactor = Math.abs(Math.round(lng * 1000));
  const hash = String(((latFactor * 37 + lngFactor * 17) % 9000) + 1000);
  const waypointCode = `WP-${hash}`;

  const latDir = lat >= 0 ? "N" : "S";
  const lngDir = lng >= 0 ? "E" : "W";
  const latFormatted = `${Math.abs(lat).toFixed(2)}°${latDir}`;
  const lngFormatted = `${Math.abs(lng).toFixed(2)}°${lngDir}`;
  const gridCoordinate = `${latFormatted} ${lngFormatted}`;
  const formatted = `${waypointCode} // ${gridCoordinate}`;
  const fullDecimal = `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

  return {
    waypointCode,
    gridCoordinate,
    formatted,
    fullDecimal,
  };
}

export interface TacticalWaypointPillProps {
  latitude: number;
  longitude: number;
  className?: string;
  venueName?: string;
}

/**
 * TacticalWaypointPill: Renders military aviation grid coordinates with emerald monospaced typography.
 * Flips on hover/focus to display tactical waypoint navigation symbology.
 */
export function TacticalWaypointPill({
  latitude,
  longitude,
  className = "",
  venueName,
}: TacticalWaypointPillProps) {
  const [isHovered, setIsHovered] = useState(false);
  const { waypointCode, gridCoordinate, formatted, fullDecimal } =
    formatTacticalWaypoint(latitude, longitude);

  return (
    <div
      role="status"
      tabIndex={0}
      data-testid="tactical-waypoint-pill"
      aria-label={`Tactical Waypoint ${waypointCode}: ${fullDecimal}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onFocus={() => setIsHovered(true)}
      onBlur={() => setIsHovered(false)}
      className={`group relative inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border border-emerald-500/30 bg-emerald-950/40 text-emerald-400 font-mono text-[11px] tracking-tight transition-all duration-300 hover:border-emerald-400 hover:bg-emerald-900/40 hover:shadow-sm hover:shadow-emerald-500/20 cursor-crosshair select-none ${className}`}
    >
      {/* Test pilot symbology target icon */}
      <span className="relative flex h-2 w-2 shrink-0">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
      </span>

      {/* Monospaced aviation waypoint code & grid coordinates with flip transition */}
      <span className="font-mono font-bold tracking-wider text-emerald-300">
        {isHovered ? formatted : waypointCode}
      </span>
      {!isHovered && (
        <span className="text-[10px] text-emerald-500/70 font-mono">
          {gridCoordinate}
        </span>
      )}

      {/* Accessible Tooltip with full decimal coordinates */}
      <div
        role="tooltip"
        data-testid="tactical-waypoint-tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:flex group-focus-within:flex flex-col gap-1 w-64 p-2.5 rounded-lg bg-zinc-900 text-zinc-100 text-xs shadow-xl border border-emerald-500/30 z-50 transition-opacity"
      >
        <div className="font-mono font-bold text-emerald-400 flex items-center justify-between">
          <span>🎯 {waypointCode}</span>
          <span className="text-[10px] text-zinc-400 uppercase font-sans">
            Aviation Grid
          </span>
        </div>
        <div className="text-[11px] text-zinc-300 font-mono">
          {gridCoordinate}
        </div>
        <div className="text-[10px] text-emerald-300/80 font-mono mt-0.5 pt-1 border-t border-zinc-800">
          GPS: {fullDecimal}
        </div>
        {venueName && (
          <div className="text-[10px] text-zinc-400 truncate">
            Target: {venueName}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Formats a WiFi speed-test timestamp into a localized date/time string.
 * Returns null when the timestamp is missing or invalid.
 */
export function formatWifiLastTested(
  value?: string | Date | null,
): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

interface WifiVerifiedTooltipBadgeProps {
  label: string;
  speedMbps?: number | null;
  lastTestedAt?: string | Date | null;
  testId: string;
  tooltipTestId: string;
  className: string;
  icon: React.ReactNode;
}

function WifiVerifiedTooltipBadge({
  label,
  speedMbps,
  lastTestedAt,
  testId,
  tooltipTestId,
  className,
  icon,
}: WifiVerifiedTooltipBadgeProps) {
  const [isOpen, setIsOpen] = useState(false);
  const tooltipId = useId();

  const hasValidSpeed =
    typeof speedMbps === "number" &&
    Number.isFinite(speedMbps) &&
    speedMbps > 0;
  const formattedLastTested = formatWifiLastTested(lastTestedAt);

  return (
    <span className="relative inline-flex items-center">
      <span
        tabIndex={0}
        data-testid={testId}
        aria-describedby={isOpen ? tooltipId : undefined}
        onMouseEnter={() => setIsOpen(true)}
        onMouseLeave={() => setIsOpen(false)}
        onFocus={() => setIsOpen(true)}
        onBlur={() => setIsOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setIsOpen(false);
          }
        }}
        className={`${className} cursor-help focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1`}
      >
        {icon}
        <span>{label}</span>
      </span>

      {isOpen && (
        <div
          id={tooltipId}
          role="tooltip"
          data-testid={tooltipTestId}
          className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 flex flex-col gap-1 w-56 p-2.5 rounded-lg bg-zinc-900 text-zinc-100 text-xs shadow-xl border border-zinc-700 z-50"
        >
          <div className="font-semibold text-zinc-100 border-b border-zinc-800 pb-1">
            Verified WiFi Speed
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-400">Speed</span>
            <span className="font-mono font-semibold text-emerald-400">
              {hasValidSpeed ? `${speedMbps} Mbps` : "Speed unavailable"}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="text-zinc-400">Last tested</span>
            <span className="font-medium text-zinc-200 text-right">
              {formattedLastTested ?? "Not available"}
            </span>
          </div>
        </div>
      )}
    </span>
  );
}

interface VenueCardProps {
  venue: MapMarker;
  onGetDirections?: (venue: MapMarker) => void;
  onSaveFavorite?: (venue: MapMarker) => void;
  onRate?: (venue: MapMarker) => void;
  // --- New Props for Issue #614 ---
  isSelected?: boolean;
  onToggleCompare?: (venue: MapMarker) => void;
  compareDisabled?: boolean;
  liveData?: {
    musicGenre?: MusicGenre | null;
    count?: number;
    status?: string;
  };
  checkedInVenueId?: string | null;
  onReportMusicGenre?: (genre: MusicGenre) => void;
  /** Active search query — matching terms are highlighted in the venue name */
  searchQuery?: string;
  /** Optional timestamp override for computing local solar phase */
  currentTimestamp?: Date | number;
  /** Optional override for Data Saver mode */
  isDataSaver?: boolean;
  /** Optional tactical waypoint pill display */
  showTacticalWaypoint?: boolean;
}

interface VoteMetricState {
  confidenceScore: number;
  upvotes: number;
  downvotes: number;
  hidden: boolean;
  userVote: boolean | null;
}

// Shared keyboard focus style for the card's icon and action controls (#7941).
const ACTION_FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-blue-500";

export function VenueCard({
  venue,
  onGetDirections,
  onSaveFavorite,
  onRate,
  isSelected,
  onToggleCompare,
  compareDisabled,
  liveData,
  checkedInVenueId,
  onReportMusicGenre,
  searchQuery = "",
  currentTimestamp,
  isDataSaver: isDataSaverProp,
  showTacticalWaypoint,
}: VenueCardProps) {
  const { isDataSaver: globalDataSaver } = useDataSaver();
  const effectiveDataSaver =
    typeof isDataSaverProp === "boolean" ? isDataSaverProp : globalDataSaver;

  const [isFavorited, setIsFavorited] = useState(false);
  const [isSavingFavorite, setIsSavingFavorite] = useState(false);
  const [enrichData, setEnrichData] = useState<VenueEnrichData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { availability } = useSeatAvailability();
  const liveOccupancy = availability[venue.id];
  const [photoIndex, setPhotoIndex] = useState(0);
  const [photoError, setPhotoError] = useState(false);
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [copiedAddress, setCopiedAddress] = useState(false);
  const [enableTransition, setEnableTransition] = useState(false);
  const [showGenreDropdown, setShowGenreDropdown] = useState(false);
  const [userLocation, setUserLocation] = useState<{
    lat: number;
    lng: number;
  } | null>(null);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          setUserLocation({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          }),
        () => setUserLocation(null),
        { maximumAge: 60000, timeout: 5000 },
      );
    }
  }, []);

  const distanceKm = userLocation
    ? haversineKm(
        userLocation.lat,
        userLocation.lng,
        venue.position.lat,
        venue.position.lng,
      )
    : null;

  const isCheckedInHere = checkedInVenueId === venue.id;
  const activeMusicGenre = liveData?.musicGenre ?? null;

  const isCircadianSupported = supportsCircadianLighting(venue);
  const circadianStatus = isCircadianSupported
    ? calculateVenueSolarPhase(
        venue.position?.lat ?? 0,
        currentTimestamp ?? new Date(),
        venue.position?.lng ?? 0,
      )
    : null;

  // Defer time-dependent rendering (open/closed status) to after hydration to
  // prevent SSR/client mismatch caused by new Date() producing different values
  // on server vs. client.
  const [isClient, setIsClient] = useState(false);
  useEffect(() => {
    setIsClient(true);
  }, []);

  const { currency } = useCurrency();
  const router = useRouter();

  const hoverPredictorRef = useHoverPredictor({
    onPredict: () => {
      if (venue.id) {
        router.prefetch(`/venues/${venue.id}`);
      }
      if (
        typeof navigator !== "undefined" &&
        navigator.serviceWorker?.controller
      ) {
        navigator.serviceWorker.controller.postMessage({
          type: "PREFETCH_VENUE",
          payload: {
            venueId: venue.id,
            position: venue.position,
          },
        });
      }
    },
    velocityThreshold: 0.5,
    hoverTimeThreshold: 300,
  });

  // Helper function to convert base USD price
  const formatPrice = (basePriceUSD: number) => {
    // Standard conversion rates (can be replaced with live API later)
    const rates: Record<string, number> = {
      USD: 1,
      EUR: 0.92,
      GBP: 0.79,
      INR: 83.5,
      JPY: 155.0,
    };

    const symbols: Record<string, string> = {
      USD: "$",
      EUR: "€",
      GBP: "£",
      INR: "₹",
      JPY: "¥",
    };

    const rate = rates[currency] ?? 1;
    const symbol = symbols[currency] ?? "$";
    const convertedPrice = basePriceUSD * rate;
    return `${symbol}${convertedPrice.toFixed(2)}`;
  };

  // =========================================================================
  // COMMUNITY VERIFICATION VOTE STATE TRACKING SYSTEM
  // =========================================================================
  const [voteMetrics, setVoteMetrics] = useState<
    Record<string, VoteMetricState>
  >({
    wifi: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    outlets: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    ergonomic: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    silentRoom: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    studyTable: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    scanner: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    freeStreetParking: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    paidGarage: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    bicycleRack: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    secureMotorcycleParking: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    petsAllowedIndoors: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    dogFriendly: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
    catsAllowed: {
      confidenceScore: 100,
      upvotes: 0,
      downvotes: 0,
      hidden: false,
      userVote: null,
    },
  });

  // Load real vote metrics from the database on mount
  useEffect(() => {
    let ignore = false;
    async function loadVoteMetrics() {
      try {
        const response = await fetch(`/api/venues/${venue.id}/amenity-votes`);
        if (response.ok) {
          const data = await response.json();
          if (!ignore) {
            setVoteMetrics((prev) => ({ ...prev, ...data.metrics }));
          }
        }
      } catch (error) {
        if (!ignore) {
          console.error("Failed to load amenity vote metrics:", error);
        }
      }
    }
    loadVoteMetrics();
    return () => {
      ignore = true;
    };
  }, [venue.id]);

  useEffect(() => {
    const timer = setTimeout(() => setEnableTransition(true), 500);
    return () => clearTimeout(timer);
  }, []);

  // Async dynamic vote submittal query processor
  const submitAmenityVote = async (
    amenityKey:
      | "wifi"
      | "outlets"
      | "ergonomic"
      | "silentRoom"
      | "studyTable"
      | "scanner"
      | "freeStreetParking"
      | "paidGarage"
      | "bicycleRack"
      | "secureMotorcycleParking"
      | "petsAllowedIndoors"
      | "dogFriendly"
      | "catsAllowed",
    isUpvote: boolean,
  ) => {
    try {
      const response = await fetch("/api/venues/amenity-vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          venueId: venue.id,
          amenity: amenityKey,
          isUpvote,
        }),
      });

      if (response.ok) {
        const data = await response.json();
        setVoteMetrics((prev) => ({
          ...prev,
          [amenityKey]: {
            confidenceScore: data.confidenceScore,
            upvotes: data.upvotes,
            downvotes: data.downvotes,
            hidden: data.hidden,
            userVote: isUpvote,
          },
        }));
      }
    } catch (error) {
      console.error("Failed to post metadata verification score:", error);
    }
  };

  // Fetch venue data from OSM + Unsplash (FREE)
  useEffect(() => {
    let ignore = false;
    async function enrichVenue() {
      if (!venue.position) return;

      setIsLoading(true);
      try {
        const params = new URLSearchParams({
          name: venue.name,
          lat: venue.position.lat.toString(),
          lng: venue.position.lng.toString(),
        });

        const response = await fetch(`/api/venues/enrich?${params}`);
        if (response.ok) {
          const data = await response.json();
          if (!ignore) {
            setEnrichData(data);
          }
        }
      } catch (error) {
        if (!ignore) {
          console.error("Failed to enrich venue:", error);
        }
      } finally {
        if (!ignore) {
          setIsLoading(false);
        }
      }
    }

    enrichVenue();
    return () => {
      ignore = true;
    };
  }, [venue.name, venue.position]);

  const handleFavorite = async () => {
    if (isSavingFavorite) return; // ignore rapid double-clicks

    const previous = isFavorited;
    setIsSavingFavorite(true);
    setIsFavorited(!previous);
    try {
      await onSaveFavorite?.(venue);
    } catch (err) {
      setIsFavorited(previous); // revert optimistic update on failure
      console.error("Failed to save favorite:", err);
    } finally {
      setIsSavingFavorite(false);
    }
  };

  // Cycle through photos
  const nextPhoto = () => {
    if (enrichData?.photos && enrichData.photos.length > 1) {
      setPhotoIndex((prev) => (prev + 1) % enrichData.photos!.length);
      setPhotoError(false);
    }
  };

  const displayRating = enrichData?.rating ?? venue.rating ?? 0;
  const photos = enrichData?.photos || venue.photos || [];
  const amenities = enrichData?.amenities;

  // Determine low confidence threshold parameters to trigger notice blocks
  const wifiLowConfidence = venue.wifiQuality && voteMetrics.wifi.hidden;
  const outletsLowConfidence = venue.hasOutlets && voteMetrics.outlets.hidden;
  const ergonomicLowConfidence =
    venue.amenities?.hasErgonomic && voteMetrics.ergonomic.hidden;

  const isLibrary = venue.category?.toLowerCase() === "library";
  const silentRoomLowConfidence = isLibrary && voteMetrics.silentRoom.hidden;
  const studyTableLowConfidence = isLibrary && voteMetrics.studyTable.hidden;
  const scannerLowConfidence = isLibrary && voteMetrics.scanner.hidden;

  const wifiSpeedMbps =
    typeof venue.wifiSpeed === "number"
      ? venue.wifiSpeed
      : typeof venue.amenities?.wifiSpeed === "number"
        ? venue.amenities.wifiSpeed
        : null;
  const wifiLastTestedAt =
    venue.wifiLastTestedAt ?? venue.amenities?.wifiLastTestedAt ?? null;

  return (
    <div
      ref={hoverPredictorRef}
      className="antialiased bg-white dark:bg-zinc-900 rounded-3xl overflow-hidden shadow-[0_10px_30px_rgba(0,0,0,0.04)] border border-zinc-100 dark:border-zinc-800 transition-all hover:shadow-[0_20px_50px_rgba(0,0,0,0.1)] flex flex-col h-full group/card relative"
    >
      {wifiLowConfidence && (
        <div className="flex items-center gap-2 bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 text-[10px] text-amber-600 dark:text-amber-400 font-bold">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>
            Users report reliable **WiFi** might not be available here.
          </span>
        </div>
      )}
      {outletsLowConfidence && (
        <div className="flex items-center gap-2 bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 text-[10px] text-amber-600 dark:text-amber-400 font-bold">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>
            Users report **Power Outlets** might be broken or missing.
          </span>
        </div>
      )}
      {silentRoomLowConfidence && (
        <div className="flex items-center gap-2 bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 text-[10px] text-amber-600 dark:text-amber-400 font-bold">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>
            Users report **Strict Silent Rooms** might not be available here.
          </span>
        </div>
      )}
      {studyTableLowConfidence && (
        <div className="flex items-center gap-2 bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 text-[10px] text-amber-600 dark:text-amber-400 font-bold">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>
            Users report **Bookable Study Tables** might not be available here.
          </span>
        </div>
      )}
      {scannerLowConfidence && (
        <div className="flex items-center gap-2 bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 text-[10px] text-amber-600 dark:text-amber-400 font-bold">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>
            Users report **Scanners/Printers** might not be available here.
          </span>
        </div>
      )}
      {ergonomicLowConfidence && (
        <div className="flex items-center gap-2 bg-amber-500/10 border-b border-amber-500/20 px-4 py-2 text-xs text-amber-600 dark:text-amber-400 font-medium">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Users report **ergonomic seating** may not be available here.
          </span>
        </div>
      )}

      {/* Photo Section */}
      {photos.length > 0 && (
        <div
          className="relative h-32 bg-zinc-100 dark:bg-zinc-800 cursor-pointer overflow-hidden"
          onClick={nextPhoto}
        >
          <Image
            src={
              photoError ? "/images/venue-placeholder.svg" : photos[photoIndex]
            }
            alt={"Photo of " + venue.name}
            fill
            className="object-cover transition-opacity duration-300 ease-in-out"
            placeholder="blur"
            blurDataURL={generateBlurSvgDataUri(
              photos[photoIndex] || venue.name,
            )}
            unoptimized // External URLs from Foursquare
            quality={effectiveDataSaver ? 30 : 75}
            data-quality={effectiveDataSaver ? "low" : "high"}
            data-datasaver={effectiveDataSaver ? "true" : "false"}
            onError={() => setPhotoError(true)}
            style={{
              viewTransitionName: getVenueCoverTransitionName(venue.id),
            }}
          />
          {photos.length > 1 && (
            <div className="absolute bottom-2 right-2 px-2 py-1 bg-black/60 rounded-full text-xs text-white">
              {photoIndex + 1}/{photos.length}
            </div>
          )}
          {/* Category Badge */}
          {enrichData?.categories?.[0] && (
            <div className="absolute top-2 left-2 px-2 py-1 rounded-full text-xs font-medium bg-blue-500 text-white z-10">
              {enrichData.categories[0]}
            </div>
          )}

          {/* NEW: Compare Checkbox UI */}
          {onToggleCompare && (
            <div
              className="absolute top-2 right-2 z-20 flex items-center gap-2 bg-white/90 dark:bg-black/80 px-2 py-1 rounded-md shadow-sm backdrop-blur-sm cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                if (!(!isSelected && compareDisabled)) {
                  onToggleCompare(venue);
                }
              }}
            >
              <input
                type="checkbox"
                checked={isSelected}
                readOnly
                disabled={!isSelected && compareDisabled}
                className="w-4 h-4 accent-text rounded border-zinc-300 focus:ring-[var(--primary-accent)] disabled:opacity-50 pointer-events-none"
              />
              <span className="text-xs font-bold text-zinc-800 dark:text-zinc-200 select-none pointer-events-none">
                Compare
              </span>
            </div>
          )}
        </div>
      )}

      {/* Fallback Checkbox (If no photos exist) */}
      {photos.length === 0 && onToggleCompare && (
        <div
          className="absolute top-2 right-2 z-20 flex items-center gap-2 bg-white/90 dark:bg-black/80 px-2 py-1 rounded-md shadow-sm border border-zinc-200 dark:border-zinc-700 cursor-pointer"
          onClick={(e) => {
            e.stopPropagation();
            if (!(!isSelected && compareDisabled)) {
              onToggleCompare(venue);
            }
          }}
        >
          <input
            type="checkbox"
            checked={isSelected}
            readOnly
            disabled={!isSelected && compareDisabled}
            className="w-4 h-4 accent-text rounded border-zinc-300 focus:ring-[var(--primary-accent)] disabled:opacity-50 pointer-events-none"
          />
          <span className="text-xs font-bold text-zinc-800 dark:text-zinc-200 select-none pointer-events-none">
            Compare
          </span>
        </div>
      )}

      <div className="p-4">
        {/* Header */}
        <div className="flex items-start justify-between mb-2 mt-4">
          <div className="flex-1">
            <h3 className="font-semibold text-zinc-900 dark:text-zinc-50 flex items-center gap-2">
              {venue.id ? (
                <Link
                  href={`/venues/${venue.id}`}
                  className="hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                >
                  <HighlightedText text={venue.name} query={searchQuery} />
                </Link>
              ) : (
                <HighlightedText text={venue.name} query={searchQuery} />
              )}
              {venue.isClaimed && (
                <span title="Verified Host" className="inline-flex shrink-0">
                  <BadgeCheck className="w-4 h-4 text-green-500 shrink-0" />
                </span>
              )}
              {isLoading && (
                <Loader2 className="w-3 h-3 animate-spin accent-text shrink-0" />
              )}
            </h3>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {venue.address || "Address not available"}
            </p>
            {venue.address && (
              <button
                type="button"
                aria-label={copiedAddress ? "Address copied" : "Copy address"}
                title={copiedAddress ? "Address copied" : "Copy address"}
                onClick={() => {
                  void navigator.clipboard.writeText(venue.address!).then(() => {
                    setCopiedAddress(true);
                    setTimeout(() => setCopiedAddress(false), 2000);
                  });
                }}
                className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-medium text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 transition-colors"
              >
                <Copy className="w-3 h-3" />
                {copiedAddress ? "Copied!" : "Copy address"}
              </button>
            )}
            {distanceKm !== null && (
              <div className="mt-1.5 mb-1 flex items-center">
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border border-blue-100 dark:border-blue-800/50">
                  <Navigation className="w-3 h-3" />
                  {formatWalkingTimeBadge(distanceKm)}
                </span>
              </div>
            )}
            {(showTacticalWaypoint || (venue as any)?.showTacticalWaypoint) &&
              venue.position?.lat != null &&
              venue.position?.lng != null && (
                <div className="mt-1.5 mb-1 flex items-center">
                  <TacticalWaypointPill
                    latitude={venue.position.lat}
                    longitude={venue.position.lng}
                    venueName={venue.name}
                  />
                </div>
              )}
            {liveOccupancy && liveOccupancy.count > 0 && (
              <span className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {liveOccupancy.count}{" "}
                {liveOccupancy.count === 1 ? "person" : "people"} here now
              </span>
            )}
            {liveOccupancy &&
              (() => {
                // Crowding badge: Quiet (<40%), Moderate (40-75%), Busy (>75%)
                const pct =
                  liveOccupancy.capacity > 0
                    ? (liveOccupancy.count / liveOccupancy.capacity) * 100
                    : 0;
                const label =
                  pct < 40 ? "Quiet" : pct <= 75 ? "Moderate" : "Busy";
                const style =
                  pct < 40
                    ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                    : pct <= 75
                      ? "bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400"
                      : "bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400";
                return (
                  <span
                    className={`mt-0.5 inline-flex max-w-full items-center whitespace-nowrap px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${style}`}
                    title={`${Math.round(pct)}% occupancy — ${label}`}
                    aria-label={`Venue is currently ${label} — ${Math.round(pct)}% occupied`}
                  >
                    {label}
                  </span>
                );
              })()}
          </div>
          <button
            onClick={handleFavorite}
            disabled={isSavingFavorite}
            aria-pressed={isFavorited}
            aria-label={
              isFavorited
                ? `Remove ${venue.name} from favorites`
                : `Add ${venue.name} to favorites`
            }
            className={`venue-action-glass-btn p-2 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed hover:backdrop-blur-md ${ACTION_FOCUS_RING} ${
              enableTransition ? "transition-colors duration-300" : ""
            } ${
              isFavorited
                ? "bg-red-100 dark:bg-red-900/20 text-red-600"
                : "hover:bg-zinc-100 dark:hover:bg-zinc-800 text-zinc-400"
            }`}
          >
            <Heart
              className={`w-5 h-5 shrink-0 ${
                enableTransition ? "transition-all duration-300" : ""
              } ${isFavorited ? "fill-current" : ""}`}
            />
          </button>
        </div>

        {/* Rating & Category */}
        <div className="flex items-center gap-3 mb-3">
          <div
            className="inline-flex items-center gap-1 leading-none font-medium text-amber-500 dark:text-amber-400"
            data-testid="star-rating-container"
          >
            <Star
              className={`w-4 h-4 shrink-0 ${
                displayRating > 0
                  ? "text-amber-500 fill-amber-500 dark:text-amber-400 dark:fill-amber-400"
                  : "text-zinc-400 dark:text-zinc-500"
              }`}
            />
            <span className="text-sm font-medium text-zinc-900 dark:text-zinc-50">
              {isNaN(Number(displayRating))
                ? "0.0"
                : Number(displayRating).toFixed(1)}
            </span>
          </div>
          {venue.category && (
            <span className="px-2 py-1 text-xs font-medium rounded-full bg-blue-100 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300">
              {venue.category}
            </span>
          )}
          {venue.score && (
            <span className="ml-auto text-sm font-semibold text-green-600 dark:text-green-400">
              {venue.score}/10
            </span>
          )}
        </div>

        {/* OpenStreetMap Base Feature List */}
        {amenities && (
          <div className="flex items-center gap-3 mb-3">
            {amenities.wifi && (
              <WifiVerifiedTooltipBadge
                label="WiFi Verified"
                speedMbps={wifiSpeedMbps}
                lastTestedAt={wifiLastTestedAt}
                testId="wifi-verified-badge"
                tooltipTestId="wifi-verified-tooltip"
                className="inline-flex items-center gap-1 text-xs text-green-600 dark:text-green-400 rounded-sm"
                icon={<Wifi className="w-3 h-3 shrink-0" aria-hidden="true" />}
              />
            )}
            {amenities.outdoor_seating && (
              <div className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                <TreePine className="w-3 h-3 shrink-0" />
                <span className="truncate max-w-[200px]" title="Outdoor">
                  Outdoor
                </span>
              </div>
            )}
            {/* The wheelchair flag comes from the OSM `wheelchair=yes` tag.
                Audit criteria and what "Accessible" means: docs/accessibility-audit.md */}
            {amenities.wheelchair && (
              <div className="flex items-center gap-1 text-xs text-green-600 dark:text-green-400">
                <Accessibility className="w-3 h-3 shrink-0" />
                <span className="truncate max-w-[200px]" title="Accessible">
                  Accessible
                </span>
              </div>
            )}
          </div>
        )}

        {/* Gigabit Verified Badge (#9893) */}
        {wifiSpeedMbps !== null && wifiSpeedMbps >= 100 && (
          <div className="flex items-center gap-2 mb-3">
            <WifiVerifiedTooltipBadge
              label="Gigabit Verified"
              speedMbps={wifiSpeedMbps}
              lastTestedAt={wifiLastTestedAt}
              testId="gigabit-verified-badge"
              tooltipTestId="gigabit-verified-tooltip"
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60 shadow-xs"
              icon={
                <Zap
                  className="w-3.5 h-3.5 fill-amber-500 text-amber-500 shrink-0"
                  aria-hidden="true"
                />
              }
            />
          </div>
        )}

        {/* Aerospace Mach Speed Classification Badge (#6175) */}
        {venue.amenities?.wifiSpeed ? (
          <div className="flex items-center gap-2 mb-3">
            <MachSpeedBadge
              downloadMbps={venue.amenities.wifiSpeed}
              size="sm"
            />
          </div>
        ) : null}

        {/* Hours */}
        {(() => {
          const hoursStr = enrichData?.opening_hours || venue.openingHours;
          if (!hoursStr) return null;

          const operatingStatus = getVenueHoursStatus(hoursStr);
          if (!operatingStatus.isAvailable && !operatingStatus.badgeText)
            return null;

          const isOpen = operatingStatus.isOpen;
          const is24Hours = operatingStatus.is24Hours;

          return (
            <div className="flex items-center gap-2 mb-3 text-xs text-zinc-600 dark:text-zinc-400">
              <Clock className="w-3.5 h-3.5 shrink-0 text-zinc-400 dark:text-zinc-500" />
              {isClient && operatingStatus.badgeText ? (
                <span
                  className={`inline-flex min-w-0 max-w-full items-center gap-1.5 whitespace-nowrap px-2 sm:px-2.5 py-0.5 rounded-full text-[11px] sm:text-xs font-medium tracking-tight ${
                    isOpen || is24Hours
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400 border border-emerald-200/60 dark:border-emerald-800/50"
                      : "bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 border border-zinc-200/60 dark:border-zinc-700/50"
                  }`}
                  title={operatingStatus.badgeText}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      isOpen || is24Hours
                        ? "bg-emerald-500"
                        : "bg-zinc-400 dark:bg-zinc-500"
                    }`}
                  />
                  <span className="min-w-0 truncate">
                    {operatingStatus.badgeText}
                  </span>
                </span>
              ) : (
                <span className="truncate">{hoursStr}</span>
              )}
            </div>
          );
        })()}

        {/* Real-time Music Genre Display (#2077) */}
        {activeMusicGenre && activeMusicGenre !== "None" && (
          <div className="flex items-center gap-2 mb-3">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full border border-purple-200 dark:border-purple-800 bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-300">
              {/* Pulsating ring signals live data */}
              <span className="relative flex h-3 w-3 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-purple-400 opacity-75" />
                <Music className="relative inline-flex h-3 w-3 text-purple-500" />
              </span>
              <span className="text-[11px] font-semibold">
                {MUSIC_GENRE_EMOJI[activeMusicGenre]} {activeMusicGenre} playing
              </span>
            </div>
            <span className="text-[10px] text-zinc-400">live</span>
          </div>
        )}

        {/* Genre report dropdown — only visible when user is checked in here */}
        {isCheckedInHere && onReportMusicGenre && (
          <div className="mb-3">
            <button
              onClick={() => setShowGenreDropdown((v) => !v)}
              className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 underline underline-offset-2 hover:text-purple-600 dark:hover:text-purple-400 transition-colors"
            >
              🎵 Update music genre
            </button>
            {showGenreDropdown && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {(
                  [
                    "Lo-Fi",
                    "Jazz",
                    "Pop",
                    "Classical",
                    "None",
                    "Loud",
                  ] as MusicGenre[]
                ).map((g) => (
                  <button
                    key={g}
                    onClick={() => {
                      onReportMusicGenre(g);
                      setShowGenreDropdown(false);
                    }}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition-all ${
                      activeMusicGenre === g
                        ? "bg-purple-600 text-white border-purple-600"
                        : "border-zinc-300 dark:border-zinc-700 text-zinc-600 dark:text-zinc-400 hover:border-purple-400 hover:text-purple-600"
                    }`}
                  >
                    {MUSIC_GENRE_EMOJI[g as MusicGenre]} {g}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Real-time Circadian Lighting Status Badge */}
        {circadianStatus && (
          <div className="flex items-center gap-2 mb-3">
            <div
              data-testid="circadian-lighting-badge"
              role="status"
              className={`group relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-semibold transition-all cursor-help ${
                circadianStatus.mode === "Bright Daylight Work"
                  ? "border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200"
                  : "border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-950/30 text-orange-800 dark:text-orange-200"
              }`}
              title={circadianStatus.tooltip}
              aria-label={`Circadian lighting: ${circadianStatus.mode}`}
            >
              {circadianStatus.mode === "Bright Daylight Work" ? (
                <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              ) : (
                <Sunset className="w-3.5 h-3.5 text-orange-500 shrink-0" />
              )}
              <span className="truncate">{circadianStatus.mode}</span>
              <span className="text-[10px] opacity-75 font-normal">
                ({circadianStatus.colorTemperature}K)
              </span>

              {/* Tooltip explaining circadian lighting capabilities */}
              <div
                role="tooltip"
                data-testid="circadian-tooltip"
                className="pointer-events-none absolute bottom-full left-1/2 -translate-x-1/2 mb-2 hidden group-hover:flex group-focus-within:flex flex-col gap-1 w-64 p-2.5 rounded-lg bg-zinc-900 text-zinc-100 text-xs shadow-xl border border-zinc-700 z-50 transition-opacity"
              >
                <div className="font-semibold flex items-center gap-1.5 text-zinc-200">
                  <span>✨ Circadian Lighting</span>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono">
                    {circadianStatus.mode}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-300 leading-relaxed font-normal">
                  {circadianStatus.tooltip}
                </p>
              </div>
            </div>
            <span className="text-[10px] text-zinc-400">circadian</span>
          </div>
        )}

        {/* INTERACTIVE AMENITY VERIFICATION TAG TRACKING ROW */}
        <div className="flex flex-col gap-2 mb-4 border-t border-zinc-100 dark:border-zinc-800 pt-3">
          <span className="text-[10px] font-bold text-zinc-400 tracking-wider uppercase">
            Verify Amenities:
          </span>

          <div className="flex flex-wrap gap-2">
            {/* WiFi Tag Check Node */}
            {venue.wifiQuality && !voteMetrics.wifi.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.wifi.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Wifi className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`WiFi (${voteMetrics.wifi.confidenceScore}%)`}
                >
                  WiFi ({voteMetrics.wifi.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("wifi", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.wifi.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("wifi", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.wifi.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Outlets Tag Check Node */}
            {venue.hasOutlets && !voteMetrics.outlets.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.outlets.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Zap className="w-3.5 h-3.5 text-yellow-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Outlets (${voteMetrics.outlets.confidenceScore}%)`}
                >
                  Outlets ({voteMetrics.outlets.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("outlets", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.outlets.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("outlets", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.outlets.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Ergonomic Seating Tag Check Node */}
            {venue.amenities?.hasErgonomic && !voteMetrics.ergonomic.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.ergonomic.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Accessibility className="w-3.5 h-3.5 text-purple-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Ergonomic (${voteMetrics.ergonomic.confidenceScore}%)`}
                >
                  Ergonomic ({voteMetrics.ergonomic.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("ergonomic", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.ergonomic.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("ergonomic", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.ergonomic.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Standing Desk Tag (#9759) */}
            {((venue as any).standing_desks ||
              (venue as any).hasStandingDesks ||
              (venue.amenities as any)?.standing_desks) && (
              <div
                data-testid="amenity-badge-standing-desks"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
              >
                <ArrowUpDown className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title="Standing Desk"
                >
                  Standing Desk
                </span>
              </div>
            )}

            {/* External Monitor Tag (#9759) */}
            {((venue as any).external_monitors ||
              (venue as any).hasExternalMonitors ||
              (venue.amenities as any)?.external_monitors) && (
              <div
                data-testid="amenity-badge-external-monitors"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
              >
                <Monitor className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title="External Monitor (4K/USB-C)"
                >
                  External Monitor
                </span>
              </div>
            )}

            {/* Strict Silent Rooms Tag */}
            {isLibrary && !voteMetrics.silentRoom.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.silentRoom.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <VolumeX className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Silent Room (${voteMetrics.silentRoom.confidenceScore}%)`}
                >
                  Silent Room ({voteMetrics.silentRoom.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("silentRoom", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.silentRoom.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("silentRoom", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.silentRoom.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Bookable Study Tables Tag */}
            {isLibrary && !voteMetrics.studyTable.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.studyTable.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Study Tables (${voteMetrics.studyTable.confidenceScore}%)`}
                >
                  Study Tables ({voteMetrics.studyTable.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("studyTable", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.studyTable.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("studyTable", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.studyTable.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Scanners/Printers Tag */}
            {isLibrary && !voteMetrics.scanner.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.scanner.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Printer className="w-3.5 h-3.5 text-cyan-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Scanners/Printers (${voteMetrics.scanner.confidenceScore}%)`}
                >
                  Scanners/Printers ({voteMetrics.scanner.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("scanner", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.scanner.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("scanner", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.scanner.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Free Street Parking Tag */}
            {!voteMetrics.freeStreetParking.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.freeStreetParking.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Car className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Street Parking (${voteMetrics.freeStreetParking.confidenceScore}%)`}
                >
                  Street Parking (
                  {voteMetrics.freeStreetParking.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("freeStreetParking", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.freeStreetParking.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() =>
                      submitAmenityVote("freeStreetParking", false)
                    }
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.freeStreetParking.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Paid Garage Tag */}
            {!voteMetrics.paidGarage.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.paidGarage.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <CircleDollarSign className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Paid Garage (${voteMetrics.paidGarage.confidenceScore}%)`}
                >
                  Paid Garage ({voteMetrics.paidGarage.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("paidGarage", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.paidGarage.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("paidGarage", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.paidGarage.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Bicycle Rack Tag */}
            {!voteMetrics.bicycleRack.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.bicycleRack.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Bike className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Bicycle Rack (${voteMetrics.bicycleRack.confidenceScore}%)`}
                >
                  Bicycle Rack ({voteMetrics.bicycleRack.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("bicycleRack", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.bicycleRack.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("bicycleRack", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.bicycleRack.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Secure Motorcycle Parking Tag */}
            {!voteMetrics.secureMotorcycleParking.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.secureMotorcycleParking.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <Shield className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Moto Parking (${voteMetrics.secureMotorcycleParking.confidenceScore}%)`}
                >
                  Moto Parking (
                  {voteMetrics.secureMotorcycleParking.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() =>
                      submitAmenityVote("secureMotorcycleParking", true)
                    }
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.secureMotorcycleParking.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() =>
                      submitAmenityVote("secureMotorcycleParking", false)
                    }
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.secureMotorcycleParking.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Pets Allowed Tag */}
            {!voteMetrics.petsAllowedIndoors.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.petsAllowedIndoors.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <PawPrint className="w-3.5 h-3.5 text-orange-500 shrink-0" />
                <span
                  className="font-medium font-mono text-[11px] truncate max-w-[200px]"
                  title={`Pets Allowed (${voteMetrics.petsAllowedIndoors.confidenceScore}%)`}
                >
                  Pets Allowed ({voteMetrics.petsAllowedIndoors.confidenceScore}
                  %)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() =>
                      submitAmenityVote("petsAllowedIndoors", true)
                    }
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.petsAllowedIndoors.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() =>
                      submitAmenityVote("petsAllowedIndoors", false)
                    }
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.petsAllowedIndoors.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Dog Friendly Tag */}
            {!voteMetrics.dogFriendly.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.dogFriendly.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : voteMetrics.dogFriendly.upvotes >= 5
                      ? "border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400 font-bold"
                      : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <span
                  className="truncate max-w-[200px]"
                  title={`🐶 Dog Friendly ${voteMetrics.dogFriendly.upvotes >= 5 ? "⭐ " : ""}(${voteMetrics.dogFriendly.confidenceScore}%)`}
                >
                  🐶 Dog Friendly {voteMetrics.dogFriendly.upvotes >= 5 && "⭐"}{" "}
                  ({voteMetrics.dogFriendly.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("dogFriendly", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.dogFriendly.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("dogFriendly", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.dogFriendly.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {/* Cats Allowed Tag */}
            {!voteMetrics.catsAllowed.hidden && (
              <div
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-all ${
                  voteMetrics.catsAllowed.confidenceScore < 60
                    ? "border-amber-500/30 bg-amber-500/5 text-amber-500"
                    : voteMetrics.catsAllowed.upvotes >= 5
                      ? "border-green-500/30 bg-green-500/5 text-green-700 dark:text-green-400 font-bold"
                      : "border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300"
                }`}
              >
                <span
                  className="truncate max-w-[200px]"
                  title={`🐱 Cats Allowed ${voteMetrics.catsAllowed.upvotes >= 5 ? "⭐ " : ""}(${voteMetrics.catsAllowed.confidenceScore}%)`}
                >
                  🐱 Cats Allowed {voteMetrics.catsAllowed.upvotes >= 5 && "⭐"}{" "}
                  ({voteMetrics.catsAllowed.confidenceScore}%)
                </span>

                <div className="ml-1 flex items-center border-l border-zinc-300 dark:border-zinc-700 pl-1.5 gap-1 text-[10px]">
                  <button
                    onClick={() => submitAmenityVote("catsAllowed", true)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.catsAllowed.userVote === true ? "text-green-500" : "hover:text-green-500"}`}
                  >
                    👍
                  </button>
                  <button
                    onClick={() => submitAmenityVote("catsAllowed", false)}
                    className={`transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none rounded ${voteMetrics.catsAllowed.userVote === false ? "text-red-500" : "hover:text-red-500"}`}
                  >
                    👎
                  </button>
                </div>
              </div>
            )}

            {venue.hasAncHeadsetRental && (
              <div
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-violet-500/30 bg-violet-500/10 text-xs text-violet-700 dark:text-violet-300"
                title="Active noise-cancelling headsets are available to rent"
              >
                <Headphones className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[200px]">
                  ANC Headset Rental
                </span>
              </div>
            )}

            {/* Noise profile badge — Issue #701: ambient audio preview */}
            {venue.noiseLevel && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300">
                <VenueSoundBadge noiseLevel={venue.noiseLevel} />
                <AmbientSoundPlayer
                  noiseLevel={venue.noiseLevel}
                  venueName={venue.name}
                />
              </div>
            )}
            {/* Lighting profile badge */}
            {venue.lighting && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900 text-xs text-zinc-700 dark:text-zinc-300">
                <Sun className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span
                  className="capitalize truncate max-w-[200px]"
                  title={venue.lighting.replace("_", " ")}
                >
                  {venue.lighting.replace("_", " ")}
                </span>
              </div>
            )}

            {venue.distance && (
              <div
                className="text-xs text-zinc-500 dark:text-zinc-300 self-center ml-auto font-medium truncate max-w-[100px]"
                title={venue.distance}
              >
                📏 {venue.distance}
              </div>
            )}
          </div>
        </div>

        {/* Amenities */}
        <div className="flex flex-wrap items-center gap-1.5 overflow-hidden mb-4">
          {venue.wifiQuality && venue.wifiQuality >= 3 && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <Wifi className="w-4 h-4 text-blue-600 shrink-0" />
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title={`WiFi ${venue.wifiQuality}/5`}
              >
                WiFi {venue.wifiQuality}/5
              </span>
            </div>
          )}
          {venue.hasOutlets &&
            (!venue.powerTypes || venue.powerTypes.length === 0) && (
              <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
                <Zap className="w-4 h-4 text-yellow-600 shrink-0" />
                <span
                  className="max-w-[140px] sm:max-w-[180px] truncate"
                  title="Outlets"
                >
                  Outlets
                </span>
              </div>
            )}
          {venue.hasOutlets &&
            venue.powerTypes &&
            venue.powerTypes.includes("ac_wall") && (
              <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
                <Plug className="w-4 h-4 text-yellow-600 shrink-0" />
                <span
                  className="max-w-[140px] sm:max-w-[180px] truncate"
                  title="AC Outlets"
                >
                  AC Outlets
                </span>
              </div>
            )}
          {venue.hasOutlets &&
            venue.powerTypes &&
            venue.powerTypes.includes("usb_c") && (
              <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
                <Smartphone className="w-4 h-4 text-blue-500 shrink-0" />
                <span
                  className="max-w-[140px] sm:max-w-[180px] truncate"
                  title="USB-C PD"
                >
                  USB-C PD
                </span>
              </div>
            )}
          {venue.hasOutlets &&
            venue.powerTypes &&
            venue.powerTypes.includes("wireless") && (
              <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
                <BatteryCharging className="w-4 h-4 text-green-500 shrink-0" />
                <span
                  className="max-w-[140px] sm:max-w-[180px] truncate"
                  title="Wireless"
                >
                  Wireless
                </span>
              </div>
            )}
          {venue.hasOutlets &&
            venue.outletDensity &&
            venue.outletDensity !== "none" && (
              <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
                <span
                  className="max-w-[140px] sm:max-w-[180px] truncate"
                  title={
                    venue.outletDensity === "every_table"
                      ? "🔋 Every Table"
                      : venue.outletDensity === "some_tables"
                        ? "🔌 Some Tables"
                        : "🔌 Wall Seats Only"
                  }
                >
                  {venue.outletDensity === "every_table" && "🔋 Every Table"}
                  {venue.outletDensity === "some_tables" && "🔌 Some Tables"}
                  {venue.outletDensity === "wall_seats" && "🔌 Wall Seats Only"}
                </span>
              </div>
            )}
          {venue.outletLocations && venue.outletLocations.length > 0 && (
            <div className="flex items-center gap-1 text-xs text-zinc-500 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title={venue.outletLocations
                  .map((l) => l.replace("_", " "))
                  .join(", ")}
              >
                🗺️{" "}
                {venue.outletLocations
                  .map((l) => l.replace("_", " "))
                  .join(", ")}
              </span>
            </div>
          )}

          {venue.patioOnly && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Patio Only"
              >
                🌿 Patio Only
              </span>
            </div>
          )}

          {venue.waterBowlsProvided && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Water Bowls"
              >
                💧 Water Bowls
              </span>
            </div>
          )}
          {venue.singleOriginBeans && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Single-Origin"
              >
                ☕ Single-Origin
              </span>
            </div>
          )}

          {venue.specialtyEspresso && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Specialty Espresso"
              >
                ⚙️ Specialty Espresso
              </span>
            </div>
          )}

          {venue.oatAlmondMilk && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Oat/Almond Milk"
              >
                🥛 Oat/Almond Milk
              </span>
            </div>
          )}

          {venue.pourOverAvailable && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Pour Over"
              >
                🫖 Pour Over
              </span>
            </div>
          )}
          {venue.musicStyle === "lofi" && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Lo-Fi/Chill Beats"
              >
                🎵 Lo-Fi/Chill Beats
              </span>
            </div>
          )}
          {venue.musicStyle === "classical_jazz" && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Classical/Jazz Background"
              >
                🎷 Classical/Jazz Background
              </span>
            </div>
          )}
          {(venue.musicStyle === "no_music" || venue.hasNoMusic) && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="No Music Played"
              >
                🔇 No Music Played
              </span>
            </div>
          )}
          {venue.hasPhoneBooths && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <span
                className="max-w-[140px] sm:max-w-[180px] truncate"
                title="Soundproof Booths Available"
              >
                📞 Soundproof Booths Available
              </span>
            </div>
          )}
          {/* Noise level row — Issue #701: ambient audio preview */}
          {venue.noiseLevel && (
            <div className="flex items-center gap-1.5 text-xs text-zinc-700 dark:text-zinc-300">
              <VenueSoundBadge noiseLevel={venue.noiseLevel} size="regular" />
              <AmbientSoundPlayer
                noiseLevel={venue.noiseLevel}
                venueName={venue.name}
              />
            </div>
          )}
          {venue.lighting && (
            <div className="flex items-center gap-1 text-xs text-zinc-700 dark:text-zinc-300">
              <Sun className="w-4 h-4 text-amber-500 shrink-0" />
              <span
                className="capitalize max-w-[140px] sm:max-w-[180px] truncate"
                title={venue.lighting.replace("_", " ")}
              >
                {venue.lighting.replace("_", " ")}
              </span>
            </div>
          )}
          {venue.distance && (
            <div
              className="text-xs text-zinc-600 dark:text-zinc-400 truncate max-w-[100px]"
              title={venue.distance}
            >
              📏 {venue.distance}
            </div>
          )}
          {enrichData?.venueId && (
            <div className="mt-4">
              <NoiseTimeChart venueId={enrichData.venueId} />
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex gap-2">
          <button
            onClick={() => onGetDirections?.(venue)}
            aria-label={`Directions to ${venue.name}`}
            className={`venue-action-glass-btn flex-1 flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-white accent-bg accent-bg-hover rounded-lg transition-colors hover:backdrop-blur-md ${ACTION_FOCUS_RING}`}
          >
            <Navigation className="w-4 h-4 shrink-0" aria-hidden="true" />
            Directions
          </button>
          <button
            onClick={() => onRate?.(venue)}
            aria-label={`Rate ${venue.name}`}
            className={`venue-action-glass-btn flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-lg transition-colors hover:backdrop-blur-md ${ACTION_FOCUS_RING}`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" aria-hidden="true" />
            Rate
          </button>
          {venue.id && (
            <button
              onClick={() => setShowFolderModal(true)}
              aria-label={`Add ${venue.name} to a collection`}
              className={`venue-action-glass-btn flex items-center justify-center gap-2 px-3 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-lg transition-colors hover:backdrop-blur-md ${ACTION_FOCUS_RING}`}
              title="Add to Collection"
            >
              <FolderPlus className="w-4 h-4 shrink-0" aria-hidden="true" />
            </button>
          )}
          {enrichData?.website && (
            <a
              href={enrichData.website}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Visit the website of ${venue.name} (opens in a new tab)`}
              className={`venue-action-glass-btn flex items-center justify-center px-3 py-2 text-sm font-medium text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-lg transition-colors hover:backdrop-blur-md ${ACTION_FOCUS_RING}`}
            >
              <ExternalLink className="w-4 h-4 shrink-0" aria-hidden="true" />
            </a>
          )}
          {enrichData?.venueId && (
            <VenueShareButton
              venueId={enrichData.venueId}
              venueName={venue.name}
              className="venue-action-glass-btn hover:backdrop-blur-md"
            />
          )}

          {enrichData?.venueId && (
            <a
              href={`/reserve/${enrichData.venueId}`}
              className={`rounded-lg bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-500 flex flex-col items-center leading-tight ${ACTION_FOCUS_RING}`}
            >
              <span>Reserve</span>
              <span className="text-[10px] opacity-80">
                {typeof enrichData.price === "number"
                  ? formatPrice(enrichData.price)
                  : formatPrice(15.0)}{" "}
                / day
              </span>
            </a>
          )}
        </div>
      </div>
      {showFolderModal && venue.id && (
        <AddToFolderModal
          venue={venue}
          onClose={() => setShowFolderModal(false)}
        />
      )}
    </div>
  );
}
