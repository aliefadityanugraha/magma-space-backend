export async function recalculateZoneAggregates(db) {
  const now = Date.now();
  const [locationsSnap, existingZonesSnap] = await Promise.all([
    db.ref('activeLocations').once('value'),
    db.ref('publicZoneAggregates').once('value')
  ]);

  const locations = locationsSnap.val() || {};
  const existingZones = existingZonesSnap.val() || {};
  const counts = {};

  for (const loc of Object.values(locations)) {
    if (!loc || !loc.zoneKey || !loc.expiresAt || loc.expiresAt <= now) {
      continue;
    }

    if (!counts[loc.zoneKey]) {
      counts[loc.zoneKey] = {
        zoneKey: loc.zoneKey,
        zoneName: existingZones[loc.zoneKey]?.zoneName || loc.zoneKey,
        activeCount: 0,
        sosCount: 0,
        updatedAt: now
      };
    }

    counts[loc.zoneKey].activeCount += 1;
    if (loc.status === 'SOS') {
      counts[loc.zoneKey].sosCount += 1;
    }
  }

  const updates = {};
  for (const zoneKey of Object.keys(existingZones)) {
    if (!counts[zoneKey]) {
      updates[`publicZoneAggregates/${zoneKey}`] = {
        zoneKey,
        zoneName: existingZones[zoneKey]?.zoneName || zoneKey,
        activeCount: 0,
        sosCount: 0,
        updatedAt: now
      };
    }
  }

  for (const [zoneKey, aggregate] of Object.entries(counts)) {
    updates[`publicZoneAggregates/${zoneKey}`] = aggregate;
  }

  if (Object.keys(updates).length > 0) {
    await db.ref().update(updates);
  }
}

export async function cleanupExpiredLocations(db, logger) {
  const now = Date.now();
  const snapshot = await db.ref('activeLocations').once('value');
  const activeLocations = snapshot.val();

  if (!activeLocations) {
    return 0;
  }

  const updates = {};
  let removedCount = 0;

  for (const [uid, location] of Object.entries(activeLocations)) {
    if (!location || typeof location.expiresAt !== 'number' || location.expiresAt <= now) {
      updates[`activeLocations/${uid}`] = null;
      removedCount += 1;
    }
  }

  if (removedCount > 0) {
    await db.ref().update(updates);
    await recalculateZoneAggregates(db);
    logger?.info({ removedCount }, 'Cleaned up expired active locations');
  }

  return removedCount;
}

export function startCleanupJob(db, logger) {
  const intervalMinutes = Number(process.env.CLEANUP_INTERVAL_MINUTES) || 15;
  const intervalMs = Math.max(1, intervalMinutes) * 60 * 1000;

  const timer = setInterval(async () => {
    try {
      await cleanupExpiredLocations(db, logger);
    } catch (err) {
      logger?.error({ err }, 'Failed to run expired location cleanup job');
    }
  }, intervalMs);

  timer.unref();

  return () => clearInterval(timer);
}
