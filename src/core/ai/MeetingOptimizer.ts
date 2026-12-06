/**
 * @file MeetingOptimizer.ts
 * @description Groq-powered AI meeting optimizer that evaluates timezone overlap slots
 * against team urgency, duration constraints, and preferred time windows.
 * Integrates MultiAgentOrchestrator with token budget governance to prune auxiliary tools.
 * Also provides multi-objective Pareto frontier ranking for candidate meeting venues
 * evaluating travel fairness, WiFi reliability, and acoustic quietness.
 */

import type { OverlapSlot } from "@/core/scheduling/TimezoneOverlapMatrix";
import { type TokenTelemetryRecord } from "@/lib/agents/MultiAgentOrchestrator";

export interface ParticipantBusyInterval {
  startUTC: number;
  endUTC: number;
}
export function formatUtcOffsetLabel(unixMs: number, timeZone: string): string {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : "UTC";
  const local = getLocalParts(unixMs, safeTz);
  const diffMin = Math.round(
    (Date.UTC(
      local.year,
      local.month - 1,
      local.day,
      local.hour,
      local.minute,
      0,
    ) -
      Math.floor(unixMs / 60_000) * 60_000) /
      60_000,
  );
  if (diffMin === 0) return "UTC+00:00";
  const sign = diffMin >= 0 ? "+" : "-";
  const abs = Math.abs(diffMin);
  return `UTC${sign}${String(Math.floor(abs / 60)).padStart(2, "0")}:${String(abs % 60).padStart(2, "0")}`;
}
export function evaluateParticipantLocalWindow(
  participant: MeetingParticipant,
  startUnixMs: number,
  endUnixMs: number,
): ParticipantLocalWindow {
  const safeTz = isValidTimeZone(participant.timeZone)
    ? participant.timeZone
    : "UTC";
  const s = getLocalParts(startUnixMs, safeTz);
  const e = getLocalParts(endUnixMs, safeTz);
  const reasons: Array<"before_08_00" | "after_19_00"> = [];
  if (s.minutesOfDay < 480) reasons.push("before_08_00");
  const nextDay =
    endUnixMs > startUnixMs &&
    (e.year > s.year || e.month > s.month || e.day > s.day);
  if (nextDay || e.minutesOfDay > 1140 || s.minutesOfDay > 1140)
    reasons.push("after_19_00");
  return {
    participantId: participant.id,
    name: participant.name,
    timeZone: safeTz,
    utcOffsetLabel: formatUtcOffsetLabel(startUnixMs, safeTz),
    localStartFormatted: s.formattedTime,
    localEndFormatted: e.formattedTime,
    localStartMinutesOfDay: s.minutesOfDay,
    localEndMinutesOfDay: e.minutesOfDay,
    isOutOfHours: reasons.length > 0,
    outOfHoursReasons: reasons,
  };
}

export interface OptimizedMeetingResult {
  slots: OverlapSlot[];
  selectedSlot: OverlapSlot | null;
  rationale: string;
  telemetry: TokenTelemetryRecord | null;
}

/**
 * Candidate venue for multi-objective Pareto optimization.
 */
export interface CandidateVenue {
  id: string;
  name: string;
  /**
   * Travel fairness score (higher is fairer / better). Missing/NaN defaults to 0.
   */
  travelFairness?: number;
  /**
   * WiFi reliability score (higher is better, e.g. 0-100 or 1-5). Missing/NaN defaults to 0.
   */
  wifiReliability?: number;
  /**
   * Acoustic quietness score (higher is quieter / better, e.g. 0-100 or 1-5). Missing/NaN defaults to 0.
   */
  acousticQuietness?: number;
  /** Lower values are preferred when cost is the primary tie-breaker. */
  cost?: number;
  /** Lower values are preferred when latency is the primary tie-breaker. */
  latency?: number;
  /** Lower values represent lower network jitter in ms (preferred in lowLatency preset). */
  jitterMs?: number;
  /** Higher values are preferred when comfort is the primary tie-breaker. */
  comfort?: number;
  /** Additional arbitrary metadata */
  [key: string]: any;
}

export type ParetoPrimaryTieBreaker = "cost" | "latency" | "comfort";

export type ParetoScoringPresetName =
  "balanced" | "travelFirst" | "quietFocus" | "lowLatency";

export interface ParetoObjectiveWeights {
  travelFairness: number;
  wifiReliability: number;
  acousticQuietness: number;
  lowJitter: number;
}

