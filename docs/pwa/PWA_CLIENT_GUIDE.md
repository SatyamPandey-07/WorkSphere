# PWA Client Guide: Install Flow, Hook and Components

This guide documents the browser-side half of WorkSphere's PWA: the web app manifest, the `src/hooks/usePWA.tsx` hooks, the install flow (Chrome, Edge, Android and iOS Safari), and the UI components in `src/components/pwa/` and next to it. It ends with a step-by-step way to test each behavior in Chrome DevTools.

The service worker itself (cache buckets, fetch strategies, background sync tags) is documented elsewhere. Read these for that side:

- [PWA_RUNBOOK.md](../PWA_RUNBOOK.md): service worker lifecycle, IndexedDB, stale worker troubleshooting.
- [PWA_OFFLINE_GUIDE.md](../PWA_OFFLINE_GUIDE.md): cache buckets, offline writes, page and worker message tables.
- [PWA_TESTING_GUIDELINES.md](../PWA_TESTING_GUIDELINES.md), [PWA_SYNC_DEBUG.md](../PWA_SYNC_DEBUG.md), [PWA_PUSH_DEBUG.md](../PWA_PUSH_DEBUG.md): deeper debugging.

Verified against the source at commit `62d1f59`.

## 1. File map

| File                                             | Role                                                                                            |
| :----------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| `public/manifest.json`                           | Web app manifest                                                                                |
| `src/app/layout.tsx`                             | Links the manifest, sets theme color and iOS tags, mounts `SyncManager` and `PWAUpdateListener` |
| `src/hooks/usePWA.tsx`                           | Hooks and the components that the app pages actually import                                     |
| `src/components/pwa/PWAComponents.tsx`           | Props-driven copies of the `usePWA.tsx` components (adds `className` and `data-testid`)         |
| `src/components/pwa/OfflineSyncProgressBar.tsx`  | Sync progress toast (re-exported from `src/components/OfflineSyncProgressBar.tsx`)              |
| `src/components/pwa/OfflineStorageInspector.tsx` | Re-export of `src/components/OfflineStorageInspector.tsx`                                       |
| `src/components/PWAUpdateListener.tsx`           | "Update available" banner and toast                                                             |
| `src/app/offline/page.tsx`                       | The `/offline` fallback page                                                                    |
| `public/sw.js`                                   | The service worker                                                                              |

## 2. Manifest and page metadata

`public/manifest.json` declares:

| Field                | Value                                                                    |
| :------------------- | :----------------------------------------------------------------------- |
| `name`, `short_name` | `WorkSphere`                                                             |
| `start_url`          | `/`                                                                      |
| `display`            | `standalone`                                                             |
| `orientation`        | `portrait-primary`                                                       |
| `background_color`   | `#000000`                                                                |
| `theme_color`        | `#2563eb`                                                                |
| `icons`              | `/icons/icon-192x192.png` and `/icons/icon-512.png`, both `any maskable` |
| `shortcuts`          | one shortcut, "Find Workspace", opening `/ai`                            |
| `categories`         | `productivity`, `utilities`, `lifestyle`                                 |
| `gcm_sender_id`      | used for web push                                                        |

The manifest does not set `id`, `scope` or `screenshots`.

`src/app/layout.tsx` wires it up through Next.js metadata: `manifest: "/manifest.json"`, `appleWebApp` (capable, default status bar, title `WorkSphere`), a `themeColor` viewport value of `#2563eb`, an `apple-touch-icon` link to `/icons/icon-192x192.png` and the `apple-mobile-web-app-capable` meta tag. iOS Safari does not use the manifest for installation, so these tags are what the home-screen install relies on.

## 3. Service worker registration (`useServiceWorker`)

`useServiceWorker()` returns `{ isInstalled, isOnline, registration }`.

