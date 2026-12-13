import fp from 'fastify-plugin';
import { initializeApp, cert, getApps, getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getDatabase } from 'firebase-admin/database';

async function firebasePlugin(fastify) {
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  const databaseURL = process.env.FIREBASE_DATABASE_URL;

  if (!projectId || !clientEmail || !privateKey || !databaseURL) {
    throw new Error(
      'Missing Firebase environment variables: FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, and FIREBASE_DATABASE_URL are required.'
    );
  }

  const app =
    getApps().length > 0
      ? getApp()
      : initializeApp({
          credential: cert({
            projectId,
            clientEmail,
            privateKey
          }),
          databaseURL
        });

  const firebaseAuth = getAuth(app);
  const firebaseDb = getDatabase(app);

  fastify.decorate('firebaseAuth', firebaseAuth);
  fastify.decorate('firebaseDb', firebaseDb);

  fastify.decorate('authenticate', async function authenticate(request, reply) {
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return reply.code(401).send({
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Header Authorization Bearer token tidak ditemukan.'
      });
    }

    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      return reply.code(401).send({
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Token Firebase kosong.'
      });
    }

    try {
      const decodedToken = await firebaseAuth.verifyIdToken(idToken, true);
      request.user = {
        uid: decodedToken.uid,
        email: decodedToken.email || null,
        token: decodedToken
      };
    } catch (err) {
      request.log.warn({ err }, 'Firebase ID token verification failed');
      return reply.code(401).send({
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Token Firebase tidak valid, dicabut, atau sudah kedaluwarsa.'
      });
    }
  });

  fastify.decorate('getUserProfile', async function getUserProfile(uid) {
    const snap = await firebaseDb.ref(`users/${uid}`).once('value');
    const data = snap.val();

    if (!data) {
      return {
        uid,
        displayName: 'Pengguna',
        role: 'citizen'
      };
    }

    return {
      uid: data.uid || uid,
      displayName: data.displayName || 'Pengguna',
      role: data.role || 'citizen',
      ...(data.createdAt ? { createdAt: data.createdAt } : {})
    };
  });
}

export default fp(firebasePlugin, { name: 'firebase-plugin' });