export interface ParetoScoringPreset {
  name: ParetoScoringPresetName;
  primaryTieBreaker?: ParetoPrimaryTieBreaker;
  weights: ParetoObjectiveWeights;
}

export const PARETO_SCORING_PRESETS: Record<
  ParetoScoringPresetName,
  ParetoScoringPreset
> = {
  balanced: {
    name: "balanced",
    weights: {
      travelFairness: 1,
      wifiReliability: 1,
      acousticQuietness: 1,
      lowJitter: 0,
    },
  },
  travelFirst: {
    name: "travelFirst",
    weights: {
      travelFairness: 2,
      wifiReliability: 1,
      acousticQuietness: 1,
      lowJitter: 0,
    },
  },
  quietFocus: {
    name: "quietFocus",
    primaryTieBreaker: "comfort",
    weights: {
      travelFairness: 1,
      wifiReliability: 1,
      acousticQuietness: 2,
      lowJitter: 0,
    },
  },
  lowLatency: {
    name: "lowLatency",
    primaryTieBreaker: "latency",
    weights: {
      travelFairness: 1,
      wifiReliability: 2,
      acousticQuietness: 1,
      lowJitter: 2,
    },
  },
};

export interface ParetoRankingOptions {
  /** Selects the primary sort key for candidates on the Pareto frontier. */
  primaryTieBreaker?: ParetoPrimaryTieBreaker;
  /** Selects a weighted Pareto scoring preset (defaults to "balanced"). */
  preset?: ParetoScoringPresetName;
}

export interface ParetoRankingResult {
  /** All non-dominated candidate venues along the Pareto frontier, ranked deterministically */
  paretoFrontier: CandidateVenue[];
  /** Candidate venues strictly dominated by at least one other venue */
  dominatedVenues: CandidateVenue[];
  /** Final ranked venues (Pareto frontier prioritized, followed by non-frontier or sorted) */
  rankedVenues: CandidateVenue[];
}

export class MeetingOptimizer {
  public buildRecommendationSummary(
    slot: MeetingSlotCandidate,
    participants: readonly MeetingParticipant[],
  ): MeetingRecommendationSummary {
    const windows = participants.map((p) =>
      evaluateParticipantLocalWindow(p, slot.startUnixMs, slot.endUnixMs),
    );
    const outOfHoursCount = windows.filter((w) => w.isOutOfHours).length;
    const score =
      typeof slot.score === "number" && Number.isFinite(slot.score)
        ? slot.score
        : Math.max(0, 100 - outOfHoursCount * 25);
    const summaryText = windows
      .map(
        (w) =>
          `${w.name ? `${w.name} (${w.participantId})` : w.participantId}: ${w.localStartFormatted}–${w.localEndFormatted} (${w.utcOffsetLabel}, ${w.timeZone})${w.isOutOfHours ? ` [OUT OF HOURS: ${w.outOfHoursReasons.join(", ")}]` : " [In Hours]"}`,
      )
      .join("\n");
    return {
      startUnixMs: slot.startUnixMs,
      endUnixMs: slot.endUnixMs,
      score,
      outOfHoursCount,
      isFairForAllParticipants: outOfHoursCount === 0,
      participants: windows,
      summaryText,
    };
  }

