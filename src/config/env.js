const path = require('path');
const dotenv = require('dotenv');
const { z } = require('zod');

dotenv.config();

const booleanString = z
  .enum(['true', 'false'])
  .default('true')
  .transform((value) => value === 'true');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  APP_NAME: z.string().min(1).default('DataFlow'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),

  DATABASE_URL: z
    .string()
    .min(1)
    .default('postgresql://dataflow:dataflow_secret@localhost:5432/dataflow?schema=public'),

  REDIS_HOST: z.string().min(1).default('127.0.0.1'),
  REDIS_PORT: z.coerce.number().int().min(1).max(65535).default(6379),
  REDIS_PASSWORD: z.string().optional().default(''),
  REDIS_DB: z.coerce.number().int().min(0).default(0),

  JWT_SECRET: z.string().min(16).optional(),
  JWT_EXPIRES_IN: z.string().min(1).default('7d'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),

  UPLOAD_DIR: z.string().min(1).default('uploads'),
  REPORT_DIR: z.string().min(1).default('reports'),
  MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).max(200).default(25),

  CSV_BATCH_SIZE: z.coerce.number().int().min(1).max(5000).default(500),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(3),
  JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  JOB_BACKOFF_MS: z.coerce.number().int().min(100).default(5000),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(250).default(3000),
  OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(500).default(25),
  OUTBOX_ENABLED: booleanString,

  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),
  RATE_LIMIT_MAX_REQUESTS: z.coerce.number().int().min(1).default(100),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(20),
  UPLOAD_RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(30),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
    .join('; ');
  throw new Error(`Invalid environment configuration: ${details}`);
}

const data = parsed.data;

if (data.NODE_ENV === 'production' && !data.JWT_SECRET) {
  throw new Error('JWT_SECRET must be explicitly set when NODE_ENV=production');
}

const jwtSecret =
  data.JWT_SECRET || 'dev-only-jwt-secret-change-before-production';

const projectRoot = path.resolve(__dirname, '../..');

const env = {
  ...data,
  JWT_SECRET: jwtSecret,
  IS_PRODUCTION: data.NODE_ENV === 'production',
  IS_TEST: data.NODE_ENV === 'test',
  UPLOAD_PATH: path.isAbsolute(data.UPLOAD_DIR)
    ? data.UPLOAD_DIR
    : path.resolve(projectRoot, data.UPLOAD_DIR),
  REPORT_PATH: path.isAbsolute(data.REPORT_DIR)
    ? data.REPORT_DIR
    : path.resolve(projectRoot, data.REPORT_DIR),
  MAX_FILE_SIZE_BYTES: data.MAX_FILE_SIZE_MB * 1024 * 1024,
  CORS_ORIGINS: data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};

module.exports = env;
