const multer = require('multer');
const { ZodError } = require('zod');
const AppError = require('../utils/AppError');
const logger = require('../config/logger');
const env = require('../config/env');

function handlePrismaError(err) {
  if (err.code === 'P2002') {
    const fields = Array.isArray(err.meta?.target) ? err.meta.target.join(', ') : 'field';
    return new AppError(
      `A record with that ${fields} already exists.`,
      409,
      'UNIQUE_CONSTRAINT_VIOLATION'
    );
  }
  if (err.code === 'P2025') {
    return new AppError('Requested record was not found.', 404, 'RECORD_NOT_FOUND');
  }
  if (err.code === 'P2003') {
    return new AppError('Invalid resource reference.', 400, 'FOREIGN_KEY_VIOLATION');
  }
  return null;
}

function errorHandler(err, req, res, _next) {
  let appError = err;

  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      appError = new AppError(
        `File exceeds maximum allowed size of ${env.MAX_FILE_SIZE_MB} MB.`,
        413,
        'FILE_TOO_LARGE'
      );
    } else if (err.code === 'LIMIT_UNEXPECTED_FILE') {
      appError = new AppError(
        'Unexpected upload field. Use the "file" field for CSV uploads.',
        400,
        'UNEXPECTED_FILE_FIELD'
      );
    } else {
      appError = new AppError(err.message, 400, 'UPLOAD_ERROR');
    }
  } else if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    appError = new AppError('Validation failed.', 400, 'VALIDATION_ERROR', details);
  } else if (err?.name === 'PrismaClientKnownRequestError') {
    appError = handlePrismaError(err) || new AppError('Database request failed.', 500, 'DATABASE_ERROR');
  } else if (err?.name === 'PrismaClientInitializationError') {
    appError = new AppError(
      'Database is currently unavailable. Please ensure PostgreSQL is running and DATABASE_URL is configured.',
      503,
      'DATABASE_UNAVAILABLE'
    );
  } else if (err?.name === 'JsonWebTokenError') {
    appError = new AppError('Invalid authentication token.', 401, 'INVALID_TOKEN');
  } else if (err?.name === 'TokenExpiredError') {
    appError = new AppError('Authentication token has expired.', 401, 'TOKEN_EXPIRED');
  } else if (err?.type === 'entity.parse.failed') {
    appError = new AppError('Invalid JSON payload.', 400, 'INVALID_JSON');
  } else if (!(err instanceof AppError)) {
    appError = new AppError('Internal server error.', 500, 'INTERNAL_ERROR');
    appError.isOperational = false;
  }

  const logPayload = {
    requestId: req.id,
    method: req.method,
    path: req.originalUrl,
    statusCode: appError.statusCode,
    code: appError.code,
    err: err.message,
  };

  if (appError.statusCode >= 500) {
    logger.error({ ...logPayload, stack: err.stack }, 'Unhandled request error');
  } else {
    logger.warn(logPayload, 'Operational request error');
  }

  const response = {
    error: {
      code: appError.code,
      message: appError.message,
      requestId: req.id,
    },
  };

  if (appError.details) {
    response.error.details = appError.details;
  }

  if (!env.IS_PRODUCTION && !appError.isOperational && err.stack) {
    response.error.stack = err.stack;
  }

  res.status(appError.statusCode).json(response);
}

module.exports = errorHandler;
