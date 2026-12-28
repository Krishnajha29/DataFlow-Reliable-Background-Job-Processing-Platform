const path = require('path');
const { prisma } = require('../config/prisma');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const { computeFileHash } = require('../utils/fileHash');
const { safeUnlink } = require('../utils/fileCleanup');
const { validateCsvHeader } = require('./csv.service');
const { tryEagerPublish } = require('./outbox.service');

const PUBLIC_JOB_SELECT = {
  id: true,
  userId: true,
  originalFileName: true,
  fileSize: true,
  fileHash: true,
  status: true,
  priority: true,
  totalRecords: true,
  processedRecords: true,
  successfulRecords: true,
  failedRecords: true,
  progress: true,
  attempts: true,
  maxAttempts: true,
  lastError: true,
  errorReportPath: true,
  idempotencyKey: true,
  cancelRequested: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
};

function serializeJob(job) {
  return {
    id: job.id,
    originalFileName: job.originalFileName,
    fileSize: job.fileSize,
    status: job.status,
    priority: job.priority,
    totalRecords: job.totalRecords,
    processedRecords: job.processedRecords,
    successfulRecords: job.successfulRecords,
    failedRecords: job.failedRecords,
    progress: job.progress,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    lastError: job.lastError,
    hasErrorReport: Boolean(job.errorReportPath),
    idempotencyKey: job.idempotencyKey,
    cancelRequested: job.cancelRequested,
    startedAt: job.startedAt,
    completedAt: job.completedAt,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

async function createJob(
  { userId, file, priority = 'NORMAL', idempotencyKey },
  {
    prismaClient = prisma,
    validateHeaderFn = validateCsvHeader,
    hashFn = computeFileHash,
    publishFn = tryEagerPublish,
    uploadDir = env.UPLOAD_PATH,
  } = {}
) {
  if (!file) {
    throw new AppError('CSV file is required. Attach it under the "file" field.', 400, 'FILE_REQUIRED');
  }

  try {
    // Check idempotency key before doing expensive work.
    if (idempotencyKey) {
      const existingByKey = await prismaClient.job.findUnique({
        where: {
          userId_idempotencyKey: {
            userId,
            idempotencyKey,
          },
        },
        select: PUBLIC_JOB_SELECT,
      });

      if (existingByKey) {
        await safeUnlink(file.path, uploadDir);
        return { job: serializeJob(existingByKey), deduplicated: true };
      }
    }

    await validateHeaderFn(file.path);
    const fileHash = await hashFn(file.path);

    // Prevent accidental duplicate submission of an identical file while it is still active.
    const activeDuplicate = await prismaClient.job.findFirst({
      where: {
        userId,
        fileHash,
        status: { in: ['QUEUED', 'PROCESSING'] },
      },
      select: PUBLIC_JOB_SELECT,
    });

    if (activeDuplicate) {
      await safeUnlink(file.path, uploadDir);
      return { job: serializeJob(activeDuplicate), deduplicated: true };
    }

    // Dual-write safety: create the Job and its OutboxEvent atomically in one DB transaction.
    const { job, outboxEvent } = await prismaClient.$transaction(async (tx) => {
      const createdJob = await tx.job.create({
        data: {
          userId,
          originalFileName: path.basename(file.originalname || 'upload.csv'),
          storedFileName: file.filename,
          filePath: file.path,
          fileSize: file.size,
          fileHash,
          status: 'QUEUED',
          priority,
          maxAttempts: env.JOB_MAX_ATTEMPTS,
          idempotencyKey: idempotencyKey || null,
        },
        select: PUBLIC_JOB_SELECT,
      });

      const createdEvent = await tx.outboxEvent.create({
        data: {
          eventType: 'JOB_QUEUED',
          aggregateId: createdJob.id,
          payload: {
            jobId: createdJob.id,
            priority: createdJob.priority,
            queueJobId: `csv-job-${createdJob.id}-initial`,
          },
        },
      });

      return { job: createdJob, outboxEvent: createdEvent };
    });

    // Best-effort eager enqueue; worker outbox relay covers any transient Redis outage.
    await publishFn(outboxEvent.id, { prismaClient });

    return { job: serializeJob(job), deduplicated: false };
  } catch (err) {
    // Handle race condition where two concurrent requests carry the same idempotencyKey.
    if (err?.code === 'P2002' && idempotencyKey) {
      await safeUnlink(file.path, uploadDir);
      const existing = await prismaClient.job.findUnique({
        where: { userId_idempotencyKey: { userId, idempotencyKey } },
        select: PUBLIC_JOB_SELECT,
      });
      if (existing) {
        return { job: serializeJob(existing), deduplicated: true };
      }
    }

    await safeUnlink(file.path, uploadDir);
    throw err;
  }
}

async function listJobs(
  { userId, page = 1, limit = 10, status, priority },
  { prismaClient = prisma } = {}
) {
  const where = {
    userId,
    ...(status ? { status } : {}),
    ...(priority ? { priority } : {}),
  };

  const skip = (page - 1) * limit;

  const [jobs, total] = await Promise.all([
    prismaClient.job.findMany({
      where,
      select: PUBLIC_JOB_SELECT,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prismaClient.job.count({ where }),
  ]);

  return {
    items: jobs.map(serializeJob),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function getOwnedJob(jobId, userId, { prismaClient = prisma, includePaths = false } = {}) {
  const job = await prismaClient.job.findUnique({
    where: { id: jobId },
    select: {
      ...PUBLIC_JOB_SELECT,
      ...(includePaths ? { filePath: true } : {}),
    },
  });

  if (!job) {
    throw new AppError('Job not found.', 404, 'JOB_NOT_FOUND');
  }

  if (job.userId !== userId) {
    throw new AppError('You do not have access to this job.', 403, 'FORBIDDEN');
  }

  return job;
}

async function getJobById(jobId, userId, deps = {}) {
  const job = await getOwnedJob(jobId, userId, deps);
  return serializeJob(job);
}

async function listJobErrors(
  { jobId, userId, page = 1, limit = 25 },
  { prismaClient = prisma } = {}
) {
  await getOwnedJob(jobId, userId, { prismaClient });

  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    prismaClient.jobError.findMany({
      where: { jobId },
      orderBy: { rowNumber: 'asc' },
      skip,
      take: limit,
      select: {
        id: true,
        rowNumber: true,
        originalData: true,
        errorMessage: true,
        createdAt: true,
      },
    }),
    prismaClient.jobError.count({ where: { jobId } }),
  ]);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function getJobReportPath(jobId, userId, deps = {}) {
  const job = await getOwnedJob(jobId, userId, deps);
  if (!job.errorReportPath) {
    throw new AppError('No error report is available for this job.', 404, 'REPORT_NOT_FOUND');
  }
  return {
    filePath: job.errorReportPath,
    downloadName: `${path.parse(job.originalFileName).name}-errors.csv`,
  };
}

async function retryJob(
  jobId,
  userId,
  { prismaClient = prisma, publishFn = tryEagerPublish } = {}
) {
  const job = await getOwnedJob(jobId, userId, { prismaClient });

  if (!['FAILED', 'CANCELLED'].includes(job.status)) {
    throw new AppError(
      `Only FAILED or CANCELLED jobs can be retried (current status: ${job.status}).`,
      409,
      'JOB_NOT_RETRYABLE'
    );
  }

  const { updatedJob, outboxEvent } = await prismaClient.$transaction(async (tx) => {
    const updated = await tx.job.update({
      where: { id: jobId },
      data: {
        status: 'QUEUED',
        cancelRequested: false,
        lastError: null,
        completedAt: null,
      },
      select: PUBLIC_JOB_SELECT,
    });

    const event = await tx.outboxEvent.create({
      data: {
        eventType: 'JOB_RETRY_REQUESTED',
        aggregateId: jobId,
        payload: {
          jobId,
          priority: updated.priority,
          // Distinct queueJobId prevents BullMQ from ignoring retries of a previously failed job.
          queueJobId: `csv-job-${jobId}-retry-${Date.now()}`,
        },
      },
    });

    return { updatedJob: updated, outboxEvent: event };
  });

  await publishFn(outboxEvent.id, { prismaClient });

  return serializeJob(updatedJob);
}

async function cancelJob(jobId, userId, { prismaClient = prisma } = {}) {
  const job = await getOwnedJob(jobId, userId, { prismaClient });

  if (['COMPLETED', 'FAILED', 'CANCELLED'].includes(job.status)) {
    throw new AppError(
      `Cannot cancel a job with status ${job.status}.`,
      409,
      'JOB_NOT_CANCELLABLE'
    );
  }

  const nextData =
    job.status === 'QUEUED'
      ? { status: 'CANCELLED', cancelRequested: true, completedAt: new Date() }
      : { cancelRequested: true };

  const updated = await prismaClient.job.update({
    where: { id: jobId },
    data: nextData,
    select: PUBLIC_JOB_SELECT,
  });

  return serializeJob(updated);
}

async function deleteJob(
  jobId,
  userId,
  { prismaClient = prisma, uploadDir = env.UPLOAD_PATH, reportDir = env.REPORT_PATH } = {}
) {
  const job = await getOwnedJob(jobId, userId, { prismaClient, includePaths: true });

  if (job.status === 'PROCESSING') {
    throw new AppError(
      'Cannot delete a job while it is actively processing. Cancel it first.',
      409,
      'JOB_CURRENTLY_PROCESSING'
    );
  }

  await prismaClient.job.delete({ where: { id: jobId } });

  await Promise.all([
    safeUnlink(job.filePath, uploadDir),
    safeUnlink(job.errorReportPath, reportDir),
  ]);
}

module.exports = {
  PUBLIC_JOB_SELECT,
  serializeJob,
  createJob,
  listJobs,
  getOwnedJob,
  getJobById,
  listJobErrors,
  getJobReportPath,
  retryJob,
  cancelJob,
  deleteJob,
};
