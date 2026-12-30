const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const {
  chatOnce,
  streamChat,
  providerInfo,
  checkProvider,
  resolveConnection,
  LLMError,
} = require('./llm');
const { Memory } = require('./memory');
const { Knowledge } = require('./knowledge');
const { OrbitConstellation } = require('./orbit');
const { listProviders } = require('./providers');
const { repoStatus } = require('./repo');
const { MODES, normalizeMode } = require('./prompts');
const { validateChat, validateSession, ValidationError } = require('./validate');
const { transcribe, parseAudio, resolveSTTConnection, STTError } = require('./stt');
const { VoiceError, resolveVoiceKey, cloneVoice, synthesize, synthesizeGemini, transcribeGemini } = require('./voice');
const { SYSTEM: DEV_SYSTEM, buildMessages: buildDevMessages, extractCode, DevStore } = require('./dev');

const VERSION = require('../package.json').version;

// El navegador llama al proveedor público directamente para usar la IP del
// visitante: evita el límite compartido y los bloqueos por IP de datacenter.
const PUBLIC_PROVIDER_ORIGINS = ['https://text.pollinations.ai'];

// El HTML referencia /app.js?v=__ASSET_VERSION__: al cambiar el JS cambia la URL
// y ningún navegador puede quedarse con una versión anterior tras un despliegue.
function assetVersion() {
  const publicDir = path.join(__dirname, '..', 'public');
  const hash = crypto.createHash('sha1');
  for (const file of ['app.js', 'styles.css', 'consola.js', 'consola.css']) {
    try {
      hash.update(fs.readFileSync(path.join(publicDir, file)));
    } catch {
      hash.update(file);
    }
  }
  return hash.digest('hex').slice(0, 10);
}

