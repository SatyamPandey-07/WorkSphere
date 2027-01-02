import { computeEtag, isIfNoneMatch } from "@/lib/http/etag";

function handleVenueGetWithEtag(venue: { id: string; name: string }, ifNoneMatch: string | null) {
  const etag = computeEtag(venue);
  if (isIfNoneMatch(ifNoneMatch, etag)) {
    return new Response(null, { status: 304, headers: { ETag: etag } });
  }
  return new Response(JSON.stringify(venue), {
    status: 200,
    headers: { "Content-Type": "application/json", ETag: etag },
  });
}

describe("GET /api/venues/[venueId] ETag handling", () => {
  const sampleVenue = { id: "venue-123", name: "Quiet Focus Cafe" };

  it("returns 200 with an ETag header when If-None-Match is absent", async () => {
    const res = handleVenueGetWithEtag(sampleVenue, null);
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).toBe(computeEtag(sampleVenue));
    expect(await res.json()).toEqual(sampleVenue);
  });

  it("returns 304 Not Modified when If-None-Match matches the ETag", () => {
    const etag = computeEtag(sampleVenue);
    const res = handleVenueGetWithEtag(sampleVenue, etag);
    expect(res.status).toBe(304);
    expect(res.headers.get("ETag")).toBe(etag);
  });

  it("returns 304 Not Modified for matching weak ETag or wildcard", () => {
    const etag = computeEtag(sampleVenue);
    expect(isIfNoneMatch(`W/${etag}`, etag)).toBe(true);
    expect(isIfNoneMatch("*", etag)).toBe(true);
    expect(isIfNoneMatch(`"other", ${etag}`, etag)).toBe(true);
  });

  it("returns 200 when If-None-Match does not match", () => {
    const res = handleVenueGetWithEtag(sampleVenue, "\"stale-etag\"");
    expect(res.status).toBe(200);
  });
});
