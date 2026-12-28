const express = require('express');
const {
  create,
  list,
  getById,
  listErrors,
  downloadReport,
  retry,
  cancel,
  remove,
} = require('../controllers/job.controller');
const { authenticate } = require('../middleware/auth');
const validate = require('../middleware/validate');
const { uploadCsv } = require('../middleware/upload');
const { uploadLimiter } = require('../middleware/rateLimiter');
const {
  jobIdParamSchema,
  listJobsQuerySchema,
  listJobErrorsQuerySchema,
  createJobBodySchema,
} = require('../validators/job.validator');

const router = express.Router();

router.use(authenticate);

router.post(
  '/',
  uploadLimiter,
  uploadCsv.single('file'),
  validate(createJobBodySchema),
  create
);
router.get('/', validate(listJobsQuerySchema, 'query'), list);
router.get('/:id', validate(jobIdParamSchema, 'params'), getById);
router.get(
  '/:id/errors',
  validate(jobIdParamSchema, 'params'),
  validate(listJobErrorsQuerySchema, 'query'),
  listErrors
);
router.get('/:id/report', validate(jobIdParamSchema, 'params'), downloadReport);
router.post('/:id/retry', validate(jobIdParamSchema, 'params'), retry);
router.post('/:id/cancel', validate(jobIdParamSchema, 'params'), cancel);
router.delete('/:id', validate(jobIdParamSchema, 'params'), remove);

module.exports = router;
