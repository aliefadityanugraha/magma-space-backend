import { randomInt } from 'node:crypto';
import {
  createFamilyCircleSchema,
  familyCircleCodeSchema
} from '../schemas/evacuationSchema.js';

// Tanpa karakter yang mudah tertukar (0/O, 1/I/L) agar mudah dibagikan lisan.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const MAX_GENERATE_ATTEMPTS = 5;

export function generateCircleCode(length = CODE_LENGTH) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

export function normalizeCircleCode(code) {
  return String(code || '').trim().toUpperCase();
}

export function isCircleActive(circle, now = Date.now()) {
  return Boolean(
    circle &&
      circle.active === true &&
      typeof circle.expiresAt === 'number' &&
      circle.expiresAt > now
  );
}

function countMembers(circle) {
  return Object.values(circle?.members || {}).filter((v) => v === true).length;
}

function toPublicCircle(circleCode, circle) {
  return {
    circleCode,
    ownerUid: circle.ownerUid,
    active: circle.active === true,
    expiresAt: circle.expiresAt,
    memberCount: countMembers(circle)
  };
}

function forbiddenCircle(reply) {
  return reply.code(403).send({
    ok: false,
    code: 'FORBIDDEN',
    message: 'Kode lingkar keluarga tidak valid atau sudah kedaluwarsa.'
  });
}

export default async function familyCircleRoutes(fastify) {
  const ttlHours = Number(process.env.FAMILY_CIRCLE_TTL_HOURS) || 24;
  const ttlMs = Math.max(1, ttlHours) * 60 * 60 * 1000;

  fastify.post(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: createFamilyCircleSchema
    },
    async (request, reply) => {
      const { uid } = request.user;

      let circleCode = null;
      for (let attempt = 0; attempt < MAX_GENERATE_ATTEMPTS; attempt += 1) {
        const candidate = generateCircleCode();
        const existing = await fastify.firebaseDb
          .ref(`familyCircles/${candidate}`)
          .once('value');
        if (!existing.val()) {
          circleCode = candidate;
          break;
        }
      }

      if (!circleCode) {
        return reply.code(500).send({
          ok: false,
          code: 'INTERNAL_ERROR',
          message: 'Gagal membuat kode lingkar keluarga unik. Silakan coba lagi.'
        });
      }

      const now = Date.now();
      const circle = {
        ownerUid: uid,
        active: true,
        createdAt: now,
        expiresAt: now + ttlMs,
        members: { [uid]: true }
      };

      await fastify.firebaseDb.ref(`familyCircles/${circleCode}`).set(circle);

      return reply.code(200).send({
        ok: true,
        circle: toPublicCircle(circleCode, circle)
      });
    }
  );

  fastify.post(
    '/join',
    {
      preValidation: [fastify.authenticate],
      schema: familyCircleCodeSchema,
      config: {
        // Batasi percobaan menebak kode.
        rateLimit: {
          max: 10,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => {
      const { uid } = request.user;
      const circleCode = normalizeCircleCode(request.body.circleCode);
      const circleRef = fastify.firebaseDb.ref(`familyCircles/${circleCode}`);
      const circle = (await circleRef.once('value')).val();

      if (!isCircleActive(circle)) {
        return forbiddenCircle(reply);
      }

      if (circle.members?.[uid] !== true) {
        await fastify.firebaseDb.ref(`familyCircles/${circleCode}/members/${uid}`).set(true);
        circle.members = { ...(circle.members || {}), [uid]: true };
      }

      return reply.code(200).send({
        ok: true,
        circle: toPublicCircle(circleCode, circle)
      });
    }
  );

  fastify.post(
    '/revoke',
    {
      preValidation: [fastify.authenticate],
      schema: familyCircleCodeSchema
    },
    async (request, reply) => {
      const { uid } = request.user;
      const circleCode = normalizeCircleCode(request.body.circleCode);
      const circleRef = fastify.firebaseDb.ref(`familyCircles/${circleCode}`);
      const circle = (await circleRef.once('value')).val();

      if (!circle) {
        return forbiddenCircle(reply);
      }

      if (circle.ownerUid !== uid) {
        return reply.code(403).send({
          ok: false,
          code: 'FORBIDDEN',
          message: 'Hanya pembuat lingkar keluarga yang dapat mencabut kode ini.'
        });
      }

      const revokedAt = Date.now();
      await circleRef.update({ active: false, revokedAt });

      return reply.code(200).send({
        ok: true,
        circleCode,
        active: false,
        revokedAt
      });
    }
  );
}
