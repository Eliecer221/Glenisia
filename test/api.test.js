const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { createApp } = require('../src/app');
const { Memory } = require('../src/memory');
const { Knowledge } = require('../src/knowledge');
const { validateChat, ValidationError } = require('../src/validate');

let server;
let base;
let knowledgeFile;

before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glenis-test-'));
  knowledgeFile = path.join(dir, 'knowledge.json');
  const app = createApp({
    memory: new Memory({ ttlMs: 60000 }),
    knowledge: new Knowledge({ file: knowledgeFile }),
  });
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


test('auto-desarrollo guarda, lista y borra registros propios', async () => {
  const created = await fetch(`${base}/api/knowledge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      topic: 'Memoria episódica',
      content: 'Resumen de prueba con suficiente longitud para ser aceptado por la validación.',
      model: 'test-model',
    }),
  });
  assert.equal(created.status, 201);
  const entry = await created.json();
  assert.ok(entry.id);
  assert.equal(entry.collection, 'investigaciones_ia');

  const summary = await fetch(`${base}/api/knowledge`).then((r) => r.json());
  assert.equal(summary.total, 1);
  const inv = summary.collections.find((c) => c.name === 'investigaciones_ia');
  assert.equal(inv.count, 1);

  const list = await fetch(`${base}/api/knowledge/entries?limit=5`).then((r) => r.json());
  assert.equal(list.entries.length, 1);
  assert.equal(list.entries[0].model, 'test-model');

  const removed = await fetch(`${base}/api/knowledge/${entry.id}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
  const again = await fetch(`${base}/api/knowledge/${entry.id}`, { method: 'DELETE' });
  assert.equal(again.status, 404);
});

test('la base rechaza registros incompletos', async () => {
  const shortContent = await fetch(`${base}/api/knowledge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: 'Tema válido', content: 'corto' }),
  });
  assert.equal(shortContent.status, 400);

  const shortTopic = await fetch(`${base}/api/knowledge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: 'ab', content: 'x'.repeat(40) }),
  });
  assert.equal(shortTopic.status, 400);
});

test('la base persiste en disco entre instancias', async () => {
  const kb = new Knowledge({ file: knowledgeFile });
  await kb.add({ topic: 'Persistencia', content: 'Contenido de prueba que debe sobrevivir al reinicio.', model: 'x' });
  const reloaded = new Knowledge({ file: knowledgeFile });
  const entries = await reloaded.list({ limit: 5 });
  assert.ok(entries.some((e) => e.topic === 'Persistencia'));
});

test('el HTML y el JS se revalidan para no servir una versión vieja', async () => {
  const page = await fetch(`${base}/`);
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  const script = await fetch(`${base}/app.js`);
  assert.equal(script.headers.get('cache-control'), 'no-cache');
});

