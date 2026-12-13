import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import familyCircleRoutes, {
  generateCircleCode,
  normalizeCircleCode,
  isCircleActive
} from '../../src/routes/familyCircles.js';
import locationRoutes from '../../src/routes/locations.js';
import { createTestApp } from '../helpers/mockFirebase.js';

async function buildApp(options) {
  const ctx = await createTestApp(options);
  await ctx.fastify.register(familyCircleRoutes, { prefix: '/api/v1/family-circles' });
  return ctx;
}

describe('familyCircles helpers', () => {
  it('generateCircleCode menghasilkan 8 karakter tanpa karakter ambigu (0, O, 1, I, L)', () => {
    for (let i = 0; i < 50; i += 1) {
      const code = generateCircleCode();
      assert.equal(code.length, 8);
      assert.match(code, /^[A-HJKMNP-Z2-9]+$/);
    }
  });

  it('normalizeCircleCode merapikan spasi dan mengubah ke huruf besar', () => {
    assert.equal(normalizeCircleCode('  abc123xy '), 'ABC123XY');
    assert.equal(normalizeCircleCode(undefined), '');
  });

  it('isCircleActive hanya true jika active=true dan expiresAt di masa depan', () => {
    const now = Date.now();
    assert.equal(isCircleActive({ active: true, expiresAt: now + 1000 }, now), true);
    assert.equal(isCircleActive({ active: false, expiresAt: now + 1000 }, now), false);
    assert.equal(isCircleActive({ active: true, expiresAt: now - 1 }, now), false);
    assert.equal(isCircleActive(null, now), false);
  });
});

