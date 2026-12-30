// Clonación y síntesis con ElevenLabs. La clave viaja en cada petición desde el
// navegador del dueño y no se guarda en el servidor.

const ELEVEN_BASE = 'https://api.elevenlabs.io/v1';
const DEFAULT_MODEL = 'eleven_multilingual_v2';

class VoiceError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'VoiceError';
    this.code = code;
    this.status = status;
  }
}

const KEY_HELP = {
  elevenlabs: 'Falta la clave de ElevenLabs. Créala en elevenlabs.io → perfil → API key y pégala aquí.',
  gemini: 'Falta tu clave de Gemini. Sácala gratis en aistudio.google.com/apikey y pégala aquí.',
};

function resolveVoiceKey(headers = {}, engine = 'elevenlabs') {
  const key = String(headers['x-voice-key'] || '').trim();
  if (!key) {
    throw new VoiceError('NO_KEY', KEY_HELP[engine] || KEY_HELP.elevenlabs, 400);
  }
  return key;
}

function providerError(status, body) {
  let detail = '';
  try {
    const parsed = JSON.parse(body);
    detail = parsed.detail && (parsed.detail.message || parsed.detail.status || parsed.detail);
    if (typeof detail !== 'string') detail = JSON.stringify(detail);
  } catch {
    detail = String(body || '').slice(0, 200);
  }
  if (status === 401 || status === 403) {
    return new VoiceError(
      'BAD_KEY',
      `ElevenLabs rechazó la clave (${status}). ${detail || ''}`.trim(),
      401,
    );
  }
  if (status === 422) {
    return new VoiceError(
      'SAMPLE_REJECTED',
      `El audio no sirve para clonar: ${detail || 'muy corto o con ruido'}`,
      422,
    );
  }
  if (status === 429) {
    return new VoiceError('LIMIT', 'ElevenLabs limita las peticiones de tu plan. Espera un momento.', 429);
  }
  return new VoiceError('VOICE_PROVIDER', `ElevenLabs respondió ${status}: ${detail || 'sin detalle'}`, 502);
}

async function cloneVoice({ name, mime, buffer }, { key, fetchImpl = fetch }) {
  const form = new FormData();
  form.append('name', String(name || 'Glenis').slice(0, 80));
  form.append('files', new Blob([buffer], { type: mime || 'audio/mpeg' }), 'muestra.audio');
  form.append('description', 'Voz de referencia de Glenis IA');

  const res = await fetchImpl(`${ELEVEN_BASE}/voices/add`, {
    method: 'POST',
    headers: { 'xi-api-key': key },
    body: form,
  });
  if (!res.ok) throw providerError(res.status, await res.text());
  const data = await res.json();
  if (!data.voice_id) throw new VoiceError('VOICE_PROVIDER', 'ElevenLabs no devolvió identificador de voz.', 502);
  return { voiceId: data.voice_id, name: String(name || 'Glenis') };
}

