const jwt = require('jsonwebtoken');
const env = require('../../src/config/env');
const { registerUser, loginUser, getCurrentUser } = require('../../src/services/auth.service');

describe('auth.service', () => {
  test('registers user, hashes password, returns public user + valid JWT', async () => {
    let createdData;
    const prismaMock = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn(async ({ data }) => {
          createdData = data;
          return {
            id: '11111111-1111-4111-8111-111111111111',
            name: data.name,
            email: data.email,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        }),
      },
    };

    const result = await registerUser(
      { name: 'Asha Patel', email: 'ASHA@Example.com', password: 'StrongPassword123!' },
      { prismaClient: prismaMock }
    );

    expect(createdData.email).toBe('asha@example.com');
    expect(createdData.passwordHash).not.toBe('StrongPassword123!');
    expect(result.user.passwordHash).toBeUndefined();

    const decoded = jwt.verify(result.token, env.JWT_SECRET);
    expect(decoded.sub).toBe(result.user.id);
    expect(decoded.email).toBe('asha@example.com');
  });

  test('rejects duplicate registration email with 409', async () => {
    const prismaMock = {
      user: {
        findUnique: jest.fn().mockResolvedValue({ id: 'existing-id' }),
      },
    };

    await expect(
      registerUser(
        { name: 'Asha', email: 'asha@example.com', password: 'Password123!' },
        { prismaClient: prismaMock }
      )
    ).rejects.toMatchObject({
      statusCode: 409,
      code: 'EMAIL_ALREADY_EXISTS',
    });
  });

  test('verifies password on login and rejects invalid password', async () => {
    const bcrypt = require('bcryptjs');
    const passwordHash = await bcrypt.hash('CorrectPass123!', 4);

    const prismaMock = {
      user: {
        findUnique: jest.fn().mockResolvedValue({
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Asha',
          email: 'asha@example.com',
          passwordHash,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
    };

    const ok = await loginUser(
      { email: 'asha@example.com', password: 'CorrectPass123!' },
      { prismaClient: prismaMock }
    );
    expect(ok.token).toBeTruthy();
    expect(ok.user.passwordHash).toBeUndefined();

    await expect(
      loginUser(
        { email: 'asha@example.com', password: 'WrongPassword!' },
        { prismaClient: prismaMock }
      )
    ).rejects.toMatchObject({
      statusCode: 401,
      code: 'INVALID_CREDENTIALS',
    });
  });

  test('getCurrentUser throws 404 when user does not exist', async () => {
    const prismaMock = {
      user: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };

    await expect(getCurrentUser('missing-id', { prismaClient: prismaMock })).rejects.toMatchObject({
      statusCode: 404,
      code: 'USER_NOT_FOUND',
    });
  });
});
