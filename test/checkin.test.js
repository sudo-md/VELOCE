// No-OTP visitor check-in tests (saves rider names straight into `visitors` and shows them on /admin).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';

let s;
before(async () => { s = await startServer(); });
after(async () => { await s?.stop(); });

test('POST /api/checkin rejects missing or invalid visitorId', async () => {
  const r1 = await s.req('POST', '/api/checkin', { body: { name: 'Ravi' } });
  assert.equal(r1.status, 400);
  const r2 = await s.req('POST', '/api/checkin', { body: { visitorId: 'bad', name: 'Ravi' } });
  assert.equal(r2.status, 400);
});

test('POST /api/checkin saves name immediately, preserves fields, bumps visits, and appears on /admin', async () => {
  const visitorId = `v_test_${Math.random().toString(36).slice(2, 12)}`;

  const first = await s.req('POST', '/api/checkin', {
    body: { visitorId, name: 'Arjun Kumar', lang: 'hi-IN', source: 'name' },
  });
  assert.equal(first.status, 200);
  assert.equal(first.data.ok, true);
  assert.equal(first.data.visitor.name, 'Arjun Kumar');
  assert.equal(first.data.visitor.lang, 'hi-IN');
  assert.equal(first.data.visitor.visits, 1);

  // Follow-up profile save keeps existing name if omitted, adds age & vehicle, increments visit
  const second = await s.req('POST', '/api/checkin', {
    body: { visitorId, age: 26, vehicleNo: 'ka01ab1234', source: 'safety', bumpVisit: true },
  });
  assert.equal(second.status, 200);
  assert.equal(second.data.visitor.name, 'Arjun Kumar');
  assert.equal(second.data.visitor.age, 26);
  assert.equal(second.data.visitor.vehicle_no, 'KA01AB1234');
  assert.equal(second.data.visitor.visits, 2);

  const page = (await s.req('GET', '/admin', { token: 'test-admin-token' })).data;
  assert.match(page, /Visitors \(no OTP\)/);
  assert.match(page, /Arjun Kumar/);
  assert.match(page, /KA01AB1234/);
});
