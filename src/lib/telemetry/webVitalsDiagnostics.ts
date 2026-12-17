/**
 * src/lib/telemetry/webVitalsDiagnostics.ts
 *
 * Tracks diagnostics counters for incoming Web Vitals samples that were
 * clamped (e.g. negative values clamped to 0) or dropped for non-finite
 * / invalid numeric values (#10631).
 */

export interface WebVitalsDiagnosticsSnapshot {
  clampedCount: number;
  droppedNonFiniteCount: number;
  totalSanitizedOrDropped: number;
  lastEventAtMs: number | null;
}

interface WebVitalsDiagnosticsState {
  clampedCount: number;
  droppedNonFiniteCount: number;
  lastEventAtMs: number | null;
}

const globalForDiagnostics = globalThis as unknown as {
  __worksphereWebVitalsDiagnostics?: WebVitalsDiagnosticsState;
};

function getState(): WebVitalsDiagnosticsState {
  if (!globalForDiagnostics.__worksphereWebVitalsDiagnostics) {
    globalForDiagnostics.__worksphereWebVitalsDiagnostics = {
      clampedCount: 0,
      droppedNonFiniteCount: 0,
      lastEventAtMs: null,
    };
  }
  return globalForDiagnostics.__worksphereWebVitalsDiagnostics;
}

/**
 * Records a Web Vitals sample whose value was clamped (e.g. negative -> 0).
 */
export function recordWebVitalClamped(nowMs: number = Date.now()): void {
  const state = getState();
  state.clampedCount += 1;
  state.lastEventAtMs = nowMs;
}

/**
 * Records a Web Vitals sample that was dropped/rejected due to non-finite or invalid value.
 */
export function recordWebVitalDroppedNonFinite(
  nowMs: number = Date.now(),
): void {
  const state = getState();
  state.droppedNonFiniteCount += 1;
  state.lastEventAtMs = nowMs;
}

/**
 * Returns a point-in-time snapshot of Web Vitals sanitization/drop counters.
 */
export function getWebVitalsDiagnosticsSnapshot(): WebVitalsDiagnosticsSnapshot {
  const state = getState();
  return {
    clampedCount: state.clampedCount,
    droppedNonFiniteCount: state.droppedNonFiniteCount,
    totalSanitizedOrDropped: state.clampedCount + state.droppedNonFiniteCount,
    lastEventAtMs: state.lastEventAtMs,
  };
}

/**
 * Resets diagnostics counters (intended for unit tests).
 */
export function resetWebVitalsDiagnostics(): void {
  const state = getState();
  state.clampedCount = 0;
  state.droppedNonFiniteCount = 0;
  state.lastEventAtMs = null;
}
