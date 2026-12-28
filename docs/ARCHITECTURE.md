# DataFlow Architecture

DataFlow is structured as a **modular monolith** with two independently runnable Node.js processes (`src/server.js` and `src/worker.js`) communicating through PostgreSQL and Redis/BullMQ.

## High-Level System Flow

```mermaid
flowchart LR
    Client["React Dashboard / API Client"] -->|HTTPS + JWT| API["Express API Server (src/server.js)"]
    API -->|"Atomic TX: Job + OutboxEvent"| PG["PostgreSQL (Prisma ORM)"]
    API -->|Save CSV stream| Storage["Shared File Storage (/uploads)"]
    API -->|"Best-effort eager enqueue"| Redis["Redis + BullMQ Queue"]
    Worker["Background Worker (src/worker.js)"] -->|"Outbox Relay Poll (recovery)"| PG
    Worker -->|"Enqueue pending events"| Redis
    Redis -->|"Consume by priority & concurrency"| Worker
    Worker -->|"Stream CSV in batches"| Storage
    Worker -->|"Idempotent batch TX (skipDuplicates)"| PG
    Worker -->|"Write error report CSV"| Reports["Shared Report Storage (/reports)"]
```

## Key Architectural Decisions

### 1. Separate API and Worker Processes
Processing 50,000 customer rows inside an HTTP request blocks event-loop responsiveness, risks request timeouts, and fails under traffic spikes.
- **`src/server.js`** validates requests, writes the uploaded CSV to disk via Multer, creates the database job and outbox event in one transaction, attempts eager enqueue, and returns **`202 Accepted`** immediately.
- **`src/worker.js`** runs independently, pulls jobs from BullMQ with configurable concurrency (`WORKER_CONCURRENCY`), streams rows in bounded batches (`CSV_BATCH_SIZE`), writes progress updates, generates downloadable error reports, and handles graceful shutdown on `SIGTERM`/`SIGINT`.

### 2. Dual-Write Safety via Transactional Outbox
Writing to PostgreSQL and then pushing to Redis creates a classic dual-write failure window: if the process crashes or Redis is unreachable right after committing the DB row, the job sits in `QUEUED` forever.
- `createJob` and `retryJob` write **both** the `Job` state change **and** an `OutboxEvent` (`status = PENDING`) inside a **single PostgreSQL transaction**.
- Immediately after commit, the API attempts a best-effort eager publish so latency stays near zero when Redis is healthy.
- Inside the worker process, `startOutboxRelay()` polls `PENDING` events whose `availableAt <= now()` and retries publishing with exponential backoff (up to `maxAttempts`).

### 3. Constant-Memory CSV Processing
`src/services/csv.service.js` pipes `fs.createReadStream()` into `csv-parse` and iterates with `for await (const entry of parser)`:
- Only `CSV_BATCH_SIZE` rows (default `500`) live in memory at once.
- Async `for await` applies natural Node.js stream backpressure while waiting for each PostgreSQL batch transaction.
- Error report generation uses cursor pagination (`take: 1000`) and stream backpressure handling (`drain`) with formula-injection neutralization (prefixing cells starting with `=`, `+`, `-`, `@`, `\t`, `\r` with `'`).

### 4. End-to-End Idempotency & Safe Retries
- **Upload deduplication (client retries):** `Idempotency-Key` header or body field enforced by `@@unique([userId, idempotencyKey])`, plus active file-hash deduplication (`fileHash` SHA-256).
- **Queue deduplication:** Deterministic BullMQ `jobId` prevents the same outbox event from double-enqueuing.
- **Record-level idempotency:** `@@unique([jobId, rowNumber])` on both `customer_records` and `job_errors` paired with `createMany({ skipDuplicates: true })` ensures retrying a job that crashed halfway through never duplicates rows.
- **Final count reconciliation:** Upon completion, totals are reconciled directly from persisted counts in PostgreSQL.

### 5. Security Controls
- Passwords hashed with `bcryptjs` (configurable `BCRYPT_ROUNDS`).
- Stateless JWT bearer authentication with secret validation enforced in production.
- Strict job ownership checks (`403 Forbidden`) across job details, error listing, report download, retry, cancel, and delete endpoints.
- Safe upload handling: disk storage (never buffered in RAM), `.csv` extension + MIME check, UUID filenames preventing path traversal, and `safeUnlink()` directory containment checks.
- Pino logger redacts `authorization`, `cookie`, `password`, `passwordHash`, and `token` fields.
- Rate limiters protect general API, auth endpoints, and upload endpoints.
