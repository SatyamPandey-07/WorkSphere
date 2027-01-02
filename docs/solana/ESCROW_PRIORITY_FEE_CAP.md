# Solana Escrow Priority Fee Estimation, Cap and Fallbacks

How WorkSphere picks the compute-unit price (priority fee) for escrow
transactions, where the ceiling and fallback values come from, and how the
Jest tests for this behave.

All fees are in **micro-lamports per compute unit**. This page was written
against commit `85d58bf` of `main`. Where the code and an older doc disagree,
the code is the source of truth.

**Source files**

- [`src/lib/solana/priorityFeeEstimator.ts`](../../src/lib/solana/priorityFeeEstimator.ts): percentile estimation, clamping, caching (`PriorityFeeEstimator`)
- [`src/lib/solana/escrowClient.ts`](../../src/lib/solana/escrowClient.ts): the cap (`resolveCappedPriorityFee`), applying it to transactions, and `SolanaEscrowClient.settleEscrow`
- [`src/lib/solana/escrowPriorityFee.ts`](../../src/lib/solana/escrowPriorityFee.ts): a separate, older helper (see [Two other fee helpers](#two-other-fee-helpers))
- [`src/lib/payments/solanaRelayer.ts`](../../src/lib/payments/solanaRelayer.ts): relayer fee bounds that read the `SOLANA_*_PRIORITY_FEE_*` environment variables
- [`src/__tests__/lib/solana/escrowPriorityFeeCap.test.ts`](../../src/__tests__/lib/solana/escrowPriorityFeeCap.test.ts): tests for the cap

## How a fee is chosen

Every escrow transaction builder in `escrowClient.ts` ends up in
`resolveAndApplyEscrowPriorityFee`. It works in three steps.

1. **Find a raw fee.**
   - If the caller passed `priorityFeeMicroLamports`, that value is the raw fee and no RPC call is made.
   - Otherwise it asks `getPriorityFeeEstimator().estimatePriorityFee(...)` for an estimate.
   - The estimator never throws. If the RPC fails or returns no usable samples it returns its own fallback fee (5,000 by default) with `source: "fallback"`, and that value is treated as the estimate.
   - If no estimator is available (for example `settleEscrow` with an RPC object that has no `estimatePriorityFee`), or the estimate is not a finite number above zero, there is no estimate and the fallback from [The fallback fee](#the-fallback-fee) is used.
2. **Apply the ceiling.** `resolveCappedPriorityFee` takes the smaller of the raw fee and the ceiling.
3. **Write the instruction.** If the applied fee is above zero, a `ComputeBudgetProgram.setComputeUnitPrice` instruction is put on the transaction. An existing one is replaced, otherwise the new one is inserted at index 0.

```mermaid
flowchart TD
    A[Builder called] --> B{priorityFeeMicroLamports passed?}
    B -- yes --> C[raw fee = that value]
    B -- no --> D[PriorityFeeEstimator.estimatePriorityFee]
    D -- "finite value above 0" --> E[raw fee = estimate]
    D -- "RPC failure or no samples" --> E2[raw fee = estimator fallback]
    D -- "no estimator or unusable value" --> F[raw fee = fallback, limited by the ceiling]
    C --> G[applied = min of raw fee and ceiling]
    E --> G
    E2 --> G
    F --> G
    G --> H{applied above 0?}
    H -- yes --> I[set or replace setComputeUnitPrice]
    H -- no --> J[no price instruction]
```

### When the fee logic runs

| Builder or method                                           | Fee logic runs                                                                                                                                                 |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `buildSolDepositTransaction`, `buildUsdcDepositTransaction` | Always. Without options the estimator and the default ceiling are used.                                                                                        |
| `buildReleaseTransaction`, `buildRefundTransaction`         | Only if `priorityFeeMicroLamports` or `maxPriorityFeeMicroLamports` is passed. Otherwise no price instruction is added and `priorityFeeDiagnostics` is absent. |
| `SolanaEscrowClient.settleEscrow`                           | If the request has either option, or the RPC object has an `estimatePriorityFee` function.                                                                     |

The deposit builders also add a compute-unit **limit** instruction
(`computeUnitLimit`, default `DEFAULT_ESCROW_COMPUTE_UNIT_LIMIT`). That value
is separate from the price and is not capped.

## Configuration and default values

### The ceiling (`maxPriorityFeeMicroLamports`)

`resolveCappedPriorityFee` builds the ceiling like this:

| Input                                    | Ceiling                                                   |
| ---------------------------------------- | --------------------------------------------------------- |
| A finite number, `0` or more             | `Math.floor(value)`                                       |
| Missing, negative, `NaN` or not a number | `DEFAULT_MAX_PRIORITY_FEE_MICRO_LAMPORTS` = **1,000,000** |

A ceiling of `0` is accepted. Every fee is then capped to `0` and no price
instruction is written.

### The fallback fee

When there is no explicit fee and no usable estimate, the raw fee is:

```text
min(fallbackMicroLamports ?? 5,000, ceiling)
```

`fallbackMicroLamports` is only used if it is a finite number above zero.
Otherwise `DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS` = **5,000** applies.
This fallback is limited by the ceiling, so a ceiling of 3,000 gives a
fallback of 3,000. The estimator's own fallback (used when RPC fails) is not
limited by the per-call ceiling until the cap step: with a ceiling of 3,000 it
produces a raw fee of 5,000, an applied fee of 3,000, and `wasCapped: true`.

### Constants

These are exported from `priorityFeeEstimator.ts`.

| Constant                                       | Value     | Meaning                                           |
| ---------------------------------------------- | --------- | ------------------------------------------------- |
| `DEFAULT_PRIORITY_FEE_PERCENTILE`              | 75        | Percentile taken from recent fee samples          |
| `DEFAULT_MIN_PRIORITY_FEE_MICRO_LAMPORTS`      | 1,000     | Lower clamp for estimates                         |
| `DEFAULT_MAX_PRIORITY_FEE_MICRO_LAMPORTS`      | 1,000,000 | Upper clamp for estimates and the default ceiling |
| `DEFAULT_FALLBACK_PRIORITY_FEE_MICRO_LAMPORTS` | 5,000     | Used when RPC gives no usable samples             |
| `DEFAULT_PRIORITY_FEE_CACHE_TTL_MS`            | 10,000    | How long an estimate is cached                    |
| `DEFAULT_PRIORITY_FEE_SLOT_WINDOW`             | 150       | Most recent samples considered                    |

### Diagnostics returned to the caller

Builders return `priorityFeeDiagnostics` (`PriorityFeeCapDiagnostics`) so a
caller can see what happened.

| Field                         | Meaning                                                                                                                                  |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `estimatedMicroLamports`      | The raw fee before the ceiling. It is the explicit fee, the estimate, or the fallback, so it is a number in every case the code reaches. |
| `maxPriorityFeeMicroLamports` | The ceiling that was used                                                                                                                |
| `appliedMicroLamports`        | The fee written to the transaction                                                                                                       |
| `wasCapped`                   | `true` only when the raw fee was **above** the ceiling                                                                                   |

Example: an estimate of 120,000 with a ceiling of 25,000 gives
`{ estimatedMicroLamports: 120000, maxPriorityFeeMicroLamports: 25000, appliedMicroLamports: 25000, wasCapped: true }`.
A fee equal to the ceiling is not counted as capped.

## How the estimator works

`PriorityFeeEstimator.estimatePriorityFee(connection, accounts?, options?)`:

1. **Cache.** The key is the RPC endpoint plus the sorted account list (or `global`). A cached value younger than `cacheDurationMs` is returned with `source: "cache"`. A `cacheDurationMs` of `0` turns caching off.
2. **De-duplication.** Concurrent calls with the same key share one RPC request.
3. **Fetch.** It calls `connection.getRecentPrioritizationFees`, passing `lockedWritableAccounts` when accounts were given.
4. **Window.** If the samples carry `slot` numbers, the newest `slotWindow` slots are kept. Otherwise the last `slotWindow` samples are kept.
5. **Percentile.** Invalid entries (non-numeric, `NaN`, infinite, negative) are dropped, the rest are sorted, and the nearest-rank percentile is taken: `ceil(p / 100 * N) - 1`, zero-based.
6. **Clamp.** The result is clamped between the minimum and maximum.
7. **Fallback.** If there are no valid samples, or the selected percentile value is `0`, the fallback fee (also clamped) is returned with `source: "fallback"`.

An RPC error is caught, logged with `console.warn`, and turned into the
fallback. Failures are cached for at most one second, so a broken RPC is not
called on every request.

`source` is one of `"rpc"`, `"cache"` or `"fallback"`.

The estimator normalises its own settings in the constructor: the maximum is
never below the minimum, and the fallback is clamped between them. Per-call
`options` are used as given and are not re-validated.

`getPriorityFeeEstimator(config)` returns a shared instance. Passing a
`config` replaces that shared instance. `resetPriorityFeeEstimator()` discards
it, which tests use to avoid state leaking between cases.

## Two other fee helpers

Two other places also clamp priority fees, with different numbers. Check which
one you are reading before relying on a default.

|            | Estimator used by `escrowClient.ts` | `escrowPriorityFee.ts` | `solanaRelayer.ts`                                      |
| ---------- | ----------------------------------- | ---------------------- | ------------------------------------------------------- |
| Percentile | 75                                  | 50                     | 75 (or `SOLANA_PRIORITY_FEE_PERCENTILE`)                |
| Minimum    | 1,000                               | 1,000                  | 1,000 (or `SOLANA_MIN_PRIORITY_FEE_MICRO_LAMPORTS`)     |
| Maximum    | 1,000,000                           | 250,000                | 1,000,000 (or `SOLANA_MAX_PRIORITY_FEE_MICRO_LAMPORTS`) |
| Fallback   | 5,000                               | 10,000                 | not applicable                                          |

- `escrowPriorityFee.ts` is imported only by `src/__tests__/solana/escrowPriorityFee.test.ts`. The escrow builders do not use it.
- The `SOLANA_MIN_PRIORITY_FEE_MICRO_LAMPORTS`, `SOLANA_MAX_PRIORITY_FEE_MICRO_LAMPORTS` and `SOLANA_PRIORITY_FEE_PERCENTILE` variables in `.env.example` are read by `getPriorityFeeBounds()` in `solanaRelayer.ts`. `escrowClient.ts` does not read them. To change the escrow ceiling, pass `maxPriorityFeeMicroLamports` to the builder or to `settleEscrow`.

## Testing

### Running the tests

```bash
npx jest src/__tests__/lib/solana/escrowPriorityFeeCap.test.ts
npx jest src/__tests__/lib/solana/priorityFeeEstimator.test.ts
```

`escrowPriorityFeeCap.test.ts` covers `resolveCappedPriorityFee` directly
(custom ceiling, fee under the ceiling, default ceiling, explicit fee above
the default), the deposit, release and refund builders, and
`SolanaEscrowClient.settleEscrow`. Each case sets up with
`resetPriorityFeeEstimator()` and `jest.restoreAllMocks()` so one test's
estimator cache cannot affect the next.

### How module isolation is set up

- **Jest config.** `jest.config.js` uses `jest-environment-jsdom` by default. It wraps the Next.js Jest config and overrides `ts-jest` to compile with `module: "Node16"` and `moduleResolution: "Node16"`. `moduleNameMapper` pins packages that ship browser ESM builds (`snarkjs`, `ffjavascript`, `@google/genai`, `uncrypto`, `idb`) to their CommonJS builds, and maps `@/` to `src/`.
- **`@solana/web3.js` is replaced in the cap test.** The first statement of `escrowPriorityFeeCap.test.ts` is a `jest.mock("@solana/web3.js", ...)` factory. Jest hoists it above the imports, so `escrowClient.ts` and the test both receive the mock. The mock gives `Connection` as `jest.fn().mockImplementation(() => ({}))`, and stubs for `ComputeBudgetProgram`, `Keypair`, `PublicKey` and `Transaction`.
- **Estimator state.** Because the estimator keeps a cache and a shared instance, tests call `resetPriorityFeeEstimator()` before and after each case.
- **Network.** Builders call `new Connection(rpcUrl)`. Tests must stub the RPC methods the builder uses (`getBalance`, `getLatestBlockhash`, `getRecentPrioritizationFees`, and for USDC `getAccountInfo` and `getTokenAccountBalance`). A test that leaves one unstubbed makes a real network request.

### Known problems on `main`

At commit `85d58bf`, running the two commands above gave **17 passing and 4
failing** tests. The failures are listed here so they are not mistaken for a
problem in your own change.

1. **Three tests in `escrowPriorityFeeCap.test.ts` fail** (`buildSolDepositTransaction`, `buildUsdcDepositTransaction`, and `buildReleaseTransaction` / `buildRefundTransaction`). Each calls `jest.spyOn(Connection.prototype, "<method>")`. With the module mock above, `Connection.prototype` has no `getBalance`, `getLatestBlockhash` or other RPC methods, so Jest stops with `Property getBalance does not exist in the provided object`. The `resolveCappedPriorityFee` cases and the `settleEscrow` case do not use `Connection.prototype` and pass. The mock would need to define those methods on the prototype (or the test stop mocking the module) for the builder cases to run.
2. **`/** @jest-environment node */` has no effect in that file.** Jest only reads a docblock that is the first thing in the file, and here it comes after the `jest.mock` statement. Parsing the file with `jest-docblock` returns no pragmas, so the test runs in the default jsdom environment.
3. **One test in `priorityFeeEstimator.test.ts` needs network access.** "Test 14" calls `buildSolDepositTransaction` without stubbing `getBalance`. In a sandbox with no outbound access it fails with `EscrowDepositPreflightError: Could not verify the wallet balance because the Solana RPC request failed`.

This page only documents the current behaviour. It does not change the tests
or any code.
