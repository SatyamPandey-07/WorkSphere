# Solana Pay intents

The helpers in [solanaPayIntent.ts](../../src/lib/solana/solanaPayIntent.ts)
create an in-memory intent and poll for a matching transfer. The caller supplies
the RPC lookup through `pollFn`; the intent helper does not select an RPC
endpoint or encode a payment memo.

## Create and poll an intent

`createSolanaPayIntent(tierId, expectedLamports)` returns a reference, intent
ID, creation time, and the expected amount in lamports. Supply a positive
integer amount as a bigint to avoid number rounding.

`startReferencePolling` accepts the intent, an abort signal, a lookup function,
and an `onVerified` callback. The default interval is 1,500 ms. Its return value
stops polling. The optional `onError` callback receives lookup errors.

## Validation results

| Reason | Meaning |
| --- | --- |
| `no_transfer_found` | The lookup returned no transfer. |
| `transfer_unconfirmed` | The transfer is not confirmed yet. |
| `reference_mismatch` | The transfer reference differs from the intent. |
| `amount_mismatch` | The amount differs from the expected lamports. |

An invalid amount at creation throws an error. These validation reasons are
return values from `verifyOnChainTransfer`, not HTTP status codes.

## Networks and RPC failover

Use endpoints from the same Solana cluster for every lookup. Use devnet
endpoints for development and mainnet-beta endpoints for production. The
intent itself does not select a cluster.

The escrow RPC configuration in [`.env.example`](../../.env.example) documents
`NEXT_PUBLIC_SOLANA_RPC_URLS` and `SOLANA_RPC_URLS` as comma- or
space-separated endpoint lists. Verify the configured cluster before using
the pool. Avoid putting private credentials in public environment variables.

The separate [SolanaClusterPool](../../src/lib/solana/clusterRpcPool.ts)
accepts an endpoint list and transport. Its defaults are a 4-second attempt
timeout, two consecutive failures before opening an endpoint circuit, and a
15-second cooldown. If all endpoints fail, it reports
`AllEndpointsFailedError` with per-endpoint reasons.
