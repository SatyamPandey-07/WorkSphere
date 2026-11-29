# Offline Booking Drafts Badge

## Overview
The navigation bar shows a badge (for example "2 Offline Drafts") that counts
booking drafts saved locally but not yet synced to the server. The badge is
hidden when the count is zero. The count stays in sync across browser tabs,
so creating, syncing, or deleting a draft in one tab updates the badge in
every other open tab.

## Architecture

| Piece | Role |
|---|---|
| `DraftStore` (`src/worker/bookingSync/DraftStore.ts`) | Source of truth. Persists drafts in IndexedDB (`WorkSphereBookingDB`, store `booking_drafts`), computes the pending count, and announces every change. |
| `BOOKING_DRAFTS_BROADCAST_CHANNEL` | Channel name: `worksphere:booking-drafts-channel`. |
| `BOOKING_DRAFT_EVENTS` | Same-tab `window` events: `worksphere:booking-draft-changed` and `worksphere:booking-draft-synced`. |
| `useOfflineDraftCount` (`src/hooks/useOfflineDraftCount.ts`) | Returns `{ count, isLoading, refreshCount }`. Listens for window events, the `online` event, and `BroadcastChannel` messages, and re-reads the count on each. |
| `OfflineDraftCountBadge` (`src/components/navigation/OfflineDraftCountBadge.tsx`) | Renders the badge from the hook's `count`. |

By default the hook uses one shared `DraftStore` instance per tab. A custom
store can be passed in (used by tests).

### What counts as "pending"
A draft is pending unless `synced` is `true` or `payload.status` is
`CONFIRMED`, `CANCELLED`, or `CANCELLED_BY_OPERATOR`.

## Event Lifecycle

1. **Mount.** The hook calls `refreshCount()`, which reads
   `DraftStore.getPendingDraftCount()` from IndexedDB. `isLoading` is `true`
   until the first read finishes.
2. **Subscribe.** The hook adds `window` listeners for the `CHANGED`,
   `SYNCED`, and `online` events, and opens its own `BroadcastChannel` on
   `worksphere:booking-drafts-channel`.
3. **Mutation.** `saveDraft`, `markSynced`, `deleteDraft`, or `clearAll`
   writes to IndexedDB (or the in-memory fallback).
4. **Announce.** `notifyDraftStoreChange(action, draftId)` then:
   - dispatches a `CustomEvent` on `window`: `SYNCED` when the action is
     `sync`, otherwise `CHANGED`
   - creates a short-lived `BroadcastChannel`, posts
     `{ action, draftId, timestamp }`, and closes it
5. **Refresh.** Every listener, in the same tab or another tab, runs
   `refreshCount()`. The message payload is **not** used to compute the
   count. The hook always re-reads the authoritative count from
   `DraftStore`, so a stale or reordered message cannot produce a wrong
   number.
6. **Render.** `setCount` updates state and the badge re-renders. Count 0
   hides the badge.
7. **Unmount.** The hook sets its mounted flag to `false` (so late async
   results are ignored), removes the `CHANGED`, `SYNCED`, and `online`
   listeners, and closes its `BroadcastChannel`.

```mermaid
sequenceDiagram
  participant A as Tab A (mutating)
  participant S as DraftStore / IndexedDB
  participant B as Tab B (hook listening)
  A->>S: saveDraft() / deleteDraft() / markSynced()
  S-->>A: window event (CHANGED or SYNCED)
  A->>S: refreshCount() reads pending count
  S-->>B: BroadcastChannel { action, draftId, timestamp }
  B->>S: refreshCount() reads pending count
  B-->>B: setCount, badge re-renders
```

`action` values in the message: `save`, `delete`, `clear`, `sync`.

Note: a `BroadcastChannel` message also reaches other channel objects in the
posting tab, so the sending tab may refresh twice (window event plus
broadcast). This is harmless because both refreshes read the same value.

## Fallback Behavior

| Situation | Behavior |
|---|---|
| `BroadcastChannel` unsupported or blocked | The hook skips creating the channel (construction errors are caught and ignored). Same-tab updates still work through the `window` events. Other tabs do **not** update live. They refresh on the next `online` event, a remount, or a page reload. There is no polling and no `storage` event fallback. |
| `indexedDB` unavailable | `DraftStore` keeps drafts in an in-memory `Map`. The badge works within that tab, but drafts are lost on reload and are not visible to other tabs, so cross-tab sync does not apply. |
| Count read fails | `getPendingDraftCount()` logs the error and returns `0`. If the hook's own `refreshCount()` throws, it logs, stops the loading state, and returns `0` without crashing the UI. |
| Back online | The `online` event triggers a refresh, which also recovers from missed messages. |
| Encryption fails on save | The draft is stored unencrypted and a warning is logged. The count is unaffected. |
| Broadcast, event, or subscriber errors | Caught and ignored so a failed notification never breaks a save. |

## Testing
The `OfflineDraftCountBadge` integration tests cover: hidden at zero,
singular and plural text, reactive updates on create, sync, and delete,
click navigation, safe rendering when storage fails, listener and channel
cleanup on unmount, and cross-tab updates through a mocked
`BroadcastChannel`.

Manual check: open the app in two tabs, create a draft in tab A, and confirm
the badge appears in tab B. Then delete or sync it and confirm the badge
disappears in both.

## Related Files
- `src/worker/bookingSync/DraftStore.ts`
- `src/hooks/useOfflineDraftCount.ts`
- `src/components/navigation/OfflineDraftCountBadge.tsx`