# DataFlow — Reliable Background Job Processing Platform

A production-minded asynchronous CSV processing platform built with **Node.js, Express, PostgreSQL, Prisma, Redis, BullMQ, Docker, and React**.

When a user uploads a large customer CSV (e.g., 50,000 rows), DataFlow validates the file, persists the job and an outbox event in a single PostgreSQL transaction, enqueues the job in Redis via BullMQ, and immediately returns **`202 Accepted`**. A separate background worker streams the CSV in bounded batches, validates each row, writes valid records idempotently, logs row-level errors, tracks progress, and generates downloadable error reports.

---

## Architecture

```text
React Dashboard / Client
          │
          ▼
  Express API Server (src/server.js)
          │
          ├──► PostgreSQL (Prisma: Job + OutboxEvent in 1 transaction)
          ├──► Redis + BullMQ Queue (eager publish)
          └──► Returns HTTP 202 Accepted immediately
                         │
                         ▼
  Background Worker Process (src/worker.js)
          ├──► Outbox Relay (recovers pending events if Redis blipped)
          ├──► Streams CSV in batches (constant memory, backpressure)
          ├──► Idempotent batch writes (skipDuplicates on jobId + rowNumber)
          └──► Generates downloadable CSV error report (formula-safe)
```

For deeper design notes, see:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/DATABASE.md](docs/DATABASE.md)
- [PROJECT_PROGRESS.md](PROJECT_PROGRESS.md)

---

## Tech Stack

- **Backend:** Node.js (CommonJS), Express 4, Zod, Pino
- **Database:** PostgreSQL 16, Prisma ORM 6
- **Queue / Workers:** Redis 7, BullMQ, ioredis
- **File Handling:** Multer (disk storage), `csv-parse` (streaming)
- **Auth & Security:** JWT, `bcryptjs`, Helmet, CORS, `express-rate-limit`
- **Docs & Testing:** Swagger/OpenAPI 3.0 (`swagger-ui-express`), Jest, Supertest
- **Frontend:** React 19, Vite, plain CSS
- **Infrastructure:** Docker, Docker Compose

---

## API Endpoints

Base path: `/api/v1` · Interactive Swagger UI: `/api/docs` · OpenAPI JSON: `/api/docs.json`

| Method | Endpoint | Auth | Description |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | No | Service health (`?deep=true` checks PostgreSQL & Redis) |
| `POST` | `/auth/register` | No | Register a user account (returns JWT) |
| `POST` | `/auth/login` | No | Login with email & password (returns JWT) |
| `GET` | `/auth/me` | Bearer | Get current authenticated user profile |
| `POST` | `/jobs` | Bearer | Upload CSV (`file`), optional `priority` & `Idempotency-Key` |
| `GET` | `/jobs` | Bearer | List user's jobs (pagination, `status`, `priority` filters) |
| `GET` | `/jobs/:id` | Bearer | Get job details, status, progress, and counts |
| `GET` | `/jobs/:id/errors` | Bearer | List paginated row validation errors |
| `GET` | `/jobs/:id/report` | Bearer | Download generated CSV error report |
| `POST` | `/jobs/:id/retry` | Bearer | Safely re-queue a `FAILED` or `CANCELLED` job |
| `POST` | `/jobs/:id/cancel` | Bearer | Cancel a `QUEUED` or `PROCESSING` job |
| `DELETE` | `/jobs/:id` | Bearer | Delete a non-processing job and its files |

Required CSV columns (case-insensitive): `name`, `email`, `phone` (see [`tests/fixtures/sample.csv`](tests/fixtures/sample.csv)).

---

## Quick Start with Docker Compose

1. Copy `.env.example` to `.env` and set a strong `JWT_SECRET`:
   ```bash
   cp .env.example .env
   ```
2. Build and start PostgreSQL, Redis, API server, Worker process, and React frontend:
   ```bash
   docker compose up --build
   ```
3. Open:
   - **Frontend Dashboard:** `http://localhost:5173`
   - **API Server:** `http://localhost:3000/api/v1/health?deep=true`
   - **Swagger Docs:** `http://localhost:3000/api/docs`

---

## Local Development (Without Docker for Node)

1. Ensure PostgreSQL and Redis are running and configure `.env` from `.env.example`.
2. Install backend dependencies and generate Prisma client:
   ```bash
   npm install
   npx prisma generate
   npx prisma migrate deploy
   ```
3. Start the API server and worker in separate terminals:
   ```bash
   npm run dev
   npm run worker:dev
   ```
4. Start the React frontend:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

---

## Running Tests

```bash
npm test
npm run test:coverage
```

Tests cover:
- CSV header validation, BOM handling, row validation, cancellation, CSV formula-injection protection
- 50,000-row streaming CSV benchmark verifying bounded memory usage
- Idempotent batch processing & mid-job retry safety
- Authentication service & JWT handling
- Transactional outbox relay & exponential backoff
- Queue priority mapping & deterministic BullMQ job IDs
- Supertest API integration tests (health, docs, auth, uploads, ownership checks, retry/cancel)

---

## Environment Variables

See [`.env.example`](.env.example) for the complete list of supported configuration options including database/Redis settings, JWT secrets, batch sizes, worker concurrency, outbox relay tuning, and rate limits.
