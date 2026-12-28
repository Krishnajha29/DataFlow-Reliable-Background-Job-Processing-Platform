const request = require('supertest');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

jest.mock('../../src/config/prisma', () => {
  const userStore = {
    findUnique: jest.fn(),
    create: jest.fn(),
  };
  return {
    prisma: {
      user: userStore,
      job: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
      },
      jobError: {
        findMany: jest.fn(),
        count: jest.fn(),
      },
      outboxEvent: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(),
      $queryRaw: jest.fn(),
    },
    disconnectPrisma: jest.fn(),
  };
});

const env = require('../../src/config/env');
const { prisma } = require('../../src/config/prisma');
const { createApp } = require('../../src/app');

describe('Auth API integration tests', () => {
  const app = createApp();
  const sampleUser = {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    name: 'Asha Patel',
    email: 'asha@example.com',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  test('POST /api/v1/auth/register creates user and returns 201 + JWT', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);
    prisma.user.create.mockResolvedValueOnce(sampleUser);

    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'Asha Patel',
      email: 'asha@example.com',
      password: 'StrongPassword123!',
    });

    expect(res.statusCode).toBe(201);
    expect(res.body.user.email).toBe('asha@example.com');
    expect(res.body.user.passwordHash).toBeUndefined();
    expect(res.body.token).toBeTruthy();
  });

  test('POST /api/v1/auth/register rejects weak password and invalid email', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({
      name: 'A',
      email: 'bad-email',
      password: '123',
    });

    expect(res.statusCode).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(res.body.error.details)).toBe(true);
  });

  test('POST /api/v1/auth/login returns 200 + token for valid credentials', async () => {
    const hash = await bcrypt.hash('StrongPassword123!', 4);
    prisma.user.findUnique.mockResolvedValueOnce({ ...sampleUser, passwordHash: hash });

    const res = await request(app).post('/api/v1/auth/login').send({
      email: 'asha@example.com',
      password: 'StrongPassword123!',
    });

    expect(res.statusCode).toBe(200);
    expect(res.body.token).toBeTruthy();
  });

  test('GET /api/v1/auth/me requires Bearer token', async () => {
    const unauth = await request(app).get('/api/v1/auth/me');
    expect(unauth.statusCode).toBe(401);

    const token = jwt.sign({ sub: sampleUser.id, email: sampleUser.email }, env.JWT_SECRET);
    prisma.user.findUnique
      .mockResolvedValueOnce(sampleUser) // middleware lookup
      .mockResolvedValueOnce(sampleUser); // controller lookup

    const ok = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(ok.statusCode).toBe(200);
    expect(ok.body.user.id).toBe(sampleUser.id);
  });
});
