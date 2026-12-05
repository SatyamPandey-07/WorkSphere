"use client";

import { useUser, useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useMemo, useRef, useState, memo } from "react";
import { useTheme } from "./ThemeProvider";
import {
  MapContainer,
  TileLayer,
  Marker,
  useMap,
  LayersControl,
  LayerGroup,
  CircleMarker,
  ScaleControl,
} from "react-leaflet";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MapMarker, MapRoute, MapView } from "@/types/map";
import { AccessibleMarker } from "@/components/ui/MapMarker";
import { WebGLHeatmapLayer } from "./WebGLHeatmapLayer";
import { Contrast, Plus, Minus } from "lucide-react";
import { ShortcutTooltip } from "@/components/ui/ShortcutTooltip";
import { MapShortcutLegend, isEditableElement } from "./map/MapShortcutLegend";
import {
  MapMarkerFactory,
  SEAT_RING_COLORS,
  getUserLocationIcon,
} from "./map/MapMarkerFactory";
import { MapRouteLayer } from "./map/MapRouteLayer";
import { useMapRealtimeSync } from "@/hooks/useMapRealtimeSync";
import RoutingOptimizer from "./map/RoutingOptimizer";
import { MobileVenueDrawer } from "@/components/ui/MobileVenueDrawer";

export { throttle } from "@/lib/utils";
export {
  getHighContrastIcon,
  getVenueIcon,
  getDestinationIcon,
  getUserLocationIcon,
  RadarSweepLayer,
  SEAT_RING_COLORS,
} from "./map/MapMarkerFactory";

// Import Leaflet Heatmap Plugin safely only on client-side and not in Jest tests
if (typeof window !== "undefined" && process.env.NODE_ENV !== "test") {
  (window as any).L = (window as any).L || L;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("leaflet.heat");
}

function MapController({ mapView }: { mapView: MapView | null }) {
  const map = useMap();
  useEffect(() => {
    if (mapView && mapView.center && mapView.zoom) {
      if (mapView.animate) {
        map.flyTo([mapView.center.lat, mapView.center.lng], mapView.zoom);
      } else {
        map.setView([mapView.center.lat, mapView.center.lng], mapView.zoom);
      }
    }
  }, [mapView, map]);

  return null;
}

function MapNavigationControls({
  center,
  isLegendOpen,
  onOpenLegend,
  onCloseLegend,
}: {
  center: [number, number];
  isLegendOpen: boolean;
  onOpenLegend: () => void;
  onCloseLegend: () => void;
}) {
  const map = useMap();

  return (
    <div className="absolute bottom-8 right-4 z-[1000] sm:bottom-4 flex items-center gap-2">
      {/* Zoom In */}
      <ShortcutTooltip
        content="Zoom in"
        shortcut="+"
        withModifier={false}
        position="top"
      >
        <button
          type="button"
          aria-label="Zoom in"
          data-testid="map-zoom-in-button"
          onClick={() => map.zoomIn()}
          className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900/90 p-2 text-zinc-200 shadow-md backdrop-blur-sm transition-colors hover:bg-zinc-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">Zoom in (+)</span>
        </button>
      </ShortcutTooltip>

      {/* Zoom Out */}
      <ShortcutTooltip
        content="Zoom out"
        shortcut="-"
        withModifier={false}
        position="top"
      >
        <button
          type="button"
          aria-label="Zoom out"
          data-testid="map-zoom-out-button"
          onClick={() => map.zoomOut()}
          className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900/90 p-2 text-zinc-200 shadow-md backdrop-blur-sm transition-colors hover:bg-zinc-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          <Minus className="h-4 w-4" aria-hidden="true" />
          <span className="sr-only">Zoom out (-)</span>
        </button>
      </ShortcutTooltip>

      {/* Reset View */}
      <button
        type="button"
        aria-label="Reset Map View"
        data-testid="map-reset-view-button"
        onClick={() => map.setView(center, 13)}
        className="min-h-11 min-w-11 inline-flex items-center justify-center rounded-lg border border-zinc-700 bg-zinc-900/90 px-3 py-1.5 text-xs font-semibold text-zinc-200 shadow-md backdrop-blur-sm transition-colors hover:bg-zinc-800 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
      >
        Reset Map View
      </button>

      {/* Keyboard Shortcut Legend */}
      <MapShortcutLegend
        isOpen={isLegendOpen}
        onOpen={onOpenLegend}
        onClose={onCloseLegend}
      />
    </div>
  );
}

function AutoCenter({
  markers,
  userLocation,
}: {
  markers: MapMarker[];
  userLocation: [number, number];
}) {
  const map = useMap();

  useEffect(() => {
    if (!map) return;

    const bounds = L.latLngBounds([
      userLocation,
      ...markers.map(
        (m) => [m.position.lat, m.position.lng] as [number, number],
      ),
    ]);

    if (markers.length > 0) {
      map.flyToBounds(bounds, { padding: [100, 100] });
    } else {
      map.setView(userLocation, 13);
    }
  }, [markers, userLocation, map]);

  return null;
}

// Tracks the map's settled zoom level so spiderfied marker offsets can be
// recalculated relative to it. The `zoomend` handler is debounced so that
// rapid zoom actions (e.g. zoom out then quickly double-click to zoom in)
// don't trigger a recalculation on every intermediate animation frame -
// only once the zoom transition has actually settled, avoiding the stale
// pre-zoom offsets that caused clustered markers to render on top of each
// other mid-transition.
function ZoomWatcher({
  onZoomSettled,
  onZoomStart,
  delay = 150,
}: {
  onZoomSettled: (zoom: number) => void;
  onZoomStart?: () => void;
  delay?: number;
}) {
  const map = useMap();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;

    const handleZoomStart = () => {
      clearTimeout(timer);
      onZoomStart?.();
    };

    const handleZoomEnd = () => {
      clearTimeout(timer);
      timer = setTimeout(() => onZoomSettled(map.getZoom()), delay);
    };

    map.on("zoomstart", handleZoomStart);
    map.on("zoomend", handleZoomEnd);
    handleZoomEnd(); // capture the initial zoom too

    return () => {
      clearTimeout(timer);
      map.off("zoomstart", handleZoomStart);
      map.off("zoomend", handleZoomEnd);
    };
  }, [map, onZoomSettled, onZoomStart, delay]);

  return null;
}

import { createLayerComponent } from "@react-leaflet/core";

const CROWD_GRADIENT = {
  0.3: "#1e3a8a", // Deep Blue (Quiet)
  0.55: "#3b82f6", // Bright Blue (Moderate)
  0.8: "#8b5cf6", // Velvet Purple (Busy)
  1.0: "#d946ef", // Neon Pink/Fuchsia (High Activity levels)
};

const createHeatLayer = (props: any, context: any) => {
  const heatFn =
    (L as any).heatLayer ??
    (typeof window !== "undefined" ? (window as any).L?.heatLayer : undefined);
  const layer =
    typeof heatFn === "function"
      ? heatFn(props.points, {
          radius: 30,
          blur: 18,
          maxZoom: 16,
          gradient: props.gradient || CROWD_GRADIENT,
        })
      : L.layerGroup();
  return { instance: layer, context };
};