test('órbita: despliegue, telemetría y política de acciones', async () => {
  const deploy = await fetch(`${base}/api/orbit/deploy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Glenis-Eye-Test', altitudeKm: 550 }),
  });
  assert.equal(deploy.status, 201);
  const sat = await deploy.json();
  assert.equal(sat.name, 'Glenis-Eye-Test');
  assert.ok(sat.current.speedKmS > 7.4 && sat.current.speedKmS < 7.7, 'velocidad LEO realista');
  assert.ok(sat.periodMin > 94 && sat.periodMin < 97, 'periodo LEO realista');

  const telemetry = await fetch(`${base}/api/orbit/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ satId: sat.id, action: 'TELEMETRY_SYNC' }),
  });
  assert.equal(telemetry.status, 200);
  const state = await telemetry.json();
  assert.ok(state.altitudeKm > 500 && state.altitudeKm < 600);

  const denied = await fetch(`${base}/api/orbit/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ satId: sat.id, action: 'FIRE_WEAPON' }),
  });
  assert.equal(denied.status, 403);

  const list = await fetch(`${base}/api/orbit`).then((r) => r.json());
  assert.ok(list.satellites.some((s) => s.id === sat.id));
  assert.ok(list.events.length >= 1);

  const removed = await fetch(`${base}/api/orbit/${sat.id}`, { method: 'DELETE' });
  assert.equal(removed.status, 200);
});

test('órbita: rechaza altitudes fuera de rango', async () => {
  const low = await fetch(`${base}/api/orbit/deploy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ altitudeKm: 50 }),
  });
  assert.equal(low.status, 400);
  const high = await fetch(`${base}/api/orbit/deploy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ altitudeKm: 9000 }),
  });
  assert.equal(high.status, 400);
});

test('órbita: predice el paso sobre la estación y el eclipse', async () => {
  const deploy = await fetch(`${base}/api/orbit/deploy`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ altitudeKm: 550 }),
  });
  const sat = await deploy.json();

  const pass = await fetch(`${base}/api/orbit/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ satId: sat.id, action: 'PASS_WINDOW' }),
  }).then((r) => r.json());
  assert.equal(pass.station, 'Caracas');
  assert.ok(pass.pass === null || (pass.pass.maxElevationDeg >= 10 && pass.pass.durationSec > 0));

  const power = await fetch(`${base}/api/orbit/command`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ satId: sat.id, action: 'POWER_ANALYSIS' }),
  }).then((r) => r.json());
  assert.ok(power.eclipseFraction >= 0 && power.eclipseFraction <= 1);
  assert.ok(power.sunlitMinutesPerOrbit > 0);
});

test('proveedores: lista presets reales sin claves', async () => {
  const res = await fetch(`${base}/api/providers`);
  assert.equal(res.status, 200);
  const { providers } = await res.json();
  assert.ok(providers.length >= 6);
  const groq = providers.find((p) => p.id === 'groq');
  assert.match(groq.baseUrl, /^https:\/\/api\.groq\.com/);
  assert.ok(groq.models.length >= 1);
  // Los "keyHint" son marcadores de posición, nunca claves reales.
  for (const provider of providers) {
    assert.ok(
      provider.keyHint === 'sin clave' || provider.keyHint.includes('...'),
      'keyHint debe ser un marcador: ' + provider.keyHint,
    );
  }
});

test('repo: valida el formato y rechaza rutas raras', async () => {
  const bad = await fetch(`${base}/api/repo?name=esto-no-es-un-repo`);
  assert.equal(bad.status, 400);
  const traversal = await fetch(`${base}/api/repo?name=${encodeURIComponent('../../etc/passwd')}`);
  assert.equal(traversal.status, 400);
  const empty = await fetch(`${base}/api/repo`);
  assert.equal(empty.status, 400);
});

test('el HTML versiona app.js para que el navegador no use caché vieja', async () => {
  const html = await fetch(`${base}/`).then((r) => r.text());
  const match = html.match(/app\.js\?v=([a-f0-9]{10})/);
  assert.ok(match, 'el shell debe referenciar app.js con versión');
  assert.ok(html.includes(`styles.css?v=${match[1]}`));
  const asset = await fetch(`${base}/app.js?v=${match[1]}`);
  assert.equal(asset.status, 200);
});

test('la consola interactiva se sirve con assets versionados', async () => {
  const res = await fetch(`${base}/consola`);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /consola\.js\?v=[a-f0-9]{10}/);
  assert.match(html, /consola\.css\?v=[a-f0-9]{10}/);
  assert.ok(!html.includes('__ASSET_VERSION__'), 'no debe quedar el marcador sin sustituir');
  assert.ok(html.includes('id="emotion-chips"'));
});

test('el dictado sin clave explica qué falta en vez de fallar en silencio', async () => {
  const res = await fetch(`${base}/api/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio: 'data:audio/webm;base64,AAAA' }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.code, 'NO_KEY');
  assert.match(body.error, /Whisper/);
});

test('el dictado rechaza lo que no es audio en base64', async () => {
  for (const audio of ['https://evil.example.com/a.mp3', 'data:image/png;base64,AAAA']) {
    const res = await fetch(`${base}/api/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audio }),
    });
    assert.equal(res.status, 400);
    assert.equal((await res.json()).code, 'BAD_AUDIO');
  }
});

