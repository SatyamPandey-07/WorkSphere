# Eco Routing: Walking Isochrones and Fallback Behavior

[`src/lib/routing/ecoRoutingEngine.ts`](../../src/lib/routing/ecoRoutingEngine.ts)
has two functions covered here: `calculateEcoRoute`, which asks a routing server
for a route and estimates one if that fails, and `generateWalkingIsochrone`,
which draws the area reachable on foot. The file also holds elevation, calorie
and bike parking helpers that this page does not describe.

## Walking isochrones

```ts
generateWalkingIsochrone(
  origin: RouteCoordinates | null | undefined,
  minutes: number,
  options?: { walkingSpeedKmH?: number; steps?: number },
): IsochronePolygon | null
```

The result is a **circle**, not a street-network isochrone. It makes no network
request and ignores roads, barriers and elevation.

```
radius = walkingSpeedKmH * (minutes / 60)
```

| Option | Default | Notes |
| :--- | :--- | :--- |
| `walkingSpeedKmH` | `5.0` (`ISOCHRONE_WALKING_SPEED_KMH`) | |
| `steps` | `36` | Number of polygon segments, minimum 12 |

`ISOCHRONE_PRESETS` is `[5, 10, 15]`. Any positive, finite number of minutes is
accepted.

It returns `null` when `origin` is missing or out of range, or when `minutes` or
`walkingSpeedKmH` is not a positive finite number.

| Field | Content |
| :--- | :--- |
| `minutes`, `walkingSpeedKmH` | The inputs used |
| `radiusMeters` | Radius rounded to whole meters |
| `coordinates` | `{ lat, lng }` vertices to 6 decimals, starting due north and going clockwise; the last repeats the first |
| `geoJson` | A `Polygon` `Feature` of the same ring as `[lng, lat]`, with `minutes`, `radiusMeters` and `walkingSpeedKmH` as properties |
| `svgPath` | Declared on the type, never set |

### Example

```ts
import { generateWalkingIsochrone } from "@/lib/routing/ecoRoutingEngine";

const isochrone = generateWalkingIsochrone({ lat: 19.1695, lng: 72.9369 }, 10);

isochrone?.radiusMeters; // 833
isochrone?.coordinates.length; // 37
isochrone?.coordinates[0]; // { lat: 19.176994, lng: 72.9369 }
isochrone?.geoJson.geometry.coordinates[0][0]; // [72.9369, 19.176994]
```

With the default speed, the presets give these radii:

| Minutes | `radiusMeters` |
| :--- | :--- |
| 5 | 417 |
| 10 | 833 |
| 15 | 1250 |

### Where it is used

[`src/components/venue/VenueCard.tsx`](../../src/components/venue/VenueCard.tsx)
draws the ring for the selected preset when it has the user's location. At the
time of writing only tests import that component; the venue lists import
`src/components/VenueCard.tsx`, which has no isochrone overlay.

## Routing with fallback

```ts
calculateEcoRoute(
  start: RouteCoordinates,
  end: RouteCoordinates,
  options?: EcoRoutingOptions,
): Promise<EcoRouteResult>
```

| Option | Default |
| :--- | :--- |
| `profile` | `"walking"` (also `"cycling"`, `"driving"`) |
| `timeoutMs` | `5000` |
| `baseUrl` | `NEXT_PUBLIC_OSRM_URL`, else `https://router.project-osrm.org` |
| `walkingSpeedKmH` | `4.8` (`DEFAULT_WALKING_SPEED_KMH`), walking profile only |

The request uses the OSRM route API, with `walking` sent as `foot`, `cycling` as
`bicycle` and `driving` as `car`:

```
{baseUrl}/route/v1/{osrmProfile}/{startLng},{startLat};{endLng},{endLat}?overview=full&geometries=geojson
```

Two cases are handled before any request:

- Invalid coordinates make the promise reject. There is no fallback.
- Identical start and end return one point, zero distance and duration, and
  `isEstimated: false`.

### When the routing server is unavailable

The function logs a warning and resolves with an estimate. It does not retry or
try a second server.

| Failure | `fallbackReason` |
| :--- | :--- |
| HTTP 503 | `SERVICE_UNAVAILABLE_503` |
| HTTP 504 | `GATEWAY_TIMEOUT_504` |
| Any other non-2xx status | `HTTP_ERROR_<status>` |
| 2xx response with no `routes` | `NO_ROUTES_RETURNED` |
| No response within `timeoutMs`, or an error whose message contains `timeout` | `TIMEOUT` |
| Any other thrown error, including an unreadable JSON body | `NETWORK_ERROR` |

`timeoutMs` covers the wait for the response headers, not reading the body.

The estimate has `isEstimated: true`, a two-point straight-line `path`, a
Haversine `distanceMeters`, and a `durationSeconds` that depends on the profile:

| Profile | Speed |
| :--- | :--- |
| `walking` | `walkingSpeedKmH` |
| `cycling` | `16` km/h (`DEFAULT_CYCLING_SPEED_KMH`) |
| `driving` | `35` km/h (`DEFAULT_DRIVING_SPEED_KMH`) |

### Example

With the routing server answering 503:

```ts
import { calculateEcoRoute } from "@/lib/routing/ecoRoutingEngine";

const route = await calculateEcoRoute(
  { lat: 19.1695, lng: 72.9369 },
  { lat: 19.1765, lng: 72.9395 },
);

// {
//   path: [
//     { lat: 19.1695, lng: 72.9369 },
//     { lat: 19.1765, lng: 72.9395 },
//   ],
//   distanceMeters: 825,
//   durationSeconds: 619, // 825 / (4.8 / 3.6)
//   isEstimated: true,
//   fallbackReason: "SERVICE_UNAVAILABLE_503",
//   mode: "walking",
// }
```

`calculateDirectHaversineFallback(start, end, profile, walkingSpeedKmH,
fallbackReason)` produces the same estimate without a request. Its default
reason is `ROUTING_SERVICE_UNAVAILABLE`. It does not validate coordinates.

### Through the API

[`POST /api/routing/multimodal`](../../src/app/api/routing/multimodal/route.ts)
calls `calculateEcoRoute` for its walking leg and uses the distance and duration
as returned, including zero when start and end are identical. For a straight-line
estimate, `isEstimated` is `true` on the response and on `route`, and
`route.fallbackReason` holds one of the codes above. `NO_GRAPH_PATH` is a separate
reason, used only when the graph search finds no path.
