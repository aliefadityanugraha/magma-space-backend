import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import locationRoutes from '../../src/routes/locations.js';
import { createTestApp } from '../helpers/mockFirebase.js';

describe('Location routes (/api/v1/locations)', () => {
  it('POST / menolak consentGiven=false dan koordinat di luar batas (400)', async () => {
    const { fastify } = await createTestApp({
      tokens: { token_u1: { uid: 'u1' } }
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const noConsent = await fastify.inject({
      method: 'POST',
      url: '/api/v1/locations',
      headers: { authorization: 'Bearer token_u1' },
      payload: {
        consentGiven: false,
        lat: -7.8166,
        lng: 112.0114,
        accuracy: 12,
        status: 'SOS'
      }
    });
    assert.equal(noConsent.statusCode, 400);
    assert.equal(noConsent.json().code, 'VALIDATION_ERROR');

    const invalidLat = await fastify.inject({
      method: 'POST',
      url: '/api/v1/locations',
      headers: { authorization: 'Bearer token_u1' },
      payload: {
        consentGiven: true,
        lat: 95,
        lng: 112.0114,
        accuracy: 12,
        status: 'SOS'
      }
    });
    assert.equal(invalidLat.statusCode, 400);
    assert.equal(invalidLat.json().code, 'VALIDATION_ERROR');

    await fastify.close();
  });

  it('POST / menyimpan lokasi aktif dengan default zoneKey=umum, sanitasi note, dan memperbarui agregat', async () => {
    const { fastify, db } = await createTestApp({
      tokens: { token_u1: { uid: 'u1' } },
      initialData: {
        users: {
          u1: { uid: 'u1', displayName: 'Andi', role: 'citizen' }
        }
      }
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/locations',
      headers: { authorization: 'Bearer token_u1' },
      payload: {
        consentGiven: true,
        lat: -7.8166,
        lng: 112.0114,
        accuracy: 14.2,
        status: 'SOS',
        note: '<script>x</script>Butuh evakuasi'
      }
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.ok(body.expiresAt > body.updatedAt);

    const loc = (await db.ref('activeLocations/u1').once('value')).val();
    assert.equal(loc.zoneKey, 'umum');
    assert.equal(loc.note, 'xButuh evakuasi');
    assert.equal(loc.status, 'SOS');

    const agg = (await db.ref('publicZoneAggregates/umum').once('value')).val();
    assert.equal(agg.activeCount, 1);
    assert.equal(agg.sosCount, 1);

    await fastify.close();
  });

  it('POST / memberlakukan rate limit 8 request/menit per uid (429 pada request ke-9)', async () => {
    const { fastify } = await createTestApp({
      tokens: { token_u1: { uid: 'u1' } },
      enableRateLimit: true
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const payload = {
      consentGiven: true,
      lat: -7.8166,
      lng: 112.0114,
      accuracy: 10,
      status: 'SHARING'
    };

    for (let i = 0; i < 8; i += 1) {
      const res = await fastify.inject({
        method: 'POST',
        url: '/api/v1/locations',
        headers: { authorization: 'Bearer token_u1' },
        payload
      });
      assert.equal(res.statusCode, 200);
    }

    const limitedRes = await fastify.inject({
      method: 'POST',
      url: '/api/v1/locations',
      headers: { authorization: 'Bearer token_u1' },
      payload
    });
    assert.equal(limitedRes.statusCode, 429);
    assert.equal(limitedRes.json().code, 'RATE_LIMITED');

    await fastify.close();
  });

  it('GET / scope=family hanya mengembalikan anggota lingkar keluarga aktif dan memblokir non-anggota', async () => {
    const now = Date.now();
    const { fastify } = await createTestApp({
      tokens: {
        token_member: { uid: 'u_fam1' },
        token_outsider: { uid: 'u_other' }
      },
      initialData: {
        familyCircles: {
          FAM12345: {
            ownerUid: 'u_fam1',
            active: true,
            expiresAt: now + 60_000,
            members: { u_fam1: true, u_fam2: true }
          }
        },
        activeLocations: {
          u_fam1: {
            uid: 'u_fam1',
            displayName: 'Ibu',
            role: 'citizen',
            lat: -7.81,
            lng: 112.01,
            accuracy: 10,
            status: 'SHARING',
            updatedAt: now,
            expiresAt: now + 60_000
          },
          u_fam2: {
            uid: 'u_fam2',
            displayName: 'Anak',
            role: 'citizen',
            lat: -7.82,
            lng: 112.02,
            accuracy: 10,
            status: 'SOS',
            updatedAt: now,
            expiresAt: now - 5_000 // kedaluwarsa
          },
          u_other: {
            uid: 'u_other',
            displayName: 'Orang Lain',
            role: 'citizen',
            lat: -7.83,
            lng: 112.03,
            accuracy: 10,
            status: 'SOS',
            updatedAt: now,
            expiresAt: now + 60_000
          }
        }
      }
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const missingCode = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=family',
      headers: { authorization: 'Bearer token_member' }
    });
    assert.equal(missingCode.statusCode, 400);

    const outsiderRes = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=family&circleCode=FAM12345',
      headers: { authorization: 'Bearer token_outsider' }
    });
    assert.equal(outsiderRes.statusCode, 403);
    assert.equal(outsiderRes.json().code, 'FORBIDDEN');

    const memberRes = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=family&circleCode=FAM12345',
      headers: { authorization: 'Bearer token_member' }
    });
    assert.equal(memberRes.statusCode, 200);
    const body = memberRes.json();
    assert.equal(body.count, 1);
    assert.equal(body.items[0].uid, 'u_fam1');

    await fastify.close();
  });

  it('GET / scope=responders menolak citizen (403) dan mengizinkan volunteer/officer dengan prioritas SOS', async () => {
    const now = Date.now();
    const { fastify } = await createTestApp({
      tokens: {
        token_citizen: { uid: 'u_cit' },
        token_vol: { uid: 'u_vol' }
      },
      initialData: {
        users: {
          u_cit: { uid: 'u_cit', displayName: 'Warga', role: 'citizen' },
          u_vol: { uid: 'u_vol', displayName: 'Relawan', role: 'volunteer' }
        },
        activeLocations: {
          u_sharing: {
            uid: 'u_sharing',
            displayName: 'A',
            role: 'citizen',
            lat: -7.8,
            lng: 112.0,
            accuracy: 10,
            status: 'SHARING',
            updatedAt: now,
            expiresAt: now + 60_000
          },
          u_sos: {
            uid: 'u_sos',
            displayName: 'B',
            role: 'citizen',
            lat: -7.81,
            lng: 112.01,
            accuracy: 10,
            status: 'SOS',
            updatedAt: now - 1000,
            expiresAt: now + 60_000
          }
        }
      }
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const forbiddenRes = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=responders',
      headers: { authorization: 'Bearer token_citizen' }
    });
    assert.equal(forbiddenRes.statusCode, 403);
    assert.equal(forbiddenRes.json().code, 'FORBIDDEN');

    const okRes = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=responders',
      headers: { authorization: 'Bearer token_vol' }
    });
    assert.equal(okRes.statusCode, 200);
    const body = okRes.json();
    assert.equal(body.count, 2);
    assert.equal(body.items[0].uid, 'u_sos'); // SOS diprioritaskan di urutan pertama

    await fastify.close();
  });

  it('GET /public-zones hanya mengembalikan agregat tanpa PII atau koordinat individu', async () => {
    const { fastify } = await createTestApp({
      initialData: {
        publicZoneAggregates: {
          'jatim-kediri-mojoroto': {
            zoneKey: 'jatim-kediri-mojoroto',
            zoneName: 'Kec. Mojoroto, Kota Kediri',
            activeCount: 4,
            sosCount: 1,
            updatedAt: 1797168015000
          }
        }
      }
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const res = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations/public-zones?zoneKey=jatim-kediri-mojoroto'
    });
    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.zones.length, 1);
    assert.deepEqual(Object.keys(body.zones[0]).sort(), [
      'activeCount',
      'sosCount',
      'updatedAt',
      'zoneKey',
      'zoneName'
    ]);

    await fastify.close();
  });

  it('POST /safe menghapus lokasi aktif pengguna dan menyesuaikan agregat zona', async () => {
    const now = Date.now();
    const { fastify, db } = await createTestApp({
      tokens: { token_u1: { uid: 'u1' } },
      initialData: {
        activeLocations: {
          u1: {
            uid: 'u1',
            zoneKey: 'umum',
            status: 'SOS',
            expiresAt: now + 60_000
          }
        },
        publicZoneAggregates: {
          umum: {
            zoneKey: 'umum',
            zoneName: 'umum',
            activeCount: 1,
            sosCount: 1,
            updatedAt: now
          }
        }
      }
    });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });

    const res = await fastify.inject({
      method: 'POST',
      url: '/api/v1/locations/safe',
      headers: { authorization: 'Bearer token_u1' },
      payload: { reason: 'SAFE' }
    });

    assert.equal(res.statusCode, 200);
    const body = res.json();
    assert.equal(body.ok, true);
    assert.equal(body.sharingActive, false);
    assert.equal(typeof body.clearedAt, 'number');

    const active = (await db.ref('activeLocations/u1').once('value')).val();
    assert.equal(active, null);

    const agg = (await db.ref('publicZoneAggregates/umum').once('value')).val();
    assert.equal(agg.activeCount, 0);
    assert.equal(agg.sosCount, 0);

    await fastify.close();
  });
});
