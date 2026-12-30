const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { Memory } = require('../src/memory');

let server;
let base;

before(async () => {
  const app = createApp({ memory: new Memory({ ttlMs: 60000 }) });
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => new Promise((resolve) => server.close(resolve)));

test('healthz responde ok', async () => {
  const res = await fetch(`${base}/healthz`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.ok(body.uptimeSeconds >= 0);
});

test('status expone proveedor y modos', async () => {
  const res = await fetch(`${base}/api/status`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.name, 'Glenis IA');
  assert.ok(body.provider.model);
  assert.ok(body.modes.some((m) => m.id === 'codigo'));
});

test('sirve la interfaz con cabeceras de seguridad', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Glenis IA/);
  assert.ok(res.headers.get('content-security-policy'));
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-powered-by'), null);
});

test('rechaza sessionId invalido', async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 'x', message: 'hola', stream: false }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /sessionId/);
});

test('rechaza mensaje vacio', async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 'abcdefgh1234', message: '   ', stream: false }),
  });
  assert.equal(res.status, 400);
});

test('rechaza JSON malformado', async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{ no-json',
  });
  assert.equal(res.status, 400);
});

test('404 en rutas desconocidas', async () => {
  const res = await fetch(`${base}/no-existe`);
  assert.equal(res.status, 404);
});

test('memoria recorta el historial y respeta TTL', () => {
  const memory = new Memory({ maxMessages: 3, ttlMs: 1000 });
  for (let i = 0; i < 5; i += 1) memory.append('sesion123456', 'user', `m${i}`);
  assert.equal(memory.history('sesion123456').length, 3);
  assert.equal(memory.history('sesion123456').at(-1).content, 'm4');
  memory.sweep(Date.now() + 5000);
  assert.equal(memory.history('sesion123456').length, 0);
  memory.stop();
});

test('chat en vivo con el proveedor real', { skip: process.env.GLENIS_LIVE_TEST !== '1' }, async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 'livesession01', message: 'Responde solo la palabra: listo', stream: false, mode: 'preciso' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.ok(body.reply.length > 0);
  assert.equal(body.mode, 'preciso');
});

test('streaming SSE entrega deltas y done', { skip: process.env.GLENIS_LIVE_TEST !== '1' }, async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId: 'livesession02', message: 'Cuenta del 1 al 5 separado por comas.', stream: true }),
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  const text = await res.text();
  assert.match(text, /event: meta/);
  assert.match(text, /event: (delta|done)/);
});

test('rechaza URL base con host no permitido', async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-glenis-base': 'https://evil.example.com/v1', 'x-glenis-key': 'k' },
    body: JSON.stringify({ sessionId: 'abcdefgh1234', message: 'hola', stream: false }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /Host no permitido/);
});

test('rechaza URL base sin https', async () => {
  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-glenis-base': 'http://api.openai.com/v1', 'x-glenis-key': 'k' },
    body: JSON.stringify({ sessionId: 'abcdefgh1234', message: 'hola', stream: false }),
  });
  assert.equal(res.status, 400);
});

test('api/check valida la configuracion del proveedor', async () => {
  const res = await fetch(`${base}/api/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-glenis-base': 'https://ejemplo.invalido/v1', 'x-glenis-key': 'k' },
  });
  assert.equal(res.status, 400);
});

test('la CSP permite las fuentes tipograficas del diseno', async () => {
  const res = await fetch(`${base}/`);
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /fonts\.googleapis\.com/);
  assert.match(csp, /fonts\.gstatic\.com/);
});

test('/api/config entrega el prompt del modo y no filtra la clave', async () => {
  const res = await fetch(`${base}/api/config?mode=codigo`);
  assert.equal(res.status, 200);
  const cfg = await res.json();
  assert.equal(cfg.mode, 'codigo');
  assert.ok(cfg.systemPrompt.length > 100);
  assert.equal(cfg.provider.apiKey, undefined);
  assert.equal(typeof cfg.direct, 'boolean');
});