- **Production only.** The worker is registered with `navigator.serviceWorker.register("/sw.js")` only when `NODE_ENV === "production"`. In development the hook does the opposite and unregisters every existing registration. You will not see a working service worker under `npm run dev`. Use `npm run build` then `npm start`.
- **`isInstalled`** is read once on mount from `matchMedia("(display-mode: standalone)")`. It does not change if the user installs the app while the page is open.
- **`isOnline`** starts from `navigator.onLine` and follows the window `online` and `offline` events.
- **Updates.** After registering, the hook calls `reg.update()`. If a worker is already waiting, or a new one finishes installing while an old one controls the page, it dispatches a `pwa-update-available` window event whose `detail` is the waiting worker. `PWAUpdateListener` (section 6) listens for it.
- **Reload on takeover.** A `controllerchange` listener reloads the page once, so the new worker takes over cleanly.
- **Side effect.** Every call to `useServiceWorker()` also calls `useSyncWorker()`, which starts the dedicated favorites sync Web Worker (`src/workers/sync.worker.ts`). See section 8.

## 4. Install flow (`useInstallPrompt`)

`useInstallPrompt()` returns `{ canInstall, isIOS, install }`.

```mermaid
flowchart TD
  A[Page loads] --> B{iOS Safari, not standalone?}
  B -- yes --> C[isIOS = true, canInstall = true]
  B -- no --> D[Wait for beforeinstallprompt]
  D --> E[preventDefault, keep the event, canInstall = true]
  C --> F[User clicks Install]
  E --> F
  F --> G{isIOS?}
  G -- yes --> H[install returns 'ios', UI shows IOSInstallOverlay]
  G -- no --> I[event.prompt, await userChoice]
  I --> J[Clear event, canInstall = false, return accepted true or false]
```

**Chrome, Edge and Android.** The browser fires `beforeinstallprompt` only when it considers the app installable (valid manifest, registered service worker, secure context, not already installed). The hook calls `preventDefault()` so the browser's own mini-infobar stays hidden, keeps the event, and sets `canInstall`. `install()` then calls `prompt()` and awaits `userChoice`. Whatever the outcome, it clears the stored event and sets `canInstall` to `false`, because a prompt event can only be used once. It returns `true` if the user accepted and `false` otherwise. If no event was captured it returns `false` without doing anything.

**iOS Safari.** iOS has no install event, so the hook detects the platform itself. `isIOS` is `true` only when all of these hold:

- the user agent contains `iphone` or `ipod`, or contains `ipad`, or the platform is `MacIntel` with more than one touch point (iPadOS in desktop mode);
- it contains `safari` and none of `crios`, `fxios` or `opios`;
- the page is not already standalone (`display-mode: standalone` is false and `navigator.standalone` is falsy).

When that is true, `canInstall` is `true` immediately and `install()` returns the string `"ios"`. The calling component then shows `IOSInstallOverlay`: a two-step card (tap the Share button, choose "Add to Home Screen").

**Other browsers.** Without `beforeinstallprompt` and outside iOS Safari, `canInstall` stays `false` and no install UI renders. The non-iOS path does not check `display-mode` itself. It relies on the browser not firing the event for an installed app.

## 5. Install UI components

| Component           | Renders when                                                         | Behavior                                                                                                                                                                                 |
| :------------------ | :------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PWABanner`         | `canInstall` and not dismissed and `isOnline`                        | Card at the bottom of the screen with "Install Now" and "Maybe Later". The close icon and "Maybe Later" both write `localStorage["pwa-banner-dismissed"] = "true"`, which has no expiry. |
| `InstallAppButton`  | `canInstall`                                                         | "Install App" button. On iOS it opens the overlay.                                                                                                                                       |
| `IOSInstallOverlay` | opened by the two components above after `install()` returns `"ios"` | Modal with the Share and Add to Home Screen steps. Closes from the backdrop, the X or "Got it".                                                                                          |

`PWABanner` starts hidden (`isDismissed` defaults to `true`) and reads `localStorage` after mount, which avoids a hydration mismatch. Only the dismiss buttons write the flag. Accepting the install removes the banner because `canInstall` becomes `false`. On iOS the banner stays visible after the overlay closes until it is dismissed.

**Where they are mounted.** `PWABanner`, `OfflineIndicator` and `OfflineSyncNotice` are rendered by `src/app/ai/page.tsx`, imported from `@/hooks/usePWA`. `InstallAppButton` is not rendered by any page in the app today, only by tests.

## 6. Offline and update components

### `OfflineIndicator`

An amber "You're offline" pill, fixed to the bottom of the screen, shown while `useServiceWorker().isOnline` is `false`. Mounted on `/ai`.

### `OfflineSyncNotice` and `useOfflineSyncNotice`

`useOfflineSyncNotice()` listens for `message` events from the service worker and handles three message types:

| Message               | Effect                                                                                                                                                          |
| :-------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OFFLINE_SYNC_FAILED` | Stores `{ action, attempts }` and shows a red toast, "Couldn't sync your changes", that dismisses itself after 4 seconds. `action` is `ADD` (save) or `REMOVE`. |
| `NAVIGATE_PUSH`       | Sets `window.location.href` to the message's `url` (notification click while the app is open).                                                                  |
| `RECEIPT_SYNC_READY`  | Creates a temporary link to `/api/bookings/<bookingId>/download` and clicks it to download the receipt.                                                         |

