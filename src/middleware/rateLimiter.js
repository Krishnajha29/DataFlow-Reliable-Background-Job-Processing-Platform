const { rateLimit } = require('express-rate-limit');
const env = require('../config/env');

function createLimiter({ windowMs, max, code, message }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.IS_TEST,
    handler: (req, res) => {
      res.status(429).json({
        error: {
          code,
          message,
          requestId: req.id,
        },
      });
    },
  });
}

const generalLimiter = createLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.RATE_LIMIT_MAX_REQUESTS,
  code: 'RATE_LIMIT_EXCEEDED',
  message: 'Too many requests. Please try again later.',
});

const authLimiter = createLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.AUTH_RATE_LIMIT_MAX,
  code: 'AUTH_RATE_LIMIT_EXCEEDED',
  message: 'Too many authentication attempts. Please try again later.',
});

const uploadLimiter = createLimiter({
  windowMs: env.RATE_LIMIT_WINDOW_MS,
  max: env.UPLOAD_RATE_LIMIT_MAX,
  code: 'UPLOAD_RATE_LIMIT_EXCEEDED',
  message: 'Too many upload requests. Please try again later.',
});

module.exports = {
  generalLimiter,
  authLimiter,
  uploadLimiter,
};