test('la CSP deja sonar la muestra de voz guardada como data URL', async () => {
  const res = await fetch(`${base}/consola`);
  const csp = res.headers.get('content-security-policy') || '';
  assert.match(csp, /media-src[^;]*data:/);
});

test('la tarjeta de voz sube archivo con botón real y acepta formatos de móvil', async () => {
  const res = await fetch(`${base}/consola`);
  const html = await res.text();
  assert.ok(html.includes('id="voice-pick"'), 'falta el botón que abre el selector');
  assert.ok(!/<label[^>]*for="voice-file"/.test(html), 'un label sobre un input oculto no abre el selector en todos los navegadores');
  assert.match(html, /accept="[^"]*\.opus/);
  assert.match(html, /accept="[^"]*\.m4a/);
});

test('la muestra de voz se guarda en IndexedDB con margen para archivos grandes', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'consola.js'), 'utf8');
  assert.ok(source.includes('indexedDB.open'), 'debe usar IndexedDB, no localStorage');
  assert.match(source, /SAMPLE_MAX_BYTES = 60 \* 1024 \* 1024/);
  assert.ok(source.includes('createObjectURL'), 'la reproducción usa URL del blob');
});

test('las rutas de voz piden la clave de ElevenLabs antes de llamar a nadie', async () => {
  const tts = await fetch(`${base}/api/voice/tts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'hola', voiceId: 'voz' }),
  });
  assert.equal(tts.status, 400);
  assert.equal((await tts.json()).code, 'NO_KEY');

  const clone = await fetch(`${base}/api/voice/clone`, {
    method: 'POST',
    headers: { 'content-type': 'audio/mpeg' },
    body: Buffer.from('audio'),
  });
  assert.equal(clone.status, 400);
  assert.equal((await clone.json()).code, 'NO_KEY');
});

test('el módulo de voz traduce los errores de ElevenLabs y devuelve audio', async () => {
  const { cloneVoice, synthesize, VoiceError } = require('../src/voice');

  const reject = async () => new Response(JSON.stringify({ detail: { message: 'invalid api key' } }), { status: 401 });
  await assert.rejects(
    cloneVoice({ name: 'x', mime: 'audio/mpeg', buffer: Buffer.from('a') }, { key: 'k', fetchImpl: reject }),
    (err) => err instanceof VoiceError && err.code === 'BAD_KEY',
  );

  const created = async () => new Response(JSON.stringify({ voice_id: 'voz-123' }), { status: 200 });
  const cloned = await cloneVoice({ name: 'x', mime: 'audio/mpeg', buffer: Buffer.from('a') }, { key: 'k', fetchImpl: created });
  assert.equal(cloned.voiceId, 'voz-123');

  const audio = async () => new Response(Buffer.from([0xff, 0xfb, 0x90]), {
    status: 200,
    headers: { 'content-type': 'audio/mpeg' },
  });
  const out = await synthesize({ text: 'hola', voiceId: 'voz-123' }, { key: 'k', fetchImpl: audio });
  assert.equal(out.audio.length, 3);
  assert.equal(out.contentType, 'audio/mpeg');
});

test('la consola incluye el panel de voz clonada', async () => {
  const res = await fetch(`${base}/consola`);
  const html = await res.text();
  for (const id of ['clone-key', 'clone-btn', 'clone-use', 'clone-status']) {
    assert.ok(html.includes(`id="${id}"`), `falta ${id}`);
  }
});

test('el extractor reconoce vallas de código y rutas sueltas', () => {
  const { extractCode } = require('../src/dev');
  const fenced = extractCode('Mira:\n\n```js\n// src/a.js\nconsole.log(1);\n```\n\nListo.');
  assert.equal(fenced.blocks.length, 1);
  assert.equal(fenced.blocks[0].file, 'src/a.js');
  assert.equal(fenced.prose, 'Mira:\n\nListo.');

  const plain = extractCode('# /lib/iva.js\nfunction x() {}\n\n# /test/iva.test.js\nimport y from z\n\n# Ejecución\nCorre npm test.');
  assert.deepEqual(plain.blocks.map((b) => b.file), ['/lib/iva.js', '/test/iva.test.js']);
  assert.match(plain.prose, /Ejecución/);
  assert.equal(plain.blocks[0].language, 'javascript');
});

test('el taller de desarrollo valida el objetivo', async () => {
  const res = await fetch(`${base}/api/develop`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ goal: 'corto' }),
  });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /objetivo/i);
});

