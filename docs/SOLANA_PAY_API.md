# Solana Pay API

The Solana payment status endpoint is `/api/payments/solana/status`.

## Polling status

Send `GET` with the required `reference` query parameter:

```bash
curl 'http://localhost:3000/api/payments/solana/status?reference=order-123'
```

The response includes `reference`, `status`, `timestamp`, and `createdAt`.
`status` is one of `PENDING`, `PROCESSING`, `CONFIRMED`, `FAILED`, or `EXPIRED`.
When a transaction signature is available, add `signature` to the query. The
server verifies it against the configured Solana RPC endpoints. A confirmed,
failed, or still-pending verification is returned as JSON. If all RPC attempts
are unavailable, the endpoint returns `PROCESSING` with HTTP 503 and a
`rateLimited` flag when the failure indicates rate limiting.

The server starts a process-local pending reference on the first request. A
pending reference expires after `SOLANA_PAY_DEFAULT_TIMEOUT_MS` and becomes
`EXPIRED`. This in-memory state is not shared across instances or preserved
across restarts.

## Development simulation

Simulation is disabled in production. For local development only, set
`ENABLE_SOLANA_PAYMENT_SIMULATION=true`. Then `GET` can use `simulate=true` or
`expired=true`, and `POST` can use the following JSON body:

```json
{ "reference": "order-123", "action": "confirm" }
```

`action` is `confirm` or `expire`. The POST endpoint returns 403 when
simulation is disabled or when `NODE_ENV=production`.

## Gasless relay

The relay endpoint is `/api/payments/solana/relay`. Send a base64-encoded
transaction in JSON:

```bash
curl -X POST http://localhost:3000/api/payments/solana/relay \
  -H 'content-type: application/json' \
  -d '{"transaction":"<base64-transaction>"}'
```

Malformed JSON or a missing transaction returns 400. Missing relayer
configuration or temporary upstream failures return 503.
