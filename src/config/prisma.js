const { PrismaClient } = require('@prisma/client');
const env = require('./env');

let prismaInstance;

function getPrisma() {
  if (!prismaInstance) {
    prismaInstance = new PrismaClient({
      log: env.IS_PRODUCTION ? ['error', 'warn'] : ['error', 'warn'],
    });
  }
  return prismaInstance;
}

const prisma = getPrisma();

async function disconnectPrisma() {
  if (prismaInstance) {
    await prismaInstance.$disconnect();
  }
}

module.exports = { prisma, disconnectPrisma };
