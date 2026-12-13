import Fastify from 'fastify';
import helmet from '@fastify/helmet';

import corsPlugin from './plugins/cors.js';
import rateLimitPlugin from './plugins/rateLimit.js';
import firebasePlugin from './plugins/firebase.js';
import authRoutes from './routes/auth.js';
import locationRoutes from './routes/locations.js';
import meetingPointRoutes from './routes/meetingPoints.js';
import familyCircleRoutes from './routes/familyCircles.js';
import { startCleanupJob } from './jobs/cleanupExpired.js';

const STATUS_CODE_MAP = {
  400: 'VALIDATION_ERROR',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR'
};

export async function buildApp(options = {}) {
  const fastify = Fastify({
    logger: options.logger ?? {
      level: process.env.NODE_ENV === 'production' ? 'info' : 'debug'
    }
  });

  await fastify.register(helmet);
  await fastify.register(corsPlugin);
  await fastify.register(rateLimitPlugin);
  await fastify.register(firebasePlugin);

  fastify.setErrorHandler((error, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: error.message
      });
    }

    const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    const code = STATUS_CODE_MAP[statusCode] || 'INTERNAL_ERROR';

    if (statusCode >= 500) {
      request.log.error({ err: error }, 'Unhandled server error');
    }

    return reply.code(statusCode).send({
      ok: false,
      code,
      message:
        statusCode >= 500 && process.env.NODE_ENV === 'production'
          ? 'Terjadi kesalahan internal pada server.'
          : error.message
    });
  });

  fastify.get('/health', async () => ({
    ok: true,
    status: 'healthy',
    timestamp: Date.now()
  }));

  await fastify.register(authRoutes, { prefix: '/api/v1/auth' });
  await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });
  await fastify.register(meetingPointRoutes, { prefix: '/api/v1/meeting-points' });
  await fastify.register(familyCircleRoutes, { prefix: '/api/v1/family-circles' });

  const stopCleanupJob = startCleanupJob(fastify.firebaseDb, fastify.log);
  fastify.addHook('onClose', async () => {
    stopCleanupJob();
  });

  return fastify;
}
