# WASM builds and browser workers

WorkSphere keeps source code for browser WASM modules under `wasm/` and
`src/wasm/`. Loader modules in `src/lib/wasm-loader/` fetch the generated
artifacts and, where needed, create module workers with `new Worker(new URL(...,
import.meta.url), { type: "module" })`.

## Toolchains

- `wasm/audio-filter/build.sh` needs LLVM `clang` with a `wasm32` target and
  `wasm-ld`. It does not need Emscripten.
- `src/wasm/acoustic/build.sh` needs Rust and the
  `wasm32-unknown-unknown` target. Install it with
  `rustup target add wasm32-unknown-unknown`.
- `src/wasm/sensors/build.sh` prefers Emscripten (`emcc >= 3.1`) and falls back
  to `clang --target=wasm32`.

## Build commands

From the repository root:

```bash
npm run build:wasm:audio-filter
npm run build:wasm:power-anomaly
npm run build:wasm:sound-classifier
```

Each script writes artifacts under `public/`. The audio filter emits SIMD and
scalar variants. The sound classifier does the same. The power anomaly build
emits `public/wasm/power_anomaly.wasm`.

## Worker wrappers

`createAcousticWorker.ts` and `createPowerWorker.ts` wrap worker URLs so callers
do not construct bundler-specific URLs themselves. This also keeps Jest tests
able to inject a worker factory without evaluating `import.meta.url` under
CommonJS. Keep generated `.wasm` files in the public path expected by their
loader and rebuild them whenever the source changes.
