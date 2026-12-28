const asyncHandler = require('../utils/asyncHandler');
const { getHealthStatus } = require('../services/health.service');

const healthCheck = asyncHandler(async (req, res) => {
  const deep = req.query.deep === 'true' || req.query.deep === '1';
  const status = await getHealthStatus({ deep });
  const httpCode = status.status === 'ok' ? 200 : 503;
  res.status(httpCode).json(status);
});

module.exports = {
  healthCheck,
};
