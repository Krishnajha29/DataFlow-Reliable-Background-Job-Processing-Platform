const fs = require('fs/promises');
const path = require('path');
const logger = require('../config/logger');

function isInsideDirectory(filePath, baseDir) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(filePath);
  return (
    resolvedTarget === resolvedBase ||
    resolvedTarget.startsWith(`${resolvedBase}${path.sep}`)
  );
}

async function safeUnlink(filePath, allowedBaseDir) {
  if (!filePath) return;

  if (allowedBaseDir && !isInsideDirectory(filePath, allowedBaseDir)) {
    logger.warn(
      { filePath, allowedBaseDir },
      'Refused to delete file outside allowed directory'
    );
    return;
  }

  try {
    await fs.unlink(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      logger.warn({ err: err.message, filePath }, 'Failed to remove file');
    }
  }
}

module.exports = {
  isInsideDirectory,
  safeUnlink,
};
