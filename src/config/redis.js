const IORedis = require('ioredis');
const env = require('./env');
const logger = require('./logger');

function buildRedisOptions(overrides = {}) {
  return {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD || undefined,
    db: env.REDIS_DB,
    // BullMQ requires maxRetriesPerRequest: null on worker/blocking connections.
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: true,
    retryStrategy(times) {
      return Math.min(times * 200, 5000);
    },
    ...overrides,
  };
}

function createRedisConnection(name = 'default', overrides = {}) {
  const client = new IORedis(buildRedisOptions(overrides));

  client.on('error', (err) => {
    logger.error({ err: err.message, redisClient: name }, 'Redis connection error');
  });

  client.on('connect', () => {
    logger.info({ redisClient: name }, 'Redis connected');
  });

  return client;
}

async function pingRedis(client) {
  const target = client || createRedisConnection('health', {
    maxRetriesPerRequest: 1,
    retryStrategy: () => null,
    connectTimeout: 2000,
    commandTimeout: 2000,
  });

  const shouldClose = !client;
  try {
    if (target.status === 'wait') {
      await target.connect();
    }
    const result = await target.ping();
    return result === 'PONG';
  } finally {
    if (shouldClose) {
      target.disconnect();
    }
  }
}

module.exports = {
  buildRedisOptions,
  createRedisConnection,
  pingRedis,
};