  /**
   * ============================================================================
   * Pareto Frontier Multi-Objective Optimization & Tie-Breaking Rules (#10426)
   * ============================================================================
   *
   * 1. Pareto Dominance Evaluation:
   * ---------------------------------
   * A candidate venue A strictly dominates candidate venue B if and only if:
   *   - A is at least as good as B across all three objectives:
   *       A.travelFairness >= B.travelFairness
   *       A.wifiReliability >= B.wifiReliability
   *       A.acousticQuietness >= B.acousticQuietness
   *   - AND A is strictly better than B in at least one objective:
   *       (A.travelFairness > B.travelFairness ||
   *        A.wifiReliability > B.wifiReliability ||
   *        A.acousticQuietness > B.acousticQuietness)
   * If venue B is strictly dominated by any candidate in the set, it is eliminated
   * from the Pareto frontier and placed into dominatedVenues.
   * All non-dominated candidates are preserved on the Pareto frontier.
   *
   * 2. Ordering Non-Dominated Candidates on the Pareto Frontier:
   * -------------------------------------------------------------
   * Candidates on the Pareto frontier represent mutually non-dominated trade-offs
   * (e.g., higher travel fairness vs. higher WiFi reliability).
   * An explicitly supplied primary tie-breaker orders the frontier by cost,
   * latency, or comfort. If none is supplied, the legacy deterministic hierarchy
   * is retained exactly:
   *   Tier 1: Aggregate Objective Score DESC (sum of all 3 normalized objectives)
   *   Tier 2: Individual Objective Precedence DESC:
   *           - travelFairness DESC (highest priority dimension)
   *           - wifiReliability DESC (secondary dimension)
   *           - acousticQuietness DESC (tertiary dimension)
   *   Tier 3: Stable Identifier / Name ASC (localeCompare)
   *
   * 3. Exact Tie-Breaking Precedence for Equal / Equivalent Scores:
   * ----------------------------------------------------------------
   * When two venues have identical scores:
   *   1. If total score (travelFairness + wifiReliability + acousticQuietness) differs:
   *      higher total score wins.
   *   2. If total score is equal:
   *      higher travelFairness wins.
   *   3. If travelFairness is equal:
   *      higher wifiReliability wins.
   *   4. If wifiReliability is equal:
   *      higher acousticQuietness wins.
   *   5. If all three objectives are identical:
   *      lexicographical comparison on candidate ID (or name) using
   *      String(a.id ?? a.name).localeCompare(String(b.id ?? b.name)).
   *
   * 4. Handling Missing, Invalid, or Normalized Objective Values:
   * --------------------------------------------------------------
   * Objective values are normalized using sanitizeObjective():
   *   - Valid finite numbers are preserved as-is.
   *   - Missing (undefined, null) or invalid (NaN, non-numeric strings, Infinity)
   *     values are safely coerced to 0.
   *   - Coercing missing values to 0 ensures venues with missing metrics do not crash
   *     comparisons and are correctly dominated by venues with verified positive scores.
   *
   * 5. Stable Identifiers and Repeatable Determinism:
   * --------------------------------------------------
   * Because JavaScript iteration orders and sort stability can vary if elements compare
   * as completely equal (0), the stable string identifier tie-breaker guarantees a total
   * ordering with strict antisymmetry.
   *
   * 6. Why Identical Inputs Always Produce the Same Ranking:
   * ----------------------------------------------------------
   * Input candidate arrays are pre-sorted deterministically before dominance analysis,
   * dominance pairs are evaluated comprehensively, and the final Pareto frontier and
   * dominated sets are post-sorted using the exact same deterministic comparator.
   * As a result, permuting the order of candidate venues in the input array will
   * ALWAYS yield the exact same ranking output.
   */

  /**
   * Sanitizes and normalizes an objective score safely.
   */
  public sanitizeObjective(val: any): number {
    const num = Number(val);
    return Number.isFinite(num) ? num : 0;
  }

  /**
   * Evaluates if venue A strictly dominates venue B across all 3 objectives:
   * 1. travelFairness (higher is better)
   * 2. wifiReliability (higher is better)
   * 3. acousticQuietness (higher is better)
   *
   * A strictly dominates B if:
   * A >= B in all 3 objectives, AND
   * A > B in at least one objective.
   */
  public isStrictlyDominated(a: CandidateVenue, b: CandidateVenue): boolean {
    const aTF = this.sanitizeObjective(a.travelFairness);
    const aWifi = this.sanitizeObjective(a.wifiReliability);
    const aQuiet = this.sanitizeObjective(a.acousticQuietness);

    const bTF = this.sanitizeObjective(b.travelFairness);
    const bWifi = this.sanitizeObjective(b.wifiReliability);
    const bQuiet = this.sanitizeObjective(b.acousticQuietness);

    const atLeastAsGood = aTF >= bTF && aWifi >= bWifi && aQuiet >= bQuiet;
    const strictlyBetterInOne = aTF > bTF || aWifi > bWifi || aQuiet > bQuiet;

    return atLeastAsGood && strictlyBetterInOne;
  }