test('las propuestas se guardan, listan y aprueban', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glenis-dev-'));
  const { DevStore } = require('../src/dev');
  const { createApp } = require('../src/app');
  const local = createApp({ devStore: new DevStore(path.join(dir, 'dev.json')) });
  const server = local.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const address = `http://127.0.0.1:${server.address().port}`;
  try {
    const saved = await (await fetch(`${address}/api/develop/proposals`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        goal: 'Añadir un endpoint de tareas',
        language: 'JavaScript',
        model: 'prueba',
        prose: 'Se ejecuta con npm test.',
        blocks: [{ language: 'javascript', file: 'src/tareas.js', code: 'module.exports = {};' }],
      }),
    })).json();
    assert.equal(saved.ok, true);
    assert.equal(saved.proposal.status, 'pendiente');

    const listed = await (await fetch(`${address}/api/develop/proposals`)).json();
    assert.equal(listed.proposals.length, 1);
    assert.equal(listed.proposals[0].blocks[0].code, 'module.exports = {};');

    const approved = await (await fetch(`${address}/api/develop/proposals/${saved.proposal.id}/approve`, {
      method: 'POST',
    })).json();
    assert.equal(approved.proposal.status, 'aprobada');

    const missing = await fetch(`${address}/api/develop/proposals/no-existe/approve`, { method: 'POST' });
    assert.equal(missing.status, 404);
  } finally {
    server.close();
  }
});

test('el taller publica el plan del proveedor y extrae código sin llamar al modelo', async () => {
  const plan = await (await fetch(`${base}/api/develop/plan`)).json();
  assert.equal(plan.ok, true);
  assert.match(plan.system, /ingeniero de software/i);
  assert.equal(typeof plan.direct, 'boolean');

  const extracted = await (await fetch(`${base}/api/develop/extract`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: '```js\n// src/x.js\nconsole.log(1);\n```' }),
  })).json();
  assert.equal(extracted.blocks.length, 1);
  assert.equal(extracted.blocks[0].file, 'src/x.js');

  const empty = await fetch(`${base}/api/develop/extract`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: '   ' }),
  });
  assert.equal(empty.status, 400);
});

