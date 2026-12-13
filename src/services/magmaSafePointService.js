/**
 * Layanan kalkulasi Titik Evakuasi Estimasi di Luar Radius Bahaya MAGMA.
 *
 * Prinsip Satu Jalur Data (Single MAGMA Pipeline):
 * - Backend TIDAK pernah memanggil API MAGMA secara langsung.
 * - Daftar bahaya aktif diterima dari frontend Vue (via POST /api/v1/meeting-points/hazards-context)
 *   atau dibaca dari node `/magmaHazardSnapshots` di Firebase RTDB, lalu di-cache di memori (TTL 30 menit).
 */

import { sanitizeText } from '../schemas/evacuationSchema.js';

export const SOURCE_TYPE_VERIFIED = 'VOLUNTEER_VERIFIED';
export const SOURCE_TYPE_MAGMA_ESTIMATE = 'MAGMA_SAFE_RADIUS_ESTIMATE';

const EARTH_RADIUS_KM = 6371;
const HAZARD_CACHE_TTL_MS = 30 * 60 * 1000; // 30 menit
const SAFETY_BUFFER_KM = 4.0;
const MIN_SEPARATION_FROM_VERIFIED_KM = 1.5;

/**
 * Menghitung radius eksklusi zona merah/oranye KRB (km) untuk satu gunung api aktif.
 * Memastikan titik estimasi selalu berada jauh di luar area merah KRB III/II.
 */
export function resolveKrbExclusionRadiusKm(hazard) {
  const baseRadius = resolveHazardRadiusKm(hazard);
  return Number(Math.max(baseRadius * 1.45, baseRadius + 3.5).toFixed(1));
}

/**
 * Mengecek apakah sebuah koordinat masuk ke dalam zona eksklusi KRB
 * dari salah satu bahaya aktif.
 */
export function isInsideAnyHazardKrb(lat, lng, hazards = []) {
  for (const h of hazards) {
    if (!Number.isFinite(Number(h?.lat)) || !Number.isFinite(Number(h?.lng))) continue;
    const exclKm = resolveKrbExclusionRadiusKm(h);
    const dist = haversineDistanceKm(lat, lng, Number(h.lat), Number(h.lng));
    if (dist < exclKm) return true;
  }
  return false;
}

// Cache in-memory backend bersama untuk semua klien (TTL 30 menit)
let hazardCache = {
  hazards: [],
  updatedAt: 0,
  expiresAt: 0
};

/**
 * Menghitung jarak permukaan bumi antara 2 titik koordinat (km).
 */
export function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return EARTH_RADIUS_KM * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/**
 * Menghitung titik tujuan pada bearing (derajat, 0=Utara) dan jarak (km) dari titik asal.
 */
export function destinationPoint(lat, lng, bearingDeg, distanceKm) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;

  const angularDist = distanceKm / EARTH_RADIUS_KM;
  const bearing = toRad(bearingDeg);
  const lat1 = toRad(lat);
  const lng1 = toRad(lng);

  const sinLat2 =
    Math.sin(lat1) * Math.cos(angularDist) +
    Math.cos(lat1) * Math.sin(angularDist) * Math.cos(bearing);
  const lat2 = Math.asin(Math.max(-1, Math.min(1, sinLat2)));

  const y = Math.sin(bearing) * Math.sin(angularDist) * Math.cos(lat1);
  const x = Math.cos(angularDist) - Math.sin(lat1) * Math.sin(lat2);
  const lng2 = lng1 + Math.atan2(y, x);

  return {
    lat: Number(toDeg(lat2).toFixed(6)),
    lng: Number((((toDeg(lng2) + 540) % 360) - 180).toFixed(6))
  };
}

/**
 * Menentukan radius bahaya efektif (km) dari data bahaya MAGMA.
 */
export function resolveHazardRadiusKm(hazard) {
  const explicit = Number(hazard?.radiusKm);
  if (Number.isFinite(explicit) && explicit >= 0.5 && explicit <= 50) {
    return explicit;
  }
  const level = Number(hazard?.level) || 1;
  if (level >= 4) return 10;
  if (level === 3) return 7;
  if (level === 2) return 4;
  return 2;
}

