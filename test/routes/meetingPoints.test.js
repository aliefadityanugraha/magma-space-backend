import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import meetingPointRoutes from '../../src/routes/meetingPoints.js';
import { createTestApp } from '../helpers/mockFirebase.js';

describe('Meeting point routes (/api/v1/meeting-points)', () => {
  it('GET / mengembalikan semua titik kumpul dan mendukung filter query status', async () => {
    const { fastify } = await createTestApp({
      initialData: {
        meetingPoints: {
          mp_01: {
            id: 'mp_01',
            name: 'Lapangan Brawijaya',
            lat: -7.821,
            lng: 112.018,
            capacityStatus: 'AVAILABLE',
            notes: 'Pos medis tersedia',
            updatedAt: 1797165000000
          },
          mp_02: {
            id: 'mp_02',
            name: 'GOR Jayabaya',
            lat: -7.825,
            lng: 112.022,
            capacityStatus: 'FULL',
            notes: 'Penuh sementara',
            updatedAt: 1797165100000
          }
        }
      }
    });
    await fastify.register(meetingPointRoutes, { prefix: '/api/v1/meeting-points' });

    const allRes = await fastify.inject({
      method: 'GET',
      url: '/api/v1/meeting-points'
    });
    assert.equal(allRes.statusCode, 200);
    assert.equal(allRes.json().items.length, 2);

    const filteredRes = await fastify.inject({
      method: 'GET',
      url: '/api/v1/meeting-points?status=AVAILABLE'
    });
    assert.equal(filteredRes.statusCode, 200);
    const body = filteredRes.json();
    assert.equal(body.items.length, 1);
    assert.equal(body.items[0].id, 'mp_01');

    await fastify.close();
  });

  it('POST / menolak akun citizen dengan 403 FORBIDDEN', async () => {
    const { fastify } = await createTestApp({
      tokens: { token_cit: { uid: 'u_cit' } },
      initialData: {
        users: {
          u_cit: { uid: 'u_cit', displayName: 'Warga', role: 'citizen' }
        }
      }
    });
    await fastify.register(meetingPointRoutes, { prefix: '/api/v1/meeting-points' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/meeting-points',
      headers: { authorization: 'Bearer token_cit' },
      payload: {
        name: 'Balai Desa Wukirsari',
        lat: -7.6543,
        lng: 110.4321,
        capacityStatus: 'AVAILABLE',
        notes: 'Kapasitas 200 orang'
      }
    });

    assert.equal(res.statusCode, 403);
    assert.equal(res.json().code, 'FORBIDDEN');
    await fastify.close();
  });

  it('POST / mengizinkan volunteer/officer menyimpan titik kumpul dan mensanitasi teks', async () => {
    const { fastify, db } = await createTestApp({
      tokens: { token_vol: { uid: 'u_vol' } },
      initialData: {
        users: {
          u_vol: { uid: 'u_vol', displayName: 'Relawan', role: 'volunteer' }
        }
      }
    });
    await fastify.register(meetingPointRoutes, { prefix: '/api/v1/meeting-points' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/meeting-points',
      headers: { authorization: 'Bearer token_vol' },
      payload: {
        name: '<b>Balai Desa Wukirsari</b>',
        lat: -7.6543,
        lng: 110.4321,
        capacityStatus: 'LIMITED',
        notes: '<i>Akses roda 4 aman</i>'
      }
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.item.name, 'Balai Desa Wukirsari');
    assert.equal(body.item.notes, 'Akses roda 4 aman');
    assert.equal(body.item.capacityStatus, 'LIMITED');

    const stored = (await db.ref(`meetingPoints/${body.item.id}`).once('value')).val();
    assert.equal(stored.createdBy, 'u_vol');
    assert.equal(stored.name, 'Balai Desa Wukirsari');

    await fastify.close();
  });

  it('POST / menolak nama titik kumpul < 3 karakter setelah sanitasi HTML (400)', async () => {
    const { fastify } = await createTestApp({
      tokens: { token_off: { uid: 'u_off' } },
      initialData: {
        users: {
          u_off: { uid: 'u_off', displayName: 'Petugas', role: 'officer' }
        }
      }
    });
    await fastify.register(meetingPointRoutes, { prefix: '/api/v1/meeting-points' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/meeting-points',
      headers: { authorization: 'Bearer token_off' },
      payload: {
        name: '<b>AB</b>',
        lat: -7.6543,
        lng: 110.4321,
        capacityStatus: 'AVAILABLE'
      }
    });

    assert.equal(res.statusCode, 400);
    assert.equal(res.json().code, 'VALIDATION_ERROR');
    await fastify.close();
  });
});