The hook is only used by `OfflineSyncNotice`, so these messages are handled only while a page that mounts it is open. In the app that is `/ai`.

### `PWAUpdateListener`

Mounted once in `src/app/layout.tsx`. It shows an "Update available" banner (`role="alert"`) with **Refresh Now** and **Dismiss**, plus a toast, "New version available." It learns about an update in three ways: the `pwa-update-available` event from `useServiceWorker`, a waiting worker found through `navigator.serviceWorker.getRegistration()`, and a waiting worker found through `navigator.serviceWorker.ready`. It also watches `updatefound` for new installs.

The service worker does not call `skipWaiting()` on install. It waits, and `sw.js` only calls `self.skipWaiting()` after receiving a `SKIP_WAITING` message. **Refresh Now** posts that message to the waiting worker and reloads the page. A `controllerchange` listener also reloads once, guarded by a flag so the page does not reload twice.

### `OfflineSyncProgressBar`

Mounted in `src/components/TopNav.tsx`. It is a toast with a progress bar and, if something fails, a details list.

- **When it runs.** On mount if the browser is online, and again on every window `online` event. An `offline` event hides it.
- **Where the items come from.** `processPendingActions()` from `src/lib/offlineStorage.ts`, which returns the rows in the `pendingActions` IndexedDB store and deletes them in the same transaction. Rows of the reserved types `crdt-sync`, `CRDT_UPDATE`, `conversation-rename` and `conversation-delete` are skipped and left in place.
- **How it processes them.** One item every 400 ms. With an `onSyncItem` callback, a `false` return or a thrown error counts as a failure. Without one, an item fails only if it carries `shouldFail` or `error`.
- **Retries.** A failing item is retried on the next tick until `retryCount` reaches `maxRetries` (default 3, exported as `DEFAULT_MAX_RETRIES`), then it is moved to the failed list and processing continues.
- **Finishing.** `onSyncComplete({ successful, failed })` is called. With no failures the toast hides 2 seconds later. Failed items stay listed, with **Retry failed** (resets `retryCount` and runs them again) and **Discard** (per item or all, through `onDiscardItem`).
- **Test hooks.** `initialItems` and `initialPendingCount` bypass IndexedDB. The unit tests in `src/__tests__/components/OfflineSyncProgressBar.test.tsx` use them.

### `OfflineStorageInspector`

A modal (`isOpen`, `onClose`, plus optional `logs`, `onClearLogs`, `onRefresh`, `onPrune`, `maxAgeMs`) that shows:

- the origin's storage use and quota from `navigator.storage.estimate()`, or "Storage usage unavailable in private browsing mode" when the API is missing or fails;
- an estimate of stale cache size, and a **Prune Stale Cache** button that deletes entries older than `maxAgeMs` (default 7 days, `DEFAULT_MAX_CACHE_AGE_MS`) from the IndexedDB stores `venues`, `recentlyViewedVenues`, `searches` and `notes_cache`, then reports the megabytes recovered;
- an optional, filterable list of sync log items passed in by the parent.

The component is exported and tested, but no page renders it today.

### The `/offline` page

`public/sw.js` answers a failed navigation request with the cached `/offline` page. The page shows a retry button, links to `/` and `/saved`, an `OfflineStorageUsageMeter`, and a "Last connected" line. **Retry** sends a `HEAD` request to `/api/location` and, if it succeeds, navigates to `/ai`.

