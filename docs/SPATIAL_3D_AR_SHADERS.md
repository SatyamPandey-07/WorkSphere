# 3D, AR, Spatial & Shader Components Guide

This document provides an overview of WorkSphere's interactive rendering modules under:

- `src/components/3d/`
- `src/components/ar/`
- `src/components/spatial/`
- `src/components/shaders/`

It covers component responsibilities, browser capability detection and fallback behavior, and performance guidelines for keeping frame times smooth across desktop and mobile devices.

---

## 1. Module Overview

### `src/components/3d/`

Contains WebGL/3D scene components (e.g., interactive venue previews, seat-map depth views, camera rigs, lighting presets, and 3D model viewers).

- **Primary Requirements:** WebGL2 (with WebGL1 fallback where supported).
- **Lifecycle:** Mounts lazily inside client-side boundaries to avoid SSR hydration mismatches and disposes geometries, materials, and textures on unmount.

### `src/components/ar/`

Contains augmented reality components (e.g., room/desk placement previews, camera-anchored overlays, and AR launch triggers).

- **Primary Requirements:** WebXR (`navigator.xr` with `immersive-ar` support) or platform-native viewers (iOS Quick Look / Android Scene Viewer).
- **Lifecycle:** Requests camera/XR permissions only on explicit user gesture and tears down active XR sessions and media streams when navigating away.

### `src/components/spatial/`

Contains spatial UI and layout primitives (e.g., parallax containers, depth-layered cards, pointer-tracking surfaces, and spatial audio/coordinate helpers).

- **Primary Requirements:** CSS 3D transforms, `requestAnimationFrame`, and optional Pointer / DeviceOrientation events.
- **Lifecycle:** Respects `prefers-reduced-motion: reduce` by flattening depth transforms and disabling continuous tilt loops.

### `src/components/shaders/`

Contains custom GLSL/shader wrappers, procedural background meshes, and post-processing effects.

- **Primary Requirements:** WebGL fragment/vertex shader compilation (`GLSL ES 1.00` / `3.00`), high-precision floats where required.
- **Lifecycle:** Checks shader compile/link status at runtime, throttles animation when off-screen or tab-hidden, and cleans up shader programs and framebuffers on unmount.

---

## 2. Browser Capability Detection & Fallbacks

Before initializing GPU- or sensor-heavy components, detect runtime support and degrade gracefully:

| Feature / API               | Detection Check                                                 | Graceful Fallback                                                                                              |
| :-------------------------- | :-------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- |
| **WebGL2 / WebGL**          | `canvas.getContext('webgl2') \|\| canvas.getContext('webgl')`   | Render a static high-resolution 2D image/SVG preview or interactive CSS map instead of throwing.               |
| **WebGL Context Lost**      | Listen for `webglcontextlost` / `webglcontextrestored` events   | Display a lightweight placeholder banner and prevent further draw calls until context recovery.                |
| **WebXR (`immersive-ar`)**  | `await navigator.xr?.isSessionSupported('immersive-ar')`        | Offer platform Quick Look / Scene Viewer links or fall back to the standard 3D/2D venue viewer.                |
| **High-Precision Shaders**  | `gl.getShaderPrecisionFormat(...)`                              | Downgrade `highp` to `mediump` or substitute a static CSS gradient / solid mesh background.                    |
| **Reduced Motion**          | `window.matchMedia('(prefers-reduced-motion: reduce)').matches` | Disable continuous rotation, parallax tilt, and animated shader uniforms; render a static frame.               |
| **Off-Screen / Hidden Tab** | `IntersectionObserver` + `document.visibilitychange`            | Pause the `requestAnimationFrame` loop while the component is outside the viewport or the tab is backgrounded. |

---

## 3. Performance Guidelines

- **Lazy Loading & Code Splitting:** Dynamically import 3D, AR, and shader bundles (`next/dynamic` with `ssr: false` or `React.lazy`) so initial route payloads stay small for users who never open spatial views.
- **Frame Budget & Pixel Ratio:** Cap `devicePixelRatio` (e.g., `Math.min(window.devicePixelRatio, 2)`) on mobile GPUs to avoid excessive fill-rate costs on high-DPI displays.
- **Resource Disposal:** Always dispose WebGL geometries, textures, render targets, materials, and event listeners in `useEffect` cleanup hooks to prevent GPU memory leaks across route transitions.
- **Geometry & Texture Budgets:** Prefer compressed textures (e.g., KTX2/WebP), reuse shared materials/geometries across instances, and use instanced rendering for repeated objects like desks or seats.
- **Shader Efficiency:** Avoid heavy per-pixel branching and multi-tap blur loops in mobile fragment shaders; move invariant math from fragment shaders to vertex shaders or CPU uniforms.
- **Event Throttling:** Keep continuous pointer, scroll, and orientation updates inside `requestAnimationFrame` rather than triggering React state re-renders on every event tick.
- **Error Boundaries:** Wrap GPU-dependent views in a React Error Boundary so shader compilation failures or driver crashes cannot break the surrounding page.