function createApp({
  memory = new Memory(),
  knowledge = new Knowledge(),
  orbit = new OrbitConstellation(),
  devStore = new DevStore(),
} = {}) {
  const app = express();
  const startedAt = Date.now();
  const stats = { requests: 0, messages: 0, errors: 0, lastError: null, lastLatencyMs: null };

  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", 'https://fonts.googleapis.com'],
          'font-src': ["'self'", 'https://fonts.gstatic.com'],
          'img-src': ["'self'", 'data:'],
          // api.github.com se consulta desde el navegador si el servidor está
          // limitado por GitHub (los IP de datacenter comparten cuota anónima).
          'connect-src': ["'self'", ...PUBLIC_PROVIDER_ORIGINS, 'https://api.github.com'],
          // Las muestras de voz se guardan como data URL y se reproducen con <audio>.
          'media-src': ["'self'", 'blob:', 'data:'],
          'frame-ancestors': ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  // El chat con imagen y el dictado envían cuerpos grandes: se parsean antes que el
  // límite general, que sigue siendo pequeño para el resto de rutas.
  const bigJson = express.json({ limit: '9mb' });
  app.use('/api/chat', bigJson);
  app.use('/api/transcribe', bigJson);
  // El audio de la muestra se envía en crudo para clonar la voz.
  app.use('/api/voice/clone', express.raw({ type: () => true, limit: '60mb' }));
  // El audio dictado viaja en base64: este parser va antes del límite general.
  app.use('/api/voice/stt', express.json({ limit: '16mb' }));
  app.use(express.json({ limit: '32kb' }));

  const shellPath = path.join(__dirname, '..', 'public', 'index.html');
  const consolePath = path.join(__dirname, '..', 'public', 'consola.html');
  const devPath = path.join(__dirname, '..', 'public', 'desarrollo.html');
  const shellCache = { version: null, html: null };

  const pages = new Map([
    ['/', shellPath],
    ['/index.html', shellPath],
    ['/consola', consolePath],
    ['/consola.html', consolePath],
    ['/desarrollo', devPath],
    ['/desarrollo.html', devPath],
  ]);

  app.get(['/', '/index.html', '/consola', '/consola.html', '/desarrollo', '/desarrollo.html'], (req, res, next) => {
    try {
      const version = assetVersion();
      if (shellCache.version !== version || !shellCache.pages) {
        shellCache.version = version;
        shellCache.pages = new Map(
          [...pages].map(([route, file]) => [
            route,
            fs.readFileSync(file, 'utf8').replaceAll('__ASSET_VERSION__', version),
          ]),
        );
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.type('html').send(shellCache.pages.get(req.path));
    } catch (err) {
      next(err);
    }
  });

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Demasiadas solicitudes. Espera un momento.' },
  });

  const chatLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 30,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Límite de mensajes por minuto alcanzado. Intenta de nuevo en un minuto.' },
  });

  app.use('/api', apiLimiter);

  app.get('/healthz', (req, res) => {
    res.json({ status: 'ok', version: VERSION, uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) });
  });

  app.get('/api/status', (req, res) => {
    const mem = process.memoryUsage();
    res.json({
      name: 'Glenis IA',
      version: VERSION,
      status: 'operational',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      node: process.version,
      provider: providerInfo(),
      sessions: memory.size,
      stats: { ...stats },
      memory: {
        rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
        heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
      },
      modes: Object.entries(MODES).map(([id, m]) => ({ id, label: m.label })),
    });
  });

  app.get('/api/config', (req, res) => {
    const mode = normalizeMode(req.query.mode);
    const preset = MODES[mode];
    const info = providerInfo();
    res.json({
      mode,
      temperature: preset.temperature,
      systemPrompt: preset.system,
      provider: info,
      direct: PUBLIC_PROVIDER_ORIGINS.some((origin) => info.baseUrl.startsWith(origin)),
    });
  });

  app.get('/api/providers', (req, res) => {
    res.json({ providers: listProviders() });
  });

  app.get('/api/repo', async (req, res, next) => {
    try {
      const status = await repoStatus(String(req.query.name || ''));
      res.json(status);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/check', chatLimiter, async (req, res, next) => {
    try {
      const conn = resolveConnection(req.headers);
      const result = await checkProvider(conn);
      res.json({ ok: true, provider: conn.label, model: conn.model, sample: result.sample });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/transcribe', chatLimiter, async (req, res, next) => {
    try {
      const audio = parseAudio(req.body && req.body.audio);
      const conn = resolveSTTConnection(req.headers);
      const text = await transcribe(audio, { lang: (req.body && req.body.lang) || 'es', conn });
      res.json({ ok: true, text, model: conn.model, provider: conn.base });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/develop', chatLimiter, async (req, res, next) => {
    try {
      const body = req.body || {};
      const goal = String(body.goal || '').trim();
      if (goal.length < 8) {
        throw new ValidationError('Describe el objetivo con al menos 8 caracteres.');
      }
      if (goal.length > 4000) {
        throw new ValidationError('El objetivo es demasiado largo (máximo 4000 caracteres).');
      }
      const conn = resolveConnection(req.headers);
      const messages = buildDevMessages({
        goal,
        language: String(body.language || '').slice(0, 40),
        context: String(body.context || '').slice(0, 4000),
      });
      const started = Date.now();
      const text = await chatOnce(messages, { temperature: 0.35, conn });
      const { blocks, prose } = extractCode(text);
      stats.requests += 1;
      res.json({
        ok: true,
        goal,
        language: body.language || '',
        blocks,
        prose,
        raw: text,
        model: conn.model,
        provider: conn.base,
        elapsedMs: Date.now() - started,
      });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/develop/plan', (req, res) => {
    const info = providerInfo();
    res.json({
      ok: true,
      system: DEV_SYSTEM,
      temperature: 0.35,
      model: info.model,
      baseUrl: info.baseUrl,
      direct: PUBLIC_PROVIDER_ORIGINS.some((origin) => info.baseUrl.startsWith(origin)),
    });
  });

  app.post('/api/develop/extract', (req, res, next) => {
    try {
      const text = String((req.body && req.body.text) || '').slice(0, 200000);
      if (!text.trim()) throw new ValidationError('No hay texto que analizar.');
      res.json({ ok: true, ...extractCode(text) });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/develop/proposals', (req, res) => {
    res.json({ ok: true, proposals: devStore.list(20) });
  });

  app.post('/api/develop/proposals', (req, res, next) => {
    try {
      const body = req.body || {};
      const record = devStore.save({
        goal: body.goal,
        language: body.language,
        model: body.model,
        prose: body.prose,
        blocks: Array.isArray(body.blocks) ? body.blocks : [],
      });
      res.json({ ok: true, proposal: { ...record, blocks: record.blocks.map((b) => ({ ...b, code: undefined })) } });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/develop/proposals/:id/approve', (req, res) => {
    const record = devStore.approve(req.params.id);
    if (!record) return res.status(404).json({ error: 'Propuesta no encontrada.' });
    res.json({ ok: true, proposal: { id: record.id, status: record.status, approvedAt: record.approvedAt } });
  });

  app.post('/api/voice/clone', chatLimiter, async (req, res, next) => {
    try {
      const key = resolveVoiceKey(req.headers);
      const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (!buffer.length) {
        throw new VoiceError('BAD_AUDIO', 'No llegó audio. Asigna primero tu muestra en la consola.', 400);
      }
      const name = decodeURIComponent(String(req.headers['x-voice-name'] || 'Glenis'));
      const mime = String(req.headers['content-type'] || 'audio/mpeg').split(';')[0];
      const result = await cloneVoice({ name, mime, buffer }, { key });
      res.json({ ok: true, ...result, bytes: buffer.length });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/voice/stt', chatLimiter, async (req, res, next) => {
    try {
      const body = req.body || {};
      const engine = String(body.engine || 'gemini').toLowerCase();
      if (engine !== 'gemini') {
        throw new VoiceError('BAD_ENGINE', 'Solo el motor Gemini transcribe aquí. El resto usa /api/transcribe.', 400);
      }
      const key = resolveVoiceKey(req.headers, 'gemini');
      const raw = String(body.audio || '');
      const base64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
      const audio = Buffer.from(base64, 'base64');
      const mimeType = body.mimeType || 'audio/wav';
      const result = await transcribeGemini({ audio, mimeType, key, lang: body.lang || 'es' });
      res.json({ ok: true, ...result });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/voice/tts', chatLimiter, async (req, res, next) => {
    try {
      const body = req.body || {};
      const engine = String(body.engine || 'elevenlabs').toLowerCase();
      const key = resolveVoiceKey(req.headers, engine === 'gemini' ? 'gemini' : 'elevenlabs');
      const { audio, contentType } = engine === 'gemini'
        ? await synthesizeGemini({ text: body.text, voice: body.voice, key })
        : await synthesize(
            { text: body.text, voiceId: body.voiceId, modelId: body.modelId },
            { key },
          );
      res.set('content-type', contentType);
      res.set('cache-control', 'no-store');
      res.send(audio);
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/chat', chatLimiter, async (req, res, next) => {
    let payload;
    try {
      payload = validateChat(req.body);
    } catch (err) {
      return next(err);
    }

    let conn;
    try {
      conn = resolveConnection(req.headers);
    } catch (err) {
      return next(err);
    }

    const { sessionId, message, stream, image } = payload;
    const mode = normalizeMode(payload.mode);
    const config = MODES[mode];
    const history = memory.history(sessionId);
    const userContent = image
      ? [
          { type: 'text', text: message },
          { type: 'image_url', image_url: { url: image } },
        ]
      : message;
    const messages = [
      { role: 'system', content: config.system },
      ...history,
      { role: 'user', content: userContent },
    ];

    stats.requests += 1;
    const started = Date.now();

    if (!stream) {
      try {
        const reply = await chatOnce(messages, { temperature: config.temperature, conn });
        memory.append(sessionId, 'user', message);
        memory.append(sessionId, 'assistant', reply);
        stats.messages += 1;
        stats.lastLatencyMs = Date.now() - started;
        return res.json({
          reply,
          mode,
          sessionId,
          elapsedMs: stats.lastLatencyMs,
          provider: conn.label,
          customProvider: Boolean(conn.custom),
        });
      } catch (err) {
        return next(err);
      }
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    const send = (event, data) => {
      if (res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    send('meta', {
      mode,
      sessionId,
      model: conn.model,
      provider: conn.label,
      customProvider: Boolean(conn.custom),
    });

    let text = '';
    try {
      for await (const delta of streamChat(messages, { temperature: config.temperature, conn })) {
        text += delta;
        send('delta', { delta });
      }

      if (!text.trim()) {
        text = await chatOnce(messages, { temperature: config.temperature, conn });
        send('delta', { delta: text });
      }

      memory.append(sessionId, 'user', message);
      memory.append(sessionId, 'assistant', text);
      stats.messages += 1;
      stats.lastLatencyMs = Date.now() - started;
      send('done', { elapsedMs: stats.lastLatencyMs, chars: text.length });
      res.end();
    } catch (err) {
      stats.errors += 1;
      stats.lastError = { message: err.message, at: new Date().toISOString() };
      send('error', {
        message: err instanceof LLMError ? err.message : 'Error inesperado al generar la respuesta.',
        code: err.code || 'INTERNAL',
      });
      res.end();
    }
  });

  app.get('/api/knowledge', async (req, res, next) => {
    try {
      res.json(await knowledge.summary());
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/knowledge/entries', async (req, res, next) => {
    try {
      const entries = await knowledge.list({ collection: req.query.collection, limit: req.query.limit });
      res.json({ entries });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/knowledge', chatLimiter, async (req, res, next) => {
    try {
      const { topic, content, model, collection } = req.body || {};
      if (typeof topic !== 'string' || topic.trim().length < 3) {
        return res.status(400).json({ error: 'El tema debe tener al menos 3 caracteres.' });
      }
      if (typeof content !== 'string' || content.trim().length < 20) {
        return res.status(400).json({ error: 'El contenido es demasiado corto para guardarlo.' });
      }
      const entry = await knowledge.add({ topic, content, model, collection });
      res.status(201).json(entry);
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/knowledge/:id', async (req, res, next) => {
    try {
      const removed = await knowledge.remove(req.params.id);
      if (!removed) return res.status(404).json({ error: 'Entrada no encontrada.' });
      res.json({ removed: true });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/orbit', (req, res, next) => {
    try {
      res.json({
        station: orbit.station,
        satellites: orbit.list(),
        events: orbit.events(30),
      });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orbit/deploy', chatLimiter, (req, res, next) => {
    try {
      const { name, altitudeKm, inclinationDeg } = req.body || {};
      res.status(201).json(orbit.deploy({ name, altitudeKm, inclinationDeg }));
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/orbit/command', chatLimiter, (req, res, next) => {
    try {
      const { satId, action } = req.body || {};
      res.json(orbit.command({ satId, action }));
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/orbit/:id', (req, res, next) => {
    try {
      const removed = orbit.remove(req.params.id);
      if (!removed) return res.status(404).json({ error: 'Satélite no encontrado.' });
      res.json({ removed: true });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/reset', (req, res, next) => {
    try {
      const { sessionId } = validateSession(req.body);
      memory.reset(sessionId);
      res.json({ reset: true, sessionId });
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/history', (req, res, next) => {
    try {
      const { sessionId } = validateSession({ sessionId: req.query.sessionId });
      res.json({ sessionId, messages: memory.history(sessionId) });
    } catch (err) {
      next(err);
    }
  });

  app.use(
    express.static(path.join(__dirname, '..', 'public'), {
      extensions: ['html'],
      etag: true,
      setHeaders(res, filePath) {
        // El HTML y el JS deben revalidarse: si no, tras un despliegue el
        // navegador sigue ejecutando la versión anterior durante una hora.
        if (/\.(?:html|js|css|webmanifest)$/.test(filePath)) {
          res.setHeader('Cache-Control', 'no-cache');
        } else {
          res.setHeader('Cache-Control', 'public, max-age=3600');
        }
      },
    }),
  );

  app.use((req, res) => {
    res.status(404).json({ error: 'Ruta no encontrada.' });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return res.end();
    const status = err.status || 500;
    if (status >= 500) {
      stats.errors += 1;
      stats.lastError = { message: err.message, at: new Date().toISOString() };
    }
    if (err instanceof ValidationError) {
      return res.status(400).json({ error: err.message });
    }
    if (err instanceof STTError) {
      return res.status(status).json({ error: err.message, code: err.code });
    }
    if (err instanceof VoiceError) {
      return res.status(status).json({ error: err.message, code: err.code });
    }
    return res.status(status).json({
      error: err instanceof LLMError ? err.message : 'Error interno del servidor.',
      code: err.code,
    });
  });

  app.locals.memory = memory;
  app.locals.stats = stats;
  return app;
}

module.exports = { createApp, VERSION };
