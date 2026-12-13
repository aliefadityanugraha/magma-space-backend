import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';

async function rateLimitPlugin(fastify) {
  await fastify.register(rateLimit, {
    global: true,
    max: 60,
    timeWindow: '1 minute',
    keyGenerator(request) {
      return request.user?.uid || request.ip;
    },
    errorResponseBuilder() {
      return {
        statusCode: 429,
        ok: false,
        code: 'RATE_LIMITED',
        message: 'Permintaan terlalu sering. Silakan coba beberapa saat lagi.'
      };
    }
  });
}

export default fp(rateLimitPlugin, { name: 'rate-limit-plugin' });
