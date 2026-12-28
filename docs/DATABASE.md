# Database Schema Documentation

DataFlow uses **PostgreSQL 16** managed with **Prisma ORM 6**. The schema lives at [`prisma/schema.prisma`](../prisma/schema.prisma) with the initial SQL migration in [`prisma/migrations/20261228000000_init/migration.sql`](../prisma/migrations/20261228000000_init/migration.sql).

## Entity Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ JOBS : owns
    JOBS ||--o{ CUSTOMER_RECORDS : imports
    JOBS ||--o{ JOB_ERRORS : records
    JOBS ||..o{ OUTBOX_EVENTS : publishes

    USERS {
        uuid id PK
        string name
        string email UK
        string passwordHash
        timestamp createdAt
        timestamp updatedAt
    }

    JOBS {
        uuid id PK
        uuid userId FK
        string originalFileName
        string storedFileName
        string filePath
        int fileSize
        string fileHash
        JobStatus status
        JobPriority priority
        int totalRecords
        int processedRecords
        int successfulRecords
        int failedRecords
        int progress
        int attempts
        int maxAttempts
        string lastError
        string errorReportPath
        string idempotencyKey
        boolean cancelRequested
        timestamp startedAt
        timestamp completedAt
        timestamp createdAt
        timestamp updatedAt
    }

    CUSTOMER_RECORDS {
        uuid id PK
        uuid jobId FK
        int rowNumber
        string name
        string email
        string phone
        timestamp createdAt
    }

    JOB_ERRORS {
        uuid id PK
        uuid jobId FK
        int rowNumber
        json originalData
        string errorMessage
        timestamp createdAt
    }

    OUTBOX_EVENTS {
        uuid id PK
        string eventType
        string aggregateId
        json payload
        OutboxStatus status
        int attempts
        int maxAttempts
        string lastError
        timestamp availableAt
        timestamp publishedAt
        timestamp createdAt
        timestamp updatedAt
    }
```

## Enums
- **`JobStatus`**: `QUEUED`, `PROCESSING`, `COMPLETED`, `FAILED`, `CANCELLED`
- **`JobPriority`**: `LOW`, `NORMAL`, `HIGH`
- **`OutboxStatus`**: `PENDING`, `PUBLISHED`, `FAILED`

## Key Constraints & Indexes
| Table | Constraint / Index | Purpose |
| :--- | :--- | :--- |
| `users` | `UNIQUE(email)` | Prevent duplicate accounts |
| `jobs` | `UNIQUE(userId, idempotencyKey)` | Idempotent job creation per user |
| `jobs` | `INDEX(userId, createdAt)` | Fast paginated job history |
| `jobs` | `INDEX(userId, fileHash)` | Active duplicate file detection |
| `jobs` | `INDEX(status)` | Filtering and operational monitoring |
| `customer_records` | `UNIQUE(jobId, rowNumber)` | Idempotent batch insertion across retries |
| `customer_records` | `INDEX(jobId)`, `INDEX(email)` | Fast counting and email lookups |
| `job_errors` | `UNIQUE(jobId, rowNumber)` | Idempotent error logging across retries |
| `job_errors` | `INDEX(jobId)` | Paginated error listing and report generation |
| `outbox_events` | `INDEX(status, availableAt)` | Fast worker outbox relay polling |
| `outbox_events` | `INDEX(aggregateId)` | Trace events for a given job |
