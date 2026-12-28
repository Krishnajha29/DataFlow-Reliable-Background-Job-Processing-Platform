const { mapPriorityToBullMq, enqueueCsvJob } = require('../../src/queues/csvQueue');

describe('csvQueue', () => {
  test('maps domain priorities to BullMQ numeric values (lower = higher priority)', () => {
    expect(mapPriorityToBullMq('HIGH')).toBeLessThan(mapPriorityToBullMq('NORMAL'));
    expect(mapPriorityToBullMq('NORMAL')).toBeLessThan(mapPriorityToBullMq('LOW'));
    expect(mapPriorityToBullMq('UNKNOWN')).toBe(mapPriorityToBullMq('NORMAL'));
  });

  test('enqueues job with deterministic jobId and priority', async () => {
    const fakeQueue = { add: jest.fn().mockResolvedValue({ id: 'csv-job-abc' }) };

    await enqueueCsvJob(
      { jobId: 'abc', priority: 'HIGH', queueJobId: 'csv-job-abc-initial' },
      fakeQueue
    );

    expect(fakeQueue.add).toHaveBeenCalledWith(
      'process-csv',
      { jobId: 'abc' },
      { jobId: 'csv-job-abc-initial', priority: 1 }
    );
  });
});
