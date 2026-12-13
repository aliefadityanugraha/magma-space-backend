import Fastify from 'fastify';
import rateLimitPlugin from '../../src/plugins/rateLimit.js';

function clone(value) {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value));
}

function getByPath(root, path) {
  if (!path) return root;
  const segments = path.split('/').filter(Boolean);
  let current = root;
  for (const segment of segments) {
    if (current == null || typeof current !== 'object') return null;
    current = current[segment];
  }
  return current === undefined ? null : current;
}

function setByPath(root, path, value) {
  const segments = path.split('/').filter(Boolean);
  if (segments.length === 0) return;

  let current = root;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i];
    if (current[seg] == null || typeof current[seg] !== 'object') {
      current[seg] = {};
    }
    current = current[seg];
  }

  const last = segments[segments.length - 1];
  if (value === null || value === undefined) {
    delete current[last];
  } else {
    current[last] = clone(value);
  }
}

export function createMockDatabase(initialData = {}) {
  const store = clone(initialData) || {};
  let pushCounter = 0;

  function ref(path = '') {
    const cleanPath = path.replace(/^\/+|\/+$/g, '');

    return {
      key: cleanPath.split('/').filter(Boolean).pop() || null,
      async once(eventType) {
        if (eventType !== 'value') {
          throw new Error(`Unsupported event type: ${eventType}`);
        }
        const value = clone(getByPath(store, cleanPath));
        return {
          val: () => value
        };
      },
      async set(value) {
        setByPath(store, cleanPath, value);
      },
      async update(updates) {
        for (const [subPath, val] of Object.entries(updates)) {
          const fullPath = cleanPath ? `${cleanPath}/${subPath}` : subPath;
          setByPath(store, fullPath, val);
        }
      },
      push() {
        pushCounter += 1;
        const key = `mock_id_${pushCounter}`;
        const childPath = cleanPath ? `${cleanPath}/${key}` : key;
        return ref(childPath);
      }
    };
  }

  return {
    ref,
    _store: store
  };
}

export function createMockAuth(tokens = {}) {
  return {
    async verifyIdToken(token, checkRevoked) {
      const entry = tokens[token];
      if (!entry) {
        throw new Error('Invalid token');
      }
      if (checkRevoked && entry.revoked) {
        throw new Error('Token revoked');
      }
      return { ...entry };
    }
  };
}

export async function createTestApp({
  initialData = {},
  tokens = {},
  enableRateLimit = false
} = {}) {
  const fastify = Fastify({ logger: false });
  const db = createMockDatabase(initialData);
  const auth = createMockAuth(tokens);

  if (enableRateLimit) {
    await fastify.register(rateLimitPlugin);
  }

  fastify.decorate('firebaseDb', db);
  fastify.decorate('firebaseAuth', auth);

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
      const decodedToken = await auth.verifyIdToken(idToken, true);
      request.user = {
        uid: decodedToken.uid,
        email: decodedToken.email || null,
        token: decodedToken
      };
    } catch {
      return reply.code(401).send({
        ok: false,
        code: 'UNAUTHORIZED',
        message: 'Token Firebase tidak valid, dicabut, atau sudah kedaluwarsa.'
      });
    }
  });

  fastify.decorate('getUserProfile', async function getUserProfile(uid) {
    const snap = await db.ref(`users/${uid}`).once('value');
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

  fastify.setErrorHandler((error, _request, reply) => {
    if (error.validation) {
      return reply.code(400).send({
        ok: false,
        code: 'VALIDATION_ERROR',
        message: error.message
      });
    }

    const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    const codeMap = {
      400: 'VALIDATION_ERROR',
      401: 'UNAUTHORIZED',
      403: 'FORBIDDEN',
      429: 'RATE_LIMITED',
      500: 'INTERNAL_ERROR'
    };

    return reply.code(statusCode).send({
      ok: false,
      code: codeMap[statusCode] || 'INTERNAL_ERROR',
      message: error.message
    });
  });

  return { fastify, db, auth };
}
