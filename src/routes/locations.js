import {
  upsertLocationSchema,
  getLocationsQuerySchema,
  publicZonesQuerySchema,
  markSafeSchema,
  sanitizeText
} from '../schemas/evacuationSchema.js';
import { recalculateZoneAggregates } from '../jobs/cleanupExpired.js';
import { isCircleActive, normalizeCircleCode } from './familyCircles.js';

export default async function locationRoutes(fastify) {
  const ttlHours = Number(process.env.LOCATION_TTL_HOURS) || 24;
  const ttlMs = Math.max(1, ttlHours) * 60 * 60 * 1000;

  fastify.post(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: upsertLocationSchema,
      config: {
        rateLimit: {
          max: 8,
          timeWindow: '1 minute',
          keyGenerator(request) {
            return request.user?.uid || request.ip;
          }
        }
      }
    },
    async (request, reply) => {
      const { uid } = request.user;
      const { consentGiven, lat, lng, accuracy, status, note } = request.body;
      const zoneKey = request.body.zoneKey || 'umum';

      if (consentGiven !== true) {
        return reply.code(400).send({
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'Persetujuan eksplisit (consentGiven: true) wajib diberikan.'
        });
      }

      const userProfile = await fastify.getUserProfile(uid);
      const updatedAt = Date.now();
      const expiresAt = updatedAt + ttlMs;

      const payload = {
        uid,
        displayName: userProfile.displayName,
        role: userProfile.role,
        lat,
        lng,
        accuracy,
        status,
        note: sanitizeText(note || ''),
        zoneKey,
        consentGiven: true,
        updatedAt,
        expiresAt
      };

      await fastify.firebaseDb.ref(`activeLocations/${uid}`).set(payload);
      await recalculateZoneAggregates(fastify.firebaseDb);

      return reply.code(200).send({
        ok: true,
        updatedAt,
        expiresAt
      });
    }
  );

  fastify.get(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: getLocationsQuerySchema
    },
    async (request, reply) => {
      const { uid } = request.user;
      const scope = request.query.scope || 'family';
      const circleCode = request.query.circleCode
        ? normalizeCircleCode(request.query.circleCode)
        : null;
      const now = Date.now();

      let allowedMemberUids = null;

      if (scope === 'responders') {
        const userProfile = await fastify.getUserProfile(uid);

        if (userProfile.role !== 'volunteer' && userProfile.role !== 'officer') {
          return reply.code(403).send({
            ok: false,
            code: 'FORBIDDEN',
            message: 'Akses scope=responders hanya diizinkan untuk relawan atau petugas.'
          });
        }
      } else {
        if (!circleCode) {
          return reply.code(400).send({
            ok: false,
            code: 'VALIDATION_ERROR',
            message: 'Parameter circleCode wajib diisi ketika scope=family.'
          });
        }

        const circleSnap = await fastify.firebaseDb
          .ref(`familyCircles/${circleCode}`)
          .once('value');
        const circle = circleSnap.val();

        const isMember =
          isCircleActive(circle, now) &&
          (circle.ownerUid === uid || circle.members?.[uid] === true);

        if (!isMember) {
          return reply.code(403).send({
            ok: false,
            code: 'FORBIDDEN',
            message: 'Kode lingkar keluarga tidak valid, kedaluwarsa, atau Anda bukan anggota.'
          });
        }

        allowedMemberUids = new Set(
          Object.entries(circle.members || {})
            .filter(([, enabled]) => enabled === true)
            .map(([memberUid]) => memberUid)
        );
        if (circle.ownerUid) {
          allowedMemberUids.add(circle.ownerUid);
        }
      }

      const locationsSnap = await fastify.firebaseDb.ref('activeLocations').once('value');
      const rawLocations = locationsSnap.val() || {};

      const items = Object.values(rawLocations)
        .filter((loc) => {
          if (!loc || typeof loc.expiresAt !== 'number' || loc.expiresAt <= now) {
            return false;
          }
          if (allowedMemberUids && !allowedMemberUids.has(loc.uid)) {
            return false;
          }
          return true;
        })
        .sort((a, b) => {
          // Prioritize SOS entries for responders
          if (a.status === 'SOS' && b.status !== 'SOS') return -1;
          if (a.status !== 'SOS' && b.status === 'SOS') return 1;
          return (b.updatedAt || 0) - (a.updatedAt || 0);
        })
        .map((loc) => ({
          uid: loc.uid,
          displayName: loc.displayName,
          role: loc.role,
          lat: loc.lat,
          lng: loc.lng,
          accuracy: loc.accuracy,
          status: loc.status,
          note: loc.note || '',
          updatedAt: loc.updatedAt,
          expiresAt: loc.expiresAt
        }));

      return reply.code(200).send({
        ok: true,
        count: items.length,
        items
      });
    }
  );

  fastify.get(
    '/public-zones',
    {
      schema: publicZonesQuerySchema
    },
    async (request, reply) => {
      const { zoneKey } = request.query;

      if (zoneKey) {
        const zoneSnap = await fastify.firebaseDb
          .ref(`publicZoneAggregates/${zoneKey}`)
          .once('value');
        const zone = zoneSnap.val();

        return reply.code(200).send({
          ok: true,
          zones: zone
            ? [
                {
                  zoneKey: zone.zoneKey,
                  zoneName: zone.zoneName,
                  activeCount: zone.activeCount || 0,
                  sosCount: zone.sosCount || 0,
                  updatedAt: zone.updatedAt
                }
              ]
            : []
        });
      }

      const zonesSnap = await fastify.firebaseDb.ref('publicZoneAggregates').once('value');
      const rawZones = zonesSnap.val() || {};

      const zones = Object.values(rawZones).map((zone) => ({
        zoneKey: zone.zoneKey,
        zoneName: zone.zoneName,
        activeCount: zone.activeCount || 0,
        sosCount: zone.sosCount || 0,
        updatedAt: zone.updatedAt
      }));

      return reply.code(200).send({
        ok: true,
        zones
      });
    }
  );

  fastify.post(
    '/safe',
    {
      preValidation: [fastify.authenticate],
      schema: markSafeSchema
    },
    async (request, reply) => {
      const { uid } = request.user;
      const clearedAt = Date.now();

      await fastify.firebaseDb.ref(`activeLocations/${uid}`).set(null);
      await recalculateZoneAggregates(fastify.firebaseDb);

      return reply.code(200).send({
        ok: true,
        sharingActive: false,
        clearedAt
      });
    }
  );
}
