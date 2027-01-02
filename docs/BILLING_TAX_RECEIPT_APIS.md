# Billing, Tax, and Receipt APIs

Documentation for endpoints and UI components under src/app/api/receipts/, src/app/api/tax/, and src/components/billing/.

## 1. Endpoints & Components

### Receipts API (src/app/api/receipts/)
- src/app/api/receipts/verify/route.ts
- src/app/api/receipts/[bookingId]/route.ts

### Tax API (src/app/api/tax/)
- src/app/api/tax/nomad-compliance/route.ts
- src/app/api/tax/nomad-compliance/export/route.ts

### Billing UI Components (src/components/billing/)
- src/components/billing/MonthlyBudgetTracker.tsx
- src/components/billing/MultiCurrencyDeskCheckout.tsx
- src/components/billing/NomadTaxComplianceDashboard.tsx

## 2. Supported Currencies
- Monetary amounts are handled using ISO 4217 currency codes configured per booking/venue (e.g., USD, EUR, GBP, INR) with explicit precision formatting in billing components and receipt exports.

## 3. Export Formats (PDF & CSV)
- **PDF Receipts:** Generated server-side via the receipts routes with Content-Type: application/pdf and Content-Disposition: attachment headers for download.
- **CSV Exports:** Returned with Content-Type: text/csv; charset=utf-8 and Content-Disposition: attachment, containing itemized booking, tax, subtotal, currency, and timestamp columns.

## 4. Error Handling
- **400 Bad Request:** Invalid or missing query/body parameters (e.g., malformed booking ID, unsupported date range or export format).
- **401 Unauthorized:** Missing or expired user session.
- **403 Forbidden:** Authenticated user does not own the requested booking, receipt, or tax record.
- **404 Not Found:** Requested receipt or tax record does not exist.
- **500 Internal Server Error:** Unexpected database or export generation failure; returns a JSON error payload without exposing stack traces.
