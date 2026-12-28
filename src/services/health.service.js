const { prisma } = require('../config/prisma');
const { pingRedis } = require('../config/redis');
const env = require('../config/env');

async function checkDatabase(prismaClient = prisma) {
  try {
    await prismaClient.$queryRaw`SELECT 1`;
    return { status: 'up' };
  } catch (err) {
    return { status: 'down', error: err.message };
  }
}

async function checkRedis(redisPingFn = pingRedis) {
  try {
    const ok = await redisPingFn();
    return { status: ok ? 'up' : 'down' };
  } catch (err) {
    return { status: 'down', error: err.message };
  }
}

async function getHealthStatus({
  prismaClient = prisma,
  redisPingFn = pingRedis,
  deep = false,
} = {}) {
  const base = {
    status: 'ok',
    service: env.APP_NAME,
    environment: env.NODE_ENV,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  };

  if (!deep) {
    return base;
  }

  const [database, redis] = await Promise.all([
    checkDatabase(prismaClient),
    checkRedis(redisPingFn),
  ]);

  const allUp = database.status === 'up' && redis.status === 'up';

  return {
    ...base,
    status: allUp ? 'ok' : 'degraded',
    dependencies: {
      database,
      redis,
    },
  };
}

module.exports = {
  checkDatabase,
  checkRedis,
  getHealthStatus,
};
