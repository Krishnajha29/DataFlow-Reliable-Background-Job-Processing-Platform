const asyncHandler = require('../utils/asyncHandler');
const {
  createJob,
  listJobs,
  getJobById,
  listJobErrors,
  getJobReportPath,
  retryJob,
  cancelJob,
  deleteJob,
} = require('../services/job.service');

const create = asyncHandler(async (req, res) => {
  const headerKey = req.headers['idempotency-key'];
  const idempotencyKey =
    typeof headerKey === 'string' && headerKey.trim()
      ? headerKey.trim()
      : req.body?.idempotencyKey;

  const { job, deduplicated } = await createJob({
    userId: req.user.id,
    file: req.file,
    priority: req.body?.priority || 'NORMAL',
    idempotencyKey,
  });

  res.status(deduplicated ? 200 : 202).json({
    job,
    deduplicated,
    message: deduplicated
      ? 'Matching job already exists; returned existing job.'
      : 'CSV upload accepted and queued for background processing.',
  });
});

const list = asyncHandler(async (req, res) => {
  const result = await listJobs({
    userId: req.user.id,
    ...req.query,
  });
  res.status(200).json(result);
});

const getById = asyncHandler(async (req, res) => {
  const job = await getJobById(req.params.id, req.user.id);
  res.status(200).json({ job });
});

const listErrors = asyncHandler(async (req, res) => {
  const result = await listJobErrors({
    jobId: req.params.id,
    userId: req.user.id,
    ...req.query,
  });
  res.status(200).json(result);
});

const downloadReport = asyncHandler(async (req, res) => {
  const { filePath, downloadName } = await getJobReportPath(req.params.id, req.user.id);
  res.download(filePath, downloadName);
});

const retry = asyncHandler(async (req, res) => {
  const job = await retryJob(req.params.id, req.user.id);
  res.status(202).json({
    job,
    message: 'Job has been re-queued for processing.',
  });
});

const cancel = asyncHandler(async (req, res) => {
  const job = await cancelJob(req.params.id, req.user.id);
  res.status(200).json({
    job,
    message:
      job.status === 'CANCELLED'
        ? 'Job cancelled.'
        : 'Cancellation requested; worker will stop after the current batch.',
  });
});

const remove = asyncHandler(async (req, res) => {
  await deleteJob(req.params.id, req.user.id);
  res.status(204).send();
});

module.exports = {
  create,
  list,
  getById,
  listErrors,
  downloadReport,
  retry,
  cancel,
  remove,
};