test('la voz natural de Gemini exige clave y arma un WAV válido', async () => {
  const { pcmToWav, synthesizeGemini } = require('../src/voice');

  const pcm = Buffer.alloc(4800);
  const wav = pcmToWav(pcm, { rate: 24000 });
  assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
  assert.equal(wav.subarray(8, 12).toString(), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.equal(wav.length, 44 + pcm.length);

  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: Buffer.alloc(96).toString('base64') } }] } }],
    }),
  });
  const out = await synthesizeGemini({ text: 'hola', voice: 'Kore', key: 'k', fetchImpl: fakeFetch });
  assert.equal(out.contentType, 'audio/wav');
  assert.equal(out.voice, 'Kore');
  assert.equal(out.audio.subarray(0, 4).toString(), 'RIFF');

  const missing = await fetch(`${base}/api/voice/tts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ engine: 'gemini', text: 'hola' }),
  });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).code, 'NO_KEY');

  const page = await (await fetch(`${base}/consola.html`)).text();
  assert.match(page, /natural-key/);
  assert.match(page, /Voz natural/);
});

test('la consola responde en voz alta al usar el micrófono y vuelve a escuchar', async () => {
  const code = await (await fetch(`${base}/consola.js`)).text();
  assert.match(code, /function enableVoiceForReply/);
  assert.match(code, /enableVoiceForReply\(\);/);
  assert.match(code, /state\.handsFree = store\('glenis\.handsfree'\) !== '0'/);
  assert.match(code, /vía servidor/);
});

test('los modelos de Gemini del enrutador no están retirados', async () => {
  const res = await (await fetch(`${base}/api/providers`)).json();
  const gemini = res.providers.find((item) => item.id === 'gemini');
  assert.ok(gemini, 'falta el motor de Gemini');
  assert.ok(gemini.models.includes('gemini-3.5-flash-lite'));
  assert.ok(!gemini.models.some((model) => /gemini-1\.5|gemini-2\.0/.test(model)));
});

test('Gemini pasa la voz a texto y la ruta lo protege', async () => {
  const { transcribeGemini } = require('../src/voice');

  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({ candidates: [{ content: { parts: [{ text: ' «Hola, soy Glenis.» ' }] } }] }),
  });
  const out = await transcribeGemini({
    audio: Buffer.from('RIFF....WAVE'), mimeType: 'audio/wav', key: 'k', fetchImpl: fakeFetch,
  });
  assert.equal(out.text, 'Hola, soy Glenis.');

  await assert.rejects(
    () => transcribeGemini({ audio: Buffer.from('x'), mimeType: 'audio/webm', key: 'k', fetchImpl: fakeFetch }),
    (err) => err.code === 'BAD_MIME',
  );

  const sinClave = await fetch(`${base}/api/voice/stt`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ engine: 'gemini', audio: 'AAAA', mimeType: 'audio/wav' }),
  });
  assert.equal(sinClave.status, 400);
  assert.equal((await sinClave.json()).code, 'NO_KEY');

  const code = await (await fetch(`${base}/voz.js`)).text();
  assert.match(code, /async function audioToWav/);
  assert.match(code, /async function transcribeNatural/);
});

test('el chat dicta y envía solo, y puede usar la voz natural elegida', async () => {
  const code = await (await fetch(`${base}/app.js`)).text();
  assert.match(code, /function enableVoiceForReply/);
  assert.match(code, /sendMessage\(text\);/);
  assert.match(code, /function speakWithSystem/);
  assert.match(code, /glenis\.usegemini/);
});

test('la pestaña de auto-desarrollo está enlazada y servida', async () => {
  const page = await fetch(`${base}/desarrollo`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.ok(html.includes('id="dev-run"'));
  assert.ok(html.includes('id="dev-goal"'));
  for (const route of ['/', '/consola']) {
    const shell = await (await fetch(`${base}${route}`)).text();
    assert.ok(shell.includes('/desarrollo.html'), `${route} no enlaza la pestaña`);
  }
});

test('el chat carga el módulo de voz compartido', async () => {
  const res = await fetch(`${base}/`);
  const html = await res.text();
  assert.match(html, /voz\.js\?v=[a-f0-9]{10}/);
});

test('la consola incluye la voz de referencia y los controles móviles', async () => {
  const res = await fetch(`${base}/consola`);
  const html = await res.text();
  assert.match(html, /voz\.js\?v=[a-f0-9]{10}/);
  for (const id of ['voice-sample-btn', 'voice-sample-status', 'voice-file', 'voice-clear', 'm-mic', 'm-cam', 'm-spk']) {
    assert.ok(html.includes(`id="${id}"`), `falta el control ${id}`);
  }
});


test('el chat acepta una imagen JPEG y rechaza URLs o tipos raros', () => {
  const jpeg = 'data:image/jpeg;base64,' + 'A'.repeat(120);
  const ok = validateChat({ sessionId: 'sesion-1234', message: 'mira esto', image: jpeg });
  assert.equal(ok.image, jpeg);

  assert.throws(
    () => validateChat({ sessionId: 'sesion-1234', message: 'x', image: 'https://evil.example.com/a.jpg' }),
    ValidationError,
  );
  assert.throws(
    () => validateChat({ sessionId: 'sesion-1234', message: 'x', image: 'data:image/svg+xml;base64,AAAA' }),
    ValidationError,
  );
  assert.throws(
    () => validateChat({ sessionId: 'sesion-1234', message: 'x', image: 'data:image/png;base64,' + 'A'.repeat(2_600_000) }),
    ValidationError,
  );
});
