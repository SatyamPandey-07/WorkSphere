"use client";

import React from "react";
import dynamic from "next/dynamic";
import { Wifi, Zap, Volume2, Sun, Info } from "lucide-react";
import type { Venue } from "../ChatMessages";
import { RatingDistribution } from "../RatingDistribution";
import { NoiseReportingWidget } from "@/components/noise/NoiseReportingWidget";
import { AmbientNoiseSpectrumVisualizer } from "@/components/noise/AmbientNoiseSpectrumVisualizer";
import { AudioEqualizer } from "@/components/audio/AudioEqualizer";
import type { HourlyForecast } from "@/components/noise/NoiseTimelineChart";
import { AmbientNoiseTrendGraph } from "@/components/noise/AmbientNoiseTrendGraph";
import { HourlyCrowdForecast } from "@/components/venues/HourlyCrowdForecast";
import { NoiseSpectrogram } from "@/components/audio/NoiseSpectrogram";

const VenueNoiseChart = dynamic(
  () =>
    import("../VenueNoiseChart").then(
      (mod) => mod.VenueNoiseChart ?? mod.default,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="h-40 animate-pulse bg-black/20 rounded-2xl mb-6 border border-white/5" />
    ),
  },
);

const NoiseTimelineChart = dynamic(
  () =>
    import("@/components/noise/NoiseTimelineChart").then(
      (mod) => mod.NoiseTimelineChart,
    ),
  {
    ssr: false,
    loading: () => (
      <div className="h-40 animate-pulse bg-black/20 rounded-2xl mb-6 border border-white/5" />
    ),
  },
);

export type RssiTier = "Excellent" | "Good" | "Fair" | "Poor" | "Unavailable";

export interface RssiClassification {
  tier: RssiTier;
  clampedDbm: number | null;
  bars: 0 | 1 | 2 | 3 | 4;
  barColorClass: string;
  badgeClass: string;
  videoCallEstimate: string;
  codeCompileEstimate: string;
}

export function classifyRssiSignal(
  rssiDbm: number | null | undefined,
): RssiClassification {
  if (typeof rssiDbm !== "number" || !Number.isFinite(rssiDbm)) {
    return {
      tier: "Unavailable",
      clampedDbm: null,
      bars: 0,
      barColorClass: "bg-zinc-500",
      badgeClass: "bg-zinc-800/80 text-zinc-200 border-zinc-600/60",
      videoCallEstimate:
        "No RSSI telemetry available for video call estimates.",
      codeCompileEstimate:
        "No RSSI telemetry available for remote build or package sync estimates.",
    };
  }

  const clampedDbm = Math.max(-100, Math.min(-30, Math.round(rssiDbm)));

  if (clampedDbm > -55) {
    return {
      tier: "Excellent",
      clampedDbm,
      bars: 4,
      barColorClass: "bg-emerald-400",
      badgeClass: "bg-emerald-950/90 text-emerald-300 border-emerald-500/60",
      videoCallEstimate:
        "4K/HD video calls remain crisp with minimal jitter across seats.",
      codeCompileEstimate:
        "Fast container pulls, git clones, and remote compilation (~80–250+ Mbps).",
    };
  }

  if (clampedDbm >= -68) {
    return {
      tier: "Good",
      clampedDbm,
      bars: 3,
      barColorClass: "bg-lime-400",
      badgeClass: "bg-lime-950/90 text-lime-300 border-lime-500/60",
      videoCallEstimate:
        "Reliable 1080p video calls and screen sharing with low packet loss.",
      codeCompileEstimate:
        "Steady SSH sessions, npm/pip installs, and CI artifact sync (~35–80 Mbps).",
    };
  }

  if (clampedDbm >= -80) {
    return {
      tier: "Fair",
      clampedDbm,
      bars: 2,
      barColorClass: "bg-amber-400",
      badgeClass: "bg-amber-950/90 text-amber-300 border-amber-500/60",
      videoCallEstimate:
        "Standard-definition video calls work, though occasional frame drops may occur.",
      codeCompileEstimate:
        "Light git pushes and SSH work fine; large Docker/SDK downloads may slow (~10–35 Mbps).",
    };
  }

  return {
    tier: "Poor",
    clampedDbm,
    bars: 1,
    barColorClass: "bg-red-400",
    badgeClass: "bg-red-950/90 text-red-300 border-red-500/60",
    videoCallEstimate:
      "Audio-only calls recommended; video streams are prone to freezing.",
    codeCompileEstimate:
      "Expect slow dependency installs and timeouts on large remote builds (< 10 Mbps).",
  };
}

