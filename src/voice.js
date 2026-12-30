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

function resolveVoiceKey(headers = {}) {
  const key = String(headers['x-voice-key'] || '').trim();
  if (!key) {
    throw new VoiceError(
      'NO_KEY',
      'Falta la clave de ElevenLabs. Créala en elevenlabs.io → perfil → API key y pégala aquí.',
      400,
    );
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

module.exports = { VoiceError, resolveVoiceKey, cloneVoice, synthesize, DEFAULT_MODEL };