const updateHeatLayer = (instance: any, props: any, prevProps: any) => {
  if (
    props.points !== prevProps.points &&
    typeof instance?.setLatLngs === "function"
  ) {
    instance.setLatLngs(props.points);
  }
  if (
    props.gradient !== prevProps.gradient &&
    typeof instance?.setOptions === "function"
  ) {
    instance.setOptions({ gradient: props.gradient || CROWD_GRADIENT });
  }
};

const HeatmapOverlay = createLayerComponent(createHeatLayer, updateHeatLayer);

/**
 * ResizeWatcher & Zero-Height Flash Prevention (#10448, #10425):
 *
 * Problem:
 * When the map sidebar is rapidly toggled (opened/closed), CSS layout animations and flex/grid reflows
 * can momentarily cause the map container's measured height or width to drop to 0px before settling.
 * In Leaflet / Mapbox:
 * 1. Calling `map.invalidateSize()` while `offsetHeight` or `clientHeight` is 0 (or near zero) resets the
 *    map canvas/tile viewport to 0x0.
 * 2. This causes tile unmounting, a jarring visual "white flash" / collapse, and miscalculated tile bounds.
 * 3. Rapid repeated toggles trigger multiple overlapping resize events and asynchronous animation frames.
 *    If an earlier callback resolves after a later toggle, stale dimensions and coordinates get applied.
 *
 * Workaround:
 * 1. Maintain the last known valid (non-zero) dimensions (`lastValidDimensionsRef`) and enforce a minimum
 *    height floor (e.g., `minHeight: "100px"`, `minWidth: "100px"`) on the container style to prevent hard collapses.
 * 2. In `ResizeObserver` and window `resize` handlers, inspect candidate container dimensions:
 *    If `height <= 0` or `width <= 0`, ignore the transient 0x0 measurement to prevent resetting the map canvas,
 *    and schedule a check via `requestAnimationFrame` for when the layout transition finishes and dimensions recover.
 * 3. Cancel and clear pending debounce timers (`setTimeout`) and animation frame requests (`cancelAnimationFrame`)
 *    on every new resize event and during component unmount to eliminate race conditions and callback leaks.
 * 4. Coordinate `map.invalidateSize({ debounceMoveend: true })` and preserve the map's center and zoom
 *    viewport only when container dimensions are confirmed strictly positive and settled.
 */
function ResizeWatcher({ delay = 150 }: { delay?: number }) {
  const map = useMap();
  const lastValidDimensionsRef = useRef<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let isActive = true;

    const cancelPendingWork = () => {
      clearTimeout(timer);
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };

    const performMapResize = () => {
      if (!isActive) return;
      const container =
        typeof map.getContainer === "function" ? map.getContainer() : null;
      if (!container) return;

      const currentWidth = container.clientWidth || container.offsetWidth;
      const currentHeight = container.clientHeight || container.offsetHeight;

      // Transient zero-height / zero-width guard:
      // If the sidebar is mid-animation and height or width is 0, do NOT invalidate size
      // as it causes Leaflet/Mapbox to calculate an empty tile grid and flash white.
      if (currentWidth <= 0 || currentHeight <= 0) {
        // Defer until the container dimension recovers in a subsequent frame
        cancelPendingWork();
        rafIdRef.current = requestAnimationFrame(() => {
          rafIdRef.current = null;
          if (!isActive) return;
          performMapResize();
        });
        return;
      }

      // Record valid dimensions
      lastValidDimensionsRef.current = {
        width: currentWidth,
        height: currentHeight,
      };

      try {
        const centerBeforeResize = map.getCenter();
        const zoomBeforeResize = map.getZoom();

        map.invalidateSize();

        if (centerBeforeResize) {
          map.setView(centerBeforeResize, zoomBeforeResize, { animate: false });
        }
      } catch {
        // Safe fallback if map is in transient unmount state
      }
    };

    const handleResize = () => {
      if (!isActive) return;
      cancelPendingWork();

      const container =
        typeof map.getContainer === "function" ? map.getContainer() : null;
      if (container) {
        const w = container.clientWidth || container.offsetWidth;
        const h = container.clientHeight || container.offsetHeight;

        // If dimensions are non-zero, record immediately to keep baseline stable
        if (w > 0 && h > 0) {
          lastValidDimensionsRef.current = { width: w, height: h };
        } else {
          // In transient zero-height measurement during rapid toggle:
          // Maintain map container stability by skipping premature invalidateSize
          // and scheduling recovery once layout settles.
          rafIdRef.current = requestAnimationFrame(() => {
            rafIdRef.current = null;
            if (!isActive) return;
            handleResize();
          });
          return;
        }
      }

      timer = setTimeout(() => {
        performMapResize();
      }, delay);
    };

    // Attach ResizeObserver to the map container element for sidebar width shifts
    let resizeObserver: ResizeObserver | null = null;
    const container =
      typeof map.getContainer === "function" ? map.getContainer() : null;

    if (container && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver((entries) => {
        if (!isActive) return;
        if (!entries || entries.length === 0) {
          handleResize();
          return;
        }

        const entry = entries[0];
        const cr = entry.contentRect;
        const width = cr ? cr.width : (entry.target as HTMLElement).clientWidth;
        const height = cr
          ? cr.height
          : (entry.target as HTMLElement).clientHeight;

        // Ignore transient zero-height or zero-width frames during sidebar toggle animations
        if (width <= 0 || height <= 0) {
          cancelPendingWork();
          rafIdRef.current = requestAnimationFrame(() => {
            rafIdRef.current = null;
            if (!isActive) return;
            handleResize();
          });
          return;
        }

        handleResize();
      });

      resizeObserver.observe(container);
    }

    window.addEventListener("resize", handleResize);

    return () => {
      isActive = false;
      cancelPendingWork();
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      window.removeEventListener("resize", handleResize);
    };
  }, [map, delay]);

  return null;
}
function MapEvents({
  onMouseMove,
}: {
  onMouseMove: (latlng: L.LatLng) => void;
}) {
  const map = useMap();
  useEffect(() => {
    const handleMouseMove = ({ latlng }: L.LeafletMouseEvent) => {
      onMouseMove(latlng);
    };
    map.on("mousemove", handleMouseMove);
    return () => {
      map.off("mousemove", handleMouseMove);
    };
  }, [map, onMouseMove]);
  return null;
}

const escapeCursorHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const isSafeAvatarUrl = (url: string): boolean =>
  /^https:\/\/[^"'\s)]+$/.test(url);

const createCursorIcon = (avatarUrl: string, name: string) => {
  if (typeof window === "undefined") return null;
  const safeName = escapeCursorHtml(name);
  let html: string;
  if (avatarUrl && avatarUrl !== "default" && isSafeAvatarUrl(avatarUrl)) {
    html = `
      <div class="map-cursor-container">
        <div class="map-cursor-avatar" style="background-image: url(${avatarUrl})" width="32" height="32"></div>
        <div class="map-cursor-label">${safeName}</div>
      </div>
    `;
  } else {
    html = `
      <div class="map-cursor-container">
        <div class="map-cursor-avatar-default" width="16" height="16"></div>
        <div class="map-cursor-label">${safeName}</div>
      </div>
    `;
  }
  return L.divIcon({
    className: "map-presence-marker",
    html,
    iconSize: [32, 48],
    iconAnchor: [16, 16],
  });
};

import { attachWebGLContextRecovery } from "@/lib/webgl/contextManager";

function WebGLContextWatcher() {
  const map = useMap();

  useEffect(() => {
    if (!map || typeof map.getContainer !== "function") return;
    const container = map.getContainer();
    if (!container) return;
    const cleanups: Array<() => void> = [];
    // setupCanvases re-runs on every tab focus; attach once per canvas so
    // listeners and recovery managers don't pile up (#1729).
    const attached = new WeakSet<HTMLCanvasElement>();

    const setupCanvases = () => {
      const canvases = container.querySelectorAll("canvas");
      canvases.forEach((canvas) => {
        if (attached.has(canvas as HTMLCanvasElement)) return;
        attached.add(canvas as HTMLCanvasElement);
        const cleanup = attachWebGLContextRecovery(
          canvas as HTMLCanvasElement,
          () => {
            map.invalidateSize();
          },
        );
        cleanups.push(cleanup);
      });
    };

    setupCanvases();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        setupCanvases();
        map.invalidateSize();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      cleanups.forEach((c) => c());
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [map]);

  return null;
}

const MemoizedCursorMarker = memo(function MemoizedCursorMarker({
  userId,
  cursor,
}: {
  userId: string;
  cursor: { lat: number; lng: number; name: string; avatar: string };
}) {
  const presenceIcon = createCursorIcon(cursor.avatar, cursor.name);
  if (!presenceIcon) return null;
  return (
    <Marker
      key={`presence-${userId}`}
      position={[cursor.lat, cursor.lng]}
      icon={presenceIcon}
      interactive={false}
    />
  );
});

export interface MapViewportBounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  zoom: number;
}

export function ViewportWatcher({
  onViewportChange,
  debounceMs = 300,
}: {
  onViewportChange?: (bounds: MapViewportBounds) => void;
  debounceMs?: number;
}) {
  const map = useMap();

  useEffect(() => {
    if (!onViewportChange) return;

    let timer: ReturnType<typeof setTimeout> | null = null;

    const notifyViewport = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        try {
          const bounds = map.getBounds();
          const zoom = map.getZoom();
          onViewportChange({
            minLat: bounds.getSouth(),
            maxLat: bounds.getNorth(),
            minLng: bounds.getWest(),
            maxLng: bounds.getEast(),
            zoom,
          });
        } catch {
          // Ignore if map unmounted
        }
      }, debounceMs);
    };

    map.on("moveend", notifyViewport);
    map.on("zoomend", notifyViewport);

    // Initial trigger
    notifyViewport();

    return () => {
      if (timer) clearTimeout(timer);
      map.off("moveend", notifyViewport);
      map.off("zoomend", notifyViewport);
    };
  }, [map, onViewportChange, debounceMs]);

  return null;
}

export interface MarkerCluster {
  id: string;
  isCluster: true;
  lat: number;
  lng: number;
  count: number;
  markers: MapMarker[];
  bounds: { minLat: number; maxLat: number; minLng: number; maxLng: number };
}

