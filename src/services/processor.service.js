const env = require('../config/env');
const { prisma } = require('../config/prisma');
const defaultLogger = require('../config/logger');
const {
  validateCsvHeader,
  countCsvDataRows,
  validateCustomerRow,
  parseCsvInBatches,
  generateErrorReportCsv,
} = require('./csv.service');

async function processJob(
  jobId,
  {
    prismaClient = prisma,
    reportDir = env.REPORT_PATH,
    batchSize = env.CSV_BATCH_SIZE,
    onProgress,
    logger = defaultLogger,
    isFinalAttempt = true,
  } = {}
) {
  const job = await prismaClient.job.findUnique({ where: { id: jobId } });

  if (!job) {
    logger.warn({ jobId }, 'Worker received unknown job ID; skipping');
    return { status: 'MISSING' };
  }

  if (job.status === 'CANCELLED' || job.cancelRequested) {
    if (job.status !== 'CANCELLED') {
      await prismaClient.job.update({
        where: { id: jobId },
        data: { status: 'CANCELLED', completedAt: new Date() },
      });
    }
    return { status: 'CANCELLED' };
  }

  if (job.status === 'COMPLETED') {
    logger.info({ jobId }, 'Job is already completed; skipping duplicate execution');
    return { status: 'COMPLETED', skipped: true };
  }

  await prismaClient.job.update({
    where: { id: jobId },
    data: {
      status: 'PROCESSING',
      startedAt: job.startedAt || new Date(),
      attempts: { increment: 1 },
      lastError: null,
    },
  });

  try {
    await validateCsvHeader(job.filePath);
    const totalRecords = await countCsvDataRows(job.filePath);

    await prismaClient.job.update({
      where: { id: jobId },
      data: { totalRecords },
    });

    const checkCancelled = async () => {
      const current = await prismaClient.job.findUnique({
        where: { id: jobId },
        select: { cancelRequested: true, status: true },
      });
      return !current || current.cancelRequested || current.status === 'CANCELLED';
    };

    let processedSoFar = 0;
    let validSoFar = 0;
    let failedSoFar = 0;

    const { cancelled } = await parseCsvInBatches(job.filePath, {
      batchSize,
      shouldCancel: checkCancelled,
      onBatch: async (batch) => {
        const validRows = [];
        const errorRows = [];

        for (const item of batch) {
          const result = validateCustomerRow(item.record, item.rowNumber);
          if (result.valid) {
            validRows.push({ jobId, ...result.data });
          } else {
            errorRows.push({ jobId, ...result.error });
          }
        }

        processedSoFar += batch.length;
        validSoFar += validRows.length;
        failedSoFar += errorRows.length;

        const progress =
          totalRecords > 0
            ? Math.min(99, Math.floor((processedSoFar / totalRecords) * 100))
            : 100;

        // Idempotent batch write: @@unique([jobId, rowNumber]) + skipDuplicates
        // guarantees retries after a mid-file crash never duplicate records.
        await prismaClient.$transaction(async (tx) => {
          if (validRows.length > 0) {
            await tx.customerRecord.createMany({
              data: validRows,
              skipDuplicates: true,
            });
          }
          if (errorRows.length > 0) {
            await tx.jobError.createMany({
              data: errorRows,
              skipDuplicates: true,
            });
          }
          await tx.job.update({
            where: { id: jobId },
            data: {
              processedRecords: processedSoFar,
              successfulRecords: validSoFar,
              failedRecords: failedSoFar,
              progress,
            },
          });
        });

        if (onProgress) {
          await onProgress(progress);
        }
      },
    });

    if (cancelled) {
      await prismaClient.job.update({
        where: { id: jobId },
        data: {
          status: 'CANCELLED',
          completedAt: new Date(),
        },
      });
      logger.info({ jobId, processedSoFar }, 'Job cancelled gracefully');
      return { status: 'CANCELLED', processedRecords: processedSoFar };
    }

    // Reconcile final counts from persisted rows for strict accuracy across retries.
    const [successfulRecords, failedRecords] = await Promise.all([
      prismaClient.customerRecord.count({ where: { jobId } }),
      prismaClient.jobError.count({ where: { jobId } }),
    ]);
    const processedRecords = successfulRecords + failedRecords;

    let errorReportPath = null;
    if (failedRecords > 0) {
      errorReportPath = await generateErrorReportCsv(jobId, reportDir, prismaClient);
    }

    const completedJob = await prismaClient.job.update({
      where: { id: jobId },
      data: {
        status: 'COMPLETED',
        totalRecords,
        processedRecords,
        successfulRecords,
        failedRecords,
        progress: 100,
        errorReportPath,
        completedAt: new Date(),
      },
    });

    if (onProgress) {
      await onProgress(100);
    }

    logger.info(
      {
        jobId,
        totalRecords,
        successfulRecords,
        failedRecords,
      },
      'CSV job completed'
    );

    return completedJob;
  } catch (err) {
    logger.error({ jobId, err: err.message, isFinalAttempt }, 'CSV job processing error');

    await prismaClient.job.update({
      where: { id: jobId },
      data: {
        status: isFinalAttempt ? 'FAILED' : 'QUEUED',
        lastError: err.message,
        ...(isFinalAttempt ? { completedAt: new Date() } : {}),
      },
    });

    throw err;
  }
}

module.exports = {
  processJob,
};
