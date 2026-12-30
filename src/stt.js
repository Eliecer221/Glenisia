const MAX_AUDIO_BYTES = 8 * 1024 * 1024;

const AUDIO_PATTERN = /^data:audio\/(webm|ogg|wav|x-wav|mpeg|mp4|m4a|flac);base64,[A-Za-z0-9+/=]+$/;

const DEFAULT_STT = {
  base: 'https://api.groq.com/openai/v1',
  model: 'whisper-large-v3-turbo',
};

class STTError extends Error {
  constructor(message, { status = 502, code = 'STT_ERROR' } = {}) {
    super(message);
    this.name = 'STTError';
    this.status = status;
    this.code = code;
  }
}

// El endpoint de voz se deduce del proveedor de chat (misma base, ruta de audio).
function deriveBase(rawBase) {
  const base = String(rawBase || '').trim().replace(/\/+$/, '');
  if (!base) return DEFAULT_STT.base;
  return base.replace(/\/chat\/completions$/, '');
}

function resolveSTTConnection(headers = {}) {
  const key = String(headers['x-glenis-key'] || '').trim();
  const base = deriveBase(headers['x-glenis-stt-base'] || headers['x-glenis-base']);
  const model = String(headers['x-glenis-stt-model'] || '').trim() || DEFAULT_STT.model;
  return { key, base, model };
}

function parseAudio(raw) {
  if (typeof raw !== 'string' || !AUDIO_PATTERN.test(raw)) {
    throw new STTError('El audio debe ser una data URL (webm, ogg, wav, mp4, m4a o flac) en base64.', {
      status: 400,
      code: 'BAD_AUDIO',
    });
  }
  const comma = raw.indexOf(',');
  const mime = raw.slice(5, comma).replace(';base64', '');
  const buffer = Buffer.from(raw.slice(comma + 1), 'base64');
  if (buffer.length === 0) {
    throw new STTError('El audio llegó vacío.', { status: 400, code: 'EMPTY_AUDIO' });
  }
  if (buffer.length > MAX_AUDIO_BYTES) {
    throw new STTError('El audio supera el límite de 8 MB.', { status: 413, code: 'AUDIO_TOO_LARGE' });
  }
  return { buffer, mime };
}

async function transcribe(audio, { lang = 'es', conn }) {
  if (!conn.key) {
    throw new STTError(
      'No hay clave para transcribir. Groq ofrece Whisper gratis: elige Groq en Motores y pega tu clave gsk_…',
      { status: 400, code: 'NO_KEY' },
    );
  }

  const form = new FormData();
  form.append('file', new Blob([audio.buffer], { type: audio.mime }), 'audio.webm');
  form.append('model', conn.model);
  if (lang) form.append('language', String(lang).slice(0, 5));
  form.append('response_format', 'json');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  let res;
  try {
    res = await fetch(`${conn.base}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${conn.key}` },
      body: form,
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    throw new STTError(
      err.name === 'AbortError' ? 'El servicio de voz tardó demasiado.' : 'No se pudo conectar con el servicio de voz.',
      { status: 504, code: err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK' },
    );
  }
  clearTimeout(timer);

  const raw = await res.text();
  if (!res.ok) {
    const message = res.status === 401 || res.status === 403
      ? 'La clave fue rechazada por el servicio de voz.'
      : res.status === 404
        ? `Ese proveedor no expone /audio/transcriptions (${conn.base}).`
        : 'El servicio de voz respondió ' + res.status + '.';
    throw new STTError(message, { status: res.status === 401 ? 401 : 502, code: 'STT_PROVIDER' });
  }

  let text = '';
  try {
    text = String(JSON.parse(raw).text || '').trim();
  } catch {
    text = raw.trim();
  }
  if (!text) {
    throw new STTError('El servicio de voz no devolvió texto: el audio puede estar en silencio.', {
      status: 422,
      code: 'EMPTY_TRANSCRIPT',
    });
  }
  return text;
}

module.exports = { transcribe, parseAudio, resolveSTTConnection, STTError, MAX_AUDIO_BYTES };