export function latLngToPixel(
  lat: number,
  lng: number,
  zoom: number,
): { x: number; y: number } {
  const siny = Math.min(
    Math.max(Math.sin((lat * Math.PI) / 180), -0.9999),
    0.9999,
  );
  const scale = 256 * Math.pow(2, zoom);
  return {
    x: (0.5 + lng / 360) * scale,
    y: (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * scale,
  };
}

export function clusterMarkers(
  markers: MapMarker[],
  zoom: number,
  clusterRadiusPx: number = 60,
): { clusters: MarkerCluster[]; unclustered: MapMarker[] } {
  if (zoom >= 17) {
    return { clusters: [], unclustered: markers };
  }

  const validMarkers = markers.filter(
    (m) =>
      m &&
      m.position &&
      m.position.lat != null &&
      m.position.lng != null &&
      !isNaN(Number(m.position.lat)) &&
      !isNaN(Number(m.position.lng)),
  );

  const clusterList: {
    markers: MapMarker[];
    pixelX: number;
    pixelY: number;
    minLat: number;
    maxLat: number;
    minLng: number;
    maxLng: number;
  }[] = [];

  for (const marker of validMarkers) {
    const lat = Number(marker.position.lat);
    const lng = Number(marker.position.lng);
    const { x, y } = latLngToPixel(lat, lng, zoom);

    let nearestIdx = -1;
    let minDist = clusterRadiusPx;

    for (let i = 0; i < clusterList.length; i++) {
      const c = clusterList[i];
      const dist = Math.hypot(c.pixelX - x, c.pixelY - y);
      if (dist < minDist) {
        minDist = dist;
        nearestIdx = i;
      }
    }

    if (nearestIdx !== -1) {
      const c = clusterList[nearestIdx];
      c.markers.push(marker);
      c.pixelX = (c.pixelX * (c.markers.length - 1) + x) / c.markers.length;
      c.pixelY = (c.pixelY * (c.markers.length - 1) + y) / c.markers.length;
      c.minLat = Math.min(c.minLat, lat);
      c.maxLat = Math.max(c.maxLat, lat);
      c.minLng = Math.min(c.minLng, lng);
      c.maxLng = Math.max(c.maxLng, lng);
    } else {
      clusterList.push({
        markers: [marker],
        pixelX: x,
        pixelY: y,
        minLat: lat,
        maxLat: lat,
        minLng: lng,
        maxLng: lng,
      });
    }
  }

  const clusters: MarkerCluster[] = [];
  const unclustered: MapMarker[] = [];

  clusterList.forEach((group, idx) => {
    if (group.markers.length > 1) {
      const avgLat =
        group.markers.reduce((sum, m) => sum + Number(m.position.lat), 0) /
        group.markers.length;
      const avgLng =
        group.markers.reduce((sum, m) => sum + Number(m.position.lng), 0) /
        group.markers.length;

      clusters.push({
        id: `cluster-${idx}-${group.markers.length}`,
        isCluster: true,
        lat: avgLat,
        lng: avgLng,
        count: group.markers.length,
        markers: group.markers,
        bounds: {
          minLat: group.minLat,
          maxLat: group.maxLat,
          minLng: group.minLng,
          maxLng: group.maxLng,
        },
      });
    } else {
      unclustered.push(group.markers[0]);
    }
  });

  return { clusters, unclustered };
}

export function createClusterIcon(count: number) {
  if (typeof window === "undefined" || !L.divIcon) return null;
  const size = count < 10 ? 36 : count < 50 ? 44 : 52;
  return L.divIcon({
    className: "custom-marker-cluster",
    html: `
      <div class="marker-cluster-badge"
           style="width: ${size}px; height: ${size}px; font-size: ${size >= 44 ? 14 : 12}px;"
           data-testid="marker-cluster-${count}"
           role="button"
           aria-label="Cluster of ${count} venues">
        <span>${count}</span>
      </div>
    `,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

export const ClusterMarkerComponent = memo(function ClusterMarkerComponent({
  cluster,
}: {
  cluster: MarkerCluster;
}) {
  const map = useMap();
  const icon = useMemo(() => createClusterIcon(cluster.count), [cluster.count]);
  if (!icon) return null;

  return (
    <Marker
      position={[cluster.lat, cluster.lng]}
      icon={icon}
      eventHandlers={{
        click: () => {
          if (
            cluster.bounds.minLat !== cluster.bounds.maxLat &&
            cluster.bounds.minLng !== cluster.bounds.maxLng
          ) {
            const southWest = L.latLng(
              cluster.bounds.minLat,
              cluster.bounds.minLng,
            );
            const northEast = L.latLng(
              cluster.bounds.maxLat,
              cluster.bounds.maxLng,
            );
            map.fitBounds(L.latLngBounds(southWest, northEast), {
              padding: [50, 50],
              maxZoom: 17,
            });
          } else {
            map.setView(
              [cluster.lat, cluster.lng],
              Math.min(map.getZoom() + 2, 18),
              { animate: true },
            );
          }
        },
      }}
    />
  );
});

export interface MapProps {
  location: { latitude: number; longitude: number };
  markers: MapMarker[];
  routes?: MapRoute[];
  mapView?: MapView | null;
  roomId?: string | null;
  initialHighContrast?: boolean;
  highContrast?: boolean;
  onHighContrastChange?: (enabled: boolean) => void;
  onViewportChange?: (bounds: MapViewportBounds) => void;
  enableClustering?: boolean;
  enableRadarSweep?: boolean;
  radarRadius?: number;
  onSelectVenue?: (venue: MapMarker | null) => void;
  selectedVenueId?: string | null;
  onBookVenue?: (venue: MapMarker) => void;
  onGetDirections?: (venue: MapMarker) => void;
  initialRoutingQueue?: Array<{
    id: string;
    name: string;
    latitude: number;
    longitude: number;
  }>;
}

const Map = ({
  location,
  markers = [],
  routes = [],
  mapView = null,
  roomId,
  initialHighContrast = false,
  highContrast: controlledHighContrast,
  onHighContrastChange,
  onViewportChange,
  enableClustering = true,
  enableRadarSweep = true,
  radarRadius = 160,
  onSelectVenue,
  selectedVenueId,
  onBookVenue,
  onGetDirections,
  initialRoutingQueue = [],
}: MapProps) => {
  const clerkUser = useUser();
  const { theme } = useTheme();
  const { getToken } = useAuth();
  const [token, setToken] = useState<string | null>(null);
  const [isMounted, setIsMounted] = useState(false);

  const [internalHighContrast, setInternalHighContrast] =
    useState(initialHighContrast);
  const isHighContrast =
    controlledHighContrast !== undefined
      ? controlledHighContrast
      : internalHighContrast;

  const toggleHighContrast = useCallback(() => {
    const next = !isHighContrast;
    setInternalHighContrast(next);
    onHighContrastChange?.(next);
  }, [isHighContrast, onHighContrastChange]);

  useEffect(() => {
    if (typeof window !== "undefined" && window.matchMedia) {
      if (
        window.matchMedia("(prefers-contrast: more)").matches &&
        controlledHighContrast === undefined
      ) {
        setInternalHighContrast(true);
      }
    }
  }, [controlledHighContrast]);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  useEffect(() => {
    getToken()
      .then(setToken)
      .catch(() => setToken(null));
  }, [getToken]);

  const {
    mapCursors,
    throttledBroadcast,
    getAvailability,
    checkIn,
    checkOut,
    checkedInVenueId,
    isSeatSocketConnected,
  } = useMapRealtimeSync({
    roomId,
    isMounted,
    token,
    user: clerkUser,
    initialLocation: location,
  });

  const { latitude, longitude } = location;
  const routingPanelRef = useRef<HTMLDivElement>(null);
  // Forecast selector state
  const [selectedDay, setSelectedDay] = useState<number>(new Date().getDay()); // 0=Sun
  const [selectedHour, setSelectedHour] = useState<number>(
    new Date().getHours(),
  );

  // Prevent touch/mouse/scroll event propagation on overlays from bubbling to Leaflet Map
  useEffect(() => {
    const el = routingPanelRef.current;
    if (!el) return;

    if (L && L.DomEvent) {
      L.DomEvent.disableClickPropagation(el);
      L.DomEvent.disableScrollPropagation(el);
    }

    // Stop touch and pointer events from propagating to prevent map dragging/panning
    const stopPropagation = (e: Event) => {
      e.stopPropagation();
    };

    const events = [
      "touchstart",
      "touchmove",
      "touchend",
      "pointerdown",
      "pointermove",
      "pointerup",
      "mousedown",
      "mousemove",
      "mouseup",
    ];

    events.forEach((event) => {
      el.addEventListener(event, stopPropagation, { passive: true });
    });

    return () => {
      events.forEach((event) => {
        el.removeEventListener(event, stopPropagation);
      });
    };
  }, []);

  // Settled zoom level (debounced via ZoomWatcher), used to keep spiderfied
  // marker offsets at a consistent on-screen pixel separation regardless of
  // how far the user has zoomed in/out.
  const [settledZoom, setSettledZoom] = useState<number>(13);
  const [, setIsZooming] = useState(false);
  const handleZoomSettled = useCallback((zoom: number) => {
    setSettledZoom(zoom);
    setIsZooming(false);
  }, []);

  // Collapse spiderfied markers to their center positions during zoom
  // transitions so overlapping offsets don't render mid-animation,
  // then respiderfy after the zoom settles (handled via handleZoomSettled).
  const handleZoomStart = useCallback(() => {
    setIsZooming(true);
  }, []);

  // =========================================================================
  // MULTI-STOP ROUTING OPTIMIZER STATE PARAMETERS
  // =========================================================================
  const [isLegendOpen, setIsLegendOpen] = useState(false);
  const [showForecastControls, setShowForecastControls] = useState(false);
  const [routingQueue, setRoutingQueue] = useState<any[]>(initialRoutingQueue);
  const [optimizedRoute, setOptimizedRoute] = useState<any>(null);
  const [isRoutingLoading, setIsRoutingLoading] = useState<boolean>(false);
  const [routingError, setRoutingError] = useState<string | null>(null);
  const routingRequestIdRef = useRef<number>(0);
  const [travelProfile, setTravelProfile] = useState<
    "walking" | "cycling" | "driving"
  >("walking");
  const [internalSelectedMarkerId, setInternalSelectedMarkerId] = useState<
    string | null
  >(null);
  const selectedMarkerId =
    selectedVenueId !== undefined ? selectedVenueId : internalSelectedMarkerId;

  const handleSelectMarker = useCallback(
    (id: string | null) => {
      setInternalSelectedMarkerId(id);
      if (onSelectVenue) {
        const found = id ? markers.find((m) => m.id === id) || null : null;
        onSelectVenue(found);
      }
    },
    [markers, onSelectVenue],
  );

  useEffect(() => {
    if (
      selectedMarkerId !== null &&
      !markers.some((marker) => marker.id === selectedMarkerId)
    ) {
      handleSelectMarker(null);
    }
  }, [markers, selectedMarkerId, handleSelectMarker]);

  // Global keydown handler for map shortcuts (Esc to deselect, F to toggle filters, ? to toggle legend)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (
        isEditableElement(e.target) ||
        isEditableElement(document.activeElement)
      ) {
        return;
      }

      if (e.key === "Escape") {
        if (isLegendOpen) {
          setIsLegendOpen(false);
        } else if (selectedMarkerId) {
          handleSelectMarker(null);
        }
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        setShowForecastControls((prev) => !prev);
      } else if (e.key === "?" || (e.key === "/" && e.shiftKey)) {
        e.preventDefault();
        setIsLegendOpen((prev) => !prev);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isLegendOpen, selectedMarkerId, handleSelectMarker]);

  const activeVenueForDrawer = useMemo(() => {
    if (!selectedMarkerId) return null;
    return markers.find((m) => m.id === selectedMarkerId) || null;
  }, [markers, selectedMarkerId]);

  // OSRM Multi-Stop coordinate solver engine
  const calculateOptimizedRoute = async (
    venuesList = routingQueue,
    profile = travelProfile,
  ) => {
    const requestId = ++routingRequestIdRef.current;

    if (venuesList.length < 2) {
      setOptimizedRoute(null);
      setIsRoutingLoading(false);
      setRoutingError(null);
      return;
    }

    // Guard: remove consecutive duplicate stops (same lat/lng) —
    // sending identical consecutive coordinates to OSRM can trigger
    // a crash/error response.
    const dedupedList = venuesList.filter((venue, idx) => {
      if (idx === 0) return true;
      const prev = venuesList[idx - 1];
      return !(
        venue.latitude === prev.latitude && venue.longitude === prev.longitude
      );
    });

    if (dedupedList.length < 2) {
      setOptimizedRoute(null);
      setIsRoutingLoading(false);
      setRoutingError(null);
      return;
    }

    // Validate coordinates before sending to OSRM — low accuracy or invalid
    // coordinates (0,0 or out of range) cause routing failures.
    const isValidCoord = (v: any) => {
      const lat = Number(v.latitude);
      const lng = Number(v.longitude);
      return (
        !isNaN(lat) &&
        !isNaN(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180 &&
        !(lat === 0 && lng === 0)
      );
    };
    const validList = dedupedList.filter(isValidCoord);
    if (validList.length < 2) {
      console.warn("[OSRM] Not enough valid coordinates for routing");
      setOptimizedRoute(null);
      setIsRoutingLoading(false);
      setRoutingError("Not enough valid coordinates to calculate route");
      return;
    }

    const coordinatesString = validList
      .map((venue) => `${venue.longitude},${venue.latitude}`)
      .join(";");

    const osrmProfile =
      profile === "walking"
        ? "foot"
        : profile === "cycling"
          ? "bicycle"
          : "driving";
    const url = `https://router.project-osrm.org/route/v1/${osrmProfile}/${coordinatesString}?overview=full&geometries=geojson&steps=true`;

    setIsRoutingLoading(true);
    setRoutingError(null);

    try {
      const response = await fetch(url);
      const data = await response.json();

      // Guard against stale overlapping asynchronous responses
      if (requestId !== routingRequestIdRef.current) {
        return;
      }

      if (data.code === "Ok" && data.routes && data.routes.length > 0) {
        const coords = data.routes[0].geometry.coordinates;
        const hasElevation = coords.some(
          (c: any[]) =>
            Array.isArray(c) && c.length >= 3 && typeof c[2] === "number",
        );
        const elevationProfile =
          data.routes[0].elevation_profile ||
          data.routes[0].elevationProfile ||
          (hasElevation ? coords.map((c: any[]) => c[2]) : undefined);

        setOptimizedRoute({
          coordinates: coords.map((coord: [number, number]) => [
            coord[1],
            coord[0],
          ]),
          duration: data.routes[0].duration,
          distance: data.routes[0].distance,
          legs: data.routes[0].legs,
          elevationProfile,
        });
        setRoutingError(null);
      } else {
        setOptimizedRoute(null);
        setRoutingError(
          data.message || "Unable to find route between waypoints",
        );
      }
    } catch (error) {
      if (requestId === routingRequestIdRef.current) {
        console.error("OSRM Multi-Stop routing resolution failed:", error);
        setOptimizedRoute(null);
        setRoutingError("Failed to calculate route. Please try again.");
      }
    } finally {
      if (requestId === routingRequestIdRef.current) {
        setIsRoutingLoading(false);
      }
    }
  };

  // Track heatmap states
  const [heatmapPoints, setHeatmapPoints] = useState<any[]>([]);

  // Noise-level heatmap states (Issue #135)
  const [noiseHeatmapPoints, setNoiseHeatmapPoints] = useState<any[]>([]);

  // Green (<45dB) -> Yellow (45-65dB) -> Red (>65dB), banded rather than
  // blended so the zones read as distinct quiet/moderate/loud regions.
  const NOISE_GRADIENT = {
    0.0: "#22c55e",
    0.357: "#22c55e",
    0.358: "#eab308",
    0.643: "#eab308",
    0.644: "#ef4444",
    1.0: "#ef4444",
  };

  // Async load data context when layer UI toggles active
  // Fetch heatmap points for selected day and hour (forecast)
  useEffect(() => {
    // Debounce fetch to avoid rapid requests when sliding time
    const timer = setTimeout(() => {
      const url = `/api/map/forecast-heatmap?day=${selectedDay}&hour=${selectedHour}`;
      fetch(url)
        .then((res) => res.json())
        .then((resData) => {
          if (resData.success) {
            setHeatmapPoints(resData.data);
          }
        })
        .catch((err) =>
          console.error("Could not populate forecast heatmap", err),
        );
    }, 300);
    return () => clearTimeout(timer);
  }, [selectedDay, selectedHour]);

  useEffect(() => {
    fetch("/api/map/noise-heatmap")
      .then((res) => res.json())
      .then((resData) => {
        if (resData.success) {
          setNoiseHeatmapPoints(resData.data);
        }
      })
      .catch((err) =>
        console.error("Could not populate noise heatmap context", err),
      );
  }, []);

  // Compute WebGL GPU Heatmap Telemetry Points (combining forecast telemetry & markers)
  const webglTelemetryPoints = useMemo(() => {
    if (heatmapPoints && heatmapPoints.length > 0) {
      return heatmapPoints.map((pt: any) => ({
        lat: Number(pt[0]),
        lng: Number(pt[1]),
        intensity: pt[2] != null ? Number(pt[2]) : 0.75,
        radius: 32,
      }));
    }
    // Fallback: map venue markers to telemetry point data
    return markers
      .filter((m) => m.position?.lat != null && m.position?.lng != null)
      .map((m) => ({
        lat: Number(m.position.lat),
        lng: Number(m.position.lng),
        intensity: 0.85,
        radius: 36,
      }));
  }, [heatmapPoints, markers]);

  // Helper to spiderfy overlapping markers
  const computeSpiderfiedMarkers = useCallback(
    (markerList: MapMarker[], zoom: number) => {
      const groups: { [key: string]: any[] } = {};
      markerList.forEach((m) => {
        if (
          m &&
          m.position &&
          m.position.lat != null &&
          m.position.lng != null &&
          !isNaN(Number(m.position.lat)) &&
          !isNaN(Number(m.position.lng))
        ) {
          const key = `${Number(m.position.lat).toFixed(6)},${Number(m.position.lng).toFixed(6)}`;
          if (!groups[key]) {
            groups[key] = [];
          }
          groups[key].push(m);
        }
      });

      const result: any[] = [];
      Object.keys(groups).forEach((key) => {
        const groupItems = groups[key];
        const n = groupItems.length;
        if (n === 1) {
          result.push({
            ...groupItems[0],
            renderedLat: Number(groupItems[0].position.lat),
            renderedLng: Number(groupItems[0].position.lng),
          });
        } else {
          const centerLat = Number(groupItems[0].position.lat);
          const centerLng = Number(groupItems[0].position.lng);

          const metersPerPixel =
            (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) /
            Math.pow(2, zoom);
          const targetPixelSeparation = 24 + 2 * n;
          const radius = (metersPerPixel * targetPixelSeparation) / 111320;

          groupItems.forEach((item, index) => {
            const angle = (2 * Math.PI * index) / n;
            const offsetLat = centerLat + radius * Math.cos(angle);
            const offsetLng = centerLng + radius * Math.sin(angle);
            result.push({
              ...item,
              renderedLat: offsetLat,
              renderedLng: offsetLng,
            });
          });
        }
      });
      return result;
    },
    [],
  );

  // Group and cluster or spiderfy overlapping markers
  const { clusteredMarkers, spiderfiedMarkers } = useMemo(() => {
    if (!enableClustering) {
      return {
        clusteredMarkers: [] as MarkerCluster[],
        spiderfiedMarkers: computeSpiderfiedMarkers(markers, settledZoom),
      };
    }
    const { clusters, unclustered } = clusterMarkers(markers, settledZoom);
    return {
      clusteredMarkers: clusters,
      spiderfiedMarkers: computeSpiderfiedMarkers(unclustered, settledZoom),
    };
  }, [markers, settledZoom, enableClustering, computeSpiderfiedMarkers]);

  // Derive iconUrl directly from clerkUser state
  const iconUrl = useMemo(() => {
    if (clerkUser.isLoaded && clerkUser.user?.hasImage) {
      return clerkUser.user.imageUrl;
    } else if (clerkUser.isLoaded) {
      return "default";
    }
    return null;
  }, [clerkUser.isLoaded, clerkUser.user]);

  // Derive customIcon from iconUrl with rotating radar sweep effect (#6183)
  const customIcon = useMemo(() => {
    return getUserLocationIcon(iconUrl, {
      enableRadarSweep,
      radarRadius,
    });
  }, [iconUrl, enableRadarSweep, radarRadius]);

  // Memoize the rendered CircleMarker JSX to prevent unnecessary SVG re-renders
  // and micro-flickering on every Map.tsx update (e.g. cursor socket events)
  const memoizedSeatRings = useMemo(() => {
    return spiderfiedMarkers
      .filter((marker) => !marker.id.includes("dest"))
      .map((marker) => {
        const seat = getAvailability(marker.id);
        return (
          <CircleMarker
            key={`seat-ring-${marker.id}`}
            center={[marker.renderedLat, marker.renderedLng]}
            radius={16}
            pathOptions={{
              color: SEAT_RING_COLORS[seat.status],
              weight: 3,
              opacity: 0.9,
              fillOpacity: 0,
            }}
          />
        );
      });
  }, [spiderfiedMarkers, getAvailability]);

  const center: [number, number] = [latitude, longitude];
  const cartoKey = process.env.NEXT_PUBLIC_CARTO_KEY;
  const tileUrl = cartoKey
    ? theme === "light"
      ? `https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?api_key=${cartoKey}`
      : theme === "cyberpunk"
        ? `https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png?api_key=${cartoKey}`
        : "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
    : "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: `
        /* Webkit/iOS Safari hardware acceleration fixes to prevent overlapping/jitter during zoom animations */
        .leaflet-marker-icon, .leaflet-pane {
          will-change: transform;
        }
        .custom-user-marker {
          /* This container itself doesn't need styles */
        }
        .image-marker {
          width: 40px;
          height: 40px;
          border-radius: 50%;
          background-size: cover;
          background-position: center;
          border: 3px solid #3b82f6; /* Blue border for dark theme */
          box-shadow: 0 0 10px rgba(59, 130, 246, 0.5), 0 2px 8px rgba(0, 0, 0, 0.5);
          will-change: transform;
        }
        .default-dot-marker {
          width: 20px;
          height: 20px;
          border-radius: 50%;
          background-color: #3b82f6;
          border: 3px solid white;
          box-shadow: 0 0 10px rgba(59, 130, 246, 0.5), 0 2px 8px rgba(0, 0, 0, 0.5);
          /* Offset for iconAnchor */
          transform: translate(10px, 10px);
          will-change: transform;
        }

        /* Fix for Next.js/Leaflet width/height bug */
        .leaflet-container {
          width: 100%;
          height: 100%;
          border-radius: 12px;
          position: relative;
          z-index: 20;
          background: #0B0F17 !important;
        }
        
        /* UPDATED: Target map tiles specifically so they don't hide the heatmap canvas */
        .leaflet-layer {
          filter: brightness(0.6) invert(1) contrast(3) hue-rotate(200deg) saturate(0.3) brightness(0.7);
        }

        /* NEW: Keeps the glowing canvas layer clean and visible */
        .leaflet-heatmap-layer {
          z-index: 400 !important;
          mix-blend-mode: screen;
          filter: none !important; /* Forces the browser to keep full color saturation */
        }

        /* WebGL GPU Heatmap Canvas Overlay (#818) */
        .leaflet-webgl-heatmap-layer {
          z-index: 401 !important;
          mix-blend-mode: screen;
          filter: none !important;
          pointer-events: none;
        }
        
        /* GPU-accelerated pulsing keyframes */
        @keyframes markerPulse {
          0% {
            transform: scale(0.8);
            opacity: 0.5;
          }
          100% {
            transform: scale(1.6);
            opacity: 0;
          }
        }

        /* Venue marker - circular dot */
        .venue-dot {
          position: relative;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          background: linear-gradient(135deg, #8b5cf6, #6366f1);
          border: 3px solid white;
          box-shadow: 0 0 12px rgba(139, 92, 246, 0.6), 0 2px 8px rgba(0, 0, 0, 0.4);
          transform: translate(2px, 2px);
          will-change: transform;
        }
        
        /* Pulse ring around venue markers */
        .venue-dot::after {
          content: '';
          position: absolute;
          inset: -3px;
          border-radius: 50%;
          background: rgba(139, 92, 246, 0.4);
          animation: markerPulse 2.5s cubic-bezier(0.24, 0, 0.38, 1) infinite;
          will-change: transform, opacity;
          z-index: -1;
        }

        /* Destination pin marker */
        .destination-pin {
          position: relative;
          width: 32px;
          height: 32px;
          border-radius: 50% 50% 50% 0;
          background: linear-gradient(135deg, #8b5cf6, #6366f1);
          transform: rotate(-45deg);
          border: 2px solid white;
          box-shadow: 0 0 12px rgba(139, 92, 246, 0.6), 0 4px 8px rgba(0, 0, 0, 0.4);
          display: flex;
          align-items: center;
          justify-content: center;
        /* Animated User Cursors Presence styles */
        .map-presence-marker {
          transition: transform 0.08s linear;
          will-change: transform;
          z-index: 1000 !important;
        }
        .map-cursor-container {
          display: flex;
          flex-direction: column;
          align-items: center;
          position: relative;
        }
        .map-cursor-avatar {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          background-size: cover;
          background-position: center;
          border: 2px solid #ef4444; /* Vibrant Red border for presence indicators */
          box-shadow: 0 0 8px rgba(239, 68, 68, 0.5), 0 1px 4px rgba(0, 0, 0, 0.3);
        }
        .map-cursor-avatar-default {
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background-color: #ef4444;
          border: 2px solid white;
          box-shadow: 0 0 6px rgba(239, 68, 68, 0.5);
        }
        .map-cursor-label {
          background-color: rgba(239, 68, 68, 0.9);
          color: white;
          font-size: 9px;
          font-weight: bold;
          padding: 1px 6px;
          border-radius: 4px;
          margin-top: 2px;
          white-space: nowrap;
          box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
          pointer-events: none;
        }

        /* Marker cluster badge styles (#3473) */
        .custom-marker-cluster {
          background: transparent !important;
          border: none !important;
        }
        .marker-cluster-badge {
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 9999px;
          background: linear-gradient(135deg, #6366f1, #8b5cf6);
          color: #ffffff;
          font-weight: 700;
          border: 2px solid #ffffff;
          box-shadow: 0 4px 14px rgba(99, 102, 241, 0.5);
          cursor: pointer;
          user-select: none;
          transition: transform 0.15s ease-in-out;
        }
        .marker-cluster-badge:hover {
          transform: scale(1.1);
        }
        .marker-cluster-badge:active {
          transform: scale(0.95);
        }

        /* Disable animation on reduced motion/low performance mode */
        @media (prefers-reduced-motion: reduce) {
          .venue-dot::after {
            animation: none !important;
            display: none !important;
          }
        }
        .destination-pin span {
          transform: rotate(45deg);
          color: white;
          font-weight: bold;
          font-size: 14px;
        }
        
        /* Leaflet popup styling for dark theme */
        .leaflet-popup-content-wrapper {
          background: rgba(30, 30, 30, 0.95);
          color: white;
          border-radius: 8px;
          box-shadow: 0 4px 20px rgba(0, 0, 0, 0.5);
        }
        .leaflet-popup-tip {
          background: rgba(30, 30, 30, 0.95);
        }
        .leaflet-popup-content {
          margin: 12px 16px;
        }

        /* Hide desktop-style centered popup on mobile touch screens in favor of MobileVenueDrawer */
        @media (max-width: 767px) {
          .leaflet-popup {
            display: none !important;
          }
        }
        
        /* Focus-visible ring for keyboard-navigated markers (Issue #3446) */
        .venue-marker:focus,
        .venue-marker:focus-visible,
        .destination-marker:focus,
        .destination-marker:focus-visible,
        .custom-user-marker:focus,
        .custom-user-marker:focus-visible,
        .interactive-map-pin:focus,
        .interactive-map-pin:focus-visible,
        .leaflet-marker-icon:focus,
        .leaflet-marker-icon:focus-visible,
        [role="button"][tabindex="0"]:focus-visible,
        [role="button"][tabindex="0"]:focus {
          outline: 3px solid var(--primary-accent) !important;
          outline-offset: 2px !important;
          box-shadow: 0 0 0 4px rgba(59, 130, 246, 0.45) !important;
          z-index: 1000 !important;
        }

        .venue-marker:not(.high-contrast-marker):focus,
        .venue-marker:not(.high-contrast-marker):focus-visible {
          border-radius: 50%;
        }

        .high-contrast-marker.hc-marker-circle:focus,
        .high-contrast-marker.hc-marker-circle:focus-visible {
          border-radius: 50% !important;
        }

        .high-contrast-marker.hc-marker-square:focus,
        .high-contrast-marker.hc-marker-square:focus-visible {
          border-radius: 4px !important;
        }

        .high-contrast-marker.hc-marker-diamond:focus,
        .high-contrast-marker.hc-marker-diamond:focus-visible {
          border-radius: 3px !important;
        }

        /* High-Contrast Mode Styles (WCAG 2.1 AA 3:1 Non-Text Contrast) */
        .high-contrast-marker {
          background: transparent !important;
          border: none !important;
        }

        .hc-marker-wrapper {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          box-sizing: border-box;
          border: 3px solid #000000;
          box-shadow: 0 0 0 2px #ffffff, 0 3px 6px rgba(0, 0, 0, 0.6);
          transition: transform 0.15s ease-in-out;
        }

        .hc-marker-wrapper:hover {
          transform: scale(1.15);
        }

        /* Shape 1: Circle for cafe */
        .hc-shape-circle,
        .hc-marker-wrapper.hc-shape-circle {
          border-radius: 50% !important;
          background-color: #ffd600 !important;
          color: #000000 !important;
        }

        /* Shape 2: Square for coworking */
        .hc-shape-square,
        .hc-marker-wrapper.hc-shape-square {
          border-radius: 4px !important;
          background-color: #00e5ff !important;
          color: #000000 !important;
        }

        /* Shape 3: Diamond for library */
        .hc-shape-diamond,
        .hc-marker-wrapper.hc-shape-diamond {
          border-radius: 3px !important;
          transform: rotate(45deg);
          background-color: #00e676 !important;
          color: #000000 !important;
        }

        .hc-shape-diamond .hc-marker-inner {
          transform: rotate(-45deg);
        }

        .hc-marker-inner {
          display: flex;
          align-items: center;
          justify-content: center;
          width: 100%;
          height: 100%;
        }

        .hc-glyph {
          display: block;
        }

        /* Floating toggle position above canvas layers */
        .map-noise-toggle {
          position: absolute;
          top: 68px;
          right: 20px;
          z-index: 1000;
        }
        .map-forecast-controls {
          position: absolute;
          top: 120px;
          right: 20px;
          z-index: 1000;
          background: rgba(24,24,27,0.9);
          padding: 8px 12px;
          border-radius: 8px;
          display: flex;
          flex-direction: column;
          gap: 8px;
          color: #f4f4f5;
        }
        .map-forecast-controls select,
        .map-forecast-controls input[type="range"] {
          width: 120px;
        }
        .leaflet-control-scale {
          background: transparent;
        }

        .leaflet-control-scale-line {
          border: 1px solid #3f3f46;
          background: rgba(24, 24, 27, 0.9);
          color: #f4f4f5;
        }

        .leaflet-zoom-anim .leaflet-zoom-animated {
          will-change: transform;
        }

        .venue-marker {
          transition: transform 0.15s ease-out, opacity 0.15s ease-out;
        }

        .interactive-map-pin {
          will-change: transform;
        }
      `,
        }}
      />

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {isHighContrast ? "High-contrast mode enabled. " : ""}
        {spiderfiedMarkers.length > 0
          ? `${spiderfiedMarkers.length} venue${spiderfiedMarkers.length === 1 ? "" : "s"} on map. Use Tab to navigate markers, Enter to open details.`
          : "No venues on map"}
      </div>
      <MapContainer
        center={center}
        zoom={13}
        maxZoom={18}
        preferCanvas={true}
        className="z-20 relative"
        style={{
          width: "95%",
          height: "95%",
          minHeight: "200px",
          minWidth: "200px",
          borderRadius: "12px",
          position: "relative",
          zIndex: 20,
        }}
      >
        <ScaleControl position="bottomleft" metric={true} imperial={false} />
        <MapNavigationControls
          center={center}
          isLegendOpen={isLegendOpen}
          onOpenLegend={() => setIsLegendOpen(true)}
          onCloseLegend={() => setIsLegendOpen(false)}
        />

        {/* Map Control Options: High-Contrast Mode Toggle (WCAG 2.1 AA) and Filter Toggle */}
        <div className="map-accessibility-controls absolute top-3 left-16 z-[1000] flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={isHighContrast}
            aria-label="Toggle high-contrast mode"
            onClick={toggleHighContrast}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shadow-md border backdrop-blur-md transition-all cursor-pointer ${
              isHighContrast
                ? "bg-zinc-950 text-yellow-300 border-yellow-400 ring-2 ring-yellow-400"
                : "bg-zinc-900/90 text-zinc-200 border-zinc-700 hover:bg-zinc-800 hover:text-white"
            }`}
          >
            <Contrast className="w-3.5 h-3.5 text-current" />
            <span>High Contrast</span>
          </button>

          <ShortcutTooltip
            content="Toggle forecast filters"
            shortcut="F"
            withModifier={false}
            position="bottom"
          >
            <button
              type="button"
              aria-label="Toggle venue filters"
              aria-expanded={showForecastControls}
              data-testid="map-toggle-filters-button"
              onClick={() => setShowForecastControls((prev) => !prev)}
              className={`flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg shadow-md border backdrop-blur-md transition-all cursor-pointer ${
                showForecastControls
                  ? "bg-blue-600 text-white border-blue-500 ring-2 ring-blue-400"
                  : "bg-zinc-900/90 text-zinc-200 border-zinc-700 hover:bg-zinc-800 hover:text-white"
              }`}
            >
              <span>Filters</span>
            </button>
          </ShortcutTooltip>
        </div>
        {/* Forecast selector UI */}
        {showForecastControls && (
          <div
            className="map-forecast-controls"
            data-testid="map-forecast-controls"
          >
            <label htmlFor="day-select">Day</label>
            <select
              id="day-select"
              value={selectedDay}
              onChange={(e) => setSelectedDay(parseInt(e.target.value))}
            >
              <option value={0}>Sunday</option>
              <option value={1}>Monday</option>
              <option value={2}>Tuesday</option>
              <option value={3}>Wednesday</option>
              <option value={4}>Thursday</option>
              <option value={5}>Friday</option>
              <option value={6}>Saturday</option>
            </select>
            <label htmlFor="hour-range">Hour</label>
            <input
              id="hour-range"
              type="range"
              min={0}
              max={23}
              value={selectedHour}
              onChange={(e) => setSelectedHour(parseInt(e.target.value))}
            />
            <span>{selectedHour}:00</span>
          </div>
        )}
        <LayersControl position="topright">
          <LayersControl.BaseLayer checked name="OpenStreetMap">
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url={tileUrl}
              className="map-tiles-dark"
              maxZoom={18}
              maxNativeZoom={18}
              keepBuffer={4}
              updateWhenIdle={true}
            />
          </LayersControl.BaseLayer>

          <LayersControl.Overlay checked name="GPU WebGL Heatmap (60 FPS)">
            <LayerGroup>
              <WebGLHeatmapLayer
                points={webglTelemetryPoints}
                opacity={0.85}
                blur={1.0}
              />
            </LayerGroup>
          </LayersControl.Overlay>

          <LayersControl.Overlay name="Live Crowd Heatmap">
            <HeatmapOverlay points={heatmapPoints} />
          </LayersControl.Overlay>

          <LayersControl.Overlay name="Noise Levels">
            <HeatmapOverlay
              points={noiseHeatmapPoints}
              gradient={NOISE_GRADIENT}
            />
          </LayersControl.Overlay>

          <LayersControl.Overlay name="Seat Availability">
            <LayerGroup>{memoizedSeatRings}</LayerGroup>
          </LayersControl.Overlay>

          <LayersControl.Overlay
            name="High-Contrast Mode"
            checked={isHighContrast}
          >
            <LayerGroup />
          </LayersControl.Overlay>

          <LayersControl.Overlay
            name="Radar Search Radius (Sweep)"
            checked={enableRadarSweep}
          >
            <LayerGroup />
          </LayersControl.Overlay>
        </LayersControl>

        <MapController mapView={mapView} />
        <AutoCenter markers={markers} userLocation={center} />
        <ZoomWatcher
          onZoomSettled={handleZoomSettled}
          onZoomStart={handleZoomStart}
          delay={250}
        />
        <ResizeWatcher />
        <ViewportWatcher onViewportChange={onViewportChange} />
        <WebGLContextWatcher />

        {customIcon && (
          <AccessibleMarker
            position={center}
            icon={customIcon}
            name="Your location"
          >
            <div className="text-sm text-white">You are here!</div>
          </AccessibleMarker>
        )}
        <MapEvents onMouseMove={throttledBroadcast} />
        {Object.entries(mapCursors).map(([userId, cursor]) => (
          <MemoizedCursorMarker key={userId} userId={userId} cursor={cursor} />
        ))}
        {clusteredMarkers.map((cluster) => (
          <ClusterMarkerComponent key={cluster.id} cluster={cluster} />
        ))}
        <MapMarkerFactory
          markers={spiderfiedMarkers}
          selectedMarkerId={selectedMarkerId}
          onSelectMarker={handleSelectMarker}
          isHighContrast={isHighContrast}
          getAvailability={getAvailability}
          checkIn={checkIn}
          checkOut={checkOut}
          checkedInVenueId={checkedInVenueId}
          isSeatSocketConnected={isSeatSocketConnected}
          routingQueue={routingQueue}
          onAddToRoutingQueue={(stop) => {
            const updated = [...routingQueue, stop];
            setRoutingQueue(updated);
            calculateOptimizedRoute(updated);
          }}
        />

        <MapRouteLayer
          routes={routes}
          optimizedRoute={optimizedRoute}
          travelProfile={travelProfile}
        />
        {/* MULTI-STOP ROUTING OPTIMIZER CONTROL INTERFACE OVERLAY */}
        <RoutingOptimizer
          ref={routingPanelRef}
          routingQueue={routingQueue}
          onClearQueue={() => {
            setRoutingQueue([]);
            setOptimizedRoute(null);
            setIsRoutingLoading(false);
            setRoutingError(null);
          }}
          onRemoveVenue={(idx) => {
            const updated = routingQueue.filter((_, i) => i !== idx);
            setRoutingQueue(updated);
            calculateOptimizedRoute(updated);
          }}
          onReorderWaypoints={(newQueue) => {
            setRoutingQueue(newQueue);
            calculateOptimizedRoute(newQueue);
          }}
          travelProfile={travelProfile}
          onTravelProfileChange={(mode) => {
            setTravelProfile(mode);
            if (routingQueue.length >= 2) {
              calculateOptimizedRoute(routingQueue, mode);
            }
          }}
          onCalculateRoute={() => calculateOptimizedRoute()}
          optimizedRoute={optimizedRoute}
          isLoading={isRoutingLoading}
          routingError={routingError}
        />
      </MapContainer>

      {/* Mobile Draggable Venue Bottom Sheet Drawer */}
      <MobileVenueDrawer
        venue={activeVenueForDrawer}
        isOpen={Boolean(activeVenueForDrawer)}
        onClose={() => handleSelectMarker(null)}
        onBook={onBookVenue}
        onGetDirections={onGetDirections}
        className="md:hidden"
      />
    </>
  );
};

export default Map;
