import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import authRoutes from '../../src/routes/auth.js';
import { createTestApp } from '../helpers/mockFirebase.js';

describe('Auth routes (/api/v1/auth)', () => {
  it('POST /register-profile membuat profil baru dan membersihkan tag HTML pada displayName', async () => {
    const { fastify, db } = await createTestApp({
      tokens: {
        token_u1: { uid: 'u1', email: 'andi@example.com' }
      }
    });
    await fastify.register(authRoutes, { prefix: '/api/v1/auth' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/register-profile',
      headers: { authorization: 'Bearer token_u1' },
      payload: {
        displayName: '<b>Andi Pratama</b>',
        role: 'volunteer'
      }
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.user.uid, 'u1');
    assert.equal(body.user.displayName, 'Andi Pratama');
    assert.equal(body.user.role, 'volunteer');
    assert.equal(typeof body.user.createdAt, 'number');

    const stored = (await db.ref('users/u1').once('value')).val();
    assert.equal(stored.displayName, 'Andi Pratama');

    await fastify.close();
  });

  it('POST /register-profile bersifat idempoten dan tidak menimpa role lama jika profil sudah ada', async () => {
    const { fastify } = await createTestApp({
      tokens: {
        token_officer: { uid: 'u_off', email: 'officer@example.com' }
      },
      initialData: {
        users: {
          u_off: {
            uid: 'u_off',
            displayName: 'Petugas BPBD',
            role: 'officer',
            createdAt: 1700000000000
          }
        }
      }
    });
    await fastify.register(authRoutes, { prefix: '/api/v1/auth' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/register-profile',
      headers: { authorization: 'Bearer token_officer' },
      payload: {
        displayName: 'Nama Baru',
        role: 'citizen'
      }
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.user.role, 'officer');
    assert.equal(body.user.displayName, 'Petugas BPBD');
    assert.equal(body.user.createdAt, 1700000000000);

    await fastify.close();
  });

  it('POST /register-profile menolak role officer saat registrasi mandiri (400)', async () => {
    const { fastify } = await createTestApp({
      tokens: { token_u1: { uid: 'u1' } }
    });
    await fastify.register(authRoutes, { prefix: '/api/v1/auth' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/register-profile',
      headers: { authorization: 'Bearer token_u1' },
      payload: { displayName: 'Budi', role: 'officer' }
    });

    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'VALIDATION_ERROR');
    await fastify.close();
  });

  it('POST /register-profile menolak displayName yang kurang dari 2 karakter setelah sanitasi HTML (400)', async () => {
    const { fastify } = await createTestApp({
      tokens: { token_u1: { uid: 'u1' } }
    });
    await fastify.register(authRoutes, { prefix: '/api/v1/auth' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/register-profile',
      headers: { authorization: 'Bearer token_u1' },
      payload: { displayName: '<b>A</b>' }
    });

    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'VALIDATION_ERROR');
    await fastify.close();
  });

  it('POST /session-verify mengembalikan activeSharing=true jika lokasi belum kedaluwarsa dan false jika kedaluwarsa', async () => {
    const now = Date.now();
    const { fastify } = await createTestApp({
      tokens: {
        token_active: { uid: 'u_active' },
        token_expired: { uid: 'u_expired' }
      },
      initialData: {
        users: {
          u_active: { uid: 'u_active', displayName: 'Aktif', role: 'citizen' },
          u_expired: { uid: 'u_expired', displayName: 'Kedaluwarsa', role: 'volunteer' }
        },
        activeLocations: {
          u_active: { uid: 'u_active', expiresAt: now + 60_000 },
          u_expired: { uid: 'u_expired', expiresAt: now - 1_000 }
        }
      }
    });
    await fastify.register(authRoutes, { prefix: '/api/v1/auth' });

    const activeRes = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/session-verify',
      headers: { authorization: 'Bearer token_active' },
      payload: {}
    });
    assert.equal(activeRes.statusCode, 200);
    assert.equal(activeRes.json().activeSharing, true);
    assert.equal(activeRes.json().user.displayName, 'Aktif');

    const expiredRes = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/session-verify',
      headers: { authorization: 'Bearer token_expired' },
      payload: {}
    });
    assert.equal(expiredRes.statusCode, 200);
    assert.equal(expiredRes.json().activeSharing, false);
    assert.equal(expiredRes.json().user.role, 'volunteer');

    await fastify.close();
  });
});