/**
 * Menormalisasi daftar bahaya dari frontend / Firebase RTDB sebelum disimpan ke cache.
 */
export function normalizeHazardsList(rawHazards) {
  if (!Array.isArray(rawHazards)) return [];
  const seen = new Set();
  const result = [];

  for (const h of rawHazards) {
    if (!h || typeof h !== 'object') continue;
    const lat = Number(h.lat);
    const lng = Number(h.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) continue;
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) continue;

    const id = sanitizeText(String(h.id || `${lat.toFixed(3)}_${lng.toFixed(3)}`)).slice(0, 48);
    if (!id || seen.has(id)) continue;
    seen.add(id);

    const name = sanitizeText(String(h.name || 'Gunung Api')).slice(0, 80) || 'Gunung Api';
    const level = Math.min(4, Math.max(1, Math.round(Number(h.level) || 1)));
    const radiusKm = resolveHazardRadiusKm({ level, radiusKm: h.radiusKm });

    result.push({
      id,
      name,
      lat: Number(lat.toFixed(6)),
      lng: Number(lng.toFixed(6)),
      level,
      radiusKm,
      updatedAt: Number(h.updatedAt) || Date.now()
    });

    if (result.length >= 150) break;
  }

  return result;
}

/**
 * Menyimpan daftar bahaya aktif ke cache memori backend (TTL 30 menit).
 */
export function setCachedHazardsContext(rawHazards, now = Date.now()) {
  const hazards = normalizeHazardsList(rawHazards);
  hazardCache = {
    hazards,
    updatedAt: now,
    expiresAt: now + HAZARD_CACHE_TTL_MS
  };
  return hazardCache;
}

/**
 * Mengambil cache bahaya dari memori backend jika belum kedaluwarsa.
 */
export function getCachedHazardsContext(now = Date.now()) {
  if (hazardCache.hazards.length > 0 && now < hazardCache.expiresAt) {
    return hazardCache.hazards;
  }
  return null;
}

/**
 * Membaca daftar bahaya dari cache memori atau fallback ke Firebase RTDB `/magmaHazardSnapshots`.
 */
export async function loadActiveHazards(firebaseDb, now = Date.now()) {
  const cached = getCachedHazardsContext(now);
  if (cached) return cached;

  if (!firebaseDb) return [];
  try {
    const snap = await firebaseDb.ref('magmaHazardSnapshots').once('value');
    const val = snap.val();
    if (!val || !Array.isArray(val.hazards)) return [];
    const saved = setCachedHazardsContext(val.hazards, Number(val.updatedAt) || now);
    return saved.hazards;
  } catch {
    return [];
  }
}

/**
 * Menyimpan snapshot bahaya ke cache memori dan node `/magmaHazardSnapshots` di Firebase RTDB.
 */
export async function saveActiveHazards(firebaseDb, rawHazards, now = Date.now()) {
  const saved = setCachedHazardsContext(rawHazards, now);
  if (firebaseDb && saved.hazards.length > 0) {
    try {
      await firebaseDb.ref('magmaHazardSnapshots').set({
        hazards: saved.hazards,
        updatedAt: saved.updatedAt,
        expiresAt: saved.expiresAt
      });
    } catch {
      // Tetap gunakan cache in-memory bila RTDB sementara gagal tulis
    }
  }
  return saved;
}

const SECTOR_CANDIDATES = [
  { bearing: 150, sector: 'Tenggara' },
  { bearing: 225, sector: 'Barat Daya' },
  { bearing: 315, sector: 'Barat Laut' },
  { bearing: 45, sector: 'Timur Laut' }
];

const LEVEL_LABEL = {
  1: 'Level I (Normal)',
  2: 'Level II (Waspada)',
  3: 'Level III (Siaga)',
  4: 'Level IV (Awas)'
};

