import 'dotenv/config';

const BASE_URL = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 4000}`).replace(
  /\/$/,
  ''
);
const FIREBASE_ID_TOKEN = process.env.FIREBASE_ID_TOKEN || '';

const results = [];

async function runCheck(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.error(`FAIL  ${name}: ${err.message}`);
  }
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function request(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  }).catch((err) => {
    const code = err?.cause?.code || err.code || '';
    if (code === 'ECONNREFUSED') {
      throw new Error(
        `Tidak bisa terhubung ke ${BASE_URL} (ECONNREFUSED). Pastikan server sudah berjalan via "npm run dev" di terminal lain.`
      );
    }
    throw new Error(`${err.message}${code ? ` (${code})` : ''}`);
  });

  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }

  return { status: res.status, json };
}

async function main() {
  console.log(`Menjalankan pengetesan endpoint otomatis ke ${BASE_URL}\n`);

  // Public endpoints
  await runCheck('GET /health -> 200', async () => {
    const res = await request('/health');
    assert(res.status === 200 && res.json?.ok === true, `Expected 200 ok, got ${res.status}`);
  });

  await runCheck('GET /api/v1/locations/public-zones -> 200', async () => {
    const res = await request('/api/v1/locations/public-zones');
    assert(res.status === 200 && Array.isArray(res.json?.zones), `Expected 200 zones[], got ${res.status}`);
  });

  await runCheck('GET /api/v1/meeting-points -> 200', async () => {
    const res = await request('/api/v1/meeting-points');
    assert(res.status === 200 && Array.isArray(res.json?.items), `Expected 200 items[], got ${res.status}`);
  });

  // Auth guard check without token
  await runCheck('POST /api/v1/auth/session-verify tanpa token -> 401', async () => {
    const res = await request('/api/v1/auth/session-verify', { method: 'POST', body: {} });
    assert(res.status === 401 && res.json?.code === 'UNAUTHORIZED', `Expected 401 UNAUTHORIZED, got ${res.status}`);
  });

  await runCheck('POST /api/v1/locations tanpa token -> 401', async () => {
    const res = await request('/api/v1/locations', { method: 'POST', body: {} });
    assert(res.status === 401 && res.json?.code === 'UNAUTHORIZED', `Expected 401 UNAUTHORIZED, got ${res.status}`);
  });

  await runCheck('POST /api/v1/family-circles tanpa token -> 401', async () => {
    const res = await request('/api/v1/family-circles', { method: 'POST', body: {} });
    assert(res.status === 401 && res.json?.code === 'UNAUTHORIZED', `Expected 401 UNAUTHORIZED, got ${res.status}`);
  });

  // Authenticated endpoints (only if FIREBASE_ID_TOKEN is provided)
  if (!FIREBASE_ID_TOKEN) {
    console.log(
      '\nINFO  Set FIREBASE_ID_TOKEN di environment untuk menjalankan tes endpoint ber-autentikasi.'
    );
  } else {
    await runCheck('POST /api/v1/auth/register-profile -> 200', async () => {
      const res = await request('/api/v1/auth/register-profile', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: { displayName: 'Automated Tester', role: 'citizen' }
      });
      assert(res.status === 200 && res.json?.ok === true, `Expected 200, got ${res.status}`);
    });

    await runCheck('POST /api/v1/auth/session-verify -> 200', async () => {
      const res = await request('/api/v1/auth/session-verify', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: {}
      });
      assert(res.status === 200 && typeof res.json?.activeSharing === 'boolean', `Expected 200, got ${res.status}`);
    });

    await runCheck('POST /api/v1/locations (consentGiven=false) -> 400', async () => {
      const res = await request('/api/v1/locations', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: {
          consentGiven: false,
          lat: -7.8166,
          lng: 112.0114,
          accuracy: 10,
          status: 'SHARING'
        }
      });
      assert(res.status === 400 && res.json?.code === 'VALIDATION_ERROR', `Expected 400, got ${res.status}`);
    });

    await runCheck('POST /api/v1/locations (valid) -> 200', async () => {
      const res = await request('/api/v1/locations', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: {
          consentGiven: true,
          lat: -7.8166,
          lng: 112.0114,
          accuracy: 12.5,
          status: 'SHARING',
          note: 'Automated smoke test',
          zoneKey: 'umum'
        }
      });
      assert(res.status === 200 && res.json?.ok === true, `Expected 200, got ${res.status}`);
    });

    await runCheck('POST /api/v1/locations/safe -> 200', async () => {
      const res = await request('/api/v1/locations/safe', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: { reason: 'SAFE' }
      });
      assert(res.status === 200 && res.json?.sharingActive === false, `Expected 200, got ${res.status}`);
    });

    let circleCode = null;
    await runCheck('POST /api/v1/family-circles -> 200', async () => {
      const res = await request('/api/v1/family-circles', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: {}
      });
      assert(res.status === 200 && res.json?.circle?.circleCode, `Expected 200, got ${res.status}`);
      circleCode = res.json.circle.circleCode;
    });

    await runCheck('POST /api/v1/family-circles/join -> 200', async () => {
      assert(circleCode, 'circleCode tidak tersedia dari langkah sebelumnya');
      const res = await request('/api/v1/family-circles/join', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: { circleCode }
      });
      assert(res.status === 200 && res.json?.ok === true, `Expected 200, got ${res.status}`);
    });

    await runCheck('POST /api/v1/family-circles/revoke -> 200', async () => {
      assert(circleCode, 'circleCode tidak tersedia dari langkah sebelumnya');
      const res = await request('/api/v1/family-circles/revoke', {
        method: 'POST',
        token: FIREBASE_ID_TOKEN,
        body: { circleCode }
      });
      assert(res.status === 200 && res.json?.active === false, `Expected 200, got ${res.status}`);
    });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSelesai: ${results.length - failed.length}/${results.length} lulus.`);
  if (failed.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Error menjalankan test script:', err);
  process.exit(1);
});
