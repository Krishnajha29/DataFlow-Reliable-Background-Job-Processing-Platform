const { z } = require('zod');

const JOB_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'];
const JOB_PRIORITIES = ['LOW', 'NORMAL', 'HIGH'];

const jobIdParamSchema = z.object({
  id: z.string().uuid('Job ID must be a valid UUID.'),
});

const listJobsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  status: z.enum(JOB_STATUSES).optional(),
  priority: z.enum(JOB_PRIORITIES).optional(),
});

const listJobErrorsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(25),
});

const createJobBodySchema = z.object({
  priority: z.enum(JOB_PRIORITIES).optional().default('NORMAL'),
  idempotencyKey: z.string().trim().min(1).max(128).optional(),
});

module.exports = {
  JOB_STATUSES,
  JOB_PRIORITIES,
  jobIdParamSchema,
  listJobsQuerySchema,
  listJobErrorsQuerySchema,
  createJobBodySchema,
};
