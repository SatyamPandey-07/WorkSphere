# Floorplan Seat Maps: Coordinates, States and Keyboard

`src/components/floorplan/` has two separate seat maps. They do not share a
coordinate space, a status model or key bindings.

| Component | Used by | Renderer |
| :--- | :--- | :--- |
| [`FloorPlanViewer3D`](../../src/components/floorplan/FloorPlanViewer3D.tsx) | [reservation page](../../src/app/reserve/%5BvenueId%5D/reservation-client.tsx) | [`FloorplanRenderer`](../../src/lib/floorplan/floorplanRenderer.ts) (Three.js) |
| [`IsometricDeskView`](../../src/components/floorplan/IsometricDeskView.tsx) | [`VenueFloorplanVisualizerSection`](../../src/components/venue/VenueFloorplanVisualizerSection.tsx) | React Three Fiber, with an SVG fallback |

The third file, `HardLightCrystallineBackdrop`, is decoration behind
`FloorPlanViewer3D` and holds no seat data.

## Coordinate schema

Both maps take 2D coordinates with the origin at the top left, `x` to the right
and `y` downward. The 2D `y` axis becomes the 3D `z` axis. A seat's `x`/`y` is
its top-left corner, and its `height` is the footprint depth, not how tall it is.

### `FloorPlanViewer3D` (`SeatProps`)

| Field | Type | Notes |
| :--- | :--- | :--- |
| `id` | `string` | Passed to `onSelectSeat` |
| `seatNumber` | `string` | Label |
| `type` | `"HOT_DESK" \| "FIXED_DESK" \| "MEETING_ROOM" \| "PHONE_BOOTH"` | Sets color and box height |
| `x`, `y`, `width`, `height` | `number` | All required |
| `amenities` | `string[]` | Not displayed |
| `available` | `boolean` | |

The plane is 620 x 470 (`SVG_WIDTH`, `SVG_HEIGHT`) and `SCENE_SCALE` is 0.05,
both from [`src/lib/floorPlan.ts`](../../src/lib/floorPlan.ts):

```
worldX = (x + width  / 2 - 310) * 0.05
worldZ = (y + height / 2 - 235) * 0.05
```

Each seat is a box of size `max(0.12, width * 0.05)` by
`max(0.12, height * 0.05)`. Its height is 1.15 for `MEETING_ROOM`, 1.55 for
`PHONE_BOOTH` and 0.48 otherwise.

For example, seeded desk `D-01` (`x: 70, y: 90`, 72 x 48) is centered at
`worldX = -10.2`, `worldZ = -6.05`. The seeded layout is in
[`seed-layout.ts`](../../src/lib/reservations/seed-layout.ts).

### `IsometricDeskView` (`IsometricDeskData`)

Only `id` and `x` are required. Missing values resolve as follows.

| Value | Resolution |
| :--- | :--- |
| Top edge | `y`, else `z`, else 0 (3D) or 20 (2D) |
| Width | `dimensions.width`, else `width`, else 60 |
| Depth | `dimensions.depth`, else `height`, else 40 |
| Label | `label`, else `seatNumber`, else `id` |

- **3D:** the scale is 0.05, and the scene is centered on the bounding box of the
  desks rather than on a fixed origin. Desks are drawn at least 1.2 wide and 0.8
  deep.
- **2D:** desks are drawn at their raw coordinates in a `viewBox` of
  `floorplanDimensions`, or 800 x 500. The view does not pan to fit desks that
  fall outside it.

`VenueFloorplanVisualizerSection` passes `floorplanDimensions` of 800 x 480.

## Status states

### `IsometricDeskView`

There are three states, computed by `getNormalizedOccupancy`.

| Input | State | Color |
| :--- | :--- | :--- |
| `status` is `available` | Available | `#10b981` |
| `status` is `reserved` or `held` | Reserved | `#f59e0b` |
| `status` is `occupied` or `taken` | Occupied | `#ef4444` |
| no recognised `status`, `available === false` | Occupied | `#ef4444` |
| no recognised `status`, otherwise | Available | `#10b981` |

`status` is matched without regard to case and wins over `available`. Its
TypeScript type only allows `available`, `reserved` and `occupied`. Selection
(`#6366f1`) is separate from occupancy, and desks in any state can be selected.

`VenueFloorplanVisualizerSection` only produces `available` and `occupied`.

### `FloorPlanViewer3D`

There is no status field. The state comes from `available`, `activeHolds`,
`selectedSeat` and the pointer.

Seat color on the canvas, first match wins: selected `#6366f1`, unavailable
`#ef4444`, hovered `#10b981`, meeting room `#8b5cf6`, phone booth `#ec4899`,
otherwise `#3b82f6`.

A seat is **held by someone else** when it has an entry in `activeHolds` with
`isSelf === false` and `remainingSeconds` is either undefined or above 0.

- Holds do not change the color of a 3D seat, although the legend has a "Held"
  swatch. They appear in the hover text and in the button list.
- Choosing a held seat calls `onHeldSeatClick` instead of `onSelectSeat`, on the
  canvas and in the button list, whether or not the seat is `available`.
- A canvas click on an unavailable seat that nobody else holds does nothing, so
  the current selection and hold stay. A click on empty floor calls
  `onSelectSeat(null)`, and the reservation page then releases the current hold.

## Keyboard navigation

### `FloorPlanViewer3D`

Keys work while focus is inside the viewer.

| Key | Effect |
| :--- | :--- |
| Arrow keys | Pan by 0.8 units; the floor moves in the arrow's direction |
| `+` or `=` | Zoom in (camera distance x 0.9) |
| `-` | Zoom out (camera distance x 1.1) |
| `0` | Reset the camera |
| `Escape` | `onSelectSeat(null)` |

Camera distance is clamped to 12 to 58, and the pan target stays within 2 units
of the floor edges.

The 3D canvas is `aria-hidden` and has no seat keys. Every seat is instead a
button in one list, reached with Tab and pressed with Enter or Space. A button
shows the seat number, the type and the state: `Held by <name>`, `Selected`,
`Available` or `Occupied`.

- While the 3D view works, the list is inside the "Choose a seat from a list"
  disclosure at the bottom of the viewer. Open it with Enter or Space.
- If the renderer cannot be created, the same list covers the viewer.

A taken seat that nobody else holds is marked `aria-disabled`: it can be focused,
and pressing it does nothing. While a seat button has focus, the viewer ignores
the arrow, `+`, `=`, `-` and `0` keys, so the arrows scroll the list. `Escape`
still calls `onSelectSeat(null)`.

### `IsometricDeskView`, 3D view

Keys work while focus is inside the container.

| Key | Effect |
| :--- | :--- |
| `ArrowRight`, `ArrowDown` | Select the next desk in the `desks` array, wrapping |
| `ArrowLeft`, `ArrowUp` | Select the previous desk, wrapping |
| `Escape` | Clear the selection |

Limitations:

- Movement follows array order, not position on the floor.
- The keyboard keeps its own index, starting before the first desk. It does not
  follow a mouse click or a `selectedDeskId` set by the parent, and `Escape`
  does not reset it.
- There are no keys for orbit, pan or zoom.

### `IsometricDeskView`, 2D fallback

| Key | Effect |
| :--- | :--- |
| `Tab`, `Shift+Tab` | Move between desks |
| `Enter`, `Space` | Select the focused desk |

Arrow keys and `Escape` do nothing here. The desks remove the default focus
outline and add no replacement, so the focused desk is not visibly marked.