/**
 * Menghasilkan titik evakuasi estimasi di luar radius bahaya untuk bahaya aktif (Level >= 2),
 * menghindari tumpang tindih dekat titik kumpul yang sudah terverifikasi relawan/BPBD.
 */
export function generateSafePointsOutsideHazard(hazards = [], verifiedMeetingPoints = []) {
  if (!Array.isArray(hazards) || hazards.length === 0) return [];

  // Fokus pada bahaya aktif Level II–IV (diurutkan dari level tertinggi, maks 12 gunung agar peta tetap rapi)
  const activeHazards = [...hazards]
    .filter((h) => Number(h?.level) >= 2 && Number.isFinite(Number(h?.lat)) && Number.isFinite(Number(h?.lng)))
    .sort((a, b) => Number(b.level) - Number(a.level))
    .slice(0, 12);

  const verifiedList = Array.isArray(verifiedMeetingPoints) ? verifiedMeetingPoints : [];
  const generated = [];

  for (const hazard of activeHazards) {
    const hazardRadiusKm = resolveHazardRadiusKm(hazard);
    const krbExclusionKm = resolveKrbExclusionRadiusKm(hazard);
    const baseSafeDistanceKm = Number(Math.max(krbExclusionKm + 1.0, hazardRadiusKm + SAFETY_BUFFER_KM).toFixed(1));
    const levelNum = Math.min(4, Math.max(1, Math.round(Number(hazard.level) || 2)));
    const levelText = LEVEL_LABEL[levelNum] || `Level ${levelNum}`;
    const safeIdBase = String(hazard.id || hazard.name || 'hazard')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .slice(0, 32);

    let addedForHazard = 0;

    for (const candidate of SECTOR_CANDIDATES) {
      if (addedForHazard >= 2) break;

      // Geser keluar bertahap (+0, +2.5, +5 km) hingga 100% bebas dari seluruh zona merah KRB aktif
      let dest = null;
      let finalSafeDistanceKm = baseSafeDistanceKm;
      for (const extraKm of [0, 2.5, 5.0]) {
        const tryDist = Number((baseSafeDistanceKm + extraKm).toFixed(1));
        const tryDest = destinationPoint(hazard.lat, hazard.lng, candidate.bearing, tryDist);
        if (!isInsideAnyHazardKrb(tryDest.lat, tryDest.lng, activeHazards)) {
          dest = tryDest;
          finalSafeDistanceKm = tryDist;
          break;
        }
      }
      if (!dest) continue;

      // Pastikan tidak bertumpuk dekat dengan titik kumpul terverifikasi relawan
      const tooCloseToVerified = verifiedList.some(
        (vp) =>
          Number.isFinite(Number(vp?.lat)) &&
          Number.isFinite(Number(vp?.lng)) &&
          haversineDistanceKm(dest.lat, dest.lng, Number(vp.lat), Number(vp.lng)) <
            MIN_SEPARATION_FROM_VERIFIED_KM
      );
      if (tooCloseToVerified) continue;

      generated.push({
        id: `est-${safeIdBase}-${candidate.bearing}`,
        name: `Estimasi Zona Aman ${candidate.sector} ${hazard.name}`,
        lat: dest.lat,
        lng: dest.lng,
        capacityStatus: 'AVAILABLE',
        sourceType: SOURCE_TYPE_MAGMA_ESTIMATE,
        outsideKrbVerified: true,
        hazardRef: {
          id: hazard.id,
          name: hazard.name,
          level: levelNum,
          radiusKm: hazardRadiusKm,
          krbExclusionKm,
          safeDistanceKm: finalSafeDistanceKm
        },
        notes: `Titik estimasi ~${finalSafeDistanceKm} km ${candidate.sector.toLowerCase()} ${hazard.name} (di luar zona merah KRB ${krbExclusionKm} km / radius ${hazardRadiusKm} km, ${levelText}). Prioritaskan posko terverifikasi relawan/BPBD terdekat bila tersedia.`,
        updatedAt: Number(hazard.updatedAt) || Date.now()
      });

      addedForHazard += 1;
    }
  }

  return generated;
}
