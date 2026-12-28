FROM node:22-alpine AS base

WORKDIR /app

# Install production dependencies first for better layer caching.
COPY package.json package-lock.json* ./
COPY prisma ./prisma/

RUN npm ci --omit=dev && npx prisma generate

COPY src ./src/

# Ensure runtime storage directories exist and run as non-root user.
RUN mkdir -p /app/uploads /app/reports && chown -R node:node /app
USER node

ENV NODE_ENV=production
EXPOSE 3000

CMD ["node", "src/server.js"]
