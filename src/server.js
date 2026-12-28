const fs = require('fs');
const env = require('./config/env');
const logger = require('./config/logger');
const { disconnectPrisma } = require('./config/prisma');
const { closeCsvQueue } = require('./queues/csvQueue');
const { createApp } = require('./app');

fs.mkdirSync(env.UPLOAD_PATH, { recursive: true });
fs.mkdirSync(env.REPORT_PATH, { recursive: true });

const app = createApp();
const server = app.listen(env.PORT, () => {
  logger.info(
    { port: env.PORT, env: env.NODE_ENV, docs: `http://localhost:${env.PORT}/api/docs` },
    `${env.APP_NAME} API server listening`
  );
});

let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  logger.info({ signal }, 'Graceful API shutdown initiated');

  const forceExitTimer = setTimeout(() => {
    logger.error('Graceful shutdown timed out; forcing exit');
    process.exit(1);
  }, 15000);
  if (forceExitTimer.unref) forceExitTimer.unref();

  try {
    await new Promise((resolve) => server.close(resolve));
    await Promise.allSettled([closeCsvQueue(), disconnectPrisma()]);
    logger.info('API server shut down cleanly');
    process.exit(0);
  } catch (err) {
    logger.error({ err: err.message }, 'Error during API shutdown');
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

process.on('unhandledRejection', (reason) => {
  logger.error({ err: reason?.message || reason }, 'Unhandled promise rejection');
});

process.on('uncaughtException', (err) => {
  logger.fatal({ err: err.message, stack: err.stack }, 'Uncaught exception');
  shutdown('uncaughtException');
});
