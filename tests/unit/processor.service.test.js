const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { processJob } = require('../../src/services/processor.service');

const sampleFixture = path.resolve(__dirname, '../fixtures/sample.csv');

function createInMemoryPrisma(initialJob) {
  const jobs = new Map([[initialJob.id, { ...initialJob }]]);
  const customerRecords = new Map(); // key: `${jobId}:${rowNumber}`
  const jobErrors = new Map(); // key: `${jobId}:${rowNumber}`

  const prismaMock = {
    job: {
      findUnique: jest.fn(async ({ where, select }) => {
        const job = jobs.get(where.id);
        if (!job) return null;
        if (!select) return { ...job };
        const picked = {};
        for (const key of Object.keys(select)) {
          if (select[key]) picked[key] = job[key];
        }
        return picked;
      }),
      update: jest.fn(async ({ where, data }) => {
        const job = jobs.get(where.id);
        const updated = { ...job };
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === 'object' && 'increment' in v) {
            updated[k] = (updated[k] || 0) + v.increment;
          } else {
            updated[k] = v;
          }
        }
        jobs.set(where.id, updated);
        return { ...updated };
      }),
    },
    customerRecord: {
      createMany: jest.fn(async ({ data, skipDuplicates }) => {
        let count = 0;
        for (const row of data) {
          const key = `${row.jobId}:${row.rowNumber}`;
          if (skipDuplicates && customerRecords.has(key)) continue;
          customerRecords.set(key, { id: `cust-${key}`, ...row });
          count += 1;
        }
        return { count };
      }),
      count: jest.fn(async ({ where }) =>
        Array.from(customerRecords.values()).filter((r) => r.jobId === where.jobId).length
      ),
    },
    jobError: {
      createMany: jest.fn(async ({ data, skipDuplicates }) => {
        let count = 0;
        for (const row of data) {
          const key = `${row.jobId}:${row.rowNumber}`;
          if (skipDuplicates && jobErrors.has(key)) continue;
          jobErrors.set(key, { id: `err-${key}`, ...row });
          count += 1;
        }
        return { count };
      }),
      count: jest.fn(async ({ where }) =>
        Array.from(jobErrors.values()).filter((r) => r.jobId === where.jobId).length
      ),
      findMany: jest.fn(async ({ where }) =>
        Array.from(jobErrors.values())
          .filter((r) => r.jobId === where.jobId)
          .sort((a, b) => a.rowNumber - b.rowNumber)
      ),
    },
    $transaction: jest.fn(async (fn) => fn(prismaMock)),
    _state: { jobs, customerRecords, jobErrors },
  };

  return prismaMock;
}

describe('processor.service', () => {
  let reportDir;

  beforeEach(async () => {
    reportDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dataflow-report-test-'));
  });

  afterEach(async () => {
    await fsp.rm(reportDir, { recursive: true, force: true });
  });

  test('processes valid and invalid rows, updates stats, and writes error report', async () => {
    const prismaMock = createInMemoryPrisma({
      id: 'job-1',
      filePath: sampleFixture,
      status: 'QUEUED',
      cancelRequested: false,
      attempts: 0,
      startedAt: null,
    });
    const progressEvents = [];

    const result = await processJob('job-1', {
      prismaClient: prismaMock,
      reportDir,
      batchSize: 2,
      onProgress: (p) => progressEvents.push(p),
    });

    expect(result.status).toBe('COMPLETED');
    expect(result.totalRecords).toBe(6);
    expect(result.successfulRecords).toBe(3);
    expect(result.failedRecords).toBe(3);
    expect(result.processedRecords).toBe(6);
    expect(result.progress).toBe(100);
    expect(result.errorReportPath).toBeTruthy();
    expect(progressEvents[progressEvents.length - 1]).toBe(100);

    const reportText = await fsp.readFile(result.errorReportPath, 'utf8');
    expect(reportText).toContain('Name is required');
    expect(reportText).toContain('Email format is invalid');
    expect(reportText).toContain('Phone must contain between 7 and 15 digits');
  });

  test('is idempotent when a partially processed job is retried', async () => {
    const prismaMock = createInMemoryPrisma({
      id: 'job-retry',
      filePath: sampleFixture,
      status: 'FAILED',
      cancelRequested: false,
      attempts: 1,
      startedAt: new Date(),
    });

    // Simulate a previous attempt that saved row 2 before crashing.
    prismaMock._state.customerRecords.set('job-retry:2', {
      id: 'cust-job-retry:2',
      jobId: 'job-retry',
      rowNumber: 2,
      name: 'Asha Patel',
      email: 'asha.patel@example.com',
      phone: '+91-9876543210',
    });

    const result = await processJob('job-retry', {
      prismaClient: prismaMock,
      reportDir,
      batchSize: 2,
    });

    expect(result.status).toBe('COMPLETED');
    expect(result.attempts).toBe(2);
    expect(result.successfulRecords).toBe(3);
    expect(result.failedRecords).toBe(3);
    expect(prismaMock._state.customerRecords.size).toBe(3);
  });

  test('marks job QUEUED on non-final retry attempt failure and FAILED on final attempt', async () => {
    const missingFilePrisma = createInMemoryPrisma({
      id: 'job-fail',
      filePath: path.join(reportDir, 'does-not-exist.csv'),
      status: 'QUEUED',
      cancelRequested: false,
      attempts: 0,
      startedAt: null,
    });

    await expect(
      processJob('job-fail', {
        prismaClient: missingFilePrisma,
        reportDir,
        isFinalAttempt: false,
      })
    ).rejects.toThrow();

    expect(missingFilePrisma._state.jobs.get('job-fail').status).toBe('QUEUED');

    await expect(
      processJob('job-fail', {
        prismaClient: missingFilePrisma,
        reportDir,
        isFinalAttempt: true,
      })
    ).rejects.toThrow();

    const finalJob = missingFilePrisma._state.jobs.get('job-fail');
    expect(finalJob.status).toBe('FAILED');
    expect(finalJob.completedAt).toBeTruthy();
    expect(finalJob.lastError).toBeTruthy();
  });

  test('skips already completed jobs', async () => {
    const prismaMock = createInMemoryPrisma({
      id: 'job-done',
      filePath: sampleFixture,
      status: 'COMPLETED',
      cancelRequested: false,
    });

    const result = await processJob('job-done', { prismaClient: prismaMock, reportDir });
    expect(result).toEqual({ status: 'COMPLETED', skipped: true });
    expect(prismaMock.job.update).not.toHaveBeenCalled();
  });
});
