# Backend Developer Seeds & Playground

## 🚀 Local Seeding
Populate your local SQLite database (`.data/dev.db` by default, overridable via
`DATABASE_PATH`) with a sample dataset for development.

### Prerequisites
Run the migrations first so the `invoices` and `bids` tables exist:
```bash
npm run migrate
```
If the database is not initialized, `npm run seed` fails with a clear
`DATABASE_NOT_INITIALIZED` message telling you to run `npm run migrate`.

### 🏃 Running the Seed
Navigate to the `backend` directory and run:
```bash
npm run seed
```
`npm run seed` uses `SqliteSeedStore` (`src/db/sqliteSeedStore.ts`) and writes the
sample invoices and bids inside one SQLite transaction. Re-running is idempotent:
existing seeded rows are replaced, and any failing insert rolls the whole run back.

Users are not persisted because the backend schema has no users table.
`createUsers` skips them (set `SEED_DEBUG=1` to log the skip). Seed statuses are
mapped to the contract enums: invoices to `InvoiceStatus`/`InvoiceCategory`, and
bids to `BidStatus` (seed `REJECTED` is stored as `Cancelled`).

Tests inject `InMemorySeedStore` (or use `NODE_ENV=test`, which defaults to it),
so unit tests never touch `.data/dev.db`.

## 🧪 Testing
Verify the seed script functionality:
```bash
npm run test:seeds
```

## 🛠 API Playground
Use `backend/api-playground.http` with the VS Code "REST Client" extension to test endpoints.

## 🔒 Security
- **No PII**: All data is synthetic.
- **Environment Bound**: Prevents execution in `production`.
---
*QuickLendX Protocol*
