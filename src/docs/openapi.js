const openapiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'DataFlow API',
    version: '1.0.0',
    description:
      'Reliable asynchronous CSV background job processing platform built with Node.js, Express, PostgreSQL, Prisma, Redis, and BullMQ.',
  },
  servers: [
    { url: '/api/v1', description: 'API v1 base path' },
  ],
  tags: [
    { name: 'Health', description: 'Service and dependency health checks' },
    { name: 'Authentication', description: 'User registration, login, and session profile' },
    { name: 'Jobs', description: 'CSV upload, job tracking, retries, cancellation, and error reports' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
    schemas: {
      ErrorResponse: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Validation failed.' },
              requestId: { type: 'string', format: 'uuid' },
              details: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', example: 'Asha Patel' },
          email: { type: 'string', format: 'email', example: 'asha@company.com' },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      AuthResponse: {
        type: 'object',
        properties: {
          user: { $ref: '#/components/schemas/User' },
          token: { type: 'string', description: 'Signed JWT access token' },
        },
      },
      Job: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          originalFileName: { type: 'string', example: 'customers-50k.csv' },
          fileSize: { type: 'integer', example: 2457600 },
          status: {
            type: 'string',
            enum: ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'],
          },
          priority: {
            type: 'string',
            enum: ['LOW', 'NORMAL', 'HIGH'],
          },
          totalRecords: { type: 'integer', example: 50000 },
          processedRecords: { type: 'integer', example: 50000 },
          successfulRecords: { type: 'integer', example: 49820 },
          failedRecords: { type: 'integer', example: 180 },
          progress: { type: 'integer', minimum: 0, maximum: 100, example: 100 },
          attempts: { type: 'integer', example: 1 },
          maxAttempts: { type: 'integer', example: 3 },
          lastError: { type: 'string', nullable: true },
          hasErrorReport: { type: 'boolean', example: true },
          idempotencyKey: { type: 'string', nullable: true },
          cancelRequested: { type: 'boolean', example: false },
          startedAt: { type: 'string', format: 'date-time', nullable: true },
          completedAt: { type: 'string', format: 'date-time', nullable: true },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      Pagination: {
        type: 'object',
        properties: {
          page: { type: 'integer', example: 1 },
          limit: { type: 'integer', example: 10 },
          total: { type: 'integer', example: 42 },
          totalPages: { type: 'integer', example: 5 },
        },
      },
    },
  },
  paths: {
    '/health': {
      get: {
        tags: ['Health'],
        summary: 'Check API health (and optionally PostgreSQL + Redis)',
        parameters: [
          {
            name: 'deep',
            in: 'query',
            schema: { type: 'boolean', default: false },
            description: 'Set true to verify PostgreSQL and Redis connectivity.',
          },
        ],
        responses: {
          200: { description: 'Service is healthy' },
          503: { description: 'One or more dependencies are degraded' },
        },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Authentication'],
        summary: 'Register a new user account',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'email', 'password'],
                properties: {
                  name: { type: 'string', minLength: 2, maxLength: 100 },
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string', minLength: 8, maxLength: 128 },
                },
              },
            },
          },
        },
        responses: {
          201: {
            description: 'User registered',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } },
          },
          400: { description: 'Validation error' },
          409: { description: 'Email already exists' },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Authentication'],
        summary: 'Authenticate and receive a JWT token',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['email', 'password'],
                properties: {
                  email: { type: 'string', format: 'email' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: {
            description: 'Authenticated',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AuthResponse' } } },
          },
          401: { description: 'Invalid credentials' },
        },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Authentication'],
        summary: 'Fetch current authenticated user profile',
        security: [{ bearerAuth: [] }],
        responses: {
          200: {
            description: 'Current user',
            content: {
              'application/json': {
                schema: { type: 'object', properties: { user: { $ref: '#/components/schemas/User' } } },
              },
            },
          },
          401: { description: 'Unauthorized' },
        },
      },
    },
    '/jobs': {
      post: {
        tags: ['Jobs'],
        summary: 'Upload a CSV file and enqueue a background processing job',
        security: [{ bearerAuth: [] }],
        parameters: [
          {
            name: 'Idempotency-Key',
            in: 'header',
            required: false,
            schema: { type: 'string' },
            description: 'Optional key to prevent duplicate job creation on client retries.',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                required: ['file'],
                properties: {
                  file: { type: 'string', format: 'binary', description: 'CSV file with headers: name, email, phone' },
                  priority: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH'], default: 'NORMAL' },
                  idempotencyKey: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          202: { description: 'Upload accepted and job queued' },
          200: { description: 'Duplicate request deduplicated; returned existing job' },
          400: { description: 'Missing/invalid CSV file or headers' },
          413: { description: 'File exceeds maximum allowed size' },
        },
      },
      get: {
        tags: ['Jobs'],
        summary: 'List jobs owned by the current user',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 10, maximum: 100 } },
          { name: 'status', in: 'query', schema: { type: 'string', enum: ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'] } },
          { name: 'priority', in: 'query', schema: { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH'] } },
        ],
        responses: {
          200: { description: 'Paginated job list' },
        },
      },
    },
    '/jobs/{id}': {
      get: {
        tags: ['Jobs'],
        summary: 'Retrieve details and progress for a specific job',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: { description: 'Job details' },
          403: { description: 'Forbidden' },
          404: { description: 'Job not found' },
        },
      },
      delete: {
        tags: ['Jobs'],
        summary: 'Delete a job and its associated files/records',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          204: { description: 'Deleted' },
          409: { description: 'Cannot delete while actively processing' },
        },
      },
    },
    '/jobs/{id}/errors': {
      get: {
        tags: ['Jobs'],
        summary: 'List paginated row validation errors for a job',
        security: [{ bearerAuth: [] }],
        parameters: [
          { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
          { name: 'page', in: 'query', schema: { type: 'integer', default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', default: 25, maximum: 200 } },
        ],
        responses: {
          200: { description: 'Paginated row errors' },
        },
      },
    },
    '/jobs/{id}/report': {
      get: {
        tags: ['Jobs'],
        summary: 'Download the generated CSV error report for a job',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: {
            description: 'CSV error report file download',
            content: { 'text/csv': { schema: { type: 'string' } } },
          },
          404: { description: 'No error report available' },
        },
      },
    },
    '/jobs/{id}/retry': {
      post: {
        tags: ['Jobs'],
        summary: 'Safely re-queue a FAILED or CANCELLED job',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          202: { description: 'Job re-queued' },
          409: { description: 'Job is not retryable in its current status' },
        },
      },
    },
    '/jobs/{id}/cancel': {
      post: {
        tags: ['Jobs'],
        summary: 'Cancel a QUEUED or PROCESSING job',
        security: [{ bearerAuth: [] }],
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
        responses: {
          200: { description: 'Cancelled or cancellation requested' },
          409: { description: 'Job cannot be cancelled in its current status' },
        },
      },
    },
  },
};

module.exports = openapiSpec;
