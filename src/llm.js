const ALLOWED_HOSTS = new Set([
  'text.pollinations.ai',
  'api.openai.com',
  'api.groq.com',
  'openrouter.ai',
  'api.abliteration.ai',
  'api.together.xyz',
  'api.mistral.ai',
  'api.fireworks.ai',
  'api.deepseek.com',
  'api.x.ai',
  'api.cerebras.ai',
  'generativelanguage.googleapis.com',
  'router.huggingface.co',
  'localhost',
  '127.0.0.1',
]);

const DEFAULT_CONN = {
  baseUrl: (process.env.GLENIS_BASE_URL || 'https://text.pollinations.ai/openai').replace(/\/+$/, ''),
  model: process.env.GLENIS_MODEL || 'openai',
  apiKey: process.env.GLENIS_API_KEY || process.env.OPENAI_API_KEY || '',
  label: process.env.GLENIS_PROVIDER_LABEL || 'Glenis Cloud (público)',
};

const TIMEOUT_MS = Number(process.env.GLENIS_TIMEOUT_MS) || 120000;

class LLMError extends Error {
  constructor(message, { status = 502, code = 'LLM_ERROR' } = {}) {
    super(message);
    this.name = 'LLMError';
    this.status = status;
    this.code = code;
  }
}

function providerInfo() {
  return {
    baseUrl: DEFAULT_CONN.baseUrl,
    model: DEFAULT_CONN.model,
    label: DEFAULT_CONN.label,
    authenticated: Boolean(DEFAULT_CONN.apiKey),
  };
}

function sanitizeModel(model) {
  if (!model) return '';
  return String(model).trim().slice(0, 80).replace(/[^\w.:/@-]/g, '');
}

// Convierte las cabeceras del cliente (clave propia) en una conexion validada.
// La clave nunca se persiste: solo se reenvia al proveedor en esa peticion.
function resolveConnection(headers = {}) {
  const rawBase = String(headers['x-glenis-base'] || '').trim();
  const rawModel = sanitizeModel(headers['x-glenis-model']);
  const rawKey = String(headers['x-glenis-key'] || '').trim();

  if (!rawBase && !rawKey) return { ...DEFAULT_CONN, custom: false };

  if (!rawBase) throw new LLMError('Falta la URL base del proveedor en Ajustes.', { status: 400, code: 'BAD_PROVIDER' });
  const isLoopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(rawBase);
  if (!/^https:\/\//i.test(rawBase) && !isLoopback) {
    throw new LLMError(
      'La URL base debe empezar por https:// (solo se permite http:// en localhost).',
      { status: 400, code: 'BAD_PROVIDER' },
    );
  }
  let url;
  try {
    url = new URL(rawBase);
  } catch {
    throw new LLMError('La URL base no es válida.', { status: 400, code: 'BAD_PROVIDER' });
  }
  if (!ALLOWED_HOSTS.has(url.hostname)) {
    throw new LLMError(
      'Host no permitido. Usa uno de: ' + Array.from(ALLOWED_HOSTS).join(', '),
      { status: 400, code: 'BAD_PROVIDER' },
    );
  }
  if (rawKey.length > 400) throw new LLMError('La clave es demasiado larga.', { status: 400, code: 'BAD_PROVIDER' });

  return {
    baseUrl: url.href.replace(/\/+$/, ''),
    model: rawModel || 'gpt-4o-mini',
    apiKey: rawKey,
    label: url.hostname,
    custom: true,
  };
}

const RETRYABLE = new Set([408, 425, 429, 500, 502, 503, 504]);

async function requestProvider(conn, payload) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream, application/json',
  };
  if (conn.apiKey) headers.Authorization = `Bearer ${conn.apiKey}`;

  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(`${conn.baseUrl}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (res.ok) return res;

      const raw = await res.text().catch(() => '');
      const body = (() => {
        try { return JSON.parse(raw); } catch { return {}; }
      })();
      const providerCode = body?.error?.code || body?.code || '';

      if (res.status === 402 || providerCode === 'FREE_LIMIT') {
        throw new LLMError(
          'El proveedor público alcanzó su límite gratuito (1 respuesta cada 45 s). Abre Ajustes y usa tu propia clave para respuestas ilimitadas.',
          { status: 429, code: 'FREE_LIMIT' },
        );
      }
      if (res.status === 401 || res.status === 403) {
        throw new LLMError('La clave del proveedor es inválida o expiró. Revísala en Ajustes.', {
          status: 502,
          code: 'AUTH',
        });
      }

      lastError = new LLMError(`El proveedor respondió ${res.status}.`, {
        status: RETRYABLE.has(res.status) ? 503 : 502,
        code: 'PROVIDER_HTTP',
      });
      if (!RETRYABLE.has(res.status)) throw lastError;
    } catch (err) {
      if (err instanceof LLMError && ['FREE_LIMIT', 'AUTH', 'BAD_PROVIDER'].includes(err.code)) throw err;
      lastError = err instanceof LLMError
        ? err
        : new LLMError(
            err.name === 'TimeoutError' || err.name === 'AbortError'
              ? 'El proveedor tardó demasiado en responder.'
              : 'No se pudo conectar con el proveedor de IA.',
            { status: 504, code: err.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK' },
          );
      if (attempt === 2) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
  }
  throw lastError;
}

function basePayload(conn, messages, options) {
  return {
    model: conn.model,
    messages,
    temperature: options.temperature ?? 0.7,
    max_tokens: options.maxTokens ?? 1600,
    stream: Boolean(options.stream),
  };
}

async function chatOnce(messages, options = {}) {
  const conn = options.conn || DEFAULT_CONN;
  const res = await requestProvider(conn, basePayload(conn, messages, { ...options, stream: false }));
  const raw = await res.text();
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    if (raw.trim()) return raw.trim();
    throw new LLMError('El proveedor devolvió una respuesta vacía.', { code: 'EMPTY' });
  }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new LLMError('El proveedor devolvió una respuesta vacía.', { code: 'EMPTY' });
  }
  return content.trim();
}

async function* streamChat(messages, options = {}) {
  const conn = options.conn || DEFAULT_CONN;
  const res = await requestProvider(conn, basePayload(conn, messages, { ...options, stream: true }));

  const type = res.headers.get('content-type') || '';
  if (!type.includes('event-stream')) {
    const raw = await res.text();
    let text = '';
    try {
      text = JSON.parse(raw)?.choices?.[0]?.message?.content || '';
    } catch {
      text = raw;
    }
    if (text.trim()) yield text.trim();
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (payload === '[DONE]') return;
        try {
          const delta = JSON.parse(payload)?.choices?.[0]?.delta?.content;
          if (delta) yield delta;
        } catch {
          /* fragmento parcial, se descarta */
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function checkProvider(conn) {
  const reply = await chatOnce([{ role: 'user', content: 'Responde solo: ok' }], {
    conn,
    maxTokens: 8,
    temperature: 0,
  });
  return { ok: true, sample: reply.slice(0, 60) };
}

module.exports = { chatOnce, streamChat, providerInfo, checkProvider, resolveConnection, LLMError, ALLOWED_HOSTS };
