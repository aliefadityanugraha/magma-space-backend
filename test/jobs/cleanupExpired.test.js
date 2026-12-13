import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  recalculateZoneAggregates,
  cleanupExpiredLocations,
  startCleanupJob
} from '../../src/jobs/cleanupExpired.js';
import { createMockDatabase } from '../helpers/mockFirebase.js';

describe('cleanupExpired job', () => {
  it('recalculateZoneAggregates menghitung ulang activeCount dan sosCount tanpa data kedaluwarsa', async () => {
    const now = Date.now();
    const db = createMockDatabase({
      activeLocations: {
        u1: { uid: 'u1', zoneKey: 'kediri-mojoroto', status: 'SOS', expiresAt: now + 60_000 },
        u2: { uid: 'u2', zoneKey: 'kediri-mojoroto', status: 'SHARING', expiresAt: now + 60_000 },
        u3: { uid: 'u3', zoneKey: 'kediri-mojoroto', status: 'SOS', expiresAt: now - 10_000 }
      },
      publicZoneAggregates: {
        'kediri-mojoroto': {
          zoneKey: 'kediri-mojoroto',
          zoneName: 'Kec. Mojoroto, Kota Kediri',
          activeCount: 99,
          sosCount: 99,
          updatedAt: now - 5000
        },
        'zona-kosong': {
          zoneKey: 'zona-kosong',
          zoneName: 'Zona Kosong',
          activeCount: 3,
          sosCount: 1,
          updatedAt: now - 5000
        }
      }
    });

    await recalculateZoneAggregates(db);

    const mojoroto = (await db.ref('publicZoneAggregates/kediri-mojoroto').once('value')).val();
    const kosong = (await db.ref('publicZoneAggregates/zona-kosong').once('value')).val();

    assert.equal(mojoroto.zoneName, 'Kec. Mojoroto, Kota Kediri');
    assert.equal(mojoroto.activeCount, 2);
    assert.equal(mojoroto.sosCount, 1);

    assert.equal(kosong.activeCount, 0);
    assert.equal(kosong.sosCount, 0);
  });

  it('cleanupExpiredLocations menghapus lokasi yang expiresAt <= now dan menyisakan yang masih aktif', async () => {
    const now = Date.now();
    const db = createMockDatabase({
      activeLocations: {
        active_user: {
          uid: 'active_user',
          zoneKey: 'umum',
          status: 'EVACUATING',
          expiresAt: now + 120_000
        },
        expired_user: {
          uid: 'expired_user',
          zoneKey: 'umum',
          status: 'SOS',
          expiresAt: now - 1_000
        },
        malformed_user: {
          uid: 'malformed_user',
          zoneKey: 'umum',
          status: 'SHARING'
        }
      }
    });

    const removed = await cleanupExpiredLocations(db);

    assert.equal(removed, 2);

    const remaining = (await db.ref('activeLocations').once('value')).val();
    assert.ok(remaining.active_user);
    assert.equal(remaining.expired_user, undefined);
    assert.equal(remaining.malformed_user, undefined);

    const zone = (await db.ref('publicZoneAggregates/umum').once('value')).val();
    assert.equal(zone.activeCount, 1);
    assert.equal(zone.sosCount, 0);
  });

  it('cleanupExpiredLocations mengembalikan 0 jika tidak ada activeLocations', async () => {
    const db = createMockDatabase({});
    const removed = await cleanupExpiredLocations(db);
    assert.equal(removed, 0);
  });

  it('startCleanupJob mengembalikan fungsi stop yang menghentikan timer tanpa error', () => {
    const db = createMockDatabase({});
    const stop = startCleanupJob(db);
    assert.equal(typeof stop, 'function');
    assert.doesNotThrow(() => stop());
  });
});
