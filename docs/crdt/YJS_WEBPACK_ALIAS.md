# Yjs Single-Instance Webpack Alias Resolution

This document explains why WorkSphere pins Yjs to a single resolved path across
all webpack and Turbopack bundles, what breaks without it, and where the
configuration lives.

---

## 1. The Problem: Duplicate Yjs Instances

Next.js compiles two independent webpack graphs for every page: one for the
**server** (Node.js runtime) and one for the **client** (browser). When both
graphs resolve `yjs` through the normal `node_modules` lookup, they can end up
with separate copies of the module — especially if any dependency ships its own
bundled copy or if hoisting puts two versions on disk.

A duplicate Yjs instance breaks in two ways.

**Constructor identity checks fail silently.** Yjs uses `instanceof` comparisons
internally — for example, to verify that an update passed to `Y.applyUpdate` was
produced by a `Y.Doc` and not an arbitrary `Uint8Array`. When the server chunk's
`Y` and the client chunk's `Y` are different objects, those checks always return
`false`, leading to silent no-ops or corrupted document state.

**Shared-type registries diverge.** `Y.Doc`, `Y.Map`, `Y.Array`, and `Y.Text`
register themselves on the module-level `Y` object. Two registries mean that a
type registered on the server instance is unknown to the client instance. Any
operation that crosses the boundary (e.g. a server-rendered document hydrated
into a client editor) will throw or silently produce an empty document.

---

## 2. The Fix: Alias to a Single Resolved Path

`next.config.ts` forces both webpack graphs to resolve the string `"yjs"` to the
same absolute file path:

```ts
// next.config.ts — webpack callback
webpack: (config, { isServer }) => {
  if (isServer) {
    config.resolve.alias.canvas   = false;
    config.resolve.alias.encoding = false;
    config.resolve.alias.yjs      = require.resolve("yjs");   // ← server pin
  } else {
    config.resolve.alias = {
      ...config.resolve.alias,
      yjs: require.resolve("yjs"),                            // ← client pin
    };
    // browser-only Node built-in fallbacks ...
  }
  return config;
},
```

`require.resolve("yjs")` returns the absolute path of the single `yjs` package
that Node's module resolver finds from `next.config.ts` — typically
`node_modules/yjs/dist/yjs.mjs` (or the CJS equivalent). Both graphs now import
the identical file, so they share one class registry and one `instanceof` chain.

### Turbopack alias

Next.js 15+ ships Turbopack as the default dev-server bundler. Turbopack has its
own resolution layer that does not read the webpack `resolve.alias` table, so the
alias must be declared separately:

```ts
// next.config.ts — Turbopack config
turbopack: {
  resolveAlias: {
    yjs: "yjs",   // resolves through the standard package.json "exports" map
  },
},
```

This tells Turbopack to always route `import ... from "yjs"` through the
top-level `node_modules/yjs` package entry, preventing any locally-bundled copy
from shadowing it.

---

## 3. Affected Files

| File | What it does |
|---|---|
| `next.config.ts` | Declares both the webpack alias (server + client) and the Turbopack alias |

No application source file needs to change. The alias is transparent to all
importers of `yjs`.

---

## 4. Verifying the Alias Is Active

### During development (Turbopack)

Run `next dev` and open the browser DevTools Network tab. Navigate to any page
that loads a collaborative feature (e.g. the collaborative notes scratchpad).
Search for `yjs` in the sources panel — you should see exactly one `yjs` chunk,
not two or more with different hashes.

### During build (webpack)

Run `next build` with `ANALYZE=true` if `@next/bundle-analyzer` is configured:

```bash
ANALYZE=true npm run build
```

Open the client and server bundle reports. Both should show a single `yjs` node
with the same resolved path. If two nodes appear with different paths, the alias
is not being applied.

### Runtime smoke test

In any component that imports Yjs, add a temporary assertion:

```ts
import * as Y from "yjs";
const doc = new Y.Doc();
console.assert(doc instanceof Y.Doc, "Yjs instanceof check passed");
```

If the assertion fails in the browser console, two Yjs instances are active.

---

## 5. What Breaks If the Alias Is Removed

Removing the alias from `next.config.ts` can cause any of the following,
depending on the dependency tree at the time of the build:

- **Silent no-ops in collaborative editing** — updates applied from the server
  appear to succeed but are silently dropped because `instanceof` checks fail
  inside `Y.applyUpdate`.
- **Hydration mismatches** — the server renders a document with one Yjs instance
  while React rehydrates with another, producing a React hydration error or a
  blank editor.
- **`Y.Doc` type registration errors** — shared types created on one instance
  throw `"Type already registered"` or `"Unknown type"` when accessed through
  the other.
- **PartyKit sync failures** — the y-partykit provider calls `Y.applyUpdate`
  with updates encoded by the server instance; if the client has a different
  instance those updates are silently ignored and the room never converges.

---

## 6. Related Configuration

| Setting | Location | Purpose |
|---|---|---|
| `config.resolve.alias.canvas = false` | `next.config.ts` (server) | Prevents `canvas` from bundling a native addon that is unavailable in the Node.js edge runtime |
| `config.resolve.fallback.fs = false` | `next.config.ts` (client) | Prevents Node.js built-ins from being polyfilled in the browser bundle |
| `serverExternalPackages: ["nodemailer"]` | `next.config.ts` | Keeps `nodemailer` out of the webpack server bundle so it loads at runtime from `node_modules` |

---

## 7. Further Reading

- [`docs/YJS_CRDT_COMPRESSION.md`](../YJS_CRDT_COMPRESSION.md) — binary
  compression and delta sync for collaborative scratchpad updates.
- [`docs/crdt/YJS_SYNC_PROTOCOL.md`](./YJS_SYNC_PROTOCOL.md) — state-vector
  exchange and differential compaction architecture.
- [`docs/COLLABORATIVE_SYNC.md`](../COLLABORATIVE_SYNC.md) — end-to-end
  collaborative sync pipeline overview.
- [Next.js webpack customisation docs](https://nextjs.org/docs/app/api-reference/config/next-config-js/webpack)
- [Yjs GitHub — multiple instances FAQ](https://github.com/yjs/yjs/issues/438)
