const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const env = require('../config/env');
const { prisma } = require('../config/prisma');
const AppError = require('../utils/AppError');

const PUBLIC_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  createdAt: true,
  updatedAt: true,
};

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
    },
    env.JWT_SECRET,
    {
      expiresIn: env.JWT_EXPIRES_IN,
    }
  );
}

async function registerUser({ name, email, password }, { prismaClient = prisma } = {}) {
  const normalizedEmail = email.trim().toLowerCase();

  const existing = await prismaClient.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });

  if (existing) {
    throw new AppError('An account with this email already exists.', 409, 'EMAIL_ALREADY_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);

  const user = await prismaClient.user.create({
    data: {
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
    },
    select: PUBLIC_USER_SELECT,
  });

  const token = signAccessToken(user);

  return { user, token };
}

async function loginUser({ email, password }, { prismaClient = prisma } = {}) {
  const normalizedEmail = email.trim().toLowerCase();

  const userRecord = await prismaClient.user.findUnique({
    where: { email: normalizedEmail },
  });

  if (!userRecord) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const isPasswordValid = await bcrypt.compare(password, userRecord.passwordHash);
  if (!isPasswordValid) {
    throw new AppError('Invalid email or password.', 401, 'INVALID_CREDENTIALS');
  }

  const user = {
    id: userRecord.id,
    name: userRecord.name,
    email: userRecord.email,
    createdAt: userRecord.createdAt,
    updatedAt: userRecord.updatedAt,
  };

  const token = signAccessToken(user);

  return { user, token };
}

async function getCurrentUser(userId, { prismaClient = prisma } = {}) {
  const user = await prismaClient.user.findUnique({
    where: { id: userId },
    select: PUBLIC_USER_SELECT,
  });

  if (!user) {
    throw new AppError('User not found.', 404, 'USER_NOT_FOUND');
  }

  return user;
}

module.exports = {
  PUBLIC_USER_SELECT,
  signAccessToken,
  registerUser,
  loginUser,
  getCurrentUser,
};
