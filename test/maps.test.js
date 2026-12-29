// Google Maps proxy routes & /api/config tests (no real Google calls, no keys committed).
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
const realFetch = globalThis.fetch;

before(async () => {
  delete process.env.GOOGLE_ROUTES_KEY;
  delete process.env.GOOGLE_MAPS_BROWSER_KEY;
  s = await startServer();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.GOOGLE_ROUTES_KEY;
  delete process.env.GOOGLE_MAPS_BROWSER_KEY;
});

after(async () => {
  globalThis.fetch = realFetch;
  await s?.stop();
});

test('/api/config exposes mapsBrowserKey only, never GOOGLE_ROUTES_KEY', async () => {
  process.env.GOOGLE_ROUTES_KEY = 'secret-server-routes-key';
  process.env.GOOGLE_MAPS_BROWSER_KEY = 'public-browser-key';
  const r = await s.req('GET', '/api/config');
  assert.equal(r.status, 200);
  assert.equal(r.data.mapsBrowserKey, 'public-browser-key');
  assert.equal(r.data.googleRoutes, true);
  assert.equal(JSON.stringify(r.data).includes('secret-server-routes-key'), false);
});

test('maps routes return no_key when GOOGLE_ROUTES_KEY is unset', async () => {
  const r1 = await s.req('POST', '/api/maps/route', { body: { origin: { lat: 12.97, lng: 77.59 }, destination: { lat: 12.98, lng: 77.6 } } });
  const r2 = await s.req('POST', '/api/maps/nearby', { body: { kind: 'hospital', lat: 12.97, lng: 77.59 } });
  const r3 = await s.req('POST', '/api/maps/geocode', { body: { query: 'MG Road, Bengaluru' } });
  assert.deepEqual(r1.data, { ok: false, reason: 'no_key' });
  assert.deepEqual(r2.data, { ok: false, reason: 'no_key' });
  assert.deepEqual(r3.data, { ok: false, reason: 'no_key' });
});

test('POST /api/maps/route uses TWO_WHEELER and minimal X-Goog-FieldMask', async () => {
  process.env.GOOGLE_ROUTES_KEY = 'secret-server-routes-key';
  let seen = null;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('routes.googleapis.com')) {
      seen = { url: String(url), headers: opts.headers, body: JSON.parse(opts.body) };
      return Response.json({
        routes: [{
          distanceMeters: 2450,
          duration: '420s',
          polyline: { encodedPolyline: 'abc123' },
          legs: [{
            distanceMeters: 2450,
            duration: '420s',
            startLocation: { latLng: { latitude: 12.97, longitude: 77.59 } },
            endLocation: { latLng: { latitude: 12.98, longitude: 77.6 } },
            steps: [{
              distanceMeters: 1200,
              staticDuration: '200s',
              navigationInstruction: { instructions: 'Head north', maneuver: 'STRAIGHT' },
              startLocation: { latLng: { latitude: 12.97, longitude: 77.59 } },
              endLocation: { latLng: { latitude: 12.975, longitude: 77.595 } },
            }],
          }],
        }],
      });
    }
    return realFetch(url, opts);
  };

  const r = await s.req('POST', '/api/maps/route', {
    body: { origin: { lat: 12.97, lng: 77.59 }, destination: { lat: 12.98, lng: 77.6 }, lang: 'en-IN' },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.source, 'google');
  assert.equal(r.data.distanceMeters, 2450);
  assert.equal(r.data.durationSeconds, 420);
  assert.equal(r.data.encodedPolyline, 'abc123');
  assert.equal(seen.body.travelMode, 'TWO_WHEELER');
  assert.equal(seen.headers['X-Goog-Api-Key'], 'secret-server-routes-key');
  assert.ok(seen.headers['X-Goog-FieldMask'].includes('routes.polyline.encodedPolyline'));
});

test('POST /api/maps/nearby handles all 6 kinds with minimal field mask', async () => {
  process.env.GOOGLE_ROUTES_KEY = 'secret-server-routes-key';
  const calls = [];
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('places.googleapis.com')) {
      calls.push({ url: String(url), mask: opts.headers['X-Goog-FieldMask'], body: JSON.parse(opts.body) });
      return Response.json({
        places: [{
          id: 'p1',
          displayName: { text: 'Test Place' },
          formattedAddress: 'Main Road, Bengaluru',
          location: { latitude: 12.971, longitude: 77.591 },
        }],
      });
    }
    return realFetch(url, opts);
  };

  for (const kind of ['hospital', 'fuel', 'atm', 'toilet', 'puncture', 'police']) {
    const r = await s.req('POST', '/api/maps/nearby', {
      body: { kind, lat: 12.97, lng: 77.59, lang: 'en-IN' },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.source, 'google');
    assert.equal(r.data.places.length, 1);
    assert.equal(r.data.places[0].name, 'Test Place');
  }
  assert.equal(calls.length, 6);
  for (const c of calls) {
    assert.equal(c.mask, 'places.id,places.displayName,places.formattedAddress,places.location');
  }
});

test('POST /api/maps/geocode flags unclear matches and returns not_found when empty', async () => {
  process.env.GOOGLE_ROUTES_KEY = 'secret-server-routes-key';
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('places.googleapis.com')) {
      const b = JSON.parse(opts.body);
      if (b.textQuery === 'nowhere-xyz') return Response.json({ places: [] });
      return Response.json({
        places: [
          { id: '1', displayName: { text: 'MG Road A' }, formattedAddress: 'MG Road, Bengaluru', location: { latitude: 12.975, longitude: 77.605 } },
          { id: '2', displayName: { text: 'MG Road B' }, formattedAddress: 'MG Road, Mysuru', location: { latitude: 12.305, longitude: 76.655 } },
        ],
      });
    }
    return realFetch(url, opts);
  };

  const miss = await s.req('POST', '/api/maps/geocode', { body: { query: 'nowhere-xyz' } });
  assert.deepEqual(miss.data, { ok: false, reason: 'not_found' });

  const amb = await s.req('POST', '/api/maps/geocode', { body: { query: 'MG Road' } });
  assert.equal(amb.data.ok, true);
  assert.equal(amb.data.unclear, true);
  assert.equal(amb.data.matches.length, 2);
});

test('maps routes are rate limited', async () => {
  process.env.GOOGLE_ROUTES_KEY = 'secret-server-routes-key';
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes('places.googleapis.com')) {
      return Response.json({ places: [] });
    }
    return realFetch(url, opts);
  };

  let got429 = false;
  for (let i = 0; i < 35; i += 1) {
    const r = await s.req('POST', '/api/maps/geocode', { body: { query: `addr-${i}` }, ip: '203.0.113.55' });
    if (r.status === 429) { got429 = true; break; }
  }
  assert.equal(got429, true);
});
