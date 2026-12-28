const fs = require('fs');
const env = require('./config/env');
const logger = require('./config/logger');
const { disconnectPrisma } = require('./config/prisma');
const { closeCsvQueue } = require('./queues/csvQueue');
const { createCsvWorker } = require('./workers/csvWorker');
const { startOutboxRelay } = require('./services/outbox.service');

fs.mkdirSync(env.UPLOAD_PATH, { recursive: true });
fs.mkdirSync(env.REPORT_PATH, { recursive: true });

const { worker, connection } = createCsvWorker({
  concurrency: env.WORKER_CONCURRENCY,
});

const outboxRelay = env.OUTBOX_ENABLED
  ? startOutboxRelay({ intervalMs: env.OUTBOX_POLL_INTERVAL_MS })
  : null;

logger.info(
  {
    concurrency: env.WORKER_CONCURRENCY,
    batchSize: env.CSV_BATCH_SIZE,
    outboxEnabled: env.OUTBOX_ENABLED,
  },
  `${env.APP_NAME} worker process started`
);

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ signal }, 'Graceful worker shutdown initiated');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful worker shutdown timed out; forcing exit');
    process.exit(1);
  }, 30000);
  if (forceExitTimer.unref) forceExitTimer.unref();

  try {
    if (outboxRelay) {
      outboxRelay.stop();
    }
    await worker.close();
    connection.disconnect();
    await Promise.allSettled([closeCsvQueue(), disconnectPrisma()]);
    logger.info('Worker process shut down cleanly');
    process.exit(0);
  } catch (err) {
    logger.error({ err: err.message }, 'Error during worker shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason?.message || reason }, 'Unhandled promise rejection in worker');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err: err.message, stack: err.stack }, 'Uncaught exception in worker');
  shutdown('uncaughtException');
});
