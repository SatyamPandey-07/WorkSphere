# Yjs bundle resolution

WorkSphere's collaborative editor and canvas import Yjs in separate Next.js chunks. If those imports resolve to different copies or entry points of Yjs within one JavaScript runtime, their constructors can differ. A `Y.Doc` created by one copy may fail an `instanceof` check against the other copy's `Doc`.

## Next.js configuration

In [`next.config.ts`](../../next.config.ts), the webpack hook sets `config.resolve.alias.yjs` to `require.resolve("yjs")` for both server and client compilations. This resolves imports of `yjs` to the same installed entry point within each compilation. The client branch also preserves the existing aliases when adding the Yjs entry.

Next.js invokes the webpack hook separately for the client and server targets. The alias cannot make objects in the browser and server share a constructor across processes. Collaboration between them uses serialized Yjs updates.

The configuration also sets `turbopack.resolveAlias.yjs` to `"yjs"` for Turbopack. Turbopack uses its own resolver and does not run the webpack hook. The repository's `dev` and `build` scripts currently select webpack with `--webpack`.

## Checking resolution

From the repository root, inspect the installed copies and the entry point selected by Node.

```sh
npm ls yjs
node -p "require.resolve('yjs')"
```

When investigating duplicate constructors, check for imports of Yjs's internal paths or a mixture of its CommonJS and ESM entry points. Prefer imports from `yjs` so the configured alias can apply. Review the webpack and Turbopack settings separately when changing bundlers.

Run the focused tests to check constructor identity across the editor and canvas imports and document update exchange.

```sh
node --experimental-vm-modules node_modules/jest/bin/jest.js --runInBand --forceExit --runTestsByPath src/__tests__/crdt/yjsDynamicImportIdentity.test.ts src/__tests__/crdt/yjsSingleInstanceSync.test.ts
```

The dynamic-import test requires Node's VM modules flag and the dependencies imported by the editor and canvas. If Jest reports a missing `@monaco-editor/react` module, the identity test cannot run until that dependency is available.

These Jest tests exercise the test module resolver. For a bundler-specific regression, also run the relevant Next.js build and check the affected client and server paths.
