// POST /api/tts against a fake Sarvam server (no real API calls, no credit used).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startServer } from './helpers.js';

let s;
let fake;
let calls = [];
let mode = 'stream';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  fake = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', async () => {
      calls.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString()) });
      if (req.url.endsWith('/stream')) {
        if (mode !== 'stream') { res.writeHead(500, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"no"}}'); return; }
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' });
        for (const part of ['one-', 'two-', 'three']) { res.write(part); await sleep(150); }
        res.end();
        return;
      }
      const ok = mode === 'one-piece';
      res.writeHead(ok ? 200 : 402, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ok ? { audios: [Buffer.from('RIFFwav').toString('base64')] } : { error: { message: 'no credits' } }));
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  process.env.SARVAM_API_BASE = `http://127.0.0.1:${fake.address().port}`;
  s = await startServer();
  process.env.SARVAM_API_KEY = 'test-sarvam-key';
});
after(async () => {
  await s?.stop();
  fake.closeAllConnections?.();
  await new Promise((r) => fake.close(r));
});
const tts = (text, lang = 'ml-IN') => fetch(`${s.base}/api/tts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang }) });

test('voice is passed on piece by piece, before Sarvam has finished', async () => {
  const from = Date.now();
  const r = await tts('namaskaram');
  assert.equal(r.headers.get('content-type'), 'audio/mpeg');
  const reader = r.body.getReader();
  const first = await reader.read();
  assert.ok(Date.now() - from < 300, 'first piece came early');
  let all = Buffer.from(first.value).toString();
  for (;;) { const { value, done } = await reader.read(); if (done) break; all += Buffer.from(value).toString(); }
  assert.equal(all, 'one-two-three');
  assert.equal(calls[0].body.language_code, 'ml-IN');
  assert.equal(calls[0].body.output_audio_codec, 'mp3');
});

test('the same words again come from memory; another language does not', async () => {
  calls = [];
  assert.equal(await (await tts('namaskaram')).text(), 'one-two-three');
  assert.equal(calls.length, 0);
  await (await tts('namaskaram', 'ta-IN')).text();
  assert.equal(calls.length, 1);
});

test('streaming not available: the one-piece voice still works; no credits still says so', async () => {
  mode = 'one-piece';
  const r = await tts('fallback');
  assert.equal(r.headers.get('content-type'), 'audio/wav');
  assert.equal(await r.text(), 'RIFFwav');
  mode = 'none';
  assert.equal((await tts('empty wallet')).status, 402);
});
