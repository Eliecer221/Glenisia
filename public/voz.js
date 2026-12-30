// Voz del navegador: dictado con SpeechRecognition y lectura con speechSynthesis.
// No hay servicio propio ni grabación: si el navegador no lo expone, se dice.
(() => {
  'use strict';

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  const state = {
    rec: null,
    listening: false,
    handlers: null,
  };

  function canListen() {
    return typeof Recognition === 'function';
  }

  function canSpeak() {
    return typeof window.speechSynthesis === 'object'
      && typeof window.SpeechSynthesisUtterance === 'function';
  }

  function listenErrorText(code) {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'Micrófono bloqueado: permite el acceso en el candado de la barra de direcciones.';
      case 'no-speech':
        return 'No llegó audio. Acércate al micrófono y vuelve a intentarlo.';
      case 'audio-capture':
        return 'No se encontró ningún micrófono conectado.';
      case 'network':
        return 'El reconocimiento necesita internet en este navegador (Chrome usa su servicio).';
      case 'aborted':
        return 'Escucha cancelada.';
      default:
        return 'El reconocimiento de voz falló (' + code + ').';
    }
  }

  function listen(handlers = {}) {
    if (!canListen()) {
      if (handlers.onError) handlers.onError('Este navegador no expone reconocimiento de voz. Usa Chrome, Edge o Safari.');
      return false;
    }
    stop();
    const rec = new Recognition();
    rec.lang = handlers.lang || 'es-ES';
    rec.continuous = Boolean(handlers.continuous);
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    state.rec = rec;
    state.handlers = handlers;

    rec.onresult = (event) => {
      let partial = '';
      let final = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        if (result.isFinal) final += result[0].transcript;
        else partial += result[0].transcript;
      }
      if (partial && handlers.onPartial) handlers.onPartial(partial.trim());
      if (final && handlers.onFinal) handlers.onFinal(final.trim());
    };

    rec.onerror = (event) => {
      if (event.error === 'no-speech' && handlers.continuous && state.rec === rec) return;
      state.listening = false;
      if (event.error !== 'aborted' && handlers.onError) handlers.onError(listenErrorText(event.error));
    };

    let restarts = 0;
    rec.onend = () => {
      // El navegador corta solo tras unos segundos de silencio: en modo continuo
      // se reengancha hasta cinco veces antes de rendirse.
      if (state.rec === rec && handlers.continuous && restarts < 5) {
        restarts += 1;
        try {
          rec.start();
          return;
        } catch { /* cae al cierre normal */ }
      }
      state.listening = false;
      if (handlers.onEnd) handlers.onEnd();
    };

    try {
      rec.start();
      state.listening = true;
      return true;
    } catch (err) {
      state.listening = false;
      if (handlers.onError) handlers.onError('No se pudo iniciar la escucha: ' + err.message);
      return false;
    }
  }

  function stop() {
    const rec = state.rec;
    state.rec = null;
    state.listening = false;
    if (rec) {
      try { rec.abort(); } catch { /* ya detenido */ }
    }
  }

  function speak(text, options = {}) {
    if (!canSpeak() || !text) return false;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(String(text).slice(0, options.maxChars || 900));
    utterance.lang = options.lang || 'es-ES';
    utterance.rate = options.rate || 1.02;
    utterance.pitch = options.pitch || 1;
    if (options.onEnd) utterance.onend = () => options.onEnd();
    if (options.onStart) utterance.onstart = () => options.onStart();
    window.speechSynthesis.speak(utterance);
    return true;
  }

  /* ---------- Grabación con medidor de nivel ---------- */

  let capture = null;

  function canRecord() {
    return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  }

  function pickMime() {
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    return candidates.find((type) => window.MediaRecorder.isTypeSupported(type)) || '';
  }

  async function startRecording(handlers = {}) {
    if (!canRecord()) {
      if (handlers.onError) handlers.onError('Este navegador no puede grabar audio (MediaRecorder).');
      return false;
    }
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = err && err.name;
      const message = name === 'NotAllowedError'
        ? 'Permiso de micrófono denegado: actívalo en el candado de la barra de direcciones.'
        : name === 'NotFoundError'
          ? 'No se encontró ningún micrófono conectado.'
          : 'No se pudo abrir el micrófono (' + (name || 'error') + ').';
      if (handlers.onError) handlers.onError(message);
      return false;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    let ctx = null;
    let frame = 0;
    if (AudioCtx && handlers.onLevel) {
      try {
        ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        source.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) {
            const value = (data[i] - 128) / 128;
            sum += value * value;
          }
          handlers.onLevel(Math.min(1, Math.sqrt(sum / data.length) * 3));
          frame = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        ctx = null;
      }
    }

    const mime = pickMime();
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) chunks.push(event.data);
    };
    recorder.onstop = () => {
      cancelAnimationFrame(frame);
      if (ctx) ctx.close().catch(() => {});
      stream.getTracks().forEach((track) => track.stop());
      capture = null;
      const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
      if (handlers.onStop) handlers.onStop(blob);
    };

    const timer = setTimeout(() => stopRecording(), handlers.maxMs || 20000);
    recorder.start();
    capture = {
      recorder,
      stop: () => {
        clearTimeout(timer);
        if (recorder.state !== 'inactive') recorder.stop();
      },
    };
    return true;
  }

  function stopRecording() {
    if (capture) capture.stop();
  }

  function isRecording() {
    return Boolean(capture);
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('No se pudo leer la grabación.'));
      reader.readAsDataURL(blob);
    });
  }

  async function transcribe(blob, { headers = {}, lang = 'es' } = {}) {
    const audio = await blobToDataUrl(blob);
    const res = await fetch('/api/transcribe', {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
      body: JSON.stringify({ audio, lang }),
    });
    let body = {};
    try {
      body = await res.json();
    } catch {
      body = {};
    }
    if (!res.ok) {
      const error = new Error(body.error || 'El servicio de voz falló (' + res.status + ').');
      error.code = body.code || 'STT_ERROR';
      throw error;
    }
    return body.text || '';
  }

  // Gemini no acepta audio/webm (lo que graba Chrome): se decodifica en el
  // navegador y se reescribe como WAV PCM 16 kHz mono, que pesa poco y sí lee.
  async function audioToWav(blob) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctx || !Offline) throw new Error('Este navegador no puede convertir el audio a WAV.');
    const ctx = new Ctx();
    let decoded;
    try {
      decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    } finally {
      ctx.close().catch(() => {});
    }
    const rate = 16000;
    const frames = Math.max(1, Math.ceil(decoded.duration * rate));
    const offline = new Offline(1, frames, rate);
    const source = offline.createBufferSource();
    source.buffer = decoded;
    source.connect(offline.destination);
    source.start();
    const rendered = await offline.startRendering();
    const samples = rendered.getChannelData(0);

    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const text = (offset, value) => {
      for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
    };
    text(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    text(8, 'WAVE');
    text(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    text(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i += 1) {
      const sample = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
  }

  async function transcribeNatural(blob, { key, lang = 'es' } = {}) {
    if (!key) throw new Error('Falta tu clave de Gemini para pasar la voz a texto.');
    let wav;
    try {
      wav = await audioToWav(blob);
    } catch (err) {
      throw new Error('No se pudo preparar el audio: ' + (err && err.message ? err.message : 'error'));
    }
    const audio = await blobToDataUrl(wav);
    const res = await fetch('/api/voice/stt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-voice-key': key },
      body: JSON.stringify({ engine: 'gemini', audio, mimeType: 'audio/wav', lang }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const error = new Error(body.error || 'Gemini no pudo transcribir (' + res.status + ').');
      error.code = body.code || 'STT_ERROR';
      throw error;
    }
    return String(body.text || '');
  }

  const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'webm', 'flac', 'opus', 'amr', 'mp4', '3gp', 'weba'];

  // Muchos móviles entregan el archivo sin MIME: se acepta por extensión.
  function isAudioFile(name, type) {
    const mime = String(type || '').toLowerCase();
    if (mime.startsWith('audio/')) return true;
    if (mime && !mime.startsWith('application/octet-stream')) return false;
    const ext = String(name || '').toLowerCase().split('.').pop();
    return AUDIO_EXTENSIONS.includes(ext);
  }

  function stopSpeaking() {
    if (canSpeak()) window.speechSynthesis.cancel();
  }

  function speaking() {
    return canSpeak() ? window.speechSynthesis.speaking : false;
  }

  window.GlenisVoz = {
    canListen,
    canSpeak,
    canRecord,
    listen,
    stop,
    speak,
    stopSpeaking,
    speaking,
    listenErrorText,
    startRecording,
    stopRecording,
    isRecording,
    transcribe,
    transcribeNatural,
    audioToWav,
    isAudioFile,
  };
})();
