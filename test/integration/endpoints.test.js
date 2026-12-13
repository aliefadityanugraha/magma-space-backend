import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import authRoutes from '../../src/routes/auth.js';
import locationRoutes from '../../src/routes/locations.js';
import meetingPointRoutes from '../../src/routes/meetingPoints.js';
import { createTestApp } from '../helpers/mockFirebase.js';

describe('Automated Endpoint Integration Flow (/api/v1)', () => {
  it('menjalankan alur lengkap seluruh endpoint dari registrasi hingga safe & titik kumpul', async () => {
    const now = Date.now();
    const { fastify } = await createTestApp({
      enableRateLimit: true,
      tokens: {
        citizen_token: { uid: 'uid_citizen', email: 'warga@example.com' },
        volunteer_token: { uid: 'uid_vol', email: 'relawan@example.com' }
      },
      initialData: {
        familyCircles: {
          KELUARGA1: {
            ownerUid: 'uid_citizen',
            active: true,
            expiresAt: now + 3600_000,
            members: { uid_citizen: true }
          }
        }
      }
    });

    fastify.get('/health', async () => ({
      ok: true,
      status: 'healthy',
      timestamp: Date.now()
    }));
    await fastify.register(authRoutes, { prefix: '/api/v1/auth' });
    await fastify.register(locationRoutes, { prefix: '/api/v1/locations' });
    await fastify.register(meetingPointRoutes, { prefix: '/api/v1/meeting-points' });

    // 1. GET /health
    const healthRes = await fastify.inject({ method: 'GET', url: '/health' });
    assert.equal(healthRes.statusCode, 200);
    assert.equal(healthRes.json().ok, true);

    // 2. POST /api/v1/auth/register-profile (citizen & volunteer)
    const regCitizen = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/register-profile',
      headers: { authorization: 'Bearer citizen_token' },
      payload: { displayName: 'Andi Warga', role: 'citizen' }
    });
    assert.equal(regCitizen.statusCode, 200);
    assert.equal(regCitizen.json().user.role, 'citizen');

    const regVol = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/register-profile',
      headers: { authorization: 'Bearer volunteer_token' },
      payload: { displayName: 'Budi Relawan', role: 'volunteer' }
    });
    assert.equal(regVol.statusCode, 200);
    assert.equal(regVol.json().user.role, 'volunteer');

    // 3. POST /api/v1/auth/session-verify (sebelum berbagi lokasi)
    const verifyBefore = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/session-verify',
      headers: { authorization: 'Bearer citizen_token' },
      payload: {}
    });
    assert.equal(verifyBefore.statusCode, 200);
    assert.equal(verifyBefore.json().activeSharing, false);

    // 4. POST /api/v1/locations (kirim lokasi SOS)
    const postLoc = await fastify.inject({
      method: 'POST',
      url: '/api/v1/locations',
      headers: { authorization: 'Bearer citizen_token' },
      payload: {
        consentGiven: true,
        lat: -7.8166,
        lng: 112.0114,
        accuracy: 12.5,
        status: 'SOS',
        note: 'Butuh evakuasi segera',
        zoneKey: 'jatim-kediri-mojoroto'
      }
    });
    assert.equal(postLoc.statusCode, 200);
    assert.equal(postLoc.json().ok, true);

    // 5. POST /api/v1/auth/session-verify (sesudah berbagi lokasi)
    const verifyAfter = await fastify.inject({
      method: 'POST',
      url: '/api/v1/auth/session-verify',
      headers: { authorization: 'Bearer citizen_token' },
      payload: {}
    });
    assert.equal(verifyAfter.statusCode, 200);
    assert.equal(verifyAfter.json().activeSharing, true);

    // 6. GET /api/v1/locations (scope=family)
    const getFamily = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=family&circleCode=KELUARGA1',
      headers: { authorization: 'Bearer citizen_token' }
    });
    assert.equal(getFamily.statusCode, 200);
    assert.equal(getFamily.json().count, 1);

    // 7. GET /api/v1/locations (scope=responders: citizen -> 403, volunteer -> 200)
    const getRespDenied = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=responders',
      headers: { authorization: 'Bearer citizen_token' }
    });
    assert.equal(getRespDenied.statusCode, 403);

    const getRespAllowed = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations?scope=responders',
      headers: { authorization: 'Bearer volunteer_token' }
    });
    assert.equal(getRespAllowed.statusCode, 200);
    assert.equal(getRespAllowed.json().count, 1);
    assert.equal(getRespAllowed.json().items[0].status, 'SOS');

    // 8. GET /api/v1/locations/public-zones (publik, tanpa PII)
    const getPublicZones = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations/public-zones?zoneKey=jatim-kediri-mojoroto'
    });
    assert.equal(getPublicZones.statusCode, 200);
    const zone = getPublicZones.json().zones[0];
    assert.equal(zone.activeCount, 1);
    assert.equal(zone.sosCount, 1);
    assert.equal(zone.uid, undefined);
    assert.equal(zone.lat, undefined);

    // 9. POST /api/v1/locations/safe (hapus lokasi aktif)
    const markSafe = await fastify.inject({
      method: 'POST',
      url: '/api/v1/locations/safe',
      headers: { authorization: 'Bearer citizen_token' },
      payload: { reason: 'SAFE' }
    });
    assert.equal(markSafe.statusCode, 200);
    assert.equal(markSafe.json().sharingActive, false);

    const zonesAfterSafe = await fastify.inject({
      method: 'GET',
      url: '/api/v1/locations/public-zones?zoneKey=jatim-kediri-mojoroto'
    });
    assert.equal(zonesAfterSafe.json().zones[0].activeCount, 0);

    // 10. POST /api/v1/meeting-points (citizen -> 403, volunteer -> 200)
    const mpDenied = await fastify.inject({
      method: 'POST',
      url: '/api/v1/meeting-points',
      headers: { authorization: 'Bearer citizen_token' },
      payload: {
        name: 'Posko Warga',
        lat: -7.82,
        lng: 112.02,
        capacityStatus: 'AVAILABLE'
      }
    });
    assert.equal(mpDenied.statusCode, 403);

    const mpCreated = await fastify.inject({
      method: 'POST',
      url: '/api/v1/meeting-points',
      headers: { authorization: 'Bearer volunteer_token' },
      payload: {
        name: 'Lapangan Brawijaya',
        lat: -7.821,
        lng: 112.018,
        capacityStatus: 'AVAILABLE',
        notes: 'Pos medis tersedia'
      }
    });
    assert.equal(mpCreated.statusCode, 200);

    // 11. GET /api/v1/meeting-points (publik)
    const mpList = await fastify.inject({
      method: 'GET',
      url: '/api/v1/meeting-points?status=AVAILABLE'
    });
    assert.equal(mpList.statusCode, 200);
    assert.equal(mpList.json().items.length, 1);
    assert.equal(mpList.json().items[0].name, 'Lapangan Brawijaya');

    await fastify.close();
  });
});
