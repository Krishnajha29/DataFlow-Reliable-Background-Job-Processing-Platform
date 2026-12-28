const path = require('path');
const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../../src/config/prisma', () => ({
  prisma: {
    user: {
      findUnique: jest.fn(),
    },
    job: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    jobError: {
      findMany: jest.fn(),
      count: jest.fn(),
    },
    outboxEvent: {
      create: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  },
  disconnectPrisma: jest.fn(),
}));

jest.mock('../../src/queues/csvQueue', () => ({
  CSV_QUEUE_NAME: 'csv-processing',
  enqueueCsvJob: jest.fn().mockResolvedValue({ id: 'bull-job-1' }),
  closeCsvQueue: jest.fn(),
  getCsvQueue: jest.fn(),
  mapPriorityToBullMq: jest.fn(() => 5),
}));

const env = require('../../src/config/env');
const { prisma } = require('../../src/config/prisma');
const { enqueueCsvJob } = require('../../src/queues/csvQueue');
const { createApp } = require('../../src/app');

const sampleFixture = path.resolve(__dirname, '../fixtures/sample.csv');

describe('Jobs API integration tests', () => {
  const app = createApp();
  const userA = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'User A',
    email: 'a@example.com',
  };
  const userBId = '22222222-2222-4222-8222-222222222222';
  const jobId = '33333333-3333-4333-8333-333333333333';
  const tokenA = jwt.sign({ sub: userA.id, email: userA.email }, env.JWT_SECRET);

  beforeEach(() => {
    prisma.user.findUnique.mockResolvedValue(userA);
  });

  test('rejects unauthenticated access to /api/v1/jobs', async () => {
    const res = await request(app).get('/api/v1/jobs');
    expect(res.statusCode).toBe(401);
  });

  test('POST /api/v1/jobs accepts valid CSV upload, writes outbox atomically, returns 202', async () => {
    const createdJob = {
      id: jobId,
      userId: userA.id,
      originalFileName: 'sample.csv',
      fileSize: 250,
      fileHash: 'abc',
      status: 'QUEUED',
      priority: 'HIGH',
      totalRecords: 0,
      processedRecords: 0,
      successfulRecords: 0,
      failedRecords: 0,
      progress: 0,
      attempts: 0,
      maxAttempts: 3,
      lastError: null,
      errorReportPath: null,
      idempotencyKey: 'req-123',
      cancelRequested: false,
      startedAt: null,
      completedAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    prisma.job.findUnique.mockResolvedValueOnce(null); // idempotency check
    prisma.job.findFirst.mockResolvedValueOnce(null); // duplicate hash check
    prisma.$transaction.mockImplementationOnce(async (fn) =>
      fn({
        job: { create: jest.fn().mockResolvedValue(createdJob) },
        outboxEvent: {
          create: jest.fn().mockResolvedValue({ id: 'evt-1', aggregateId: jobId }),
        },
      })
    );
    prisma.outboxEvent.findUnique.mockResolvedValueOnce({
      id: 'evt-1',
      aggregateId: jobId,
      status: 'PENDING',
      payload: { jobId, priority: 'HIGH', queueJobId: `csv-job-${jobId}-initial` },
      attempts: 0,
      maxAttempts: 5,
    });
    prisma.outboxEvent.update.mockResolvedValueOnce({});

    const res = await request(app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .set('Idempotency-Key', 'req-123')
      .field('priority', 'HIGH')
      .attach('file', sampleFixture);

    expect(res.statusCode).toBe(202);
    expect(res.body.deduplicated).toBe(false);
    expect(res.body.job.status).toBe('QUEUED');
    expect(res.body.job.priority).toBe('HIGH');
    expect(enqueueCsvJob).toHaveBeenCalledTimes(1);
  });

  test('POST /api/v1/jobs rejects non-CSV file uploads', async () => {
    const res = await request(app)
      .post('/api/v1/jobs')
      .set('Authorization', `Bearer ${tokenA}`)
      .attach('file', Buffer.from('not a csv'), { filename: 'notes.txt', contentType: 'text/plain' });

    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('INVALID_FILE_TYPE');
  });

  test('GET /api/v1/jobs/:id enforces ownership (403 for another user)', async () => {
    prisma.job.findUnique.mockResolvedValueOnce({
      id: jobId,
      userId: userBId,
      originalFileName: 'secret.csv',
      status: 'COMPLETED',
    });

    const res = await request(app)
      .get(`/api/v1/jobs/${jobId}`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.statusCode).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  test('GET /api/v1/jobs/:id rejects non-UUID id with 400', async () => {
    const res = await request(app)
      .get('/api/v1/jobs/not-a-uuid')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('POST /api/v1/jobs/:id/retry rejects COMPLETED job with 409', async () => {
    prisma.job.findUnique.mockResolvedValueOnce({
      id: jobId,
      userId: userA.id,
      status: 'COMPLETED',
      priority: 'NORMAL',
    });

    const res = await request(app)
      .post(`/api/v1/jobs/${jobId}/retry`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.statusCode).toBe(409);
    expect(res.body.error.code).toBe('JOB_NOT_RETRYABLE');
  });

  test('POST /api/v1/jobs/:id/cancel cancels QUEUED job immediately', async () => {
    prisma.job.findUnique.mockResolvedValueOnce({
      id: jobId,
      userId: userA.id,
      status: 'QUEUED',
      priority: 'NORMAL',
      cancelRequested: false,
    });
    prisma.job.update.mockResolvedValueOnce({
      id: jobId,
      userId: userA.id,
      originalFileName: 'sample.csv',
      status: 'CANCELLED',
      cancelRequested: true,
    });

    const res = await request(app)
      .post(`/api/v1/jobs/${jobId}/cancel`)
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.job.status).toBe('CANCELLED');
  });

  test('GET /api/v1/jobs lists paginated jobs for current user', async () => {
    prisma.job.findMany.mockResolvedValueOnce([
      {
        id: jobId,
        userId: userA.id,
        originalFileName: 'sample.csv',
        fileSize: 200,
        status: 'COMPLETED',
        priority: 'NORMAL',
        totalRecords: 6,
        processedRecords: 6,
        successfulRecords: 3,
        failedRecords: 3,
        progress: 100,
        attempts: 1,
        maxAttempts: 3,
        lastError: null,
        errorReportPath: '/tmp/err.csv',
        idempotencyKey: null,
        cancelRequested: false,
        startedAt: null,
        completedAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    prisma.job.count.mockResolvedValueOnce(1);

    const res = await request(app)
      .get('/api/v1/jobs?page=1&limit=10')
      .set('Authorization', `Bearer ${tokenA}`);

    expect(res.statusCode).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0].hasErrorReport).toBe(true);
    expect(res.body.pagination).toEqual({
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
    });
  });
});
