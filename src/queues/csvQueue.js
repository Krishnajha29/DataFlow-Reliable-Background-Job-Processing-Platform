const { Queue } = require('bullmq');
const env = require('../config/env');
const { createRedisConnection } = require('../config/redis');

const CSV_QUEUE_NAME = 'csv-processing';

// BullMQ uses lower numeric values for higher priority.
const PRIORITY_MAP = {
  HIGH: 1,
  NORMAL: 5,
  LOW: 10,
};

let queueInstance;
let queueConnection;

function mapPriorityToBullMq(priority = 'NORMAL') {
  return PRIORITY_MAP[priority] ?? PRIORITY_MAP.NORMAL;
}

function getCsvQueue() {
  if (!queueInstance) {
    queueConnection = createRedisConnection('bullmq-queue');
    queueInstance = new Queue(CSV_QUEUE_NAME, {
      connection: queueConnection,
      defaultJobOptions: {
        attempts: env.JOB_MAX_ATTEMPTS,
        backoff: {
          type: 'exponential',
          delay: env.JOB_BACKOFF_MS,
        },
        removeOnComplete: {
          age: 24 * 3600,
          count: 500,
        },
        removeOnFail: {
          age: 7 * 24 * 3600,
          count: 1000,
        },
      },
    });
  }
  return queueInstance;
}

async function enqueueCsvJob({ jobId, priority = 'NORMAL', queueJobId }, queue = getCsvQueue()) {
  const bullJobId = queueJobId || `csv-job-${jobId}`;
  return queue.add(
    'process-csv',
    { jobId },
    {
      jobId: bullJobId,
      priority: mapPriorityToBullMq(priority),
    }
  );
}

async function closeCsvQueue() {
  if (queueInstance) {
    await queueInstance.close();
    queueInstance = undefined;
  }
  if (queueConnection) {
    queueConnection.disconnect();
    queueConnection = undefined;
  }
}

module.exports = {
  CSV_QUEUE_NAME,
  PRIORITY_MAP,
  mapPriorityToBullMq,
  getCsvQueue,
  enqueueCsvJob,
  closeCsvQueue,
};