  /**
   * Deterministic tie-breaking comparator for venues.
   * Compares total objective aggregate score, then individual objectives, then stable ID/name.
   */
  public compareVenuesDeterministically(
    a: CandidateVenue,
    b: CandidateVenue,
  ): number {
    const aTF = this.sanitizeObjective(a.travelFairness);
    const aWifi = this.sanitizeObjective(a.wifiReliability);
    const aQuiet = this.sanitizeObjective(a.acousticQuietness);
    const aTotal = aTF + aWifi + aQuiet;

    const bTF = this.sanitizeObjective(b.travelFairness);
    const bWifi = this.sanitizeObjective(b.wifiReliability);
    const bQuiet = this.sanitizeObjective(b.acousticQuietness);
    const bTotal = bTF + bWifi + bQuiet;

    if (bTotal !== aTotal) {
      return bTotal - aTotal;
    }
    if (bTF !== aTF) {
      return bTF - aTF;
    }
    if (bWifi !== aWifi) {
      return bWifi - aWifi;
    }
    if (bQuiet !== aQuiet) {
      return bQuiet - aQuiet;
    }

    // Deterministic tie-breaker using stable identifiers
    const idA = String(a.id ?? a.name ?? "");
    const idB = String(b.id ?? b.name ?? "");
    return idA.localeCompare(idB);
  }

  private compareVenuesWithPreference(
    a: CandidateVenue,
    b: CandidateVenue,
    preference: ParetoPrimaryTieBreaker,
  ): number {
    const primaryComparison = this.comparePreferenceValues(a, b, preference);

    if (primaryComparison !== 0) {
      return primaryComparison;
    }

    const legacyComparison = this.compareVenuesDeterministically(a, b);
    if (legacyComparison !== 0) {
      return legacyComparison;
    }

    for (const key of ["cost", "latency", "comfort"] as const) {
      if (key === preference) continue;

      const comparison = this.comparePreferenceValues(a, b, key);
      if (comparison !== 0) {
        return comparison;
      }
    }

    const nameA = String(a.name ?? "");
    const nameB = String(b.name ?? "");
    return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
  }

  private comparePreferenceValues(
    a: CandidateVenue,
    b: CandidateVenue,
    preference: ParetoPrimaryTieBreaker,
  ): number {
    const aRaw = a[preference];
    const bRaw = b[preference];
    const aValue = Number(aRaw);
    const bValue = Number(bRaw);
    const aValid =
      aRaw !== undefined && aRaw !== null && Number.isFinite(aValue);
    const bValid =
      bRaw !== undefined && bRaw !== null && Number.isFinite(bValue);

    if (aValid !== bValid) {
      return aValid ? -1 : 1;
    }
    if (!aValid) {
      return 0;
    }

    return preference === "comfort" ? bValue - aValue : aValue - bValue;
  }

  private getLowJitterScore(venue: CandidateVenue): number {
    const rawJitter = venue.jitterMs;
    if (
      typeof rawJitter === "number" &&
      Number.isFinite(rawJitter) &&
      rawJitter >= 0
    ) {
      return Math.max(0, 100 - rawJitter);
    }
    const rawLatency = venue.latency;
    if (
      typeof rawLatency === "number" &&
      Number.isFinite(rawLatency) &&
      rawLatency >= 0
    ) {
      return Math.max(0, 100 - rawLatency);
    }
    return 0;
  }

  private getWeightedObjectiveTotal(
    venue: CandidateVenue,
    weights: ParetoObjectiveWeights,
  ): number {
    return (
      this.sanitizeObjective(venue.travelFairness) * weights.travelFairness +
      this.sanitizeObjective(venue.wifiReliability) * weights.wifiReliability +
      this.sanitizeObjective(venue.acousticQuietness) *
        weights.acousticQuietness +
      this.getLowJitterScore(venue) * weights.lowJitter
    );
  }

  private compareVenuesWithLowLatencyPreset(
    a: CandidateVenue,
    b: CandidateVenue,
    weights: ParetoObjectiveWeights,
  ): number {
    const aTotal = this.getWeightedObjectiveTotal(a, weights);
    const bTotal = this.getWeightedObjectiveTotal(b, weights);
    if (bTotal !== aTotal) {
      return bTotal - aTotal;
    }

    const aJitterScore = this.getLowJitterScore(a);
    const bJitterScore = this.getLowJitterScore(b);
    if (bJitterScore !== aJitterScore) {
      return bJitterScore - aJitterScore;
    }

    const latencyCmp = this.comparePreferenceValues(a, b, "latency");
    if (latencyCmp !== 0) {
      return latencyCmp;
    }

    const bWifi = this.sanitizeObjective(b.wifiReliability);
    const aWifi = this.sanitizeObjective(a.wifiReliability);
    if (bWifi !== aWifi) {
      return bWifi - aWifi;
    }

    const bTF = this.sanitizeObjective(b.travelFairness);
    const aTF = this.sanitizeObjective(a.travelFairness);
    if (bTF !== aTF) {
      return bTF - aTF;
    }

    const bQuiet = this.sanitizeObjective(b.acousticQuietness);
    const aQuiet = this.sanitizeObjective(a.acousticQuietness);
    if (bQuiet !== aQuiet) {
      return bQuiet - aQuiet;
    }

    const idA = String(a.id ?? a.name ?? "");
    const idB = String(b.id ?? b.name ?? "");
    return idA.localeCompare(idB);
  }

