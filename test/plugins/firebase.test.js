import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { createTestApp } from '../helpers/mockFirebase.js';

describe('Firebase plugin decorators (authenticate & getUserProfile)', () => {
  it('authenticate menolak request tanpa header Authorization (401)', async () => {
    const { fastify } = await createTestApp();
    fastify.get('/protected', { preHandler: [fastify.authenticate] }, async () => ({ ok: true }));

    const res = await fastify.inject({ method: 'GET', url: '/protected' });
    assert.equal(res.statusCode, 401);
    const body = res.json();
    assert.equal(body.ok, false);
    assert.equal(body.code, 'UNAUTHORIZED');
    await fastify.close();
  });

  it('authenticate menolak token yang tidak valid atau dicabut (401)', async () => {
    const { fastify } = await createTestApp({
      tokens: {
        revoked_token: { uid: 'u1', email: 'u1@example.com', revoked: true }
      }
    });
    fastify.get('/protected', { preHandler: [fastify.authenticate] }, async () => ({ ok: true }));

    const invalidRes = await fastify.inject({
      method: 'GET',
      url: '/protected',
      headers: { authorization: 'Bearer wrong_token' }
    });
    assert.equal(invalidRes.statusCode, 401);
    assert.equal(invalidRes.json().code, 'UNAUTHORIZED');

    const revokedRes = await fastify.inject({
      method: 'GET',
      url: '/protected',
      headers: { authorization: 'Bearer revoked_token' }
    });
    assert.equal(revokedRes.statusCode, 401);
    assert.equal(revokedRes.json().code, 'UNAUTHORIZED');

    await fastify.close();
  });

  it('authenticate menyematkan { uid, email, token } ke request.user jika token valid', async () => {
    const { fastify } = await createTestApp({
      tokens: {
        valid_token: { uid: 'uid_123', email: 'andi@example.com' }
      }
    });
    fastify.get('/protected', { preHandler: [fastify.authenticate] }, async (request) => ({
      ok: true,
      user: request.user
    }));

    const res = await fastify.inject({
      method: 'GET',
      url: '/protected',
      headers: { authorization: 'Bearer valid_token' }
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.user.uid, 'uid_123');
    assert.equal(body.user.email, 'andi@example.com');
    assert.equal(body.user.token.uid, 'uid_123');
    await fastify.close();
  });

  it('getUserProfile mengembalikan profil tersimpan atau default role citizen jika belum ada', async () => {
    const { fastify } = await createTestApp({
      initialData: {
        users: {
          u_vol: {
            uid: 'u_vol',
            displayName: 'Relawan A',
            role: 'volunteer',
            createdAt: 1700000000000
          }
        }
      }
    });

    const existing = await fastify.getUserProfile('u_vol');
    assert.deepEqual(existing, {
      uid: 'u_vol',
      displayName: 'Relawan A',
      role: 'volunteer',
      createdAt: 1700000000000
    });

    const fallback = await fastify.getUserProfile('u_unknown');
    assert.deepEqual(fallback, {
      uid: 'u_unknown',
      displayName: 'Pengguna',
      role: 'citizen'
    });

    await fastify.close();
  });
});