export interface RssiSignalIndicatorProps {
  rssiDbm?: number | null;
  className?: string;
}

export function RssiSignalIndicator({
  rssiDbm,
  className = "",
}: RssiSignalIndicatorProps) {
  const [showTooltip, setShowTooltip] = React.useState(false);
  const tooltipId = React.useId();
  const classification = classifyRssiSignal(rssiDbm);
  const barHeights = ["h-2", "h-3", "h-4", "h-5"] as const;

  const ariaSummary =
    classification.clampedDbm !== null
      ? `WiFi signal strength: ${classification.tier} (${classification.clampedDbm} dBm, ${classification.bars} of 4 bars)`
      : "WiFi signal strength: Unavailable";

  return (
    <div
      data-testid="rssi-signal-indicator"
      data-rssi-tier={classification.tier}
      className={`relative rounded-2xl border border-white/10 bg-zinc-950/80 p-4 mb-6 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            role="img"
            aria-label={ariaSummary}
            data-testid="rssi-signal-bars"
            className="flex items-end gap-1 h-6 px-2.5 py-1 rounded-xl bg-black/50 border border-white/10"
          >
            {barHeights.map((heightClass, index) => {
              const isActive = index < classification.bars;
              return (
                <span
                  key={heightClass}
                  data-testid={`rssi-bar-${index + 1}`}
                  data-active={isActive ? "true" : "false"}
                  className={`w-1.5 rounded-sm transition-colors ${heightClass} ${
                    isActive ? classification.barColorClass : "bg-zinc-700/70"
                  }`}
                />
              );
            })}
          </div>

          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                Signal Heat (RSSI)
              </span>
              <span
                data-testid="rssi-tier-badge"
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${classification.badgeClass}`}
              >
                {classification.tier}
              </span>
            </div>
            <p
              data-testid="rssi-dbm-readout"
              className="text-xs text-zinc-300 mt-0.5"
            >
              {classification.clampedDbm !== null
                ? `${classification.clampedDbm} dBm measured coverage`
                : "No RSSI dBm telemetry recorded yet"}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowTooltip((prev) => !prev)}
          onMouseEnter={() => setShowTooltip(true)}
          onMouseLeave={() => setShowTooltip(false)}
          onFocus={() => setShowTooltip(true)}
          onBlur={() => setShowTooltip(false)}
          aria-label="Explain WiFi RSSI signal and throughput estimates"
          aria-expanded={showTooltip}
          aria-describedby={showTooltip ? tooltipId : undefined}
          data-testid="rssi-tooltip-trigger"
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-zinc-900 px-3 py-1.5 text-xs font-semibold text-zinc-100 hover:bg-zinc-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400 transition-colors cursor-pointer"
        >
          <Info className="w-3.5 h-3.5 text-blue-300" aria-hidden="true" />
          <span>Throughput Guide</span>
        </button>
      </div>

      {showTooltip && (
        <div
          id={tooltipId}
          role="tooltip"
          data-testid="rssi-throughput-tooltip"
          className="mt-3 rounded-xl border border-white/15 bg-black/90 p-3 text-xs text-zinc-100 space-y-1.5 shadow-lg"
        >
          <p>
            <strong className="text-white">Video Calls:</strong>{" "}
            {classification.videoCallEstimate}
          </p>
          <p>
            <strong className="text-white">Code Compilation & Sync:</strong>{" "}
            {classification.codeCompileEstimate}
          </p>
        </div>
      )}
    </div>
  );
}

