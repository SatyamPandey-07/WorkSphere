# Venue Discovery Map Configuration (`VenueMapView` & `VenueViewport`)

This document describes how `VenueMapView` and `VenueViewport` configure MapLibre GL styles and translate visible map bounds into repository queries.

## 1. MapLibre GL Style Configuration

`VenueMapView` configures the underlying MapLibre GL map surface with a style JSON URL or bundled asset string:

- **Default style URL:** Set via the map style configuration parameter (typically a MapLibre-compatible vector tile style JSON endpoint, or a local asset path for offline/fallback testing).
- **Theme alignment:** Match the active app theme (`light`, `dark`, `highContrast`) when selecting the style URL so venue markers, labels, and contrast remain legible across themes.
- **Required fields:**
  - `styleString` — non-empty URL or asset path pointing to a valid MapLibre GL style specification.
  - `initialCameraPosition` — starting target (`latitude`, `longitude`) and zoom level.
- **Failure / fallback handling:** If a remote style URL fails to load or times out on mobile connections, fall back to a cached or default style rather than leaving an unstyled canvas.

## 2. `VenueViewport` Bounding-Box Coordinate Conventions

`VenueViewport` represents the visible geographic rectangle derived from MapLibre's `VisibleRegion` (southwest and northeast corners) and translates it into latitude/longitude bounds for venue repository queries.

| Field              | Range               | Convention                                         |
| ------------------ | ------------------- | -------------------------------------------------- |
| `south` (`minLat`) | `-90.0` to `90.0`   | Southernmost latitude (southwest corner latitude)  |
| `north` (`maxLat`) | `-90.0` to `90.0`   | Northernmost latitude (northeast corner latitude)  |
| `west` (`minLng`)  | `-180.0` to `180.0` | Westernmost longitude (southwest corner longitude) |
| `east` (`maxLng`)  | `-180.0` to `180.0` | Easternmost longitude (northeast corner longitude) |

### Validation & Translation Rules

1. **Latitude ordering:** `south <= north` is expected for a valid query region.
2. **Coordinate order:** MapLibre GL APIs use `(latitude, longitude)` in Dart `LatLng`, whereas GeoJSON/PostGIS-style bounding boxes use `[west, south, east, north]` (`[minLng, minLat, maxLng, maxLat]`). Convert explicitly when building repository query parameters.
3. **Antimeridian wrapping:** If `west > east`, the viewport crosses the `±180°` meridian; split the query into two ranges (`[west, 180]` and `[-180, east]`) or handle wrap-around in the repository layer.
4. **Debouncing:** Debounce camera-idle/region-change callbacks before invoking repository queries to avoid flooding the API while the user pans or zooms.