  private compareVenuesWithPreset(
    a: CandidateVenue,
    b: CandidateVenue,
    preset: ParetoScoringPreset,
    explicitTieBreaker?: ParetoPrimaryTieBreaker,
  ): number {
    if (explicitTieBreaker) {
      return this.compareVenuesWithPreference(a, b, explicitTieBreaker);
    }

    if (preset.name === "lowLatency") {
      return this.compareVenuesWithLowLatencyPreset(a, b, preset.weights);
    }

    const aTotal = this.getWeightedObjectiveTotal(a, preset.weights);
    const bTotal = this.getWeightedObjectiveTotal(b, preset.weights);
    if (bTotal !== aTotal) {
      return bTotal - aTotal;
    }

    if (preset.primaryTieBreaker) {
      return this.compareVenuesWithPreference(a, b, preset.primaryTieBreaker);
    }

    return this.compareVenuesDeterministically(a, b);
  }

  /**
   * Computes the Pareto frontier of candidate venues across travel fairness,
   * WiFi reliability, and acoustic quietness.
   *
   * 1. Eliminates all strictly dominated venues.
   * 2. Preserves all non-dominated candidates on the Pareto frontier.
   * 3. Sorts venues deterministically using tie-breakers so repeated runs with
   *    identical inputs produce identical results regardless of input order.
   */
  public rankVenuesPareto(
    candidates: CandidateVenue[],
    options?: ParetoRankingOptions,
  ): ParetoRankingResult {
    const preference = options?.primaryTieBreaker;
    if (
      preference !== undefined &&
      preference !== "cost" &&
      preference !== "latency" &&
      preference !== "comfort"
    ) {
      throw new RangeError(
        `Unsupported Pareto primary tie-breaker: ${preference}`,
      );
    }

    const presetName = options?.preset;
    if (
      presetName !== undefined &&
      !Object.prototype.hasOwnProperty.call(PARETO_SCORING_PRESETS, presetName)
    ) {
      throw new RangeError(`Unsupported Pareto scoring preset: ${presetName}`);
    }
    const activePreset = presetName
      ? PARETO_SCORING_PRESETS[presetName]
      : undefined;

    if (!candidates || candidates.length === 0) {
      return {
        paretoFrontier: [],
        dominatedVenues: [],
        rankedVenues: [],
      };
    }

    // Sort initial list deterministically to ensure order independence
    const cleanCandidates = [...candidates].sort((a, b) =>
      this.compareVenuesDeterministically(a, b),
    );

    const paretoFrontier: CandidateVenue[] = [];
    const dominatedVenues: CandidateVenue[] = [];

    for (let i = 0; i < cleanCandidates.length; i++) {
      const candidate = cleanCandidates[i];
      let dominated = false;

      for (let j = 0; j < cleanCandidates.length; j++) {
        if (i === j) continue;
        const other = cleanCandidates[j];
        const baseDominated = this.isStrictlyDominated(other, candidate);
        if (baseDominated) {
          // In lowLatency preset, preserve venues with strictly lower jitter/latency
          if (
            activePreset?.name === "lowLatency" &&
            this.getLowJitterScore(candidate) > this.getLowJitterScore(other)
          ) {
            continue;
          }
          dominated = true;
          break;
        }
      }

      if (dominated) {
        dominatedVenues.push(candidate);
      } else {
        paretoFrontier.push(candidate);
      }
    }

    const sortFrontier = (a: CandidateVenue, b: CandidateVenue) => {
      if (activePreset) {
        return this.compareVenuesWithPreset(a, b, activePreset, preference);
      }
      return preference
        ? this.compareVenuesWithPreference(a, b, preference)
        : this.compareVenuesDeterministically(a, b);
    };

    paretoFrontier.sort(sortFrontier);
    dominatedVenues.sort(sortFrontier);

    // The final ranked list contains the Pareto frontier first, followed by dominated venues
    const rankedVenues = [...paretoFrontier, ...dominatedVenues];

    return {
      paretoFrontier,
      dominatedVenues,
      rankedVenues,
    };
  }
}
export default MeetingOptimizer;