export interface VenueNoiseSectionProps {
  venue: Venue;
  reviews?: any[];
  wifiPredictions?: any[];
  occupancyData?: any[];
  noiseForecast?: HourlyForecast[];
  rssiDbm?: number | null;
  activeDistribution?: "wifi" | "outlets" | "noise" | null;
  setActiveDistribution?: (dist: "wifi" | "outlets" | "noise" | null) => void;
}

export function VenueNoiseSection({
  venue,
  reviews = [],
  wifiPredictions = [],
  occupancyData = [],
  noiseForecast = [],
  rssiDbm,
  activeDistribution = null,
  setActiveDistribution = () => {},
}: VenueNoiseSectionProps) {
  const safeReviews = Array.isArray(reviews) ? reviews : [];
  const safeWifiPredictions = Array.isArray(wifiPredictions)
    ? wifiPredictions
    : [];
  const safeOccupancyData = Array.isArray(occupancyData) ? occupancyData : [];
  const safeNoiseForecast = Array.isArray(noiseForecast) ? noiseForecast : [];
  const safeVenue = venue || ({} as Partial<Venue>);

  const formattedOutletDensity = (() => {
    if (
      typeof safeVenue.outletDensity === "string" &&
      safeVenue.outletDensity !== "none"
    ) {
      return safeVenue.outletDensity
        .replace(/_/g, " ")
        .replace(/\b\w/g, (c: string) => c.toUpperCase());
    }
    return safeVenue.hasOutlets ? "Yes" : "No";
  })();

  const formattedLighting = (() => {
    if (typeof safeVenue.lighting === "string") {
      return safeVenue.lighting.replace(/_/g, " ");
    }
    return "Normal";
  })();

  const safeOutletLocations = Array.isArray(safeVenue.outletLocations)
    ? safeVenue.outletLocations.filter(
        (loc): loc is string =>
          typeof loc === "string" && loc.trim().length > 0,
      )
    : [];

  const resolvedRssiDbm = (() => {
    if (typeof rssiDbm === "number") return rssiDbm;
    const venueWithRssi = safeVenue as Partial<Venue> & {
      rssiDbm?: number | null;
      wifiRssi?: number | null;
    };
    if (typeof venueWithRssi.rssiDbm === "number") return venueWithRssi.rssiDbm;
    if (typeof venueWithRssi.wifiRssi === "number")
      return venueWithRssi.wifiRssi;
    const predictionWithRssi = safeWifiPredictions.find(
      (p) =>
        p &&
        typeof (p as { rssiDbm?: unknown; rssi?: unknown }).rssiDbm ===
          "number",
    ) as { rssiDbm?: number } | undefined;
    return predictionWithRssi?.rssiDbm ?? null;
  })();

  return (
    <>
      {/* 4-Box Quick Metrics Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-6">
        <button
          type="button"
          onClick={() =>
            setActiveDistribution?.(
              activeDistribution === "wifi" ? null : "wifi",
            )
          }
          aria-pressed={activeDistribution === "wifi"}
          aria-label="Toggle WiFi rating distribution"
          data-testid="venue-noise-metric-wifi"
          className={`p-5 rounded-2xl flex flex-col items-center text-center border transition-all ${
            activeDistribution === "wifi"
              ? "bg-blue-500/20 border-blue-500 shadow-md ring-2 ring-blue-500/20 scale-95"
              : "bg-black/20 border-white/5 hover:bg-black/40 hover:border-white/10 hover:scale-[1.02] cursor-pointer"
          }`}
        >
          <div className="p-3 rounded-xl bg-blue-500/20 mb-3">
            <Wifi className="w-6 h-6 text-blue-400" />
          </div>
          <span className="text-[10px] font-black text-zinc-400 tracking-widest uppercase mb-1">
            WiFi
          </span>
          <span className="text-xl font-black text-white leading-none">
            {safeVenue.wifiSpeed
              ? `${safeVenue.wifiSpeed}M`
              : `${safeVenue.wifiQuality || 4}/5`}
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            setActiveDistribution?.(
              activeDistribution === "outlets" ? null : "outlets",
            )
          }
          aria-pressed={activeDistribution === "outlets"}
          aria-label="Toggle outlets and power rating distribution"
          data-testid="venue-noise-metric-power"
          className={`p-5 rounded-2xl flex flex-col items-center text-center border transition-all ${
            activeDistribution === "outlets"
              ? "bg-orange-500/20 border-orange-500 shadow-md ring-2 ring-orange-500/20 scale-95"
              : "bg-black/20 border-white/5 hover:bg-black/40 hover:border-white/10 hover:scale-[1.02] cursor-pointer"
          }`}
        >
          <div className="p-3 rounded-xl bg-orange-500/20 mb-3">
            <Zap className="w-6 h-6 text-orange-400" />
          </div>
          <span className="text-[10px] font-black text-zinc-400 tracking-widest uppercase mb-1">
            Power
          </span>
          <span className="text-xl font-black text-white leading-none uppercase tracking-wide">
            {formattedOutletDensity}
          </span>
        </button>

        <button
          type="button"
          onClick={() =>
            setActiveDistribution?.(
              activeDistribution === "noise" ? null : "noise",
            )
          }
          aria-pressed={activeDistribution === "noise"}
          aria-label="Toggle noise rating distribution"
          data-testid="venue-noise-metric-noise"
          className={`p-5 rounded-2xl flex flex-col items-center text-center border transition-all ${
            activeDistribution === "noise"
              ? "bg-pink-500/20 border-pink-500 shadow-md ring-2 ring-pink-500/20 scale-95"
              : "bg-black/20 border-white/5 hover:bg-black/40 hover:border-white/10 hover:scale-[1.02] cursor-pointer"
          }`}
        >
          <div className="p-3 rounded-xl bg-pink-500/20 mb-3">
            <Volume2 className="w-6 h-6 text-pink-400" />
          </div>
          <span className="text-[10px] font-black text-zinc-400 tracking-widest uppercase mb-1">
            Noise
          </span>
          <span className="text-xl font-black text-white leading-none capitalize">
            {safeVenue.noiseLevel || "Normal"}
          </span>
        </button>

        <div
          data-testid="venue-noise-metric-lighting"
          className="bg-black/20 p-5 rounded-2xl flex flex-col items-center text-center border border-white/5"
        >
          <div className="p-3 rounded-xl bg-amber-500/20 mb-3">
            <Sun className="w-6 h-6 text-amber-400" />
          </div>
          <span className="text-[10px] font-black text-zinc-400 tracking-widest uppercase mb-1">
            Lighting
          </span>
          <span className="text-xl font-black text-white leading-none capitalize text-center leading-tight">
            {formattedLighting}
          </span>
        </div>
      </div>

      {/* RSSI Signal Heat Indicator */}
      <RssiSignalIndicator rssiDbm={resolvedRssiDbm} />

      {activeDistribution && (
        <div className="mb-6" data-testid="venue-rating-distribution-container">
          <RatingDistribution
            reviews={safeReviews}
            activeMetric={activeDistribution}
            venueName={safeVenue.name || "Workspace"}
            onClose={() => setActiveDistribution?.(null)}
          />
        </div>
      )}

      {/* Ambient Noise Spectrum Frequency Visualization */}
      <div className="mb-6" data-testid="ambient-noise-spectrum-container">
        <AmbientNoiseSpectrumVisualizer
          venueId={safeVenue.id || "venue-default"}
          venueName={safeVenue.name || "Workspace"}
          noiseLevel={safeVenue.noiseLevel}
        />
      </div>

      {/* Live three-band frequency breakdown */}
      <div className="mb-6" data-testid="noise-spectrogram-container">
        <NoiseSpectrogram />
      </div>

      {/* Noise Reporting Widget */}
      <div className="mb-6" data-testid="noise-reporting-container">
        <NoiseReportingWidget
          venueId={safeVenue.id || "venue-default"}
          venueName={safeVenue.name || "Workspace"}
        />
      </div>

      {/* WiFi & Occupancy Noise Chart */}
      <VenueNoiseChart
        wifiPredictions={safeWifiPredictions}
        occupancyData={safeOccupancyData}
      />

      {/* Insufficient Wi-Fi Telemetry State */}
      {activeDistribution === "wifi" && safeWifiPredictions.length === 0 && (
        <div
          data-testid="wifi-insufficient-data-notice"
          className="bg-black/20 p-5 rounded-2xl border border-white/5 shadow-sm text-center mb-6"
        >
          <Wifi className="w-8 h-8 text-zinc-500 mx-auto mb-2" />
          <h4 className="text-xs font-bold text-zinc-300 uppercase tracking-wider mb-1">
            No Historical Wi-Fi Telemetry
          </h4>
          <p className="text-xs text-zinc-500 max-w-sm mx-auto">
            {safeVenue.wifiSpeed
              ? `Profile speed is ${safeVenue.wifiSpeed} Mbps. Hourly speed benchmarks will display once member telemetry is recorded.`
              : "Hourly speed benchmarks will appear here once member telemetry is recorded."}
          </p>
        </div>
      )}

      {/* 24-Hour Forecast Graphs */}
      {safeNoiseForecast.length > 0 && (
        <div data-testid="noise-forecast-graphs-container">
          <HourlyCrowdForecast
            venueId={safeVenue.id}
            venueName={safeVenue.name}
            className="mb-6"
          />
          <AmbientNoiseTrendGraph
            venueId={safeVenue.id || "venue-default"}
            forecast={safeNoiseForecast}
          />
          <NoiseTimelineChart forecast={safeNoiseForecast} />
        </div>
      )}

      {/* Audio Equalizer and Intelligence Brief */}
      <div className="space-y-6 mt-6" data-testid="audio-equalizer-container">
        <AudioEqualizer venueName={safeVenue.name || "Workspace"} />

        <div
          className="accent-bg-10 p-5 rounded-2xl border accent-border-30"
          data-testid="venue-intelligence-brief"
        >
          <h3 className="text-xs font-black uppercase tracking-widest accent-text mb-2 flex items-center gap-2">
            <Info className="w-4 h-4" />
            Intelligence Brief
          </h3>
          <p className="text-zinc-200 text-sm leading-relaxed font-medium">
            Analysis based on Multi-Agent telemetry suggests this{" "}
            {safeVenue.category || "workspace"} is optimal for{" "}
            {safeVenue.category === "cafe"
              ? "collaborative sessions"
              : "high-focus work"}
            . Noise floor is {safeVenue.noiseLevel || "ambient"} and
            connectivity is verified as {safeVenue.wifi ? "stable" : "pending"}.
            {safeVenue.hasErgonomic &&
              " The workspace features verified ergonomic chairs and height-adjustable/standing desks."}
          </p>
          <div className="flex flex-wrap gap-2 mt-4">
            {safeVenue.musicStyle === "lofi" && (
              <div
                data-testid="badge-music-lofi"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-black/40 text-zinc-200 border border-white/10 text-xs font-semibold"
              >
                <span>🎵 Lo-Fi/Chill Beats</span>
              </div>
            )}
            {safeVenue.musicStyle === "classical_jazz" && (
              <div
                data-testid="badge-music-classical-jazz"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-black/40 text-zinc-200 border border-white/10 text-xs font-semibold"
              >
                <span>🎷 Classical/Jazz Background</span>
              </div>
            )}
            {(safeVenue.musicStyle === "no_music" || safeVenue.hasNoMusic) && (
              <div
                data-testid="badge-music-no-music"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-black/40 text-zinc-200 border border-white/10 text-xs font-semibold"
              >
                <span>🔇 No Music Played</span>
              </div>
            )}
            {safeVenue.hasPhoneBooths && (
              <div
                data-testid="badge-phone-booths"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-black/40 text-zinc-200 border border-white/10 text-xs font-semibold"
              >
                <span>📞 Soundproof Booths Available</span>
              </div>
            )}
            {safeOutletLocations.length > 0 && (
              <div
                data-testid="badge-outlet-locations"
                className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-black/40 text-zinc-200 border border-white/10 text-xs font-semibold"
              >
                <span>
                  🔌 Outlets:{" "}
                  {safeOutletLocations
                    .map((l) => l.replace(/_/g, " "))
                    .join(", ")}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

export default VenueNoiseSection;
