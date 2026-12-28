const {
  publishOutboxEvent,
  processPendingOutboxEvents,
} = require('../../src/services/outbox.service');

describe('outbox.service', () => {
  test('marks event PUBLISHED after enqueue succeeds', async () => {
    const updateMock = jest.fn().mockResolvedValue({});
    const enqueueMock = jest.fn().mockResolvedValue({ id: 'bull-1' });

    const result = await publishOutboxEvent(
      {
        id: 'evt-1',
        aggregateId: 'job-1',
        payload: { jobId: 'job-1', priority: 'HIGH', queueJobId: 'csv-job-job-1-initial' },
        attempts: 0,
        maxAttempts: 5,
      },
      {
        prismaClient: { outboxEvent: { update: updateMock } },
        enqueueFn: enqueueMock,
      }
    );

    expect(result.published).toBe(true);
    expect(enqueueMock).toHaveBeenCalledWith({
      jobId: 'job-1',
      priority: 'HIGH',
      queueJobId: 'csv-job-job-1-initial',
    });
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'evt-1' },
        data: expect.objectContaining({ status: 'PUBLISHED' }),
      })
    );
  });

  test('schedules exponential backoff when enqueue fails and marks FAILED when exhausted', async () => {
    const updateMock = jest.fn().mockResolvedValue({});
    const failingEnqueue = jest.fn().mockRejectedValue(new Error('Redis down'));

    await publishOutboxEvent(
      {
        id: 'evt-2',
        aggregateId: 'job-2',
        payload: { jobId: 'job-2' },
        attempts: 1,
        maxAttempts: 3,
      },
      {
        prismaClient: { outboxEvent: { update: updateMock } },
        enqueueFn: failingEnqueue,
      }
    );

    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'PENDING',
          attempts: 2,
          lastError: 'Redis down',
        }),
      })
    );

    await publishOutboxEvent(
      {
        id: 'evt-2',
        aggregateId: 'job-2',
        payload: { jobId: 'job-2' },
        attempts: 2,
        maxAttempts: 3,
      },
      {
        prismaClient: { outboxEvent: { update: updateMock } },
        enqueueFn: failingEnqueue,
      }
    );

    expect(updateMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'FAILED',
          attempts: 3,
        }),
      })
    );
  });

  test('processPendingOutboxEvents processes batch and reports summary', async () => {
    const prismaMock = {
      outboxEvent: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'e1', aggregateId: 'j1', payload: { jobId: 'j1' }, attempts: 0, maxAttempts: 5 },
          { id: 'e2', aggregateId: 'j2', payload: { jobId: 'j2' }, attempts: 0, maxAttempts: 5 },
        ]),
        update: jest.fn().mockResolvedValue({}),
      },
    };
    const enqueueFn = jest
      .fn()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('timeout'));

    const summary = await processPendingOutboxEvents({
      prismaClient: prismaMock,
      enqueueFn,
    });

    expect(summary).toEqual({ scanned: 2, published: 1, failed: 1 });
  });
});
