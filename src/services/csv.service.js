const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { parse } = require('csv-parse');
const AppError = require('../utils/AppError');

const REQUIRED_HEADERS = ['name', 'email', 'phone'];
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function normalizeHeader(value) {
  return String(value || '')
    .replace(/^\uFEFF/, '') // Strip UTF-8 BOM if exported from Excel
    .trim()
    .toLowerCase();
}

function escapeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value);
  // Mitigate spreadsheet formula injection when reports are opened in Excel/Sheets.
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

async function readCsvHeaders(filePath) {
  const stream = fs.createReadStream(filePath);
  const parser = stream.pipe(
    parse({
      bom: true,
      to_line: 1,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    })
  );
  // stream.pipe() does not propagate source errors (e.g. ENOENT) to the parser.
  stream.on('error', (err) => parser.destroy(err));

  try {
    for await (const row of parser) {
      return row.map(normalizeHeader);
    }
    return [];
  } finally {
    stream.destroy();
  }
}

async function validateCsvHeader(filePath) {
  const headers = await readCsvHeaders(filePath);

  if (headers.length === 0) {
    throw new AppError(
      'CSV file is empty or missing a header row.',
      400,
      'EMPTY_CSV_FILE'
    );
  }

  const headerSet = new Set(headers);
  const missingHeaders = REQUIRED_HEADERS.filter((required) => !headerSet.has(required));

  if (missingHeaders.length > 0) {
    throw new AppError(
      `CSV file is missing required column(s): ${missingHeaders.join(', ')}.`,
      400,
      'MISSING_CSV_COLUMNS',
      { requiredColumns: REQUIRED_HEADERS, missingColumns: missingHeaders, foundColumns: headers }
    );
  }

  return headers;
}

async function countCsvDataRows(filePath) {
  const stream = fs.createReadStream(filePath);
  const parser = stream.pipe(
    parse({
      bom: true,
      columns: (header) => header.map(normalizeHeader),
      skip_empty_lines: true,
      relax_column_count: true,
    })
  );
  stream.on('error', (err) => parser.destroy(err));

  let count = 0;
  try {
    for await (const _record of parser) {
      count += 1;
    }
    return count;
  } finally {
    stream.destroy();
  }
}

function validateCustomerRow(rawRecord, rowNumber) {
  const name = String(rawRecord?.name ?? '').trim();
  const email = String(rawRecord?.email ?? '').trim().toLowerCase();
  const phone = String(rawRecord?.phone ?? '').trim();
  const errors = [];

  if (!name) {
    errors.push('Name is required');
  } else if (name.length < 2) {
    errors.push('Name must be at least 2 characters');
  } else if (name.length > 120) {
    errors.push('Name must be at most 120 characters');
  }

  if (!email) {
    errors.push('Email is required');
  } else if (email.length > 255 || !EMAIL_REGEX.test(email)) {
    errors.push('Email format is invalid');
  }

  const phoneDigits = phone.replace(/\D/g, '');
  if (!phone) {
    errors.push('Phone is required');
  } else if (phoneDigits.length < 7 || phoneDigits.length > 15) {
    errors.push('Phone must contain between 7 and 15 digits');
  }

  if (errors.length > 0) {
    return {
      valid: false,
      error: {
        rowNumber,
        originalData: {
          name: rawRecord?.name ?? '',
          email: rawRecord?.email ?? '',
          phone: rawRecord?.phone ?? '',
        },
        errorMessage: errors.join('; '),
      },
    };
  }

  return {
    valid: true,
    data: {
      rowNumber,
      name,
      email,
      phone,
    },
  };
}

/**
 * Streams a CSV file row-by-row and invokes `onBatch` sequentially with at most
 * `batchSize` rows in memory at a time. Using `for await` guarantees natural
 * backpressure so large files (50k+ rows) stay within constant memory.
 */
async function parseCsvInBatches(filePath, { batchSize = 500, onBatch, shouldCancel } = {}) {
  const stream = fs.createReadStream(filePath);
  const parser = stream.pipe(
    parse({
      bom: true,
      columns: (header) => header.map(normalizeHeader),
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
      info: true,
    })
  );
  stream.on('error', (err) => parser.destroy(err));

  let batch = [];
  let totalSeen = 0;
  let cancelled = false;

  try {
    for await (const entry of parser) {
      totalSeen += 1;
      // entry.info.lines is the 1-based line number in the CSV file (header is line 1).
      const rowNumber = entry.info?.lines || totalSeen + 1;
      batch.push({ rowNumber, record: entry.record });

      if (batch.length >= batchSize) {
        if (shouldCancel && (await shouldCancel())) {
          cancelled = true;
          break;
        }
        await onBatch(batch, totalSeen);
        batch = [];
      }
    }

    if (!cancelled && batch.length > 0) {
      if (shouldCancel && (await shouldCancel())) {
        cancelled = true;
      } else {
        await onBatch(batch, totalSeen);
      }
    }
  } finally {
    stream.destroy();
  }

  return { totalSeen, cancelled };
}

async function generateErrorReportCsv(jobId, outputDir, prismaClient, { chunkSize = 1000 } = {}) {
  await fsp.mkdir(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `job-${jobId}-errors.csv`);
  const writeStream = fs.createWriteStream(filePath, { encoding: 'utf8' });

  const writeChunk = (text) =>
    new Promise((resolve, reject) => {
      if (writeStream.write(text)) {
        resolve();
      } else {
        writeStream.once('drain', resolve);
        writeStream.once('error', reject);
      }
    });

  try {
    await writeChunk('row_number,name,email,phone,error_message\n');

    let cursorId;
    while (true) {
      const errors = await prismaClient.jobError.findMany({
        where: { jobId },
        orderBy: { rowNumber: 'asc' },
        take: chunkSize,
        ...(cursorId ? { skip: 1, cursor: { id: cursorId } } : {}),
      });

      if (errors.length === 0) break;

      const lines = errors.map((entry) => {
        const data = entry.originalData || {};
        return [
          escapeCsvCell(entry.rowNumber),
          escapeCsvCell(data.name),
          escapeCsvCell(data.email),
          escapeCsvCell(data.phone),
          escapeCsvCell(entry.errorMessage),
        ].join(',');
      });

      await writeChunk(`${lines.join('\n')}\n`);
      cursorId = errors[errors.length - 1].id;

      if (errors.length < chunkSize) break;
    }

    await new Promise((resolve, reject) => {
      writeStream.end(() => resolve());
      writeStream.once('error', reject);
    });

    return filePath;
  } catch (err) {
    writeStream.destroy();
    throw err;
  }
}

module.exports = {
  REQUIRED_HEADERS,
  normalizeHeader,
  escapeCsvCell,
  readCsvHeaders,
  validateCsvHeader,
  countCsvDataRows,
  validateCustomerRow,
  parseCsvInBatches,
  generateErrorReportCsv,
};
