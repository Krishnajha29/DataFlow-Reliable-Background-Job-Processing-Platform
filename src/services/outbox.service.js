const { prisma } = require('../config/prisma');
const env = require('../config/env');
const defaultLogger = require('../config/logger');
const { enqueueCsvJob } = require('../queues/csvQueue');

async function publishOutboxEvent(
  event,
  { prismaClient = prisma, enqueueFn = enqueueCsvJob, logger = defaultLogger } = {}
) {
  try {
    const payload = event.payload || {};
    await enqueueFn({
      jobId: payload.jobId || event.aggregateId,
      priority: payload.priority || 'NORMAL',
      queueJobId: payload.queueJobId || event.id,
    });

    await prismaClient.outboxEvent.update({
      where: { id: event.id },
      data: {
        status: 'PUBLISHED',
        publishedAt: new Date(),
        lastError: null,
      },
    });

    return { published: true, eventId: event.id };
  } catch (err) {
    const nextAttempts = event.attempts + 1;
    const isExhausted = nextAttempts >= event.maxAttempts;
    const backoffMs = Math.min(2000 * 2 ** event.attempts, 60000);

    await prismaClient.outboxEvent.update({
      where: { id: event.id },
      data: {
        attempts: nextAttempts,
        status: isExhausted ? 'FAILED' : 'PENDING',
        lastError: err.message,
        availableAt: new Date(Date.now() + backoffMs),
      },
    });

    logger.warn(
      {
        eventId: event.id,
        aggregateId: event.aggregateId,
        attempts: nextAttempts,
        exhausted: isExhausted,
        err: err.message,
      },
      'Outbox event publish failed'
    );

    return { published: false, eventId: event.id, error: err.message };
  }
}

/**
 * Best-effort immediate publish right after DB transaction commits.
 * If Redis is temporarily unavailable, the event remains PENDING in Postgres
 * and the worker's outbox relay will publish it once Redis recovers.
 */
async function tryEagerPublish(eventId, deps = {}) {
  const prismaClient = deps.prismaClient || prisma;
  const logger = deps.logger || defaultLogger;

  try {
    const event = await prismaClient.outboxEvent.findUnique({ where: { id: eventId } });
    if (!event || event.status !== 'PENDING') {
      return { published: false, skipped: true };
    }
    return await publishOutboxEvent(event, deps);
  } catch (err) {
    logger.warn({ eventId, err: err.message }, 'Eager outbox publish skipped');
    return { published: false, error: err.message };
  }
}

async function processPendingOutboxEvents({
  prismaClient = prisma,
  enqueueFn = enqueueCsvJob,
  batchSize = env.OUTBOX_BATCH_SIZE,
  logger = defaultLogger,
} = {}) {
  const now = new Date();
  const events = await prismaClient.outboxEvent.findMany({
    where: {
      status: 'PENDING',
      availableAt: { lte: now },
    },
    orderBy: { createdAt: 'asc' },
    take: batchSize,
  });

  if (events.length === 0) {
    return { scanned: 0, published: 0, failed: 0 };
  }

  let published = 0;
  let failed = 0;

  for (const event of events) {
    const result = await publishOutboxEvent(event, { prismaClient, enqueueFn, logger });
    if (result.published) {
      published += 1;
    } else {
      failed += 1;
    }
  }

  logger.info({ scanned: events.length, published, failed }, 'Outbox relay batch processed');
  return { scanned: events.length, published, failed };
}

function startOutboxRelay(options = {}) {
  const intervalMs = options.intervalMs || env.OUTBOX_POLL_INTERVAL_MS;
  const logger = options.logger || defaultLogger;
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processPendingOutboxEvents(options);
    } catch (err) {
      logger.error({ err: err.message }, 'Outbox relay tick failed');
    } finally {
      running = false;
    }
  };

  const timer = setInterval(tick, intervalMs);
  if (timer.unref) timer.unref();

  // Trigger an initial pass immediately after startup.
  tick();

  return {
    stop() {
      clearInterval(timer);
    },
  };
}

module.exports = {
  publishOutboxEvent,
  tryEagerPublish,
  processPendingOutboxEvents,
  startOutboxRelay,
};