### `SyncManager`

Mounted once in `src/app/layout.tsx` so background work runs on every page. It starts the favorites sync worker, registers the periodic syncs (section 7), purges stale federated-learning weights at startup, renders the review conflict dialog, and flushes pending offline reviews from the page when the browser is online on mount, on `online`, and when the tab becomes visible. That last step is the fallback for browsers without the Background Sync API.

## 7. Background sync registration (client side)

| Hook                            | Tag                       | Interval | Fallback                                                                                                                  |
| :------------------------------ | :------------------------ | :------- | :------------------------------------------------------------------------------------------------------------------------ |
| `usePeriodicAvailabilitySync`   | `workspace-availability`  | 30 min   | One-shot `availability-sync` registered on `online` and when the tab becomes visible, if `SyncManager` exists in `window` |
| `usePeriodicFavoriteVenuesSync` | `refresh-favorite-venues` | 12 hours | None                                                                                                                      |

Both need a registration from `useServiceWorker()` and call `registration.periodicSync.register(...)` only when the `periodic-background-sync` permission is `granted`. Otherwise the availability hook falls back as shown and the favorites hook does nothing. What the worker does for each tag is described in [PWA_RUNBOOK.md](../PWA_RUNBOOK.md#6-background-sync).

## 8. Testing in Chrome DevTools

### Setup

1. Run a production build: `npm run build`, then `npm start`. Development mode unregisters service workers (section 3).
2. Open `http://localhost:3000`. `localhost` counts as a secure context, so install and service workers work without HTTPS.
3. Open DevTools (`F12`) and go to the **Application** panel.
4. Visit `/ai` once while online. The install banner and offline indicator are mounted there.

### Manifest and installability

1. **Application → Manifest.** Check the name, `start_url`, theme and background colors, display mode and both icons. Icons that fail to load and missing required fields are listed here.
2. Read the **Installability** section on the same page. It lists what is stopping Chrome from firing `beforeinstallprompt`.
3. **Application → Service workers.** The `sw.js` worker should show as activated and running.

### Install banner

If Chrome fires `beforeinstallprompt`, `PWABanner` appears on `/ai` without further action. If it does not (the app is already installed in this profile, or Chrome is throttling the prompt), you can exercise the UI with a fake event in the **Console**:

```js
const e = new Event("beforeinstallprompt");
e.prompt = () => Promise.resolve();
e.userChoice = Promise.resolve({ outcome: "dismissed" });
window.dispatchEvent(e);
```

The banner should appear. "Install Now" runs `install()`, which uses the fake `prompt()` and hides the banner. This tests WorkSphere's UI only. It does not open Chrome's install dialog, so use a real event for that.

To see the banner again after dismissing it: **Application → Local storage →** your origin, delete the `pwa-banner-dismissed` key, and reload.

### iOS overlay

1. Open the device toolbar (`Ctrl+Shift+M`) and pick an iPhone or iPad device.
2. In the Console, check `navigator.userAgent`. The hook needs `iphone`, `ipad` or `ipod`, must see `safari`, and must not see `crios`, `fxios` or `opios`.
3. Reload `/ai`. If the user agent matches, the banner shows immediately, and "Install Now" opens the two-step overlay.

### Offline behavior

1. In the **Network** panel, open the throttling menu and choose **Offline**. (The **Offline** checkbox under **Application → Service workers** also works.)
2. In the Console, confirm `navigator.onLine` is `false`. If it is not, the page has not seen the `offline` event and the indicator will not appear.
3. On `/ai`, the amber "You're offline" pill should appear and `PWABanner` should disappear.
4. Navigate to a route that was never visited. The service worker should answer with the `/offline` page. If you get the browser's own error page, visit `/offline` once while online and try again (see the note in [PWA_RUNBOOK.md](../PWA_RUNBOOK.md#8-things-to-verify-when-changing-this-area)).
5. Switch throttling back to **No throttling**. The pill should disappear and `OfflineSyncProgressBar` runs if any rows were waiting.

### Update flow

1. Load the app, then change the service worker (for example bump `CACHE_VERSION` in `public/sw.js`), rebuild and restart.
2. Reload the page. Do **not** tick **Update on reload** in the Service workers panel, because that skips the waiting state this flow depends on.
3. **Application → Service workers** should show the new worker as waiting.
4. The "Update available" banner and the "New version available." toast should appear.
5. Click **Refresh Now**. The panel should show the new worker activated and the page should reload. The **skipWaiting** link in the panel does the same thing without the banner.

### Cache, IndexedDB and a clean slate

- **Cache storage** and **IndexedDB → `worksphere-offline` → `pendingActions`** show what the worker and the page have stored.
- **Application → Storage → Clear site data** (tick Service workers, Cache storage and IndexedDB) resets everything, including the banner dismissal flag.
- Manually firing sync and push events from the Service workers panel is covered in [PWA_SYNC_DEBUG.md](../PWA_SYNC_DEBUG.md) and [PWA_PUSH_DEBUG.md](../PWA_PUSH_DEBUG.md).

### Unit tests

| Area                      | Test file                                                   |
| :------------------------ | :---------------------------------------------------------- |
| `usePWA` hooks            | `src/__tests__/hooks/usePWA.test.tsx`                       |
| `PWAComponents`           | `src/__tests__/components/pwa/PWAComponents.test.tsx`       |
| `PWAUpdateListener`       | `src/__tests__/components/PWAUpdateListener.test.tsx`       |
| `OfflineSyncProgressBar`  | `src/__tests__/components/OfflineSyncProgressBar.test.tsx`  |
| `OfflineStorageInspector` | `src/__tests__/components/OfflineStorageInspector.test.tsx` |
| Sync failure notice       | `src/__tests__/hooks/useOfflineSyncNotice.test.tsx`         |

## 9. Things to verify when changing this area

These are observations from reading the code while writing this guide. They are not confirmed bugs, and each one is worth a quick check before you rely on it.

1. **Several sync workers.** `useServiceWorker()` calls `useSyncWorker()`, and `useSyncWorker()` creates a `new Worker(...)`. `SyncManager` calls `useSyncWorker()` directly and also calls both periodic hooks, which each call `useServiceWorker()`. `OfflineIndicator` and `PWABanner` call it too on `/ai`. That suggests more than one sync worker per tab. In DevTools, **Sources → Threads** lists the running workers.
2. **The progress bar and the queue.** `processPendingActions()` deletes rows as it reads them. `OfflineSyncProgressBar` in `TopNav` has no `onSyncItem`, so it does not send those rows anywhere and treats them as synced. `queuePendingAction()` (types `favorite`, `unfavorite`, `rate`) is the writer of those rows, and no non-test code calls it at this commit, so nothing is affected in practice today. If something starts calling it, check who actually sends the request.
3. **`OFFLINE_SYNC_FAILED` sender.** Searching the repository finds the message in the listener (`usePWA.tsx`) and in docs, but no sender in `public/sw.js` or `src/`. The failure toast may never appear.
4. **"Last connected".** The `/offline` page reads `localStorage["lastOnline"]`, but no code in `src/` writes it, so the line is likely never shown.
5. **Refresh timing.** `PWAUpdateListener` reloads right after posting `SKIP_WAITING`, without waiting for `controllerchange`. If the reload wins the race, the page may load under the old worker once more. Check after clicking **Refresh Now** that a fresh load shows the new worker as the controller.
6. **Edge on iOS.** The Safari check excludes `crios`, `fxios` and `opios` only. Edge on iOS (`EdgiOS`) also contains `Safari` in its user agent, so it would probably be treated as Safari.
7. **Two copies of the components.** `usePWA.tsx` and `PWAComponents.tsx` both define `SyncManager`, `OfflineSyncNotice`, `OfflineIndicator`, `InstallAppButton`, `IOSInstallOverlay` and `PWABanner`. The app imports the first set, the tests cover the second. A change to one needs the same change in the other.
8. **Unmounted components.** `InstallAppButton` and `OfflineStorageInspector` are not rendered by any page.
9. **Lifecycle text in the offline guide.** `PWA_OFFLINE_GUIDE.md` section 11 says the worker calls `skipWaiting()` on install. In `public/sw.js` it does not (see section 6). The worker waits for the `SKIP_WAITING` message.
