const { Worker } = require('bullmq');
const env = require('../config/env');
const logger = require('../config/logger');
const { createRedisConnection } = require('../config/redis');
const { CSV_QUEUE_NAME } = require('../queues/csvQueue');
const { processJob } = require('../services/processor.service');

function createCsvWorker({
  concurrency = env.WORKER_CONCURRENCY,
  processJobFn = processJob,
  connection = createRedisConnection('bullmq-worker'),
} = {}) {
  const worker = new Worker(
    CSV_QUEUE_NAME,
    async (bullJob) => {
      const { jobId } = bullJob.data;
      const maxAttempts = bullJob.opts.attempts || 1;
      const isFinalAttempt = bullJob.attemptsMade + 1 >= maxAttempts;

      logger.info(
        {
          bullJobId: bullJob.id,
          jobId,
          attempt: bullJob.attemptsMade + 1,
          maxAttempts,
        },
        'Starting background CSV job'
      );

      return processJobFn(jobId, {
        isFinalAttempt,
        onProgress: (progress) => bullJob.updateProgress(progress),
      });
    },
    {
      connection,
      concurrency,
    }
  );

  worker.on('completed', (bullJob) => {
    logger.info(
      { bullJobId: bullJob.id, jobId: bullJob.data?.jobId },
      'Worker completed CSV job'
    );
  });

  worker.on('failed', (bullJob, err) => {
    logger.error(
      {
        bullJobId: bullJob?.id,
        jobId: bullJob?.data?.jobId,
        attemptsMade: bullJob?.attemptsMade,
        err: err?.message,
      },
      'Worker job attempt failed'
    );
  });

  worker.on('error', (err) => {
    logger.error({ err: err.message }, 'BullMQ worker runtime error');
  });

  return { worker, connection };
}

module.exports = {
  createCsvWorker,
};
