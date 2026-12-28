const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const {
  validateCsvHeader,
  countCsvDataRows,
  validateCustomerRow,
  parseCsvInBatches,
  generateErrorReportCsv,
  escapeCsvCell,
} = require('../../src/services/csv.service');

const sampleFixture = path.resolve(__dirname, '../fixtures/sample.csv');

describe('csv.service', () => {
  let tempDir;

  beforeEach(async () => {
    tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'dataflow-csv-test-'));
  });

  afterEach(async () => {
    await fsp.rm(tempDir, { recursive: true, force: true });
  });

  test('validates required headers case-insensitively and handles UTF-8 BOM', async () => {
    const filePath = path.join(tempDir, 'bom.csv');
    await fsp.writeFile(filePath, '\uFEFFName, EMAIL ,Phone,Extra\nJane Doe,jane@example.com,9876543210,ok\n');

    const headers = await validateCsvHeader(filePath);
    expect(headers).toEqual(['name', 'email', 'phone', 'extra']);
  });

  test('rejects empty CSV files', async () => {
    const filePath = path.join(tempDir, 'empty.csv');
    await fsp.writeFile(filePath, '');

    await expect(validateCsvHeader(filePath)).rejects.toMatchObject({
      code: 'EMPTY_CSV_FILE',
      statusCode: 400,
    });
  });

  test('rejects CSV files missing required columns', async () => {
    const filePath = path.join(tempDir, 'missing.csv');
    await fsp.writeFile(filePath, 'name,email\nJane,jane@example.com\n');

    await expect(validateCsvHeader(filePath)).rejects.toMatchObject({
      code: 'MISSING_CSV_COLUMNS',
      statusCode: 400,
    });
  });

  test('validates individual customer rows accurately', () => {
    const good = validateCustomerRow(
      { name: '  Asha Patel ', email: ' ASHA@EXAMPLE.COM ', phone: '+91-9876543210' },
      2
    );
    expect(good).toEqual({
      valid: true,
      data: {
        rowNumber: 2,
        name: 'Asha Patel',
        email: 'asha@example.com',
        phone: '+91-9876543210',
      },
    });

    const bad = validateCustomerRow({ name: 'A', email: 'not-an-email', phone: '123' }, 3);
    expect(bad.valid).toBe(false);
    expect(bad.error.rowNumber).toBe(3);
    expect(bad.error.errorMessage).toContain('Name must be at least 2 characters');
    expect(bad.error.errorMessage).toContain('Email format is invalid');
    expect(bad.error.errorMessage).toContain('Phone must contain between 7 and 15 digits');
  });

  test('streams fixture CSV in batches with accurate row numbers', async () => {
    const rowCount = await countCsvDataRows(sampleFixture);
    expect(rowCount).toBe(6);

    const batches = [];
    const result = await parseCsvInBatches(sampleFixture, {
      batchSize: 2,
      onBatch: async (batch) => {
        batches.push(batch);
      },
    });

    expect(result.cancelled).toBe(false);
    expect(result.totalSeen).toBe(6);
    expect(batches).toHaveLength(3);
    expect(batches[0][0].rowNumber).toBe(2);
    expect(batches[2][1].rowNumber).toBe(7);
  });

  test('stops streaming early when cancellation callback returns true', async () => {
    let seenBatches = 0;
    const result = await parseCsvInBatches(sampleFixture, {
      batchSize: 2,
      shouldCancel: async () => seenBatches >= 1,
      onBatch: async () => {
        seenBatches += 1;
      },
    });

    expect(result.cancelled).toBe(true);
    expect(seenBatches).toBe(1);
  });

  test('neutralizes CSV formula injection in error reports', async () => {
    expect(escapeCsvCell('=CMD("calc")')).toBe(`"'=CMD(""calc"")"`);
    expect(escapeCsvCell('+12345')).toBe("'+12345");
    expect(escapeCsvCell('safe value')).toBe('safe value');

    const mockPrisma = {
      jobError: {
        findMany: jest.fn().mockResolvedValueOnce([
          {
            id: 'err-1',
            rowNumber: 4,
            originalData: { name: '=1+1', email: 'bad', phone: '123' },
            errorMessage: 'Email format is invalid',
          },
        ]),
      },
    };

    const reportPath = await generateErrorReportCsv('job-123', tempDir, mockPrisma);
    const content = await fsp.readFile(reportPath, 'utf8');
    expect(content).toContain('row_number,name,email,phone,error_message');
    expect(content).toContain("4,'=1+1,bad,123,Email format is invalid");
  });

  test('streams 50,000 customer rows in batches with bounded heap growth', async () => {
    const largeFile = path.join(tempDir, 'customers-50k.csv');
    const writeStream = fs.createWriteStream(largeFile);
    writeStream.write('name,email,phone\n');

    const TOTAL_ROWS = 50000;
    const chunkSize = 1000;
    for (let start = 0; start < TOTAL_ROWS; start += chunkSize) {
      const lines = [];
      for (let i = start; i < start + chunkSize; i += 1) {
        if (i % 50 === 0) {
          lines.push(`User ${i},invalid-email-${i},98765${String(i).padStart(5, '0')}`);
        } else {
          lines.push(`User ${i},user${i}@example.com,98765${String(i).padStart(5, '0')}`);
        }
      }
      if (!writeStream.write(`${lines.join('\n')}\n`)) {
        await new Promise((resolve) => writeStream.once('drain', resolve));
      }
    }
    await new Promise((resolve) => writeStream.end(resolve));

    const beforeHeap = process.memoryUsage().heapUsed;
    let validCount = 0;
    let invalidCount = 0;
    let maxBatchObserved = 0;
    let peakHeapDelta = 0;

    const result = await parseCsvInBatches(largeFile, {
      batchSize: 500,
      onBatch: async (batch) => {
        maxBatchObserved = Math.max(maxBatchObserved, batch.length);
        for (const item of batch) {
          if (validateCustomerRow(item.record, item.rowNumber).valid) {
            validCount += 1;
          } else {
            invalidCount += 1;
          }
        }
        const delta = process.memoryUsage().heapUsed - beforeHeap;
        if (delta > peakHeapDelta) peakHeapDelta = delta;
      },
    });

    expect(result.totalSeen).toBe(TOTAL_ROWS);
    expect(maxBatchObserved).toBe(500);
    expect(invalidCount).toBe(1000);
    expect(validCount).toBe(49000);
    // Streaming should stay well under 100 MB heap delta even for 50k rows.
    expect(peakHeapDelta).toBeLessThan(100 * 1024 * 1024);
  }, 30000);
});
