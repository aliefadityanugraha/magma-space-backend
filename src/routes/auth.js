import {
  registerProfileSchema,
  sessionVerifySchema,
  sanitizeText
} from '../schemas/evacuationSchema.js';

export default async function authRoutes(fastify) {
  fastify.post(
    '/register-profile',
    {
      preValidation: [fastify.authenticate],
      schema: registerProfileSchema
    },
    async (request, reply) => {
      const { uid } = request.user;
      const displayName = sanitizeText(request.body.displayName);

      if (displayName.length < 2) {
        return reply.code(400).send({
          ok: false,
          code: 'VALIDATION_ERROR',
          message: 'displayName harus memiliki minimal 2 karakter setelah sanitasi.'
        });
      }

      const userRef = fastify.firebaseDb.ref(`users/${uid}`);
      const existingSnap = await userRef.once('value');
      const existingUser = existingSnap.val();

      if (existingUser) {
        return reply.code(200).send({
          ok: true,
          user: {
            uid: existingUser.uid || uid,
            displayName: existingUser.displayName,
            role: existingUser.role || 'citizen',
            createdAt: existingUser.createdAt
          }
        });
      }

      const role = request.body.role || 'citizen';
      const userProfile = {
        uid,
        displayName,
        role,
        createdAt: Date.now()
      };

      await userRef.set(userProfile);

      return reply.code(200).send({
        ok: true,
        user: userProfile
      });
    }
  );

  fastify.post(
    '/session-verify',
    {
      preValidation: [fastify.authenticate],
      schema: sessionVerifySchema
    },
    async (request, reply) => {
      const { uid } = request.user;
      const [user, locationSnap] = await Promise.all([
        fastify.getUserProfile(uid),
        fastify.firebaseDb.ref(`activeLocations/${uid}`).once('value')
      ]);

      const locationData = locationSnap.val();
      const now = Date.now();
      const activeSharing = Boolean(
        locationData &&
          typeof locationData.expiresAt === 'number' &&
          locationData.expiresAt > now
      );

      return reply.code(200).send({
        ok: true,
        user: {
          uid: user.uid,
          displayName: user.displayName,
          role: user.role
        },
        activeSharing
      });
    }
  );
}
