export interface TimeRange {
  start: Date | string;
  end: Date | string;
  status?: string;
}

export function hasOverlappingReservation(
  candidateStart: Date | string,
  candidateEnd: Date | string,
  existingReservations: TimeRange[]
): TimeRange | null {
  const startMs = new Date(candidateStart).getTime();
  const endMs = new Date(candidateEnd).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs >= endMs) {
    return null;
  }

  for (const res of existingReservations) {
    if (res.status && res.status.toUpperCase() === "CANCELLED") {
      continue;
    }
    const resStartMs = new Date(res.start).getTime();
    const resEndMs = new Date(res.end).getTime();
    if (Number.isNaN(resStartMs) || Number.isNaN(resEndMs)) {
      continue;
    }
    if (startMs < resEndMs && endMs > resStartMs) {
      return res;
    }
  }
  return null;
}