async function synthesize({ text, voiceId, modelId = DEFAULT_MODEL }, { key, fetchImpl = fetch }) {
  const clean = String(text || '').trim().slice(0, 2500);
  if (!clean) throw new VoiceError('EMPTY_TEXT', 'No hay texto para leer.', 400);
  if (!voiceId) throw new VoiceError('NO_VOICE', 'Primero crea la voz clonada con tu muestra.', 400);

  const url = `${ELEVEN_BASE}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'xi-api-key': key, 'content-type': 'application/json', accept: 'audio/mpeg' },
    body: JSON.stringify({ text: clean, model_id: modelId }),
  });
  if (!res.ok) throw providerError(res.status, await res.text());
  const audio = Buffer.from(await res.arrayBuffer());
  if (!audio.length) throw new VoiceError('VOICE_PROVIDER', 'ElevenLabs devolvió audio vacío.', 502);
  return { audio, contentType: res.headers.get('content-type') || 'audio/mpeg' };
}

const GEMINI_TTS_URL = 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-preview-tts:generateContent';
const GEMINI_VOICES = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Aoede', 'Leda', 'Orus', 'Zephyr', 'Callirrhoe', 'Autonoe'];

function pcmToWav(pcm, { rate = 24000, channels = 1, bits = 16 } = {}) {
  const header = Buffer.alloc(44);
  const byteRate = (rate * channels * bits) / 8;
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE((channels * bits) / 8, 32);
  header.writeUInt16LE(bits, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

// Voz natural sin clonación: el plan gratuito de Gemini incluye TTS.
async function synthesizeGemini({ text, voice, key, fetchImpl = fetch }) {
  const clean = String(text || '').trim().slice(0, 2000);
  if (!clean) throw new VoiceError('EMPTY_TEXT', 'No hay texto para leer.', 400);
  const voiceName = GEMINI_VOICES.includes(voice) ? voice : 'Kore';

  const res = await fetchWithRetry(fetchImpl, GEMINI_TTS_URL, {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: clean }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName } } },
      },
    }),
  });
  if (!res.ok) {
    const body = await res.text();
    let detail = '';
    try {
      detail = JSON.parse(body)?.error?.message || '';
    } catch {
      detail = body.slice(0, 200);
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new VoiceError('BAD_KEY', `Gemini rechazó la clave (${res.status}). ${detail}`.trim(), 401);
    }
    if (res.status === 429) {
      throw new VoiceError('LIMIT', 'Gemini alcanzó su límite gratuito. Espera un minuto.', 429);
    }
    throw new VoiceError('VOICE_PROVIDER', `Gemini respondió ${res.status}: ${detail || 'sin detalle'}`, 502);
  }

  const data = await res.json();
  const part = data?.candidates?.[0]?.content?.parts?.find((item) => item.inlineData);
  const base64 = part && part.inlineData && part.inlineData.data;
  if (!base64) throw new VoiceError('VOICE_PROVIDER', 'Gemini no devolvió audio.', 502);
  const pcm = Buffer.from(base64, 'base64');
  if (!pcm.length) throw new VoiceError('VOICE_PROVIDER', 'Gemini devolvió audio vacío.', 502);
  const rateMatch = /rate=(\d+)/.exec(part.inlineData.mimeType || '');
  return { audio: pcmToWav(pcm, { rate: rateMatch ? Number(rateMatch[1]) : 24000 }), contentType: 'audio/wav', voice: voiceName };
}

// Gemini devuelve 503/502 de vez en cuando: un reintento corto evita que el
// usuario vea un fallo que se arregla solo.
async function fetchWithRetry(fetchImpl, url, init, attempts = 2) {
  let res = await fetchImpl(url, init);
  for (let i = 1; i < attempts; i += 1) {
    if (res.status !== 429 && res.status < 500) break;
    await new Promise((resolve) => setTimeout(resolve, 700 * i));
    res = await fetchImpl(url, init);
  }
  return res;
}

const GEMINI_STT_MODEL = process.env.GEMINI_STT_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_STT_URL = (model) => `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
const STT_MIME_OK = new Set([
  'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/mp3', 'audio/aiff',
  'audio/aac', 'audio/ogg', 'audio/flac', 'audio/x-flac', 'audio/mp4', 'audio/m4a',
]);

function geminiError(res, status, detail, what) {
  if (status === 400 || status === 401 || status === 403) {
    return new VoiceError('BAD_KEY', `Gemini rechazó la clave (${status}). ${detail}`.trim(), 401);
  }
  if (status === 429) {
    return new VoiceError('LIMIT', `Gemini alcanzó su límite gratuito. Espera un minuto (${what}).`, 429);
  }
  return new VoiceError('STT_PROVIDER', `Gemini respondió ${status}: ${detail || 'sin detalle'}`, 502);
}

async function transcribeGemini({ audio, mimeType, key, lang = 'es', fetchImpl = fetch }) {
  const buffer = Buffer.isBuffer(audio) ? audio : Buffer.alloc(0);
  if (!buffer.length) throw new VoiceError('BAD_AUDIO', 'No llegó audio para transcribir.', 400);
  if (buffer.length > 12 * 1024 * 1024) {
    throw new VoiceError('AUDIO_TOO_BIG', 'La grabación pasa de 12 MB. Habla menos tiempo.', 413);
  }
  const mime = String(mimeType || 'audio/wav').split(';')[0].trim().toLowerCase();
  // Gemini no lee audio/webm (lo que graba Chrome por defecto): el navegador lo
  // convierte a WAV antes de subirlo, y aquí se avisa si algo se cuela.
  if (!STT_MIME_OK.has(mime)) {
    throw new VoiceError('BAD_MIME', `Gemini no acepta ${mime}. Usa WAV, MP3 u OGG.`, 415);
  }

  const res = await fetchWithRetry(fetchImpl, GEMINI_STT_URL(GEMINI_STT_MODEL), {
    method: 'POST',
    headers: { 'x-goog-api-key': key, 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{
        parts: [
          { text: `Transcribe literalmente este audio en ${lang === 'es' ? 'español' : lang}. Devuelve solo el texto dictado, sin comillas, sin comentarios y sin describir el audio.` },
          { inline_data: { mime_type: mime, data: buffer.toString('base64') } },
        ],
      }],
      generationConfig: { temperature: 0, maxOutputTokens: 512 },
    }),
  });
  if (!res.ok) {
    let detail = '';
    const body = await res.text();
    try {
      detail = JSON.parse(body)?.error?.message || '';
    } catch {
      detail = body.slice(0, 200);
    }
    throw geminiError(res, res.status, detail, 'transcripción');
  }
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || '')
    .join(' ')
    .replace(/^["'«»\s]+|["'«»\s]+$/g, '')
    .trim();
  if (!text) throw new VoiceError('EMPTY_TRANSCRIPT', 'No se entendió el audio. Habla más cerca del micrófono.', 422);
  return { text, model: GEMINI_STT_MODEL };
}

module.exports = {
  VoiceError,
  resolveVoiceKey,
  transcribeGemini,
  GEMINI_STT_MODEL,
  cloneVoice,
  synthesize,
  synthesizeGemini,
  pcmToWav,
  GEMINI_VOICES,
  DEFAULT_MODEL,
};
