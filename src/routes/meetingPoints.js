import {
  getMeetingPointsQuerySchema,
  syncHazardsContextSchema,
  upsertMeetingPointSchema,
  sanitizeText
} from '../schemas/evacuationSchema.js';
import {
  SOURCE_TYPE_VERIFIED,
  generateSafePointsOutsideHazard,
  loadActiveHazards,
  saveActiveHazards
} from '../services/magmaSafePointService.js';

async function loadVerifiedPoints(firebaseDb) {
  const snap = await firebaseDb.ref('meetingPoints').once('value');
  const rawPoints = snap.val() || {};

  return Object.values(rawPoints)
    .filter(Boolean)
    .map((point) => ({
      id: point.id,
      name: point.name,
      lat: point.lat,
      lng: point.lng,
      capacityStatus: point.capacityStatus,
      sourceType: SOURCE_TYPE_VERIFIED,
      notes: point.notes || '',
      updatedAt: point.updatedAt
    }));
}

export default async function meetingPointRoutes(fastify) {
  fastify.get(
    '/',
    {
      schema: getMeetingPointsQuerySchema
    },
    async (request, reply) => {
      const { status, includeMagmaEstimate = true, sourceType } = request.query;
      const verifiedItems = await loadVerifiedPoints(fastify.firebaseDb);

      let combined = [...verifiedItems];

      if (includeMagmaEstimate !== false) {
        const activeHazards = await loadActiveHazards(fastify.firebaseDb);
        const estimatedItems = generateSafePointsOutsideHazard(activeHazards, verifiedItems);
        combined = [...verifiedItems, ...estimatedItems];
      }

      const items = combined.filter((point) => {
        if (status && point.capacityStatus !== status) return false;
        if (sourceType && point.sourceType !== sourceType) return false;
        return true;
      });

      return reply.code(200).send({
        ok: true,
        items
      });
    }
  );

  /**
   * Menerima ringkasan bahaya aktif yang sudah dimiliki frontend Vue (dari cache MAGMA browser),
   * menyimpannya ke cache memori backend (TTL 30 menit) & /magmaHazardSnapshots,
   * lalu langsung mengembalikan daftar gabungan titik kumpul terverifikasi + estimasi luar radius.
   */
  fastify.post(
    '/hazards-context',
    {
      schema: syncHazardsContextSchema
    },
    async (request, reply) => {
      const saved = await saveActiveHazards(fastify.firebaseDb, request.body.hazards);
      const verifiedItems = await loadVerifiedPoints(fastify.firebaseDb);
      const estimatedItems = generateSafePointsOutsideHazard(saved.hazards, verifiedItems);

      return reply.code(200).send({
        ok: true,
        hazardsCount: saved.hazards.length,
        items: [...verifiedItems, ...estimatedItems]
      });
    }
  );

  fastify.post(
    '/',
    {
      preValidation: [fastify.authenticate],
      schema: upsertMeetingPointSchema
    },
    async (request, reply) => {
      const { uid } = request.user;
      const userProfile = await fastify.getUserProfile(uid);

      if (userProfile.role !== 'volunteer' && userProfile.role !== 'officer') {
        return reply.code(403).send({
          ok: false,
          code: 'FORBIDDEN',
          message: 'Hanya relawan atau petugas yang dapat menambahkan titik kumpul.'
        });
      }

      const name = sanitizeText(request.body.name);
      if (name.length < 3) {
        return reply.code(400).send({
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'Nama titik kumpul harus memiliki minimal 3 karakter setelah sanitasi.'
        });
      }

      const newRef = fastify.firebaseDb.ref('meetingPoints').push();
      const updatedAt = Date.now();
      const item = {
        id: newRef.key,
        name,
        lat: request.body.lat,
        lng: request.body.lng,
        capacityStatus: request.body.capacityStatus,
        sourceType: SOURCE_TYPE_VERIFIED,
        notes: sanitizeText(request.body.notes || ''),
        createdBy: uid,
        updatedAt
      };

      await newRef.set(item);

      return reply.code(200).send({
        ok: true,
        item: {
          id: item.id,
          name: item.name,
          lat: item.lat,
          lng: item.lng,
          capacityStatus: item.capacityStatus,
          sourceType: item.sourceType,
          notes: item.notes,
          updatedAt: item.updatedAt
        }
      });
    }
  );
}
