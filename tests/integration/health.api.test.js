const request = require('supertest');
const { createApp } = require('../../src/app');

describe('Health & Docs API', () => {
  const app = createApp();

  test('GET /api/v1/health returns 200 ok with service metadata and request ID', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-request-id']).toBeTruthy();
    expect(res.body).toMatchObject({
      status: 'ok',
      service: 'DataFlow',
    });
    expect(typeof res.body.uptimeSeconds).toBe('number');
    expect(res.body.timestamp).toBeTruthy();
  });

  test('GET /api/docs.json serves valid OpenAPI 3.0 spec', async () => {
    const res = await request(app).get('/api/docs.json');

    expect(res.statusCode).toBe(200);
    expect(res.body.openapi).toBe('3.0.3');
    expect(res.body.paths['/auth/register']).toBeDefined();
    expect(res.body.paths['/auth/login']).toBeDefined();
    expect(res.body.paths['/jobs']).toBeDefined();
    expect(res.body.paths['/jobs/{id}/retry']).toBeDefined();
    expect(res.body.paths['/jobs/{id}/report']).toBeDefined();
  });

  test('unknown routes return standardized 404 JSON error', async () => {
    const res = await request(app).get('/api/v1/does-not-exist');

    expect(res.statusCode).toBe(404);
    expect(res.body.error).toMatchObject({
      code: 'ROUTE_NOT_FOUND',
    });
    expect(res.body.error.requestId).toBeTruthy();
  });
});