describe('Family circle routes (/api/v1/family-circles)', () => {
  it('POST / tanpa token -> 401', async () => {
    const { fastify } = await buildApp();
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles',
      payload: {}
    });
    assert.equal(res.statusCode, 401);
    assert.equal(res.json().code, 'UNAUTHORIZED');
    await fastify.close();
  });

  it('POST / membuat lingkar baru dengan pembuat sebagai owner dan anggota pertama', async () => {
    const { fastify, db } = await buildApp({ tokens: { t_owner: { uid: 'u_owner' } } });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles',
      headers: { authorization: 'Bearer t_owner' },
      payload: {}
    });

    assert.equal(res.statusCode, 200);
    const { circle } = res.json();
    assert.equal(circle.ownerUid, 'u_owner');
    assert.equal(circle.active, true);
    assert.equal(circle.memberCount, 1);
    assert.ok(circle.expiresAt > Date.now());

    const stored = (await db.ref(`familyCircles/${circle.circleCode}`).once('value')).val();
    assert.equal(stored.members.u_owner, true);
    await fastify.close();
  });

  it('POST /join menambahkan anggota (case-insensitive) dan bersifat idempoten', async () => {
    const now = Date.now();
    const { fastify, db } = await buildApp({
      tokens: { t_member: { uid: 'u_member' } },
      initialData: {
        familyCircles: {
          ABCD2345: {
            ownerUid: 'u_owner',
            active: true,
            expiresAt: now + 60_000,
            members: { u_owner: true }
          }
        }
      }
    });

    for (let i = 0; i < 2; i += 1) {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/v1/family-circles/join',
        headers: { authorization: 'Bearer t_member' },
        payload: { circleCode: 'abcd2345' }
      });
      assert.equal(res.statusCode, 200);
      assert.equal(res.json().circle.memberCount, 2);
    }

    const members = (await db.ref('familyCircles/ABCD2345/members').once('value')).val();
    assert.deepEqual(members, { u_owner: true, u_member: true });
    await fastify.close();
  });

  it('POST /join menolak kode yang tidak ada, dicabut, atau kedaluwarsa (403)', async () => {
    const now = Date.now();
    const { fastify } = await buildApp({
      tokens: { t_member: { uid: 'u_member' } },
      initialData: {
        familyCircles: {
          REVOKED1: { ownerUid: 'u_owner', active: false, expiresAt: now + 60_000 },
          EXPIRED1: { ownerUid: 'u_owner', active: true, expiresAt: now - 1 }
        }
      }
    });

    for (const circleCode of ['NOTEXIST', 'REVOKED1', 'EXPIRED1']) {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/v1/family-circles/join',
        headers: { authorization: 'Bearer t_member' },
        payload: { circleCode }
      });
      assert.equal(res.statusCode, 403, `circleCode=${circleCode}`);
      assert.equal(res.json().code, 'FORBIDDEN');
    }
    await fastify.close();
  });

  it('POST /join menolak format kode tidak valid (400)', async () => {
    const { fastify } = await buildApp({ tokens: { t_member: { uid: 'u_member' } } });
    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles/join',
      headers: { authorization: 'Bearer t_member' },
      payload: { circleCode: 'AB-1' }
    });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'VALIDATION_ERROR');
    await fastify.close();
  });

  it('POST /revoke hanya boleh dilakukan owner dan menonaktifkan lingkar', async () => {
    const now = Date.now();
    const { fastify, db } = await buildApp({
      tokens: { t_owner: { uid: 'u_owner' }, t_member: { uid: 'u_member' } },
      initialData: {
        familyCircles: {
          ABCD2345: {
            ownerUid: 'u_owner',
            active: true,
            expiresAt: now + 60_000,
            members: { u_owner: true, u_member: true }
          }
        }
      }
    });

    const denied = await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles/revoke',
      headers: { authorization: 'Bearer t_member' },
      payload: { circleCode: 'ABCD2345' }
    });
    assert.equal(denied.statusCode, 403);

    const ok = await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles/revoke',
      headers: { authorization: 'Bearer t_owner' },
      payload: { circleCode: 'ABCD2345' }
    });
    assert.equal(ok.statusCode, 200);
    assert.equal(ok.json().active, false);
    assert.equal(typeof ok.json().revokedAt, 'number');

    const stored = (await db.ref('familyCircles/ABCD2345').once('value')).val();
    assert.equal(stored.active, false);
    await fastify.close();
  });

  it('alur lengkap: buat -> gabung -> lihat lokasi keluarga -> cabut -> akses ditolak', async () => {
    const now = Date.now();
    const { fastify } = await buildApp({
      tokens: { t_owner: { uid: 'u_owner' }, t_member: { uid: 'u_member' } },
      initialData: {
        activeLocations: {
          u_owner: {
            uid: 'u_owner',
            displayName: 'Ayah',
            role: 'citizen',
            lat: -7.81,
            lng: 112.01,
            accuracy: 10,
            status: 'EVACUATING',
            updatedAt: now,
            expiresAt: now + 60_000
          }
        }
      }
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const created = await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles',
      headers: { authorization: 'Bearer t_owner' },
      payload: {}
    });
    const { circleCode } = created.json().circle;

    const joined = await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles/join',
      headers: { authorization: 'Bearer t_member' },
      payload: { circleCode: circleCode.toLowerCase() }
    });
    assert.equal(joined.statusCode, 200);

    const view = await fastify.inject({
      method: 'GET',
      url: `/api/v1/locations?scope=family&circleCode=${circleCode.toLowerCase()}`,
      headers: { authorization: 'Bearer t_member' }
    });
    assert.equal(view.statusCode, 200);
    assert.equal(view.json().count, 1);
    assert.equal(view.json().items[0].uid, 'u_owner');

    await fastify.inject({
      method: 'POST',
      url: '/api/v1/family-circles/revoke',
      headers: { authorization: 'Bearer t_owner' },
      payload: { circleCode }
    });

    const afterRevoke = await fastify.inject({
      method: 'GET',
      url: `/api/v1/locations?scope=family&circleCode=${circleCode}`,
      headers: { authorization: 'Bearer t_member' }
    });
    assert.equal(afterRevoke.statusCode, 403);
    await fastify.close();
  });
});
