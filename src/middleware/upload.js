const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const ALLOWED_MIME_TYPES = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'text/plain',
]);

function ensureUploadDirectory() {
  fs.mkdirSync(env.UPLOAD_PATH, { recursive: true });
}

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    try {
      ensureUploadDirectory();
      cb(null, env.UPLOAD_PATH);
    } catch (err) {
      cb(err);
    }
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase() === '.csv' ? '.csv' : '';
    const uniqueName = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    cb(null, uniqueName);
  },
});

function csvFileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (ext !== '.csv') {
    return cb(new AppError('Only .csv files are accepted.', 400, 'INVALID_FILE_TYPE'));
  }

  if (mime && !ALLOWED_MIME_TYPES.has(mime)) {
    return cb(
      new AppError(
        `Unsupported MIME type "${mime}". Upload a valid CSV file.`,
        400,
        'INVALID_MIME_TYPE'
      )
    );
  }

  return cb(null, true);
}

const uploadCsv = multer({
  storage,
  fileFilter: csvFileFilter,
  limits: {
    fileSize: env.MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

module.exports = {
  uploadCsv,
  ensureUploadDirectory,
  ALLOWED_MIME_TYPES,
};
